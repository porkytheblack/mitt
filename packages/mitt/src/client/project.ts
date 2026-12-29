import { settingsOf, type DaemonClient, type Opening, type ProjectInstance, type Settings, type Thread, type TrustState } from "mitt-daemon/client";
import type { CheckpointSummary, TurnRecord, UndoResult } from "mitt-daemon/plugins/checkpoints";
import type { MachineInfo } from "mitt-daemon/plugins/machines";
import type { ProviderModels, ModelInfo } from "../models/catalogue.js";
import type { SessionUsage } from "../models/cost.js";
import type { Decision, Thinking } from "../project/config.js";
import type { CatalogueSummary } from "../project/plugins.js";
import { findProjectRoot } from "../project/root.js";
import { ARCHIVED_SETTING, isArchived, type McpToolName, type Workplace } from "../protocol.js";
import type { KitList, KitSummary, ProjectSummary, ServerView, Setup } from "../setup/types.js";

/** What a session runs on and what it has spent, as the daemon's Mitt app tells it. */
export interface SessionInfo {
  readonly model?: string;
  /** Why no model can be called, if none can. */
  readonly modelProblem?: string;
  /** Whether the session has a model of its own, rather than the config's. */
  readonly chosen?: boolean;
  readonly thinking?: Thinking;
  readonly levels?: ReadonlyArray<Thinking>;
  readonly contextWindow?: number;
  readonly compactAt?: number;
  /** How full the context was at the latest request. */
  readonly contextTokens?: number;
  readonly info?: ModelInfo;
  readonly usage: SessionUsage;
  /** The kit it began with and what `/name` runs in it, when the project's is another by now. */
  readonly kit?: KitSummary;
  readonly commands?: CatalogueSummary["commands"];
}

export interface NewSession {
  readonly title?: string;
  /** Where it works. Default: in the project's own folder. */
  readonly workspace?: Workplace;
}

/** A unified diff, or as much of it as comes at once. */
export interface Diff {
  readonly diff: string;
  readonly truncated: boolean;
}

/**
 * One project, as a client of the daemon sees it: its sessions (threads),
 * what waits for the person to allow, and each turn's changes. Every client
 * (the terminal, the web page, the tests) works through this.
 */
export class Project {
  private constructor(
    readonly daemon: DaemonClient,
    private current: ProjectInstance,
  ) {}

  /** Keeps settings on a session (`null` removes one), such as its model or thinking level. */
  configureSession(session: Thread, settings: Readonly<Record<string, unknown>>): Promise<Thread> {
    return this.daemon.configureThread(this.id, session.id, settings);
  }

  /** Takes a session out of the lists, until a message goes into it. What it left running is stopped. */
  async archive(session: Thread): Promise<void> {
    await this.configureSession(session, { [ARCHIVED_SETTING]: true });
    await this.daemon.call("commands.stop", { threadId: session.id });
  }

  /** What a session runs on and has spent. */
  sessionInfo(session: Thread): Promise<SessionInfo> {
    return this.daemon.callApp<SessionInfo>("session.info", { projectId: this.id, threadId: session.id });
  }

  /** The models of the providers your config can call. */
  models(refresh = false): Promise<Array<ProviderModels & { models: Array<ModelInfo & { levels: Thinking[] }> }>> {
    return this.daemon.callApp("models.list", { refresh });
  }

  /** The project `dir` is in, opened in this computer's daemon (made the first time). */
  static async open(daemon: DaemonClient, dir: string): Promise<Project> {
    return Project.at(daemon, await findProjectRoot(dir));
  }

  /** The project with this folder on the daemon's computer: an absolute path, or one from the home there (`~/work/lamp`). */
  static async at(daemon: DaemonClient, root: string, opening?: Opening): Promise<Project> {
    return new Project(daemon, await daemon.open(root, opening));
  }

  /** Every project the daemon knows, as it last read them. */
  static async all(daemon: DaemonClient): Promise<Project[]> {
    return (await daemon.instances()).map((instance) => new Project(daemon, instance));
  }

  get id(): string {
    return this.current.id;
  }

  get root(): string {
    return this.current.root;
  }

  get name(): string {
    return this.current.name;
  }

  /** What its new sessions begin with: their model, their kit and its commands, as the daemon last read them. */
  get summary(): Partial<ProjectSummary> {
    return (this.current.agent.context.summary as ProjectSummary | undefined) ?? {};
  }

  /** What the person chose for the project from any client, as last read. */
  get settings(): Settings {
    return settingsOf(this.current.agent.context);
  }

  /** What extends Mitt here, the person's own and the project's: skills, commands, agents, plugins, hooks and MCP servers. */
  setup(): Promise<Setup> {
    return this.daemon.callApp<Setup>("setup.get", { projectId: this.id });
  }

  /** The kits there are, and the one its new sessions begin with. */
  kits(): Promise<KitList> {
    return this.daemon.callApp<KitList>("kits.list", { projectId: this.id });
  }

  /** Chooses the kit its new sessions begin with; `null` goes back to what the project's mitt.json or your config says. */
  useKit(kit: string | null): Promise<KitList> {
    return this.daemon.callApp<KitList>("kits.use", { projectId: this.id, kit });
  }

  /** Decides what an MCP server's tool does in this project from its next call on; `null` leaves it to the default. */
  permitTool({ server, tool }: McpToolName, decision: Decision | null): Promise<ServerView> {
    return this.daemon.callApp<ServerView>("mcp.permit", { projectId: this.id, server, tool, decision });
  }

  /** Has the daemon read the project again, and the config with it: either may have changed on disk. */
  async refresh(): Promise<this> {
    this.current = await this.daemon.open(this.root);
    return this;
  }

  /** Its sessions, newest first; the archived ones only if they are asked for. */
  async sessions({ archived = false }: { readonly archived?: boolean } = {}): Promise<Thread[]> {
    const sessions = await this.daemon.threads(this.id);
    return archived ? sessions : sessions.filter((session) => !isArchived(session));
  }

  /** A session by its id or the end of it, as people type them. */
  async session(id: string): Promise<Thread | undefined> {
    return (await this.sessions({ archived: true })).find((thread) => thread.id === id || thread.id.endsWith(id));
  }

  newSession(session: NewSession = {}): Promise<Thread> {
    return this.daemon.createThread(this.id, session);
  }

  /** What in the project runs programs or widens permissions, and whether the person allowed it. */
  trust(): Promise<TrustState[]> {
    return this.daemon.trust(this.id);
  }

  async allow(keys: ReadonlyArray<string>): Promise<TrustState[]> {
    const state = await this.daemon.allow(this.id, keys);
    await this.refresh();
    return state;
  }

  /** The session's turns that changed files, newest first. */
  turns(session: Thread): Promise<TurnRecord[]> {
    return this.daemon.call<TurnRecord[]>("checkpoints.list", { root: session.workspace.root, threadId: session.id });
  }

  diff(session: Thread, runId: string, path?: string): Promise<Diff> {
    return this.daemon.call("checkpoints.diff", { root: session.workspace.root, runId, ...(path ? { path } : {}) });
  }

  /** What a session with a sandbox has changed since it started, committed or not. */
  sandboxDiff(session: Thread): Promise<Diff> {
    return this.daemon.call("machines.diff", { threadId: session.id });
  }

  /** The sandboxes of its sessions, the one used last first. */
  sandboxes(): Promise<MachineInfo[]> {
    return this.daemon.call("machines.list", { projectRoot: this.root });
  }

  /** Puts the files a turn changed back as they were before it; refuses if they changed since, unless `force`. */
  undo(session: Thread, runId: string, force = false): Promise<UndoResult> {
    return this.daemon.call<UndoResult>("checkpoints.undo", { root: session.workspace.root, runId, force });
  }
}

export type { CheckpointSummary, Thread, TrustState, TurnRecord, UndoResult };
