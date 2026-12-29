import { basename, posix } from "node:path";
import { PLUGIN_NAME } from "../../project/plugins/sources.js";
import { repositoryNamed, titleOf, type GivenRepository } from "./given.js";
import type { Tree } from "./tree.js";

/*
 * The plugins in a repository: the ones its marketplace lists, wherever
 * they are, or those that are simply in it. A marketplace is Claude Code's
 * `.claude-plugin/marketplace.json`.
 */

type Fields = Readonly<Record<string, unknown>>;

/** Where a listed plugin is. */
export type PlaceOf =
  /** In the same repository, in this folder. */
  | { readonly folder: string }
  /** In another. */
  | GivenRepository
  | { readonly cannot: string };

export interface Listed {
  readonly name: string;
  readonly place: PlaceOf;
  /** What the marketplace says of it. */
  readonly entry?: Fields;
}

export interface Market {
  /** Absent when nothing lists them. */
  readonly marketplace?: { readonly name: string; readonly description?: string; readonly owner?: string };
  readonly plugins: ReadonlyArray<Listed>;
}

const MARKETPLACE = ".claude-plugin/marketplace.json";
const MANIFEST = ".claude-plugin/plugin.json";
/** What makes a folder a plugin without a manifest. */
const PARTS = /^(?:(?:skills|commands|agents)\/.+\.md|hooks\/hooks\.json|\.mcp\.json|SKILL\.md)$/;

const isRecord = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value.trim() : undefined);
const at = (folder: string, path: string): string => (folder ? `${folder}/${path}` : path);

async function jsonAt(tree: Tree, path: string): Promise<Fields | undefined> {
  const file = tree.files.find((candidate) => candidate.path === path && candidate.kind !== "link" && candidate.kind !== "submodule");
  if (!file) return undefined;
  try {
    const read: unknown = JSON.parse((await tree.read([file])).get(file.oid)!.toString("utf8"));
    return isRecord(read) ? read : {};
  } catch {
    // It is said when somebody opens the plugin; here it only has no more to say of itself.
    return {};
  }
}

/** The plugins below a folder of a tree. `title` names one that is the whole of it. */
export async function pluginsIn(tree: Tree, base: string, title: string): Promise<Market> {
  const listed = await marketIn(tree, base);
  if (listed) return listed;
  // A folder of a marketplace's own repository is the plugin it lists there.
  const around = base ? await marketIn(tree, "") : undefined;
  const same = around?.plugins.filter(({ place }) => "folder" in place && place.folder === base) ?? [];
  if (around && same.length > 0) return { ...around, plugins: same };
  const inside = tree.files.filter(({ path }) => base === "" || path.startsWith(`${base}/`)).map(({ path }) => (base ? path.slice(base.length + 1) : path));
  if (inside.some((path) => path === MANIFEST || PARTS.test(path))) return { plugins: [await byItself(tree, base, title)] };
  const folders = inside.filter((path) => path.endsWith(`/${MANIFEST}`)).map((path) => at(base, path.slice(0, -MANIFEST.length - 1)));
  return { plugins: await Promise.all(folders.map((folder) => byItself(tree, folder, title))) };
}

async function byItself(tree: Tree, folder: string, title: string): Promise<Listed> {
  const manifest = await jsonAt(tree, at(folder, MANIFEST));
  return { name: text(manifest?.name) ?? basename(folder || title), place: { folder } };
}

/** What a listed plugin says of itself, for the lists it is in before anybody opens it: its own manifest where it is at hand. */
export const manifestIn = async (tree: Tree, { place }: Listed): Promise<Fields> => ("folder" in place ? await jsonAt(tree, at(place.folder, MANIFEST)) : undefined) ?? {};

async function marketIn(tree: Tree, base: string): Promise<Market | undefined> {
  const read = await jsonAt(tree, at(base, MARKETPLACE));
  if (!read || !Array.isArray(read.plugins)) return undefined;
  const metadata = isRecord(read.metadata) ? read.metadata : {};
  const root = text(metadata.pluginRoot);
  const description = text(read.description) ?? text(metadata.description);
  const owner = text(read.owner) ?? text(isRecord(read.owner) ? read.owner.name : undefined);
  const names = new Set<string>();
  const plugins = read.plugins.flatMap((entry: unknown): Listed[] => {
    const name = isRecord(entry) ? text(entry.name) : undefined;
    if (name === undefined || names.has(name)) return [];
    names.add(name);
    return [{ name, place: placeOf(entry as Fields, base, root), entry: entry as Fields }];
  });
  return { marketplace: { name: text(read.name) ?? "marketplace", ...(description ? { description } : {}), ...(owner ? { owner } : {}) }, plugins };
}

/** Where an entry says its plugin is. */
function placeOf({ name, source }: Fields, base: string, root: string | undefined): PlaceOf {
  if (!PLUGIN_NAME.test(name as string)) return { cannot: "Its name can't be a plugin's: letters, digits, -, _ and ." };
  if (typeof source === "string") return folderNamed(source, base, root);
  if (!isRecord(source)) return { cannot: "The marketplace doesn't say where it is." };
  const { source: kind, repo, url, path, ref, sha } = source;
  const isElsewhere = kind === "github" || kind === "url" || kind === "git-subdir";
  if (!isElsewhere) return { cannot: CANNOT[String(kind)] ?? "It is somewhere Mitt can't bring it from." };
  const place = repositoryNamed(String((kind === "github" ? repo : url) ?? ""));
  const within = path === undefined ? [] : partsOf(String(path));
  if (!place || !within) return { cannot: "The marketplace doesn't say where it is in a way Mitt understands." };
  // The commit wins over the branch it was on: that is what the marketplace vouches for.
  const pinned = text(sha) ?? text(ref);
  return { repository: place.repository, ...(within.length ? { path: within.join("/") } : {}), ...(pinned ? { at: { ref: pinned } } : place.at ? { at: place.at } : {}) };
}

const CANNOT: Readonly<Record<string, string>> = {
  npm: "It is a package of npm, and Mitt only brings plugins from git repositories.",
  archive: "It is an archive to download, and Mitt only brings plugins from git repositories.",
  command: "A program on your computer would have to make it, and Mitt runs nothing to add a plugin.",
};

/** The parts of a path that stays below where it starts. */
function partsOf(path: string): string[] | undefined {
  const parts = path.split("/").filter((part) => part !== "" && part !== ".");
  return parts.includes("..") || path.includes("\\") || posix.isAbsolute(path) ? undefined : parts;
}

/** `./plugins/formatter`, or `formatter` where the marketplace says which folder such names are in. */
function folderNamed(source: string, base: string, root: string | undefined): PlaceOf {
  const parts = partsOf(source);
  const under = /^\.?\/?$|^\.\//.test(source) || root === undefined ? [] : partsOf(root);
  if (!parts || !under) return { cannot: "The marketplace says it is outside of its own repository." };
  return { folder: [base, ...under, ...parts].filter(Boolean).join("/") };
}

/** The repository a listed plugin is in, for people, when it isn't the marketplace's own. */
export const elsewhere = ({ place }: Listed): string | undefined => ("repository" in place ? titleOf(place.repository) : undefined);
