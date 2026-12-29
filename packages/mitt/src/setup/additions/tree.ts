import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, join, posix } from "node:path";
import { InvalidRequestError } from "mitt-daemon";
import { PROVENANCE_FILE } from "../../project/plugins/provenance.js";

/*
 * Files to bring in, wherever they are now, and writing them into a folder.
 * They are only ever written: nothing is run, and no link is made.
 */

export type FileKind = "file" | "program" | "link" | "submodule";

export interface TreeFile {
  /** From the top of the tree, with `/` between folders. */
  readonly path: string;
  readonly kind: FileKind;
  /** What git calls its contents. */
  readonly oid: string;
}

/** Files that can be looked at before anything is written. */
export interface Tree {
  readonly files: ReadonlyArray<TreeFile>;
  /** What is in these of its files; for a link, where it leads. */
  read(files: ReadonlyArray<TreeFile>): Promise<ReadonlyMap<string, Buffer>>;
}

/** The most that is brought at once: far more than know-how takes, and far less than fills a disk. */
const MOST_FILES = 2_000;
const MOST_BYTES = 50_000_000;

/** What git calls contents: the same for the same bytes, wherever they are. */
export const oidOf = (content: Buffer): string => createHash("sha1").update(`blob ${content.length}\0`).update(content).digest("hex");

/** The files of a folder of a tree, with their paths from there. */
export function filesIn({ files }: Pick<Tree, "files">, folder: string): TreeFile[] {
  if (folder === "") return [...files];
  return files.filter(({ path }) => path.startsWith(`${folder}/`)).map((file) => ({ ...file, path: file.path.slice(folder.length + 1) }));
}

/** Something of a folder that isn't brought, and why. */
export interface LeftOut {
  readonly path: string;
  readonly why: string;
}

/** Whether a path of someone else's can be a file's here. Git itself takes any name. */
const isPlain = (path: string): boolean =>
  !/[\u0000-\u001f\u007f\\]/.test(path) && path.split("/").every((part) => part !== "" && part !== "." && part !== ".." && !/^\.git$/i.test(part));

/**
 * Writes a folder of a tree into a new folder. A link to another of its files
 * is brought as a copy of that; one that leads elsewhere isn't brought, nor
 * is a repository within it.
 */
export async function writeOut(tree: Tree, folder: string, to: string): Promise<LeftOut[]> {
  const all = filesIn(tree, folder);
  if (all.length === 0) throw new InvalidRequestError(folder ? `There is no folder ${folder} there.` : "There is nothing in it.");
  if (all.length > MOST_FILES) throw new InvalidRequestError(`It has ${all.length.toLocaleString("en-US")} files, and Mitt brings ${MOST_FILES.toLocaleString("en-US")} at most.${folder ? "" : " Give the folder in it that you mean."}`);
  const leftOut: LeftOut[] = [];
  const plain = new Map(all.filter(({ kind }) => kind === "file" || kind === "program").map((file) => [file.path, file]));
  const targets = await tree.read(all.filter(({ kind }) => kind === "link"));
  const brought: { readonly path: string; readonly of: TreeFile }[] = [];
  for (const file of all) {
    const of = file.kind === "link" ? plain.get(posix.join(posix.dirname(file.path), targets.get(file.oid)?.toString("utf8") ?? "")) : plain.get(file.path);
    if (file.path === PROVENANCE_FILE) continue;
    if (!isPlain(file.path)) leftOut.push({ path: JSON.stringify(file.path), why: "a name no file here can have" });
    else if (file.kind === "submodule") leftOut.push({ path: file.path, why: "a repository of its own" });
    else if (!of) leftOut.push({ path: file.path, why: "a link to something that isn't one of its files" });
    else brought.push({ path: file.path, of });
  }
  const contents = await tree.read([...new Set(brought.map(({ of }) => of))]);
  const bytes = brought.reduce((sum, { of }) => sum + (contents.get(of.oid)?.length ?? 0), 0);
  if (bytes > MOST_BYTES) throw new InvalidRequestError(`It is ${Math.round(bytes / 1_000_000)} MB, and Mitt brings ${MOST_BYTES / 1_000_000} MB at most.`);
  await mkdir(to, { recursive: true, mode: 0o700 });
  for (const { path, of } of brought) {
    const file = join(to, ...path.split("/"));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, contents.get(of.oid)!, { flag: "wx", mode: of.kind === "program" ? 0o755 : 0o644 }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "EEXIST" || error.code === "EISDIR" || error.code === "ENOTDIR") throw new InvalidRequestError(`${path} and another of its files have the same name on this disk.`);
      throw error;
    });
  }
  return leftOut;
}

/** What the Finder leaves in a folder it showed. */
const isStray = (name: string): boolean => name === ".DS_Store";

/** The files in a folder on this computer. What a link leads to isn't looked at. */
export async function folderTree(root: string): Promise<Tree> {
  const files: TreeFile[] = [];
  const walk = async (folder: string): Promise<void> => {
    for (const entry of (await readdir(join(root, folder), { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const path = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (entry.name !== ".git" && entry.name !== "node_modules") await walk(path);
      } else if (entry.isFile() && !isStray(entry.name)) {
        if (files.length > MOST_FILES) throw new InvalidRequestError(`${root} has more than ${MOST_FILES.toLocaleString("en-US")} files in it. Give the folder in it that you mean.`);
        const { mode } = await stat(join(root, path));
        files.push({ path, kind: mode & 0o111 ? "program" : "file", oid: path });
      }
    }
  };
  await walk("");
  return {
    files,
    // Named by where they are: nobody compares these with a repository's.
    read: async (wanted) => new Map(await Promise.all(wanted.map(async ({ oid }) => [oid, await readFile(join(root, oid))] as const))),
  };
}

/** What git calls each file of a folder that was brought, by its path there. */
export async function oidsIn(root: string): Promise<ReadonlyMap<string, string>> {
  const { files, read } = await folderTree(root);
  const contents = await read(files);
  return new Map(files.filter(({ path }) => path !== PROVENANCE_FILE).map(({ path, oid }) => [path, oidOf(contents.get(oid)!)]));
}

/** One mark for all the files of a folder and what is in them. */
export const markOf = (oids: ReadonlyMap<string, string>): string =>
  createHash("sha256").update([...oids].sort(([a], [b]) => (a < b ? -1 : 1)).map(([path, oid]) => `${path}\0${oid}\n`).join("")).digest("hex");
