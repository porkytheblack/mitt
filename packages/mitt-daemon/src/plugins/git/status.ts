import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { git, nulFields, READ_ONLY, runGit } from "../../git/index.js";

export type StatusChange = "added" | "modified" | "deleted" | "untracked";

export interface StatusFile {
  /** Relative to the repository's top, with `/` between folders. */
  readonly path: string;
  readonly change: StatusChange;
  /** Lines added and removed against HEAD; both 0 for a binary file. */
  readonly added: number;
  readonly removed: number;
}

export interface RepoStatus {
  readonly repository: boolean;
  /** Unset when HEAD is detached or there's no repository. */
  readonly branch?: string;
  readonly upstream?: string;
  readonly ahead: number;
  readonly behind: number;
  /** Uncommitted changes, staged or not, against HEAD. */
  readonly files: ReadonlyArray<StatusFile>;
}

/** Untracked files over this size, or past this many, show without a line count. */
const COUNT_UNTRACKED_BYTES = 512 * 1024;
const COUNT_UNTRACKED_FILES = 200;

/** git's empty tree: what a repository with no commit yet is compared with. */
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/** The work tree's branch and uncommitted files, as `git status` sees them. */
export async function repoStatus(root: string): Promise<RepoStatus> {
  const inside = await runGit([...READ_ONLY, "rev-parse", "--show-toplevel"], { cwd: root });
  if (inside.exitCode !== 0) return { repository: false, ahead: 0, behind: 0, files: [] };
  const top = inside.stdout.trim();

  const status = await git([...READ_ONLY, "status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all"], { cwd: top });
  const header: Record<string, string> = {};
  const changes = new Map<string, StatusChange>();
  const fields = nulFields(status);
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index]!;
    if (field.startsWith("# ")) {
      const [, key, ...value] = field.split(" ");
      header[key!] = value.join(" ");
    } else if (field.startsWith("? ")) {
      changes.set(field.slice(2), "untracked");
    } else if (field.startsWith("1 ") || field.startsWith("u ")) {
      // "1 XY sub mH mI mW hH hI path": the path is everything after the eighth space.
      const parts = field.split(" ");
      changes.set(parts.slice(field.startsWith("u ") ? 10 : 8).join(" "), kindOf(parts[1]!));
    } else if (field.startsWith("2 ")) {
      // A rename or copy: the new path here, the old one in the next field.
      const parts = field.split(" ");
      changes.set(parts.slice(9).join(" "), "added");
      const from = fields[++index];
      if (from !== undefined && parts[1]!.startsWith("R")) changes.set(from, "deleted");
    }
  }

  const counts = await lineCounts(top, header["branch.oid"] === "(initial)" ? EMPTY_TREE : "HEAD");
  let untrackedCounted = 0;
  const files: StatusFile[] = [];
  for (const [path, change] of [...changes].sort(([a], [b]) => a.localeCompare(b))) {
    let lines = counts.get(path) ?? { added: 0, removed: 0 };
    if (change === "untracked" && untrackedCounted++ < COUNT_UNTRACKED_FILES) lines = { added: await countLines(join(top, path)), removed: 0 };
    files.push({ path, change, ...lines });
  }

  const [ahead, behind] = (header["branch.ab"] ?? "+0 -0").split(" ").map((value) => Math.abs(Number(value)) || 0);
  const branch = header["branch.head"];
  return {
    repository: true,
    ...(branch && branch !== "(detached)" ? { branch } : {}),
    ...(header["branch.upstream"] ? { upstream: header["branch.upstream"] } : {}),
    ahead: ahead ?? 0,
    behind: behind ?? 0,
    files,
  };
}

/** "XY" from git status, staged then unstaged; the work tree's view wins. */
function kindOf(xy: string): StatusChange {
  if (xy.includes("D")) return "deleted";
  if (xy[0] === "A") return "added";
  return "modified";
}

async function lineCounts(top: string, base: string): Promise<Map<string, { added: number; removed: number }>> {
  const output = await git([...READ_ONLY, "diff", "--numstat", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", base, "--"], { cwd: top });
  const counts = new Map<string, { added: number; removed: number }>();
  for (const field of nulFields(output)) {
    const [added, removed, ...path] = field.split("\t");
    // A binary file reports "-" for both.
    counts.set(path.join("\t"), { added: Number(added) || 0, removed: Number(removed) || 0 });
  }
  return counts;
}

async function countLines(file: string): Promise<number> {
  const info = await stat(file).catch(() => undefined);
  if (!info?.isFile() || info.size > COUNT_UNTRACKED_BYTES || info.size === 0) return 0;
  const content = await readFile(file);
  if (content.includes(0)) return 0;
  let lines = 0;
  for (const byte of content) if (byte === 10) lines++;
  return content.at(-1) === 10 ? lines : lines + 1;
}
