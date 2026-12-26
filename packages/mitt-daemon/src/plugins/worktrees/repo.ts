import { git, nulFields, runGit } from "../../git.js";

/** What a new worktree starts from. */
export interface ProjectHead {
  /** The commit HEAD points at. */
  readonly base: string;
  /** HEAD's branch, as a full ref (`refs/heads/main`), unless HEAD is detached. */
  readonly baseBranch?: string;
  /** Where the project root sits in its repository: "" at the top, else like `packages/app`. */
  readonly prefix: string;
}

/**
 * The project's own git repository, as the worktrees plugin uses it. Commands
 * run with the person's git config, as their own would, but with hooks off:
 * a hook is the project's code, and the daemon runs that only once allowed.
 */
export class ProjectRepo {
  constructor(
    private readonly root: string,
    /** An empty folder, used as the hooks path. */
    private readonly hooks: string,
  ) {}

  /** Whether the project is still a git repository. */
  async exists(): Promise<boolean> {
    return (await runGit(["-C", this.root, "rev-parse", "--git-dir"])).exitCode === 0;
  }

  async head(): Promise<ProjectHead> {
    const prefix = await runGit(["-C", this.root, "rev-parse", "--show-prefix"]);
    if (prefix.exitCode !== 0) throw new Error(`${this.root} isn't a git repository, and a worktree needs one.`);
    const base = await runGit(["-C", this.root, "rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
    if (base.exitCode !== 0) throw new Error(`${this.root} has no commits yet, and a worktree starts from the last one.`);
    const branch = await runGit(["-C", this.root, "symbolic-ref", "--quiet", "HEAD"]);
    return {
      base: base.stdout.trim(),
      ...(branch.exitCode === 0 ? { baseBranch: branch.stdout.trim() } : {}),
      prefix: prefix.stdout.trim().replace(/\/$/, ""),
    };
  }

  /** The folders of the repository's worktrees, split by whether the folder is still there. */
  async worktrees(): Promise<{ live: Set<string>; missing: Set<string> }> {
    const live = new Set<string>();
    const missing = new Set<string>();
    // Each worktree is a run of "key value" fields, ended by an empty one.
    let path: string | undefined;
    let prunable = false;
    for (const field of [...nulFields(await this.git(["worktree", "list", "--porcelain", "-z"])), ""]) {
      if (field.startsWith("worktree ")) path = field.slice("worktree ".length);
      else if (field === "prunable" || field.startsWith("prunable ")) prunable = true;
      else if (field === "" && path !== undefined) {
        (prunable ? missing : live).add(path);
        path = undefined;
        prunable = false;
      }
    }
    return { live, missing };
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
    return (await runGit(["-C", this.root, "rev-parse", "--verify", "--quiet", `${revision}^{commit}`])).exitCode === 0;
  }

  /** Whether every commit on `branch` is in `target`. */
  async isMerged(branch: string, target: string): Promise<boolean> {
    const result = await runGit(["-C", this.root, "merge-base", "--is-ancestor", `refs/heads/${branch}`, target]);
    if (result.exitCode === 0) return true;
    if (result.exitCode === 1) return false;
    throw new Error(`Couldn't compare ${branch} with ${target}: ${result.stderr.trim()}`);
  }

  async deleteBranch(branch: string): Promise<void> {
    await this.git(["branch", "--quiet", "-D", branch]);
  }

  private git(args: ReadonlyArray<string>): Promise<string> {
    return git(["-C", this.root, "-c", `core.hooksPath=${this.hooks}`, ...args]);
  }
}
