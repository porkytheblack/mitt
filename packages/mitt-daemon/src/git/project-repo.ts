import { thisComputer } from "../computer/index.js";
import { InvalidRequestError } from "../errors.js";
import { Comparison } from "./compare.js";
import { gitIn, nulFields, runGit, type GitOptions, type Repository } from "./run.js";

/** What a thread with code of its own starts from. */
export interface ProjectHead {
  /** The commit HEAD points at. */
  readonly base: string;
  /** HEAD's branch, as a full ref (`refs/heads/main`), unless HEAD is detached. */
  readonly baseBranch?: string;
  /** Where the project root sits in its repository: "" at the top, else like `packages/app`. */
  readonly prefix: string;
}

/**
 * The project's own git repository, as plugins use it that give a thread code
 * of its own. Commands run with the person's git config, as their own would,
 * but with hooks off: a hook is the project's code, and the daemon runs that
 * only once allowed.
 */
export class ProjectRepo implements Repository {
  readonly computer = thisComputer;
  readonly settings: ReadonlyArray<string>;

  /** `hooks` is an empty folder, used as the hooks path. */
  constructor(readonly root: string, hooks: string) {
    this.settings = ["-c", `core.hooksPath=${hooks}`];
  }

  /** Whether the project is still a git repository. */
  async exists(): Promise<boolean> {
    return (await runGit(["-C", this.root, "rev-parse", "--git-dir"])).exitCode === 0;
  }

  async head(): Promise<ProjectHead> {
    const prefix = await runGit(["-C", this.root, "rev-parse", "--show-prefix"]);
    if (prefix.exitCode !== 0) throw new InvalidRequestError(`${this.root} isn't a git repository, so a session can only work in the folder itself.`);
    const base = await runGit(["-C", this.root, "rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
    if (base.exitCode !== 0) throw new InvalidRequestError(`${this.root} has no commits yet, and a session with its own copy starts from the last one.`);
    const branch = await runGit(["-C", this.root, "symbolic-ref", "--quiet", "HEAD"]);
    return {
      base: base.stdout.trim(),
      ...(branch.exitCode === 0 ? { baseBranch: branch.stdout.trim() } : {}),
      prefix: prefix.stdout.trim().replace(/\/$/, ""),
    };
  }

  /** The folders of the repository's worktrees, split by whether the folder is still there, and the branches (full refs) they have checked out. */
  async worktrees(): Promise<{ live: Set<string>; missing: Set<string>; branches: Set<string> }> {
    const live = new Set<string>();
    const missing = new Set<string>();
    const branches = new Set<string>();
    // Each worktree is a run of "key value" fields, ended by an empty one.
    let path: string | undefined;
    let prunable = false;
    for (const field of [...nulFields(await this.git(["worktree", "list", "--porcelain", "-z"])), ""]) {
      if (field.startsWith("worktree ")) path = field.slice("worktree ".length);
      else if (field.startsWith("branch ")) branches.add(field.slice("branch ".length));
      else if (field === "prunable" || field.startsWith("prunable ")) prunable = true;
      else if (field === "" && path !== undefined) {
        (prunable ? missing : live).add(path);
        path = undefined;
        prunable = false;
      }
    }
    return { live, missing, branches };
  }

  async addWorktree(path: string, branch: string, base: string): Promise<void> {
    await this.git(["worktree", "add", "--quiet", "-b", branch, path, base]);
  }

  /** Removes a worktree, discarding changes in it. Its folder may already be gone. */
  async removeWorktree(path: string): Promise<void> {
    await this.git(["worktree", "remove", "--force", path]);
  }

  async prune(): Promise<void> {
    await this.git(["worktree", "prune"]);
  }

  /** Whether a revision (a branch's full ref, or a commit) resolves to a commit. */
  async resolves(revision: string): Promise<boolean> {
    return (await this.commitOf(revision)) !== undefined;
  }

  /** The commit a revision stands for, if there is one. */
  async commitOf(revision: string): Promise<string | undefined> {
    const found = await runGit(["-C", this.root, "rev-parse", "--verify", "--quiet", `${revision}^{commit}`]);
    return found.exitCode === 0 ? found.stdout.trim() : undefined;
  }

  /** Whether every commit of `revision` is in `target`. */
  async contains(target: string, revision: string): Promise<boolean> {
    const result = await runGit(["-C", this.root, "merge-base", "--is-ancestor", revision, target]);
    if (result.exitCode === 0) return true;
    if (result.exitCode === 1) return false;
    throw new Error(`Couldn't compare ${revision} with ${target}: ${result.stderr.trim()}`);
  }

  async deleteBranch(branch: string): Promise<void> {
    await this.git(["branch", "--quiet", "-D", branch]);
  }

  /**
   * Deletes the branch of a thread that is gone when every commit on it is in
   * the branch it came from. Otherwise it holds the thread's work, so it stays,
   * and why is returned.
   */
  async settleBranch({ branch, base, baseBranch }: { readonly branch: string; readonly base: string; readonly baseBranch?: string }): Promise<string | undefined> {
    const ref = `refs/heads/${branch}`;
    if (!(await this.resolves(ref))) return undefined;
    const target = baseBranch ?? base;
    const from = baseBranch ? baseBranch.replace(/^refs\/heads\//, "") : `the commit it started from (${base.slice(0, 7)})`;
    if (!(await this.resolves(target))) return `${from} no longer exists to compare it with`;
    if (!(await this.contains(target, ref))) return `it has commits that aren't in ${from}`;
    await this.deleteBranch(branch);
    return undefined;
  }

  /** A value of the project's git config, or of the person's when it has none. */
  async config(name: string): Promise<string | undefined> {
    const found = await runGit(["-C", this.root, "config", "--get", name]);
    return found.exitCode === 0 ? found.stdout.replace(/\n$/, "") : undefined;
  }

  /** What changed from one commit to another. */
  compare(before: string, after: string): Comparison {
    return new Comparison((args, options) => runGit(["-C", this.root, ...this.settings, ...args], options), before, after);
  }

  /** Any other git command, in the project's folder. */
  git(args: ReadonlyArray<string>, options?: Pick<GitOptions, "input" | "signal">): Promise<string> {
    return gitIn(this, args, options);
  }
}
