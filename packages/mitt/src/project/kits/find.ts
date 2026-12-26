import { basename, join } from "node:path";
import { packageDir } from "../../state/paths.js";
import type { MittConfig } from "../config.js";
import { children, configuredPath, userConfigDir } from "../plugins/sources.js";
import { readKit } from "./format.js";
import { isUsable, type FoundKit, type Kit, type KitOrigin } from "./types.js";

/** What Mitt is when nobody chose. */
export const PLAIN_KIT = "coding";

/** The kits Mitt comes with. */
export const builtInKitsDir = join(packageDir, "kits");

/** The folder of the person's own kits: each folder in it is one. */
export const userKitsDir = (): string => join(userConfigDir(), "kits");

interface KitFolder {
  readonly root: string;
  readonly origin: KitOrigin;
}

/**
 * Every folder that is there to be a kit, by its id: Mitt's own, the ones
 * the person's config lists, then those in their kits folder. A later one
 * takes the place of an earlier one of its name, so a person can have a
 * `coding` of their own.
 */
async function kitFolders({ kits = [] }: Pick<MittConfig, "kits">): Promise<ReadonlyMap<string, KitFolder>> {
  // Not the `.DS_Store` the Finder leaves, nor anything else hidden.
  const within = async (dir: string) => (await children(dir)).filter((name) => !name.startsWith(".")).map((name) => join(dir, name));
  const [builtIn, mine] = await Promise.all([within(builtInKitsDir), within(userKitsDir())]);
  return new Map([
    ...builtIn.map((root) => ({ root, origin: "built-in" as const })),
    ...[...kits.map(configuredPath), ...mine].map((root) => ({ root, origin: "user" as const })),
  ].map((folder) => [basename(folder.root), folder]));
}

/** Every kit there is, the ones that can't be used among them: Mitt's own first, coding before the others. */
export async function allKits(config: Pick<MittConfig, "kits">): Promise<FoundKit[]> {
  const kits = await Promise.all([...(await kitFolders(config)).values()].map(({ root, origin }) => readKit(root, origin)));
  const rank = (kit: FoundKit) => (kit.id === PLAIN_KIT ? 0 : kit.origin === "built-in" ? 1 : 2);
  return kits.sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id));
}

/** Where a kit can be chosen: the first of these that says so decides. */
export interface KitAsks {
  /** The session's setting. */
  readonly session?: unknown;
  /** The person's choice for this project, in its settings. */
  readonly here?: unknown;
  /** The project's mitt.json. */
  readonly project?: string;
}

export interface KitChoice {
  /** The one in use. */
  readonly kit: Kit;
  /** Where one was chosen: for the session, for the project, in its mitt.json or in the person's config; `default` when nobody did. */
  readonly set: "session" | "here" | "mitt.json" | "config" | "default";
  /** Why the one chosen isn't the one in use. */
  readonly problem?: string;
}

const named = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);

/**
 * The kit in use. One that is gone, or that can't be used, is no reason for a
 * session to stop: coding takes its place, with why.
 */
export async function chooseKit(config: Pick<MittConfig, "kit" | "kits">, asks: KitAsks = {}): Promise<KitChoice> {
  const places = [["session", asks.session], ["here", asks.here], ["mitt.json", asks.project], ["config", config.kit]] as const;
  const [set, id] = places.map(([place, value]) => [place, named(value)] as const).find(([, value]) => value !== undefined) ?? (["default", PLAIN_KIT] as const);
  const folder = (await kitFolders(config)).get(id!);
  const found = folder && (await readKit(folder.root, folder.origin));
  if (found && isUsable(found)) return { kit: found, set };
  const why = found ? `The kit "${id}" can't be used: ${found.problem}` : `There is no kit called "${id}".`;
  return { kit: await plainKit(), set, problem: `${why} Coding is used instead.` };
}

/** Mitt's own coding kit, whatever the person has under that name. */
async function plainKit(): Promise<Kit> {
  const kit = await readKit(join(builtInKitsDir, PLAIN_KIT), "built-in");
  if (!isUsable(kit)) throw new Error(`Mitt's own files are damaged. ${kit.problem}`);
  return kit;
}
