import { rm } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, relative, sep } from "node:path";
import type { FoundryRuntime } from "glove-foundry";
import type { DaemonApp, ProjectInstance } from "../app.js";
import type { Driving } from "../driving/index.js";
import { InvalidRequestError } from "../errors.js";
import { forgetRuns, type FileEventLog, type RunHistory } from "../history/index.js";
import { inBatches } from "../in-batches.js";
import type { Instances } from "../instances.js";
import type { PluginHost } from "../plugin-host.js";
import type { Kept, Workspace } from "../plugin.js";
import { daemonPaths } from "../state.js";
import { PROJECT_WORKSPACE, type Thread, type Threads, type ThreadSummary } from "../threads.js";
import { diskOf, sizesOf, type Disk } from "./sizes.js";

/** A thread, and what goes when it is deleted. */
export interface StoredThread extends Omit<ThreadSummary, "instance"> {
  /** What is kept for it alone on this computer, its workspace among it when that was made for it. */
  readonly bytes: number;
  /** What of that is nowhere else, such as "changes that aren't committed". */
  readonly unsaved?: string;
}

/** A project, and what goes when it is deleted. */
export interface StoredProject extends Pick<ProjectInstance, "id" | "name" | "root" | "made"> {
  /** Its folder was made by the daemon, and is deleted with it. A folder of the person's never is. */
  readonly ownsFolder: boolean;
  /** What is kept for it besides its threads, its folder among it when that goes too. */
  readonly bytes: number;
  readonly unsaved?: string;
  /** Newest first. */
  readonly threads: ReadonlyArray<StoredThread>;
}

export interface StorageReport {
  readonly disk: Disk;
  /** All the daemon takes: its home, and the folders it made elsewhere. */
  readonly bytes: number;
  readonly projects: ReadonlyArray<StoredProject>;
}

export interface StorageServices {
  readonly home: string;
  readonly app: DaemonApp;
  readonly runtime: FoundryRuntime;
  readonly instances: Instances;
  readonly threads: Threads;
  readonly plugins: PluginHost;
  readonly driving: Driving;
  readonly runs: RunHistory;
  readonly events: FileEventLog;
}

/** A thread was deleted. Data: `{ agentId, conversationId }`. */
export const THREAD_REMOVED = "thread.removed";
/** A project was deleted, or taken off the list. Data: `{ agentId }`. */
export const PROJECT_REMOVED = "project.removed";

/**
 * What the daemon keeps for its projects and threads, and deleting them for
 * good. A folder goes only when the daemon made it, for a thread or as a
 * project of its own: one the person opened is theirs, and stays as it is.
 */
export class Storage {
  constructor(private readonly services: StorageServices) {}

  async report(signal?: AbortSignal): Promise<StorageReport> {
    const { home, instances, threads } = this.services;
    const [all, summaries] = await Promise.all([instances.list(), threads.recent(Infinity)]);
    const projects = await inBatches(all, 1, { signal }, async (instance) => ({
      instance,
      ...(await this.keptFor(instance)),
      threads: await inBatches(summaries.filter(({ instanceId }) => instanceId === instance.id), LOOKED_AT_ONCE, { signal }, async (thread) => ({ thread, ...(await this.keptFor(instance, thread)) })),
    }));
    const paths = projects.flatMap(({ kept, threads: own }) => [...kept, ...own.flatMap((one) => one.kept)]);
    const [disk, whole, sizes] = await Promise.all([diskOf(home), sizesOf([home], signal), sizesOf(outermost(paths), signal)]);
    const sum = (kept: ReadonlyArray<string>) => kept.reduce((bytes, path) => bytes + (sizes.get(path) ?? 0), 0);
    return {
      disk,
      bytes: (whole.get(home) ?? 0) + sum(outermost(paths).filter((path) => !isIn(home, path))),
      projects: projects.map(({ instance: { id, name, root, made }, kept, unsaved, threads: own }) => ({
        id,
        name,
        root,
        ...(made ? { made } : {}),
        ownsFolder: kept.includes(root),
        bytes: sum(kept),
        ...(unsaved ? { unsaved } : {}),
        threads: own.map(({ thread: { instance: _project, ...thread }, kept: its, unsaved: only }) => (void _project, { ...thread, bytes: sum(its), ...(only ? { unsaved: only } : {}) })),
      })),
    };
  }

  /** Deletes a thread and all that is kept for it. One that is at work has to be stopped first. */
  async removeThread(threadId: string): Promise<void> {
    const { app, threads, plugins, runtime, driving } = this.services;
    const { instance } = await threads.find(threadId);
    await driving.end(threadId, async () => {
      const { thread } = await threads.find(threadId);
      const { workspace, kept } = await this.keptFor(instance, thread);
      await plugins.release(workspace);
      await this.removeAll(kept);
      await threads.remove(instance, threadId);
      this.forget(threadId);
    });
    runtime.observability.append({ type: THREAD_REMOVED, category: "extension", agent: app.route, data: { agentId: instance.id, conversationId: threadId } });
  }

  /** Deletes a project's threads and what is kept for it, with its folder when the daemon made that. Otherwise the folder only leaves the list. */
  async removeProject(id: string): Promise<void> {
    const { app, instances, threads, plugins, runtime } = this.services;
    const instance = await instances.get(id);
    const { workspace, kept } = await this.keptFor(instance);
    const within = kept.includes(instance.root) ? (await instances.list()).find((other) => other.id !== id && isIn(instance.root, other.root)) : undefined;
    if (within) throw new InvalidRequestError(`${within.name} is a project of its own in that folder. Delete it first.`);
    const working = (await threads.recent(Infinity)).find((thread) => thread.instanceId === id && thread.running);
    if (working) throw new InvalidRequestError(`${working.title ? `"${working.title}"` : "A thread"} is at work there. Stop it first.`);
    for (const thread of await threads.list(instance)) await this.removeThread(thread.id);
    await plugins.release(workspace);
    await this.removeAll(kept);
    await instances.remove(id);
    this.forget(id);
    runtime.observability.append({ type: PROJECT_REMOVED, category: "extension", agent: app.route, data: { agentId: id } });
  }

  /** What there is on this computer for a thread alone, or for its project. */
  private async keptFor(instance: ProjectInstance, thread?: Pick<Thread, "id" | "workspace">): Promise<{ readonly workspace: Workspace; readonly kept: ReadonlyArray<string>; readonly unsaved?: string }> {
    const { app, instances, plugins } = this.services;
    const workspace = thread ? instances.threadWorkspace(instance, thread) : instances.projectWorkspace(instance);
    const byPlugins = await plugins.keeps(workspace);
    const own: Kept[] = thread ? (app.keeps?.(thread.id) ?? []).map((path) => ({ path })) : instance.made ? [{ path: instance.root }] : [];
    const kept = [...own, ...byPlugins];
    const branch = thread && thread.workspace.kind !== PROJECT_WORKSPACE ? await plugins.branchOf(workspace).catch(() => undefined) : undefined;
    const unsaved = branch?.uncommitted ? UNCOMMITTED : kept.map((one) => one.unsaved).find(Boolean);
    return { workspace, kept: outermost(kept.map(({ path }) => path)), ...(unsaved ? { unsaved } : {}) };
  }

  private async removeAll(paths: ReadonlyArray<string>): Promise<void> {
    // Whatever a plugin or the app says: never a folder that all the daemon keeps is in, or all of the person's files.
    const wide = paths.find((path) => !isAbsolute(path) || [homedir(), this.services.home].some((home) => isIn(path, home)));
    if (wide !== undefined) throw new Error(`${wide} isn't something to delete.`);
    for (const path of paths) await rm(path, { recursive: true, force: true, maxRetries: 3 });
  }

  /** Takes what a thread or a project did out of the history: its runs, and all that was noted of it. */
  private forget(id: string): void {
    const { runs, events } = this.services;
    const gone = new Set(runs.forget(({ agentId, conversationId }) => agentId === id || conversationId === id));
    forgetRuns(daemonPaths(this.services.home).data, gone);
    events.forget(({ runId, data }) => {
      const about = (data ?? {}) as { readonly id?: unknown; readonly agentId?: unknown; readonly conversationId?: unknown };
      return (runId !== undefined && gone.has(runId)) || [about.id, about.agentId, about.conversationId].includes(id);
    });
  }
}

/** What a thread's branch hasn't got yet, as a client would say it. */
const UNCOMMITTED = "changes that aren't committed";

/** So many threads are looked at together: each look at a worktree is a program of its own. */
const LOOKED_AT_ONCE = 4;

/** Whether a path is a folder's, or in it. */
function isIn(folder: string, path: string): boolean {
  const way = relative(folder, path);
  return way === "" || (way !== ".." && !way.startsWith(`..${sep}`) && !isAbsolute(way));
}

/** These without the ones in another of them, so nothing is counted twice. */
const outermost = (paths: ReadonlyArray<string>): string[] => [...new Set(paths)].filter((path, _, all) => !all.some((other) => other !== path && isIn(other, path)));
