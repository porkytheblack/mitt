import { mkdir, realpath, rm } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { InvalidRequestError } from "../../errors.js";
import { folderName, freeBranch, ProjectRepo, READ_ONLY, runGit } from "../../git/index.js";
import { pathKey } from "../../names.js";
import type { Kept, PluginContext, ProvisionedWorkspace, ProvisionRequest, ThreadBranch, Workspace } from "../../plugin.js";
import { byThread, Records } from "../../records.js";

/** What the plugin remembers about a worktree it made: enough to give it back and to clean it up. */
export interface WorktreeRecord {
  readonly threadId: string;
  readonly projectRoot: string;
  /** The worktree's folder. */
  readonly path: string;
  /** Where the thread works: `path`, or the project's own folder inside it when the project is part of a larger repository. */
  readonly root: string;
  readonly branch: string;
  /** The commit the branch started from. */
  readonly base: string;
  /** The branch the project had checked out then (`refs/heads/main`), unless its HEAD was detached. */
  readonly baseBranch?: string;
  readonly createdAt: string;
}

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

    const branch = await freeBranch(repo, request.title, threadId);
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

  /** The folder of the worktree with this root. */
  async keeps(root: string): Promise<Kept[]> {
    const record = await this.recordAt(root);
    return record ? [{ path: record.path }] : [];
  }

  /** Removes the worktree of a thread that is gone. Workspaces this plugin didn't make are left alone. */
  async release(workspace: Workspace): Promise<void> {
    const record = await this.recordAt(workspace.root);
    if (record) await this.discard(record);
  }

  /** The commits of the thread whose worktree has this root. A branch that is gone has none. */
  async branchOf(root: string): Promise<ThreadBranch | undefined> {
    const record = await this.recordAt(root);
    const commit = record && (await this.repo(record.projectRoot).commitOf(`refs/heads/${record.branch}`));
    if (!commit) return undefined;
    const { branch, base, baseBranch, path } = record;
    return { branch, commit, base, ...(baseBranch ? { baseBranch } : {}), uncommitted: await hasChanges(path) };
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

  /** Removes the worktree and its record, and its branch unless that holds work (see `ProjectRepo.settleBranch`). */
  private async discard(record: WorktreeRecord): Promise<Removal> {
    const repo = this.repo(record.projectRoot);
    let branchKept = false;
    if (await repo.exists()) {
      const { live, missing } = await repo.worktrees();
      if (live.has(record.path) || missing.has(record.path)) await repo.removeWorktree(record.path);
      const kept = await repo.settleBranch(record);
      if (kept) this.context.log(`Kept branch ${record.branch}: ${kept}.`);
      branchKept = kept !== undefined;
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

  /** The record of the worktree whose folder, or thread root, is `root`. */
  private async recordAt(root: string): Promise<WorktreeRecord | undefined> {
    const target = resolve(root);
    if (!isInside(this.home, target)) return undefined;
    const [key, threadId] = relative(this.home, target).split(sep);
    if (!key || !threadId) return undefined;
    const record = await new Records<WorktreeRecord>(join(this.home, key), byThread).read(threadId);
    return record && (record.root === target || record.path === target) ? record : undefined;
  }

  /** One project's, beside the worktrees' folders. */
  private records(projectRoot: string): Records<WorktreeRecord> {
    return new Records<WorktreeRecord>(join(this.home, pathKey(projectRoot)), byThread);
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

/** Whether a worktree has changes that aren't committed, new files among them. One whose folder is gone has none. */
async function hasChanges(path: string): Promise<boolean> {
  const { stdout } = await runGit([...READ_ONLY, "-C", path, "status", "--porcelain", "--untracked-files=normal"], { maxBytes: 1 });
  return stdout !== "";
}
