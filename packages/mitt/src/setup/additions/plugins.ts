import { join } from "node:path";
import { InvalidRequestError, NotFoundError, type AppCall } from "mitt-daemon";
import { userPluginsDir } from "../../project/plugins/sources.js";
import { userConfigDir } from "../../project/plugins.js";
import { isEmpty, pluginContents, type Contents } from "../contents.js";
import { ensureFolder, moveToFree } from "../folders.js";
import { pluginTaken } from "../plugins.js";
import type { Scope } from "../scope.js";
import type { PluginDetails, PluginLook, PluginOffer, TakenAt } from "../types.js";
import { titleOf, type GivenRepository } from "./given.js";
import { bring, incoming, sourceView, type Memory } from "./incoming.js";
import { elsewhere, manifestIn, pluginsIn, type Listed, type Market } from "./market.js";
import { Snapshot, locate, type Found } from "./repository.js";
import { runsOf, unusedIn } from "./runs.js";
import { askedFor, programsIn } from "./find-skills.js";
import { filesIn } from "./tree.js";

/*
 * Plugins from a repository: which there are, all that one would bring, and
 * adding it to the person's own.
 */

/** A place as a client gives it back, or as it is found when nobody has been there yet. */
export type Place = Pick<Found, "repository" | "path" | "ref" | "commit">;

/** The plugins at a place a person named. */
export async function lookForPlugins(given: GivenRepository, names: ReadonlyArray<string>, signal: AbortSignal): Promise<PluginLook> {
  const { found, name } = await locate(given, signal);
  const tree = await Snapshot.open(found, signal);
  const { marketplace, plugins } = await pluginsIn(tree, found.path, titleOf(found.repository));
  if (plugins.length === 0) throw new InvalidRequestError(`There is no plugin in ${titleOf(found.repository)}${found.path ? `, in ${found.path}` : ""}.`);
  const { asked, missing } = askedFor([...names, ...(name ? [name] : [])], plugins);
  return {
    from: found,
    source: sourceView(found),
    ...(marketplace ? { marketplace } : {}),
    plugins: await Promise.all(plugins.map(async (listed) => offerOf(listed, await manifestIn(tree, listed)))),
    asked: asked.map((plugin) => plugin.name),
    missing,
  };
}

/** A listed plugin before anybody opens it. What the marketplace says of it counts before its own manifest, but for its version. */
function offerOf(listed: Listed, manifest: Readonly<Record<string, unknown>>): PluginOffer {
  const entry = listed.entry ?? {};
  const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value.trim() : undefined);
  const author = (value: unknown): string | undefined => text(value) ?? text((value as { name?: unknown } | null | undefined)?.name);
  const facts = {
    title: text(entry.displayName) ?? text(manifest.displayName),
    category: text(entry.category),
    version: text(manifest.version) ?? text(entry.version),
    author: author(entry.author) ?? author(manifest.author),
    repository: elsewhere(listed),
    problem: "cannot" in listed.place ? listed.place.cannot : undefined,
  };
  return {
    name: listed.name,
    description: text(entry.description) ?? text(manifest.description) ?? "",
    ...Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== undefined)),
  };
}

/** A plugin's files at the commit they are taken at, and what is to be remembered of where they were. */
export interface Candidate {
  readonly tree: Snapshot;
  readonly folder: string;
  readonly found: Found;
  readonly memory: Memory;
}

/** Finds a listed plugin's files. `commit` is the one somebody was shown; without it, it is where the marketplace says now. */
export async function candidateOf(place: Place, name: string, commit: string | undefined, signal: AbortSignal): Promise<Candidate> {
  const market = await Snapshot.open(place, signal);
  const listing = await pluginsIn(market, place.path, titleOf(place.repository));
  const listed = listing.plugins.find((plugin) => plugin.name === name);
  if (!listed) throw new NotFoundError(`There is no plugin ${JSON.stringify(name)} in ${titleOf(place.repository)} (any more).`);
  if ("cannot" in listed.place) throw new InvalidRequestError(listed.place.cannot);
  const isHere = "folder" in listed.place;
  const found: Found = isHere ? { ...place, path: (listed.place as { folder: string }).folder } : commit ? { ...pathOnly(listed.place as GivenRepository), commit } : (await locate(listed.place as GivenRepository, signal)).found;
  const tree = isHere ? market : await Snapshot.open(found, signal);
  const contents = await tree.treeOf(found.path);
  if (!contents) throw new NotFoundError(`There is no folder ${found.path} in ${titleOf(found.repository)} (any more).`);
  return { tree, folder: found.path, found, memory: memoryOf(found, contents, place, listing, listed) };
}

/** Where a plugin in another repository is, for a commit that is known. */
const pathOnly = ({ repository, path = "", at }: GivenRepository): Omit<Found, "commit"> => ({ repository, path, ...(at && "ref" in at && !/^[0-9a-f]{40}$/.test(at.ref) ? { ref: at.ref } : {}) });

function memoryOf({ repository, path, ref, commit }: Found, tree: string, place: Place, { marketplace }: Market, { name, entry }: Listed): Memory {
  return {
    from: { repository, path, ...(ref ? { ref } : {}), commit, tree },
    ...(marketplace && entry
      ? { marketplace: { repository: place.repository, path: place.path, ...(place.ref ? { ref: place.ref } : {}), commit: place.commit, name: marketplace.name, plugin: name, entry } }
      : {}),
  };
}

/** All that a plugin brings, read as Mitt would read it, from files nothing uses yet. */
export async function openPlugin(scope: Scope, place: Place, name: string, signal: AbortSignal): Promise<PluginDetails> {
  const candidate = await candidateOf(place, name, undefined, signal);
  return incoming(async (folder) => {
    const root = join(folder, name);
    const leftOut = await bring(candidate.tree, candidate.folder, root, candidate.memory);
    const contents = await pluginContents(root);
    const problems = [...leftOut.map(({ path, why }) => `${path} isn't brought: ${why}.`), ...contents.problems.map((problem) => problem.replaceAll(`${root}/`, "").replaceAll(root, name))];
    const problem = whyNot(scope, contents, problems);
    const { plugin } = contents;
    const named = (parts: ReadonlyArray<{ readonly name: string; readonly description: string }>) => parts.map((part) => ({ name: part.name, description: part.description }));
    return {
      name: plugin?.name ?? name,
      description: plugin?.description ?? "",
      ...(plugin?.version ? { version: plugin.version } : {}),
      ...(plugin?.author ? { author: plugin.author } : {}),
      source: sourceView(candidate.found, candidate.memory.marketplace?.name),
      at: takenAt(candidate, place),
      skills: named(contents.skills),
      commands: named(contents.commands),
      agents: named(contents.agents),
      ...runsOf(contents, root),
      scripts: programsIn(filesIn(candidate.tree, candidate.folder)),
      needs: plugin?.needs ?? [],
      unused: unusedIn(filesIn(candidate.tree, candidate.folder), candidate.memory.marketplace?.entry),
      problems,
      ...(problem ? { problem } : {}),
    };
  });
}

export const takenAt = ({ found }: Pick<Candidate, "found">, place: Place): TakenAt => ({ commit: found.commit, marketplace: place.commit });

function whyNot(scope: Scope, contents: Contents & { readonly plugin?: { readonly name: string } }, problems: ReadonlyArray<string>): string | undefined {
  if (!contents.plugin) return problems.join("\n") || "It isn't a plugin.";
  if (isEmpty(contents)) return "It brings nothing Mitt can use.";
  return pluginTaken(scope, contents.plugin.name);
}

/** Adds a plugin to the person's own, at the commit they were shown. Answers its name. */
export async function addPluginFrom(call: AppCall, scope: Scope, place: Place, name: string, commit: string): Promise<string> {
  const candidate = await candidateOf(place, name, commit, call.signal);
  return incoming(async (folder) => {
    const root = join(folder, name);
    await bring(candidate.tree, candidate.folder, root, candidate.memory);
    const contents = await pluginContents(root);
    const problem = whyNot(scope, contents, contents.problems);
    if (problem) throw new InvalidRequestError(problem);
    const { name: called } = contents.plugin!;
    await ensureFolder(userConfigDir(), userPluginsDir());
    await moveToFree(root, join(userPluginsDir(), called));
    await call.refreshSummary();
    return called;
  });
}
