import { lstat, mkdir, readdir, rm, rmdir, writeFile } from "node:fs/promises";
import { devNull } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { thisComputer, type Output } from "../../computer/index.js";
import { Comparison, git, literalPath, nulFields, runGit, treeOfFiles, type FileChange, type GitOptions } from "../../git/index.js";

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
    const { tree, large } = await treeOfFiles({ computer: thisComputer, top: this.root, git: (args, options) => this.git(args, options) }, leaveOut);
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
   * go after git's own grace period, so this never races a snapshot being
   * taken. With `now` they go at once, for whoever knows that none is.
   */
  async collectGarbage({ now = false } = {}): Promise<void> {
    await this.git(["gc", now ? "--prune=now" : "--auto", "--quiet"]);
  }

  /** What changed from one snapshot to another. */
  compare(before: string, after: string): Comparison {
    return new Comparison((args, options) => this.attempt(args, options), before, after);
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

  private attempt(args: ReadonlyArray<string>, options: GitOptions = {}): Promise<Output> {
    return runGit(this.args(args), this.options(options));
  }

  private args(args: ReadonlyArray<string>): string[] {
    return [`--git-dir=${this.dir}`, `--work-tree=${this.root}`, ...args];
  }

  private options(options: GitOptions): GitOptions {
    return { ...options, cwd: this.root, env: { ...ISOLATED, ...options.env } };
  }
}

/** Whether `path` is strictly inside `root`. */
function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel !== "" && !rel.startsWith(`..${sep}`) && rel !== "..";
}
