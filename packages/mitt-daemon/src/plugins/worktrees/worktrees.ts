import { mkdir, realpath, rm } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { PluginContext, ProvisionedWorkspace, ProvisionRequest, Workspace } from "../../plugin.js";
import { pathKey } from "../../git.js";
import { branchCandidates, folderName } from "./naming.js";
import { WorktreeRecords, type WorktreeRecord } from "./records.js";
import { ProjectRepo } from "./repo.js";
import { InvalidRequestError } from "../../errors.js";

/** A worktree as `worktrees.list` shows it. */
export interface WorktreeSummary {
  readonly root: string;
  readonly branch: string;
  readonly threadId: string;
}

export type Removal =
  | { readonly removed: false }
  /** `branchKept`: the branch stayed, since it has commits its base doesn't. */
  | { readonly removed: true; readonly branch: string; readonly branchKept: boolean };

/** Shown with every new worktree, since the person may expect their work in progress there. */
const NOTE = "Starts from the last commit: uncommitted changes in the project aren't in it.";

/**
 * Git worktrees for threads, so two threads can change one project at once.
 * Each lives in `<home>/<key of project root>/<threadId>`, on its own branch
 * from the project's HEAD, with its record beside it in `<threadId>.json`.
 */
export class Worktrees {
  private constructor(
    private readonly context: PluginContext,
    /** The real path of the plugin's home: git reports worktree folders with symlinks resolved. */
    private readonly home: string,
    /** An empty folder, used as the hooks path. */
    private readonly hooks: string,
  ) {}

  static async open(context: PluginContext): Promise<Worktrees> {
    await mkdir(context.home, { recursive: true });
    const home = await realpath(context.home);
    const hooks = join(home, "no-hooks");
    await mkdir(hooks, { recursive: true });
    return new Worktrees(context, home, hooks);
  }

  /** Makes the thread's worktree, or gives back the one it already has. Only makes kind "worktree". */
  async provision(request: ProvisionRequest): Promise<ProvisionedWorkspace | undefined> {
    if (request.kind !== "worktree") return undefined;
    const threadId = folderName(request.threadId);
    const projectRoot = resolve(request.project.projectRoot);
    const repo = this.repo(projectRoot);
    // First, as it also checks that the project is a git repository with a commit.
    const head = await repo.head();
    const records = this.records(projectRoot);
    const existing = await records.read(threadId);
    const { live, missing } = await repo.worktrees();
    if (existing && live.has(existing.path)) return provisioned(existing);
    const path = join(records.dir, threadId);
    // Clears what an attempt that didn't finish left: a worktree without a record, or a folder git doesn't know.
    if (live.has(path) || missing.has(path)) await repo.removeWorktree(path);
    await rm(path, { recursive: true, force: true });

    const branch = await this.freeBranch(repo, request.title, threadId);
    await repo.addWorktree(path, branch, head.base);
    const root = join(path, head.prefix);
    // The project's folder may hold nothing committed yet, so the worktree may lack it.
    await mkdir(root, { recursive: true });
    const record: WorktreeRecord = {
      threadId,
      projectRoot,
      path,
      root,
      branch,
      base: head.base,
      ...(head.baseBranch ? { baseBranch: head.baseBranch } : {}),
      createdAt: new Date().toISOString(),
    };
    await records.write(record);
    this.context.emit({
      type: "worktrees.created",
      data: { threadId, projectRoot, root, branch, base: head.base },
      conversationId: threadId,
    });
    return provisioned(record);
  }

  /** Removes the worktree of a thread that is gone. Workspaces this plugin didn't make are left alone. */
  async release(workspace: Workspace): Promise<void> {
    const record = await this.recordAt(workspace.root);
    if (record) await this.discard(record);
  }

  /** The worktrees this plugin made for a project that git still has. */
  async list(projectRoot: string): Promise<WorktreeSummary[]> {
    const records = await this.records(projectRoot).all();
    if (records.length === 0) return [];
    const repo = this.repo(projectRoot);
    const live = (await repo.exists()) ? (await repo.worktrees()).live : new Set<string>();
    return records.filter((record) => live.has(record.path)).map(({ root, branch, threadId }) => ({ root, branch, threadId }));
  }

  /** Removes a worktree by its root, as `release` would. One that is already gone removes nothing. */
  async remove(root: string): Promise<Removal> {
    if (!isInside(this.home, resolve(root))) throw new InvalidRequestError(`${root} isn't a worktree the worktrees plugin made.`);
    const record = await this.recordAt(root);
    return record ? this.discard(record) : { removed: false };
  }

  /**
   * Removes the worktree and its record. Its branch goes only when every
   * commit on it is in the branch it came from; otherwise the branch holds the
   * thread's work, so it stays.
   */
  private async discard(record: WorktreeRecord): Promise<Removal> {
    const repo = this.repo(record.projectRoot);
    let branchKept = false;
    if (await repo.exists()) {
      const { live, missing } = await repo.worktrees();
      if (live.has(record.path) || missing.has(record.path)) await repo.removeWorktree(record.path);
      branchKept = await this.settleBranch(repo, record);
      await repo.prune();
    }
    await rm(record.path, { recursive: true, force: true });
    await this.records(record.projectRoot).remove(record.threadId);
    this.context.emit({
      type: "worktrees.removed",
      data: { threadId: record.threadId, projectRoot: record.projectRoot, root: record.root, branch: record.branch, branchKept },
      conversationId: record.threadId,
    });
    return { removed: true, branch: record.branch, branchKept };
  }

  /** Deletes the thread's branch if it is merged into its base, and says whether it was kept. */
  private async settleBranch(repo: ProjectRepo, record: WorktreeRecord): Promise<boolean> {
    if (!(await repo.resolves(`refs/heads/${record.branch}`))) return false;
    const target = record.baseBranch ?? record.base;
    const base = record.baseBranch ? record.baseBranch.replace(/^refs\/heads\//, "") : `the commit it started from (${record.base.slice(0, 7)})`;
    if (!(await repo.resolves(target))) {
      this.context.log(`Kept branch ${record.branch}: ${base} no longer exists to compare it with.`);
      return true;
    }
    if (!(await repo.isMerged(record.branch, target))) {
      this.context.log(`Kept branch ${record.branch}: it has commits that aren't in ${base}.`);
      return true;
    }
    await repo.deleteBranch(record.branch);
    return false;
  }

  private async freeBranch(repo: ProjectRepo, title: string | undefined, threadId: string): Promise<string> {
    const candidates = branchCandidates(title, threadId);
    for (const branch of candidates) {
      if (!(await repo.resolves(`refs/heads/${branch}`))) return branch;
    }
    throw new Error(`Every branch name for this thread is taken already: ${candidates.join(", ")}.`);
  }

  /** The record of the worktree whose folder, or thread root, is `root`. */
  private async recordAt(root: string): Promise<WorktreeRecord | undefined> {
    const target = resolve(root);
    if (!isInside(this.home, target)) return undefined;
    const [key, threadId] = relative(this.home, target).split(sep);
    if (!key || !threadId) return undefined;
    const record = await new WorktreeRecords(join(this.home, key)).read(threadId);
    return record && (record.root === target || record.path === target) ? record : undefined;
  }

  private records(projectRoot: string): WorktreeRecords {
    return new WorktreeRecords(join(this.home, pathKey(projectRoot)));
  }

  private repo(projectRoot: string): ProjectRepo {
    return new ProjectRepo(projectRoot, this.hooks);
  }
}

function provisioned(record: WorktreeRecord): ProvisionedWorkspace {
  return { root: record.root, detail: { branch: record.branch, base: record.base, note: NOTE } };
}

/** Whether `path` is strictly inside `folder`. */
function isInside(folder: string, path: string): boolean {
  const rel = relative(folder, path);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}
