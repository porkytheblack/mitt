import { lstat, mkdir, readdir, rm, rmdir, writeFile } from "node:fs/promises";
import { devNull } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { git, GitError, nulFields, runGit, type GitOptions, type GitResult } from "../../git.js";
import type { FileChange, FileChangeKind } from "./turns.js";

/**
 * Files over this size that a snapshot doesn't hold yet stay out of it: a
 * dataset or a build artefact would make every snapshot slow and the shadow
 * repository huge. A file already in it stays in it whatever it grows to.
 */
const LARGE_FILE_BYTES = 5 * 1024 * 1024;

/** Most of a diff returned at once; past it the diff is cut and says so. */
const DIFF_LIMIT_BYTES = 1_000_000;

/** Kept out of every snapshot on top of the project's own .gitignore files: folders tools rebuild, and logs. */
const DEFAULT_EXCLUDES = [
  "node_modules/",
  ".next/",
  "dist/",
  "build/",
  "target/",
  ".venv/",
  "venv/",
  "__pycache__/",
  ".turbo/",
  ".cache/",
  "coverage/",
  "*.log",
];

/** The index `differing` snapshots current files into, beside the shadow repository's own. */
const SCRATCH_INDEX = "compare-index";

/** How many files are measured at once when looking for large ones. */
const STAT_BATCH = 256;

/** The user's system and global git config never apply: no hooks, filters, signing or editor of theirs. */
const ISOLATED: Readonly<Record<string, string>> = { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: devNull };

/** What a snapshot records about itself, in its commit message. */
interface SnapshotNote {
  /** When it was taken. */
  readonly at: string;
  /** Files over the size limit it left out. */
  readonly skipped: ReadonlyArray<string>;
}

export interface Snapshot extends SnapshotNote {
  readonly commit: string;
}

/**
 * A git repository of the plugin's own whose work tree is a workspace root.
 * It snapshots the root's files without touching the project's own .git:
 * its index, objects and refs all live in `dir`, so the project's index,
 * branches and stash never change. Projects that aren't git repositories work
 * the same way.
 */
export class ShadowRepo {
  private constructor(
    private readonly dir: string,
    private readonly root: string,
  ) {}

  /** Opens the shadow repository in `dir` for `root`, creating it the first time. `hooks` is an empty folder. */
  static async open(dir: string, root: string, hooks: string): Promise<ShadowRepo> {
    const repo = new ShadowRepo(dir, root);
    await git(["init", "--quiet", "--bare", "--template=", dir], { env: ISOLATED });
    const settings: ReadonlyArray<readonly [string, string]> = [
      // Made bare so init sets up no work tree of its own; every command names the root as its work tree.
      ["core.bare", "false"],
      ["core.autocrlf", "false"],
      ["core.hooksPath", hooks],
      ["core.quotePath", "false"],
      ["commit.gpgsign", "false"],
      ["user.name", "Mitt checkpoints"],
      ["user.email", "checkpoints@mitt.invalid"],
    ];
    for (const [key, value] of settings) await repo.git(["config", key, value]);
    // Only this plugin uses the repository, one task at a time, so a lock or a
    // scratch index found now was left by a daemon that stopped mid-task, and a
    // lock would block every snapshot after it.
    const leftovers = ["index.lock", SCRATCH_INDEX, `${SCRATCH_INDEX}.lock`];
    await Promise.all(leftovers.map((name) => rm(join(dir, name), { force: true })));
    await mkdir(join(dir, "info"), { recursive: true });
    await writeFile(join(dir, "info", "exclude"), `${DEFAULT_EXCLUDES.join("\n")}\n`);
    return repo;
  }

  /**
   * Records the root's files as a commit. `leaveOut` names files to keep out
   * besides the usual ones, so a turn's end leaves out what its start had to.
   */
  async snapshot(leaveOut: ReadonlyArray<string> = []): Promise<Snapshot> {
    const { repositories, large } = await this.untrackedToSkip();
    const excluded = [...new Set([...repositories, ...large, ...leaveOut])];
    const pathspecs = excluded.length > 0 ? ["--pathspec-from-file=-", "--pathspec-file-nul"] : [];
    await this.git(["add", "--all", ...pathspecs], { input: excluded.map(excludePath).join("\0") });
    const tree = (await this.git(["write-tree"])).trim();
    const note: SnapshotNote = { at: new Date().toISOString(), skipped: large };
    const commit = (await this.git(["commit-tree", tree], { input: JSON.stringify(note) })).trim();
    return { commit, ...note };
  }

  /** The snapshot a ref points at, or undefined when there's no such ref. */
  async read(ref: string): Promise<Snapshot | undefined> {
    const found = await this.attempt(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
    if (found.exitCode !== 0) return undefined;
    const commit = found.stdout.trim();
    const body = await this.git(["cat-file", "commit", commit]);
    const note = JSON.parse(body.slice(body.indexOf("\n\n") + 2)) as SnapshotNote;
    return { commit, ...note };
  }

  async setRef(ref: string, commit: string): Promise<void> {
    await this.git(["update-ref", ref, commit]);
  }

  async deleteRef(ref: string): Promise<void> {
    await this.git(["update-ref", "-d", ref]);
  }

  /** The refs under a prefix, such as `refs/mitt/turns/`. */
  async refs(prefix: string): Promise<string[]> {
    return (await this.git(["for-each-ref", "--format=%(refname)", prefix])).split("\n").filter(Boolean);
  }

  /**
   * Lets git pack the repository and drop snapshots no ref holds any more,
   * when there are enough loose objects to be worth it. Unreachable objects
   * go after git's own grace period, so this never races a snapshot being taken.
   */
  async collectGarbage(): Promise<void> {
    await this.git(["gc", "--auto", "--quiet"]);
  }

  /** The files that differ between two snapshots, with their line counts. */
  async changes(before: string, after: string): Promise<FileChange[]> {
    const compare = ["diff-tree", "-r", "-z", "--no-renames"];
    const [statuses, counts] = await Promise.all([
      this.git([...compare, "--name-status", before, after]),
      this.git([...compare, "--numstat", before, after]),
    ]);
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

  /** The unified diff between two snapshots, of every file or of one, cut near 1 MB. */
  async diff(before: string, after: string, path: string | undefined, signal?: AbortSignal): Promise<{ diff: string; truncated: boolean }> {
    const args = ["diff-tree", "-r", "-p", "--no-renames", "--no-color", before, after, ...(path === undefined ? [] : ["--", literalPath(path)])];
    const result = await this.attempt(args, { maxBytes: DIFF_LIMIT_BYTES, signal });
    if (result.exitCode !== 0 && !result.truncated) throw new GitError(args, result);
    if (!result.truncated) return { diff: result.stdout, truncated: false };
    const whole = result.stdout.slice(0, result.stdout.lastIndexOf("\n") + 1);
    return { diff: `${whole}… The diff is cut here, at about 1 MB. Ask for one path to see the rest of it.\n`, truncated: true };
  }

  /**
   * Which of `files` no longer hold what `commit` has for them. The current
   * files are snapshotted over `commit` in a scratch index, so they compare
   * exactly as snapshots do: symlinks, modes and the project's attributes included.
   */
  async differing(commit: string, files: ReadonlyArray<FileChange>): Promise<string[]> {
    // A file the turn deleted that is still gone can't differ, and git refuses a path that matches nothing.
    const present = await Promise.all(files.map(async (file) => file.change !== "deleted" || (await this.exists(file.path))));
    const paths = files.filter((_, index) => present[index]).map((file) => file.path);
    if (paths.length === 0) return [];
    const index = join(this.dir, SCRATCH_INDEX);
    const env = { GIT_INDEX_FILE: index };
    try {
      await this.git(["read-tree", commit], { env });
      // Forced, so a file the turn deleted that is back, but now ignored, still counts.
      await this.git(["add", "--all", "--force", "--pathspec-from-file=-", "--pathspec-file-nul"], { env, input: paths.map(literalPath).join("\0") });
      const current = (await this.git(["write-tree"], { env })).trim();
      return nulFields(await this.git(["diff-tree", "-r", "-z", "--no-renames", "--name-only", commit, current]));
    } finally {
      await rm(index, { force: true });
    }
  }

  /** Puts `files` back as `commit` has them: deletes those it lacks, writes the others from it. */
  async restore(commit: string, files: ReadonlyArray<FileChange>): Promise<void> {
    // Deletions first, so a file can take back the place of a folder the turn made, and the other way round.
    for (const file of files) if (file.change === "added") await this.deleteFile(file.path);
    const written = files.filter((file) => file.change !== "added").map((file) => literalPath(file.path));
    if (written.length === 0) return;
    await this.git(["checkout", commit, "--pathspec-from-file=-", "--pathspec-file-nul"], { input: written.join("\0") });
  }

  /** Untracked paths a snapshot must not take: other repositories inside the root, and large files. */
  private async untrackedToSkip(): Promise<{ repositories: string[]; large: string[] }> {
    const untracked = nulFields(await this.git(["ls-files", "-z", "--others", "--exclude-standard"]));
    // Git lists a repository inside the work tree as its folder, with a trailing slash.
    const repositories = untracked.filter((path) => path.endsWith("/"));
    const large = await this.largeFiles(untracked.filter((path) => !path.endsWith("/")));
    return { repositories, large };
  }

  private async largeFiles(paths: ReadonlyArray<string>): Promise<string[]> {
    const large: string[] = [];
    for (let start = 0; start < paths.length; start += STAT_BATCH) {
      const batch = paths.slice(start, start + STAT_BATCH);
      const sizes = await Promise.all(batch.map((path) => lstat(join(this.root, path)).then((stats) => (stats.isFile() ? stats.size : 0), () => 0)));
      batch.forEach((path, index) => {
        if (sizes[index]! > LARGE_FILE_BYTES) large.push(path);
      });
    }
    return large;
  }

  /** Deletes a file the turn added, and the folders that leaves empty. A folder in its place is left alone. */
  private async deleteFile(path: string): Promise<void> {
    const file = join(this.root, path);
    const stats = await lstat(file).catch(() => undefined);
    if (!stats || stats.isDirectory()) return;
    await rm(file);
    for (let folder = dirname(file); isInside(this.root, folder); folder = dirname(folder)) {
      if ((await readdir(folder)).length > 0) return;
      await rmdir(folder);
    }
  }

  private exists(path: string): Promise<boolean> {
    return lstat(join(this.root, path)).then(() => true, () => false);
  }

  private git(args: ReadonlyArray<string>, options: GitOptions = {}): Promise<string> {
    return git(this.args(args), this.options(options));
  }

  private attempt(args: ReadonlyArray<string>, options: GitOptions = {}): Promise<GitResult> {
    return runGit(this.args(args), this.options(options));
  }

  private args(args: ReadonlyArray<string>): string[] {
    return [`--git-dir=${this.dir}`, `--work-tree=${this.root}`, ...args];
  }

  private options(options: GitOptions): GitOptions {
    return { ...options, cwd: this.root, env: { ...ISOLATED, ...options.env } };
  }
}

/** Git's status letter as a change; "T", a file that became a symlink or the other way round, is a modification. */
function changeKind(status: string): FileChangeKind {
  if (status === "A") return "added";
  if (status === "D") return "deleted";
  return "modified";
}

/** A pathspec matching exactly this path: no wildcards, whatever characters it holds. */
function literalPath(path: string): string {
  return `:(literal)${path}`;
}

function excludePath(path: string): string {
  return `:(exclude,literal)${path}`;
}

/** Whether `path` is strictly inside `root`. */
function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel !== "" && !rel.startsWith(`..${sep}`) && rel !== "..";
}
