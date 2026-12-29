import { dirname } from "node:path";
import { InvalidRequestError, NotFoundError, type AppCall } from "mitt-daemon";
import { editUserConfig } from "../project/config-file.js";
import { allKits, userKitsDir } from "../project/kits/find.js";
import { readKit } from "../project/kits/format.js";
import { lookForNeeds } from "../project/kits/needs.js";
import { isUsable, type FoundKit, type Kit } from "../project/kits/types.js";
import { configuredPath } from "../project/plugins/sources.js";
import { KIT_SETTING } from "../protocol.js";
import { countsOf, kitContents } from "./contents.js";
import { asWritten, folderGiven, putAway } from "./folders.js";
import { changeSetting, type Scope } from "./scope.js";
import type { KitContents, KitList, KitSummary, KitView } from "./types.js";

/** A kit as clients name it and draw it. */
export const kitSummary = ({ id, title, icon, color, starters }: Kit): KitSummary => ({ id, title, icon, color, starters });

/** Every kit there is, and the one sessions begin with in a scope. */
export async function kitsOf({ layers, kit: { kit, set, problem } }: Scope): Promise<KitList> {
  const kits = await allKits(layers.user);
  return { kits: await Promise.all(kits.map(kitView)), current: kit.id, set, ...(problem ? { problem } : {}) };
}

const NOTHING: KitContents = { skills: 0, commands: 0, agents: 0, hooks: 0, servers: 0 };

/** A kit as clients see it, one that can't be used with why. */
export async function kitView(kit: FoundKit): Promise<KitView> {
  const { id, origin, root: path } = kit;
  if (!isUsable(kit)) {
    return { id, title: id, description: "", icon: "wrench", color: "graphite", origin, path, starters: [], off: [], has: NOTHING, needs: [], problem: kit.problem };
  }
  const [contents, needs] = await Promise.all([kitContents(kit), lookForNeeds(kit.needs)]);
  return {
    ...kitSummary(kit),
    description: kit.description,
    origin,
    path,
    off: kit.off,
    has: countsOf(contents),
    needs: needs.map(({ command, for: use, optional, install, path: at }) => ({ command, for: use, optional, found: at !== undefined, ...(install ? { install } : {}) })),
  };
}

/** Chooses the kit sessions begin with, in the scope's project or everywhere. `null` takes the choice back. */
export async function useKit(call: AppCall, { projectId, layers }: Scope, id: string | null): Promise<void> {
  if (id !== null) {
    const kit = (await allKits(layers.user)).find((found) => found.id === id);
    if (!kit) throw new InvalidRequestError(`There is no kit called ${JSON.stringify(id)}.`);
    if (!isUsable(kit)) throw new InvalidRequestError(`The kit ${JSON.stringify(id)} can't be used: ${kit.problem}`);
  }
  if (projectId !== undefined) return changeSetting(call, projectId, KIT_SETTING, () => id ?? undefined);
  await editUserConfig((config) => void (config.kit = id ?? undefined));
  await call.refreshSummary();
}

/** Lists a kit's folder in the person's config, where it stays: Mitt reads it from there. */
export async function addKit(call: AppCall, { layers }: Scope, given: string): Promise<void> {
  const root = folderGiven(given, "kit");
  const kit = await readKit(root, "user");
  if (!isUsable(kit)) throw new InvalidRequestError(kit.problem);
  // One of Mitt's own may be replaced: the person's `coding` is used in its place.
  const same = (await allKits(layers.user)).find((other) => other.root === root || (other.id === kit.id && other.origin === "user"));
  if (same) throw new InvalidRequestError(same.root === root ? `${root} is already one of your kits.` : `You already have a kit called ${kit.id}, in ${same.root}.`);
  await editUserConfig((config) => void (config.kits = [...(config.kits ?? []), asWritten(root)]));
  await call.refreshSummary();
}

/**
 * Takes one of the person's kits away: off the list in their config, or out
 * of their kits folder and into `removed/`. Chosen for every project, it is
 * no longer.
 */
export async function removeKit(call: AppCall, { layers: { user } }: Scope, id: string): Promise<void> {
  const kit = (await allKits(user)).find((found) => found.id === id);
  if (!kit) throw new NotFoundError(`There is no kit called ${JSON.stringify(id)} (any more).`);
  if (kit.origin === "built-in") throw new InvalidRequestError(`${isUsable(kit) ? kit.title : id} comes with Mitt, so it can't be removed.`);
  if (dirname(kit.root) === userKitsDir()) await putAway(kit.root);
  const without = (kits: ReadonlyArray<string> = []) => kits.filter((path) => configuredPath(path) !== kit.root);
  const another = (await allKits({ kits: without(user.kits) })).some((found) => found.id === id);
  await editUserConfig((config) => {
    const kept = without(config.kits);
    config.kits = kept.length ? kept : undefined;
    if (config.kit === id && !another) config.kit = undefined;
  });
  await call.refreshSummary();
}
