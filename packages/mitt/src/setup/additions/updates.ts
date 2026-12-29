import { dirname, join } from "node:path";
import { InvalidRequestError, NotFoundError, type AppCall } from "mitt-daemon";
import { readProvenance, type Provenance } from "../../project/plugins/provenance.js";
import { userPluginsDir } from "../../project/plugins/sources.js";
import { pluginContents } from "../contents.js";
import { moveTo, putAway } from "../folders.js";
import { itemOf, itemsOf, type AnyItem, type Item } from "../items.js";
import type { Scope } from "../scope.js";
import type { Changes, Runs, TakenAt, UpdateState } from "../types.js";
import { programsIn } from "./find-skills.js";
import { bring, incoming, sourceOf, type Memory } from "./incoming.js";
import { candidateOf } from "./plugins.js";
import { Snapshot, locate, type Found } from "./repository.js";
import { newIn, runsOf } from "./runs.js";
import { memoryOf } from "./skills.js";
import { filesIn, markOf, oidsIn } from "./tree.js";

/*
 * What was brought from a repository, compared with what is there now. It
 * changes only when somebody takes the newer version.
 */

/** A skill or a plugin that Mitt brought, and where from. */
interface Brought {
  readonly item: Item<"skill"> | Item<"plugin">;
  readonly folder: string;
  readonly provenance: Provenance;
}

/** What of a scope is Mitt's to bring up to date: the skills it may write, and the plugins in the person's own folder. */
async function broughtIn({ inventory }: Scope): Promise<Brought[]> {
  const items = [
    ...itemsOf(inventory, "skill").filter(({ part }) => part.editable),
    ...itemsOf(inventory, "plugin").filter(({ part }) => dirname(part.root) === userPluginsDir()),
  ];
  const found = await Promise.all(items.map(async (item): Promise<Brought[]> => {
    const folder = folderOf(item);
    const provenance = await readProvenance(folder);
    return provenance ? [{ item, folder, provenance }] : [];
  }));
  return found.flat();
}

const folderOf = (item: Item<"skill"> | Item<"plugin">): string => (item.kind === "skill" ? item.part.path : item.part.root);

async function broughtOf(scope: Scope, id: string): Promise<Brought> {
  const item: AnyItem = itemOf(scope.inventory, id);
  const brought = (await broughtIn(scope)).find((candidate) => candidate.item.id === item.id);
  if (!brought) throw new InvalidRequestError(`${item.part.name} wasn't brought from a repository, so there is nothing to compare it with.`);
  return brought;
}

/** The files something is to have next, and what is to be remembered of them. */
interface Next {
  readonly tree: Snapshot;
  readonly folder: string;
  readonly memory: Memory;
  readonly at: TakenAt;
}

/** What there is where something came from: now, or at the commits somebody was shown. */
async function nextOf({ from, marketplace }: Provenance, at: TakenAt | undefined, signal: AbortSignal): Promise<Next> {
  if (marketplace) {
    const place = await placeNow(marketplace, at?.marketplace, signal);
    const { tree, folder, found, memory } = await candidateOf(place, marketplace.plugin, at?.commit, signal);
    return { tree, folder, memory, at: { commit: found.commit, marketplace: place.commit } };
  }
  const found = await placeNow(from, at?.commit, signal);
  const tree = await Snapshot.open(found, signal);
  return { tree, folder: found.path, memory: await memoryOf(tree, found, found.path), at: { commit: found.commit } };
}

/** A folder of a repository as the branch or tag it follows has it now, or at a commit that is known. */
async function placeNow({ repository, path, ref }: Omit<Found, "commit">, commit: string | undefined, signal: AbortSignal): Promise<Found> {
  const place = { repository, path, ...(ref ? { ref } : {}) };
  return { ...place, commit: commit ?? (await locate({ repository, ...(ref ? { at: { ref } } : {}) }, signal)).found.commit };
}

/** Whether anything of it differs: its files, or what the marketplace says of it. */
const isNewer = (now: Memory, then: Memory): boolean => now.from.tree !== then.from.tree || JSON.stringify(now.marketplace?.entry) !== JSON.stringify(then.marketplace?.entry);

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Asks where each thing came from whether there is something newer. Nothing changes. */
export async function lookForUpdates(scope: Scope, signal: AbortSignal): Promise<UpdateState[]> {
  return Promise.all((await broughtIn(scope)).map(async ({ item: { id }, provenance }): Promise<UpdateState> => {
    try {
      const { memory } = await nextOf(provenance, undefined, signal);
      return { id, state: isNewer(memory, provenance) ? "newer" : "current" };
    } catch (error) {
      return { id, state: error instanceof NotFoundError ? "gone" : "unknown", problem: messageOf(error) };
    }
  }));
}

/** What taking the newer version of something would change, and what would run then that doesn't now. */
export async function changesOf(scope: Scope, id: string, signal: AbortSignal): Promise<Changes> {
  const { item, folder, provenance } = await broughtOf(scope, id);
  const next = await nextOf(provenance, undefined, signal);
  return incoming(async (place) => {
    const to = join(place, "next");
    await bring(next.tree, next.folder, to, next.memory);
    const [before, after] = await Promise.all([oidsIn(folder), oidsIn(to)]);
    const added = [...after.keys()].filter((path) => !before.has(path));
    const changed = [...after].filter(([path, oid]) => before.has(path) && before.get(path) !== oid).map(([path]) => path);
    const programs = new Set(programsIn(filesIn(next.tree, next.folder)));
    const [runs, version] = item.kind === "plugin" ? await comparedRuns(folder, to) : [{ hooks: [], servers: [] }, undefined];
    return {
      id,
      at: next.at,
      source: sourceOf(next.memory),
      ...(version ? { version } : {}),
      added: added.sort(),
      changed: changed.sort(),
      removed: [...before.keys()].filter((path) => !after.has(path)).sort(),
      runs,
      scripts: [...added, ...changed].filter((path) => programs.has(path)).sort(),
      editedHere: markOf(before) !== provenance.files,
    };
  });
}

async function comparedRuns(before: string, after: string): Promise<[Runs, version: string | undefined]> {
  const [then, now] = await Promise.all([pluginContents(before), pluginContents(after)]);
  return [newIn(runsOf(now, after), runsOf(then, before)), now.plugin?.version];
}

/** Takes the newer version of something, at the commits they were shown. The one that was here is put away. Answers where that is. */
export async function update(call: AppCall, scope: Scope, id: string, at: TakenAt): Promise<string> {
  const { item, folder, provenance } = await broughtOf(scope, id);
  const next = await nextOf(provenance, at, call.signal);
  const movedTo = await incoming(async (place) => {
    const to = join(place, "next");
    await bring(next.tree, next.folder, to, next.memory);
    if (item.kind === "plugin") {
      const { plugin, problems } = await pluginContents(to);
      if (!plugin) throw new InvalidRequestError(`The newer version can't be used, so the one you have stays: ${problems.join("\n")}`);
    }
    const old = await putAway(folder);
    // Whatever goes wrong now, it is not without either of them.
    await moveTo(to, folder).catch(async (error: unknown) => {
      await moveTo(old, folder);
      throw error;
    });
    return old;
  });
  await call.refreshSummary(item.part.origin === "project" ? scope.projectId : undefined);
  return movedTo;
}
