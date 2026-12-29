import { basename, posix } from "node:path";
import { frontmatter } from "../../project/plugins/parts.js";
import { filesIn, type Tree, type TreeFile } from "./tree.js";

/*
 * The skills in a repository or a folder. A skill is any folder with a
 * SKILL.md: repositories keep them in many places.
 */

export interface FoundSkill {
  readonly name: string;
  readonly description: string;
  /** Its folder in the tree; empty when the whole tree is the skill. */
  readonly folder: string;
  readonly files: ReadonlyArray<TreeFile>;
  /** Its author keeps it from lists: it is there for whoever asks for it by name. */
  readonly isInternal: boolean;
}

/** Most of them read at once. Whoever has more says which folder they mean. */
const MOST = 400;

/** Where skills are kept to be used, before the copies of them made for one agent or another. */
const USUAL = /^(?:[^./][^/]*|skills\/.+|)$/;
/** Folders of programs' own, where whatever is found is somebody else's. */
const NOT_OURS = /(?:^|\/)(?:node_modules|dist|build|vendor)\//;

/** What a file is run as, by its ending or by where it is. */
const PROGRAM = /(?:\.(?:sh|bash|zsh|fish|py|rb|pl|js|mjs|cjs|ts|mts|php|lua|ps1|bat|cmd|command|applescript|swift|go|rs)|(?:^|\/)(?:scripts|bin)\/[^/.]+)$/i;

/** The files that are programs. */
export const programsIn = (files: ReadonlyArray<TreeFile>): string[] => files.filter(({ path, kind }) => kind === "program" || PROGRAM.test(path)).map(({ path }) => path);

const inFolder = (folder: string, file: string): string => (folder ? `${folder}/${file}` : file);
/** The folder of a file in a tree; empty for the top. */
export const folderOf = (path: string): string => (path.includes("/") ? posix.dirname(path) : "");

/** Every skill below a folder of a tree, and how many more there are than are read. `title` names one that has no folder. */
export async function skillsIn(tree: Tree, base: string, title: string): Promise<{ readonly skills: ReadonlyArray<FoundSkill>; readonly more: number }> {
  const inside = filesIn(tree, base);
  const mains = inside.filter(({ path, kind }) => basename(path) === "SKILL.md" && kind !== "link" && kind !== "submodule" && !NOT_OURS.test(path));
  const folders = new Set(mains.map(({ path }) => folderOf(path)));
  // A SKILL.md within a skill is one of its files.
  const isWithin = (folder: string): boolean => folder !== "" && (folders.has("") || folder.split("/").some((_part, index, parts) => index > 0 && folders.has(parts.slice(0, index).join("/"))));
  const own = mains.filter(({ path }) => !isWithin(folderOf(path)));
  const usualFirst = [...own.filter(({ path }) => USUAL.test(folderOf(path))), ...own.filter(({ path }) => !USUAL.test(folderOf(path)))];
  const read = usualFirst.slice(0, MOST);
  const texts = await tree.read(read);
  const byName = new Map<string, FoundSkill>();
  for (const main of read) {
    const at = folderOf(main.path);
    const { meta, body } = frontmatter(texts.get(main.oid)!.toString("utf8"));
    const said = (field: string): string | undefined => (typeof meta[field] === "string" && meta[field] ? meta[field] : undefined);
    const name = said("name") ?? (at ? basename(at) : base ? basename(base) : title);
    if (byName.has(name)) continue;
    byName.set(name, {
      name,
      description: said("description") ?? body.split("\n").map((line) => line.replace(/^#+\s*/, "").trim()).find(Boolean) ?? "",
      folder: inFolder(base, at).replace(/\/$/, ""),
      files: filesIn({ files: inside }, at),
      isInternal: /\binternal:\s*true\b/.test(said("metadata") ?? ""),
    });
  }
  return { skills: [...byName.values()], more: own.length - read.length };
}

const loose = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** The skills or plugins a person asked for by name, or by the name of their folder. `*` is all that are in lists. */
export function askedFor<T extends { readonly name: string; readonly folder?: string; readonly isInternal?: boolean }>(names: ReadonlyArray<string>, found: ReadonlyArray<T>): { readonly asked: ReadonlyArray<T>; readonly missing: ReadonlyArray<string> } {
  const asked = new Set<T>();
  const missing: string[] = [];
  for (const name of names) {
    // `web-*` is any that begin so.
    const pattern = new RegExp(`^${name.split("*").map((part) => loose(part).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
    const exact = found.filter((item) => item.name === name);
    const matching = exact.length ? exact : found.filter((item) => !(name.includes("*") && item.isInternal) && [item.name, basename(item.folder ?? "")].some((called) => name === "*" || pattern.test(loose(called))));
    if (matching.length === 0) missing.push(name);
    for (const item of matching) asked.add(item);
  }
  return { asked: [...asked], missing };
}
