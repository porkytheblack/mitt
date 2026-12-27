import type { Output } from "../computer/index.js";
import { GitError, nulFields, type GitOptions } from "./run.js";

export type FileChangeKind = "added" | "modified" | "deleted";

/** One file that changed. A rename shows as the old path deleted and the new one added. */
export interface FileChange {
  /** From the top of what is compared, with `/` between folders. */
  readonly path: string;
  readonly change: FileChangeKind;
  /** Lines added and removed; both 0 for a binary file. */
  readonly added: number;
  readonly removed: number;
}

/** A unified diff, or as much of it as is given at once. */
export interface Diff {
  readonly diff: string;
  readonly truncated: boolean;
}

/** Most of a diff given at once; past it the diff is cut and says so. */
const DIFF_LIMIT_BYTES = 1_000_000;

/** Runs git in the repository that has both commits, and gives how it went whatever its exit code. */
type RunsGit = (args: ReadonlyArray<string>, options?: Pick<GitOptions, "maxBytes" | "signal">) => Promise<Output>;

/** Two commits, one compared with the other. */
export class Comparison {
  constructor(
    private readonly run: RunsGit,
    private readonly before: string,
    private readonly after: string,
  ) {}

  /** The files that differ, with their line counts. */
  async files(): Promise<FileChange[]> {
    const [statuses, counts] = await Promise.all([this.read("-z", "--name-status"), this.read("-z", "--numstat")]);
    const lines = new Map<string, { added: number; removed: number }>();
    for (const field of nulFields(counts)) {
      const [added, removed, ...path] = field.split("\t");
      // Git counts no lines in a binary file and writes "-" for them.
      lines.set(path.join("\t"), { added: Number(added) || 0, removed: Number(removed) || 0 });
    }
    const fields = nulFields(statuses);
    const files: FileChange[] = [];
    for (let index = 0; index + 1 < fields.length; index += 2) {
      const path = fields[index + 1]!;
      files.push({ path, change: changeKind(fields[index]!), ...(lines.get(path) ?? { added: 0, removed: 0 }) });
    }
    return files;
  }

  /** The unified diff, of every file or of one, cut near 1 MB. */
  async diff(path?: string, signal?: AbortSignal): Promise<Diff> {
    const args = this.args("-p", "--no-color");
    const result = await this.run(path === undefined ? args : [...args, "--", literalPath(path)], { maxBytes: DIFF_LIMIT_BYTES, signal });
    if (result.truncated) {
      const whole = result.stdout.slice(0, result.stdout.lastIndexOf("\n") + 1);
      return { diff: `${whole}… The diff is cut here, at about 1 MB. Ask for one path to see the rest of it.\n`, truncated: true };
    }
    if (result.exitCode !== 0) throw new GitError(args, result);
    return { diff: result.stdout, truncated: false };
  }

  private async read(...options: ReadonlyArray<string>): Promise<string> {
    const args = this.args(...options);
    const result = await this.run(args);
    if (result.exitCode !== 0) throw new GitError(args, result);
    return result.stdout;
  }

  /** `diff-tree` runs no diff program of the person's or the project's, as `diff` would. */
  private args(...options: ReadonlyArray<string>): string[] {
    return ["diff-tree", "-r", "--no-renames", ...options, this.before, this.after];
  }
}

/** A pathspec matching exactly this path: no wildcards, whatever characters it holds. */
export function literalPath(path: string): string {
  return `:(literal)${path}`;
}

/** Git's status letter as a change; "T", a file that became a symlink or the other way round, is a modification. */
function changeKind(status: string): FileChangeKind {
  if (status === "A") return "added";
  if (status === "D") return "deleted";
  return "modified";
}
