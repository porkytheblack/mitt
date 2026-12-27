import { posix } from "node:path";
import type { Computer } from "../computer/index.js";
import { nulFields } from "./run.js";

/**
 * Files over this size that git doesn't hold yet stay out: a dataset or a
 * build artefact would make every snapshot slow and the repository huge. A
 * file already in it stays in it whatever it grows to.
 */
const LARGE_FILE_BYTES = 5 * 1024 * 1024;

/** How many files are measured at once when looking for large ones. */
const STAT_BATCH = 256;

/** A folder of files, and git as it runs for them: with the repository and the index the caller chose. */
export interface WorkTree {
  readonly computer: Computer;
  /** The folder paths are relative to. */
  readonly top: string;
  git(args: ReadonlyArray<string>, options?: { readonly input?: string }): Promise<string>;
}

export interface FilesTree {
  /** The id of the tree. */
  readonly tree: string;
  /** Large files that were left out. */
  readonly large: ReadonlyArray<string>;
}

/**
 * Writes the files as they are now into git, as a tree, whatever is staged or
 * committed. Ignored files aren't in it, nor other repositories in the folder,
 * large files, and what `leaveOut` names.
 */
export async function treeOfFiles(files: WorkTree, leaveOut: ReadonlyArray<string> = []): Promise<FilesTree> {
  const untracked = nulFields(await files.git(["ls-files", "-z", "--others", "--exclude-standard"]));
  // Git lists a repository inside the work tree as its folder, with a trailing slash.
  const repositories = untracked.filter((path) => path.endsWith("/"));
  const large = await largeFiles(files, untracked.filter((path) => !path.endsWith("/")));
  const excluded = [...new Set([...repositories, ...large, ...leaveOut])];
  const pathspecs = excluded.length > 0 ? ["--pathspec-from-file=-", "--pathspec-file-nul"] : [];
  await files.git(["add", "--all", ...pathspecs], { input: excluded.map((path) => `:(exclude,literal)${path}`).join("\0") });
  return { tree: (await files.git(["write-tree"])).trim(), large };
}

async function largeFiles({ computer, top }: WorkTree, paths: ReadonlyArray<string>): Promise<string[]> {
  const large: string[] = [];
  for (let start = 0; start < paths.length; start += STAT_BATCH) {
    const batch = paths.slice(start, start + STAT_BATCH);
    const sizes = await Promise.all(batch.map((path) => computer.files.lstat(posix.join(top, path)).then((stats) => (stats.isFile() ? stats.size : 0), () => 0)));
    batch.forEach((path, index) => {
      if (sizes[index]! > LARGE_FILE_BYTES) large.push(path);
    });
  }
  return large;
}
