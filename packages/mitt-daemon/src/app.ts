import type { Readable } from "node:stream";
import type { AgentInstance, FoundryApproval, FoundryEvent } from "glove-foundry";
import type { AppLine, EndedLine } from "./app-line.js";
import type { ApprovalNote } from "./driving/index.js";
import type { Migration } from "./migrations/store.js";
import type { DaemonEvent, FileQuery, ServedFile, TrustItem } from "./plugin.js";
import type { Settings } from "./settings.js";
import type { AgentNews, StandingAgent, StandingChange, StandingState } from "./standing-agents.js";
import type { Thread } from "./threads.js";

/**
 * The agent app a daemon hosts: a Foundry project with one definition of which
 * every project gets an instance, and any whose agents stand by themselves. The daemon runs its Foundry runtime
 * and knows nothing else about it; what the app needs from the daemon it reads
 * from the instance and thread it runs in, and from the daemon's HTTP API.
 */
export interface DaemonApp {
  /** Shown in logs and on /daemon/info. */
  readonly name: string;
  /** The Foundry project: where `agents/`, `foundry.application.ts` and `foundry.config.ts` are. */
  readonly foundry: {
    readonly rootDir: string;
    readonly agentsDir?: string;
    readonly applicationFile?: string;
    readonly configFile?: string;
  };
  /** The definition each project gets an instance of, such as "coder". */
  readonly route: string;
  /** Agents that belong to no project, such as one that is there for the person and gives projects their work. */
  readonly standing?: ReadonlyArray<StandingAgent>;
  /**
   * Runs once before the runtime starts, with the daemon's data directory:
   * the place to tell the app's run processes where the data is.
   */
  prepare?(dataDir: string): void | Promise<void>;
  /**
   * Changes to the app's data as its formats change, run once each in order
   * as the daemon starts, after `prepare` (see migrations/store.ts). Their
   * directory is the daemon's data directory.
   */
  readonly migrations?: ReadonlyArray<Migration>;
  /** Name and starting context for a project's new instance. */
  createInstance?(root: string): Promise<NewInstance> | NewInstance;
  /**
   * What clients show about an instance, such as the commands its plugins add.
   * Kept on the instance's context as `summary`: refreshed when a client opens
   * the instance, when its settings or what it trusts change, and after each turn.
   */
  describe?(instance: ProjectInstance): Promise<Readonly<Record<string, unknown>>>;
  /** What in the project the app itself waits on the person for: its MCP servers, hooks, settings that widen permissions. */
  trustItems?(instance: ProjectInstance): Promise<ReadonlyArray<TrustItem>>;
  /** What the app keeps on this computer for a thread, such as its transcript: absolute paths, which the daemon deletes with the thread. */
  keeps?(threadId: string): ReadonlyArray<string>;
  /**
   * How a message sent to a turn under way reaches its agent: as an event from
   * this source, with what the app needs to know of it. `context` is what the
   * message came with, for the app's runs.
   */
  joining?(message: { readonly settings: Settings; readonly context?: Readonly<Record<string, unknown>> }): JoiningEvent;
  /** What to tell whoever may answer a call that waits: why it asks, and whether only the person may allow it. */
  aboutApproval?(approval: FoundryApproval, where: ApprovalPlace): Promise<ApprovalNote>;
  /** What there is to know of a turn besides what its agent said, such as that a message was refused, from what the turn reported. */
  aboutTurn?(events: ReadonlyArray<FoundryEvent>): ReadonlyArray<string>;
  /**
   * The app's own API, for its clients: `POST /daemon/app/:method` with
   * `{ params }` answers `{ result }`. A method throws InvalidRequestError for
   * params it won't take (HTTP 400) and NotFoundError for what isn't there (404).
   */
  readonly methods?: Readonly<Record<string, AppMethod>>;
  /**
   * Where something of the app's listens for clients that keep a connection
   * open: one that asks to upgrade `GET /daemon/app/line<path>` is joined to
   * it, or told why there is nothing to join any more. Throws NotFoundError
   * for a path that leads nowhere.
   */
  line?(path: string): Promise<AppLine | EndedLine>;
}

export interface JoiningEvent {
  readonly source: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

/** Where a call waits. */
export interface ApprovalPlace {
  readonly instance: ProjectInstance;
  readonly thread: Thread;
  /** What its run has reported so far, oldest first. */
  readonly events: ReadonlyArray<FoundryEvent>;
}

/** One of the app's methods. */
export type AppMethod = (params: unknown, call: AppCall) => Promise<unknown>;

/** What an app method can reach of the daemon. */
export interface AppCall {
  /** Aborted when the client goes away. */
  readonly signal: AbortSignal;
  /** A project the daemon hosts, by its instance id. */
  instance(id: string): Promise<ProjectInstance>;
  /** Every project the daemon hosts. */
  instances(): Promise<ReadonlyArray<ProjectInstance>>;
  /** A thread of that project: its conversation id and the settings clients keep on it. */
  thread(instanceId: string, threadId: string): Promise<{ readonly id: string; readonly settings: Settings }>;
  /** A project's threads, newest first. */
  threads(instanceId: string): Promise<ReadonlyArray<Thread>>;
  /** A thread by its id alone, and the project it is in. */
  find(threadId: string): Promise<{ readonly instance: ProjectInstance; readonly thread: Thread }>;
  /**
   * Changes a project's settings. `changes` is given the current ones and
   * returns what to merge in (`null` removes a key). Changes to one project
   * happen one after another, so a change to part of a value never undoes
   * another client's.
   */
  configure(instanceId: string, changes: (current: Settings) => Settings): Promise<ProjectInstance>;
  /** Asks the app to describe a project again, or every project when none is named: something its summary shows has changed. */
  refreshSummary(instanceId?: string): Promise<void>;
  /** Tells a thread's agent something: it joins the turn under way, or starts one. */
  tell(instanceId: string, threadId: string, news: AgentNews): Promise<void>;
  /** The app's standing agents, each by its id. */
  readonly standing: {
    get(id: string): Promise<StandingState>;
    /** Changes an agent's name and settings, given what it is now. Changes to one agent happen one after another. */
    configure(id: string, change: (current: StandingState) => StandingChange): Promise<StandingState>;
    /** Has it go to one of its threads, or to a new one. */
    open(id: string, threadId?: string): Promise<StandingState>;
    /** Tells an agent something, in the thread it is at unless another is named: it joins the turn under way, or starts one. */
    tell(id: string, news: AgentNews, threadId?: string): Promise<void>;
    /** Makes a new thread for it, without going there, and answers with its id. */
    begin(id: string): Promise<string>;
  };
  /** Tells every client that something happened. */
  emit(event: DaemonEvent): void;
  /** Calls a method of one of the daemon's plugins, such as `mcp.check`. */
  plugin<T = unknown>(method: string, params: unknown): Promise<T>;
  /** The file one of the plugins serves for a query, such as `outputs.file`. */
  file(method: string, query: FileQuery): Promise<ServedFile>;
  /** Hands a plugin a file, such as `uploads.put`. */
  upload<T = unknown>(method: string, query: FileQuery, body: Readable): Promise<T>;
}

/** A project as the daemon hosts it: the app's agent instance for that root. */
export interface ProjectInstance {
  readonly id: string;
  readonly root: string;
  readonly name: string;
  /** The daemon made its folder, for work that was given none. */
  readonly made?: true;
  readonly agent: AgentInstance;
}

/** What an app adds to a project's instance when it is first opened. */
export interface NewInstance {
  readonly name?: string;
  readonly context?: Readonly<Record<string, unknown>>;
}
