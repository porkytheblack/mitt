import { createHash } from "node:crypto";
import { basename } from "node:path";
import type { AgentInstance, Conversation, FoundryRuntime } from "glove-foundry";
import type { ProjectInstance, DaemonApp } from "./app.js";
import { InvalidRequestError, NotFoundError } from "./errors.js";
import { InTurn } from "./in-turn.js";
import type { PluginHost } from "./plugin-host.js";
import type { TrustItem, Workspace } from "./plugin.js";
import { REMOVED_NAME, isRemoved, removedContext } from "./removed.js";
import { newFolder, rootOf, type Opening } from "./roots.js";
import { mergeSettings, settingsOf, type Settings } from "./settings.js";
import type { Thread } from "./threads.js";

/** A trust item and whether the person has allowed it in this instance. */
export interface TrustState extends TrustItem {
  readonly allowed: boolean;
}

/** The workspace a thread was given, kept on its conversation's context. */
export interface ThreadWorkspace {
  readonly kind: string;
  readonly root: string;
  /** The plugin that made it; absent for the project's own folder. */
  readonly plugin?: string;
  /** Its root is on another computer than the daemon's: a run reaches it with `DaemonClient.computer`. */
  readonly elsewhere?: true;
  readonly detail?: Readonly<Record<string, unknown>>;
}

/** A stable instance id for a project root, the same across daemon restarts. */
export function instanceIdFor(root: string): string {
  return `project-${createHash("sha256").update(root).digest("hex").slice(0, 16)}`;
}

const stringList = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);

/** The keys the person allowed, on the instance's context. Runs read the same list. */
export function trustedKeys(agent: AgentInstance): ReadonlySet<string> {
  return new Set(stringList(agent.context.trusted));
}

/** The event that what waits to be allowed in a project isn't what it was: more is wanted of it, or some was allowed. */
export const trustChanged = (instanceId: string, threadId?: string) => ({
  type: "trust.changed",
  category: "extension" as const,
  data: { agentId: instanceId, ...(threadId ? { conversationId: threadId } : {}) },
});

/**
 * Projects: one instance of the app's agent for each, made the first time a
 * client opens the project. Also where trust lives, because the person allows
 * things per project.
 */
export class Instances {
  /** Changes to each instance's context, one after another. */
  private readonly changes = new InTurn();
  /** Counts the summaries asked for, so an older one never replaces a newer one. */
  private asked = 0;
  private readonly summarised = new Map<string, number>();

  constructor(
    private readonly runtime: FoundryRuntime,
    private readonly app: DaemonApp,
    private readonly plugins: PluginHost,
    /** Where folders are made for work that is given none. */
    private readonly newFolders: () => Promise<string>,
  ) {}

  async list(): Promise<ProjectInstance[]> {
    const agents = await this.runtime.listAgentInstances(this.app.route);
    return agents.flatMap((agent) => {
      const instance = toInstance(agent);
      return instance ? [instance] : [];
    });
  }

  async get(id: string): Promise<ProjectInstance> {
    const found = (await this.list()).find((instance) => instance.id === id);
    if (!found) throw new NotFoundError(`No project ${id}.`);
    return found;
  }

  /** The project's instance, made now if it has none. */
  async open(given: string, opening: Opening = {}): Promise<ProjectInstance> {
    const found = async (root: string) => (await this.list()).find((instance) => instance.id === instanceIdFor(root));
    const root = await rootOf(given, opening, async (folder) => (await found(folder)) !== undefined);
    const instance = (await found(root)) ?? toInstance(await this.create(instanceIdFor(root), root))!;
    return this.refreshSummary(instance);
  }

  /** A project in a folder made for it, called after what the work is about. */
  async openNew(about: string): Promise<ProjectInstance> {
    const root = await newFolder(await this.newFolders(), about);
    return this.refreshSummary(toInstance(await this.create(instanceIdFor(root), root, { made: true }))!);
  }

  /** Rewrites the instance's `summary` when what the app says about it has changed. */
  async refreshSummary(instance: ProjectInstance): Promise<ProjectInstance> {
    if (!this.app.describe) return instance;
    const asked = ++this.asked;
    const summary = await this.app.describe(instance);
    return this.change(instance.id, (current) => {
      // One asked for since is already there, and saw what changed in between.
      if (asked < (this.summarised.get(instance.id) ?? 0)) return undefined;
      this.summarised.set(instance.id, asked);
      return JSON.stringify(summary) === JSON.stringify(current.agent.context.summary) ? undefined : { summary };
    });
  }

  /** Every project's summary, after a change that reaches them all. One that can't be described keeps the summary it has. */
  async refreshSummaries(): Promise<void> {
    await Promise.all((await this.list()).map((instance) => this.refreshSummary(instance).catch(() => undefined)));
  }

  /** The project's own workspace. */
  projectWorkspace(instance: ProjectInstance): Workspace {
    return { instanceId: instance.id, projectRoot: instance.root, root: instance.root };
  }

  /** Where a thread of the project works, as plugins know it. */
  threadWorkspace(instance: ProjectInstance, { id, workspace }: Pick<Thread, "id" | "workspace">): Workspace {
    return { ...this.projectWorkspace(instance), root: workspace.root, ...(workspace.elsewhere ? { elsewhere: true } : {}), threadId: id };
  }

  /** Everything in the project that waits on the person, from the app and the plugins: as its own folder has it, or a thread's workspace. */
  async trust(instance: ProjectInstance, workspace = this.projectWorkspace(instance)): Promise<TrustState[]> {
    const [own, plugins] = await Promise.all([this.app.trustItems?.(instance) ?? [], this.plugins.trustItems(workspace)]);
    const allowed = trustedKeys(instance.agent);
    return [...own, ...plugins].map((item) => ({ ...item, allowed: allowed.has(item.key) }));
  }

  /**
   * Allows these keys from now on. Only keys the project offers right now can
   * be allowed, so a client can't allow something nobody has looked at.
   */
  async allow(instance: ProjectInstance, keys: ReadonlyArray<string>, workspace?: Workspace): Promise<TrustState[]> {
    const offered = new Set((await this.trust(instance, workspace)).map((item) => item.key));
    const unknown = keys.filter((key) => !offered.has(key));
    if (unknown.length) throw new InvalidRequestError(`Nothing in this project has the key ${unknown.join(", ")}; read the trust list again.`);
    const updated = await this.change(instance.id, (current) => ({ trusted: [...new Set([...trustedKeys(current.agent), ...keys])] }));
    this.runtime.observability.append(trustChanged(instance.id));
    return this.trust(await this.resummarised(updated), workspace);
  }

  /** Merges a client's settings into the project's (`agent.context.settings`). */
  async configure(instance: ProjectInstance, changes: unknown): Promise<ProjectInstance> {
    return this.reconfigure(instance, () => changes);
  }

  /** Merges in what `changes` makes of the project's current settings. */
  async reconfigure(instance: ProjectInstance, changes: (current: Settings) => unknown): Promise<ProjectInstance> {
    return this.resummarised(
      await this.change(instance.id, (current) => {
        const settings = settingsOf(current.agent.context);
        return { settings: mergeSettings(settings, changes(settings)) };
      }),
    );
  }

  /** Forgets a project, and what was allowed and set there: opened again, it is a new one. */
  async remove(id: string): Promise<void> {
    await this.changes.run(id, async () => {
      await this.get(id);
      await this.runtime.configureAgent(id, { name: REMOVED_NAME, context: removedContext() });
      this.summarised.delete(id);
    });
  }

  async isTrusted(instanceId: string, key: string): Promise<boolean> {
    const instance = (await this.list()).find((item) => item.id === instanceId);
    return instance ? trustedKeys(instance.agent).has(key) : false;
  }

  /**
   * Changes an instance's context, one change after another: each starts from
   * what the last one left, so two clients' changes never undo each other.
   */
  private change(id: string, next: (current: ProjectInstance) => Readonly<Record<string, unknown>> | undefined): Promise<ProjectInstance> {
    return this.changes.run(id, async () => {
      const current = await this.get(id);
      const changed = next(current);
      if (!changed) return current;
      return toInstance(await this.runtime.configureAgent(id, { context: { ...current.agent.context, ...changed } }))!;
    });
  }

  /** What the app says of a project may follow from its settings and what it trusts. The change stands when it can't say. */
  private async resummarised(instance: ProjectInstance): Promise<ProjectInstance> {
    return this.refreshSummary(instance).catch(() => instance);
  }

  private async create(id: string, root: string, more: { readonly made?: true } = {}): Promise<AgentInstance> {
    const made = (await this.app.createInstance?.(root)) ?? {};
    const about = { name: made.name ?? basename(root), context: { ...made.context, ...more, root } };
    // One that was deleted has the place still.
    const before = (await this.runtime.listAgentInstances(this.app.route)).some((agent) => agent.id === id);
    return before ? this.runtime.configureAgent(id, about) : this.runtime.createAgent(this.app.route, { id, workspaceId: "local", ...about });
  }
}

export function toInstance(agent: AgentInstance): ProjectInstance | undefined {
  const root = agent.context.root;
  if (typeof root !== "string" || isRemoved(agent.context)) return undefined;
  return { id: agent.id, root, name: agent.name ?? basename(root), ...(agent.context.made === true ? { made: true as const } : {}), agent };
}

export function threadWorkspaceOf(thread: Conversation): ThreadWorkspace | undefined {
  const value = thread.context.workspace as Partial<ThreadWorkspace> | undefined;
  return value && typeof value.root === "string" && typeof value.kind === "string" ? (value as ThreadWorkspace) : undefined;
}
