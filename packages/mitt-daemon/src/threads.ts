import { randomUUID } from "node:crypto";
import type { Conversation, FoundryRuntime } from "glove-foundry";
import type { ProjectInstance } from "./app.js";
import { NotFoundError } from "./errors.js";
import { InTurn } from "./in-turn.js";
import { threadWorkspaceOf, type Instances, type ThreadWorkspace } from "./instances.js";
import type { PluginHost } from "./plugin-host.js";
import type { ProvisionRequest } from "./plugin.js";
import { REMOVED_NAME, isRemoved, removedContext } from "./removed.js";
import { mergeSettings, settingsOf, type Settings } from "./settings.js";
import type { AgentNews } from "./standing-agents.js";

/** A thread as clients see it: a conversation in a project, and where it works. */
export interface Thread {
  readonly id: string;
  readonly instanceId: string;
  readonly title?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly workspace: ThreadWorkspace;
  /** What clients set on the thread for the app to read, such as its mode. */
  readonly settings: Settings;
}

/** A thread among every project's: where it belongs, and whether a run of it is under way. */
export interface ThreadSummary extends Thread {
  readonly instance: Pick<ProjectInstance, "id" | "name" | "root" | "made">;
  /** A run of the thread is queued, working, or waiting on the person. */
  readonly running: boolean;
}

export interface NewThread {
  readonly title?: string;
  /** "project" (the default) works in the project itself; other kinds come from plugins, such as "worktree". */
  readonly workspace?: string;
  /** What the app reads from its first message on, such as its mode. */
  readonly settings?: Settings;
}

/** The workspace kind every thread can have without a plugin. */
export const PROJECT_WORKSPACE = "project";

/**
 * Provisions threads. A thread is a Foundry conversation; one that asks for
 * its own workspace gets it from a plugin before the conversation exists, so
 * a thread never points at a workspace that failed to appear.
 */
export class Threads {
  private readonly changes = new InTurn();
  /** Which instance each thread that was looked for is of. That never changes. */
  private readonly owners = new Map<string, string>();

  constructor(
    private readonly runtime: FoundryRuntime,
    private readonly instances: Instances,
    private readonly plugins: PluginHost,
    /** The app's agent definition, whose runs are the threads' turns. */
    private readonly route: string,
  ) {}

  /** Newest first. */
  async list(instance: ProjectInstance): Promise<Thread[]> {
    return (await this.conversations(instance))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((conversation) => this.toThread(instance, conversation));
  }

  /** Every project's threads, newest first: what a client lists as recent sessions. */
  async recent(limit: number): Promise<ThreadSummary[]> {
    const [instances, runs] = await Promise.all([this.instances.list(), this.runtime.listRuns(this.route)]);
    const working = new Set(runs.filter((run) => run.status === "pending" || run.status === "running").map((run) => run.conversationId));
    const threads = await Promise.all(
      instances.map(async (instance) =>
        (await this.list(instance)).map((thread) => ({
          ...thread,
          instance: { id: instance.id, name: instance.name, root: instance.root, ...(instance.made ? { made: instance.made } : {}) },
          running: working.has(thread.id),
        })),
      ),
    );
    return threads
      .flat()
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, limit);
  }

  async get(instance: ProjectInstance, threadId: string): Promise<Conversation> {
    const found = (await this.conversations(instance)).find((conversation) => conversation.id === threadId);
    if (!found) throw new NotFoundError(`No thread ${threadId} in ${instance.name}.`);
    return found;
  }

  /** A thread by its id alone, whichever project it is in. */
  async find(threadId: string): Promise<{ readonly instance: ProjectInstance; readonly thread: Thread }> {
    const instances = await this.instances.list();
    const owner = instances.find(({ id }) => id === this.owners.get(threadId));
    for (const instance of owner ? [owner] : instances) {
      const found = (await this.conversations(instance)).find((conversation) => conversation.id === threadId);
      if (!found) continue;
      this.owners.set(threadId, instance.id);
      return { instance, thread: this.toThread(instance, found) };
    }
    throw new NotFoundError(`No thread ${threadId}.`);
  }

  async create(instance: ProjectInstance, request: NewThread = {}): Promise<Thread> {
    const settings = request.settings && mergeSettings({}, request.settings);
    const kind = request.workspace ?? PROJECT_WORKSPACE;
    const id = randomUUID();
    const project = this.instances.projectWorkspace(instance);
    const asked: ProvisionRequest = { project, threadId: id, kind, ...(request.title ? { title: request.title } : {}) };
    const note = await this.plugins.beforeThread(asked);
    const given: Omit<ThreadWorkspace, "kind"> = kind === PROJECT_WORKSPACE ? { root: instance.root } : await this.plugins.provision(asked);
    const workspace: ThreadWorkspace = { kind, ...given, ...(note ? { detail: { ...given.detail, note } } : {}) };
    try {
      const conversation = await this.runtime.createConversation(instance.id, {
        id,
        ...(request.title ? { title: request.title } : {}),
        context: { workspace, ...(settings ? { settings } : {}) },
      });
      return this.toThread(instance, conversation);
    } catch (error) {
      if (workspace.plugin) await this.plugins.release({ ...project, root: workspace.root, threadId: id });
      throw error;
    }
  }

  async thread(instance: ProjectInstance, threadId: string): Promise<Thread> {
    return this.toThread(instance, await this.get(instance, threadId));
  }

  /** Merges a client's settings into the thread's (`context.settings`), one client's after another's. */
  async configure(instance: ProjectInstance, threadId: string, changes: unknown): Promise<Thread> {
    return this.changes.run(threadId, async () => {
      const conversation = await this.get(instance, threadId);
      const settings = mergeSettings(settingsOf(conversation.context), changes);
      return this.toThread(instance, await this.runtime.updateConversation(instance.id, threadId, { context: { ...conversation.context, settings } }));
    });
  }

  /** Tells a thread's agent something. News with an id it has had before is no news. */
  async tell(instance: ProjectInstance, threadId: string, news: AgentNews): Promise<void> {
    await this.get(instance, threadId);
    await this.runtime.emitEvent({ agentId: instance.id, conversationId: threadId }, news, { whenIdle: "wake" });
  }

  /** Forgets a thread. Foundry deletes no conversation, so one without a name or anything in it stays in its data. */
  async remove(instance: ProjectInstance, threadId: string): Promise<void> {
    await this.changes.run(threadId, async () => {
      await this.get(instance, threadId);
      await this.runtime.updateConversation(instance.id, threadId, { title: REMOVED_NAME, context: removedContext() });
      this.owners.delete(threadId);
    });
  }

  private async conversations(instance: ProjectInstance): Promise<Conversation[]> {
    return (await this.runtime.listConversations(instance.id)).filter(({ context }) => !isRemoved(context));
  }

  private toThread(instance: ProjectInstance, conversation: Conversation): Thread {
    return {
      id: conversation.id,
      instanceId: instance.id,
      ...(conversation.title ? { title: conversation.title } : {}),
      createdAt: conversation.createdAt,
      updatedAt: conversation.updatedAt,
      workspace: threadWorkspaceOf(conversation) ?? { kind: PROJECT_WORKSPACE, root: instance.root },
      settings: settingsOf(conversation.context),
    };
  }
}
