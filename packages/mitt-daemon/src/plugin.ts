import type { Readable } from "node:stream";
import type { Computer, Process } from "./computer/index.js";
import type { Migration } from "./migrations/store.js";

/**
 * What a daemon plugin is. The daemon hosts one agent app; plugins give that
 * app's projects what an agent alone can't keep: language servers that stay
 * warm, worktrees for threads, snapshots of each turn, MCP connections that
 * outlive a run. The agent never imports a plugin. It reports what happens (a
 * turn starts, files change, a turn ends) and calls plugin methods by name;
 * the daemon fans those out here.
 */

/** Where a thread works: its project's root, or a workspace a plugin provisioned for it. */
export interface Workspace {
  /** The project's instance: the app's agent for that one project. */
  readonly instanceId: string;
  /** The project the instance belongs to. */
  readonly projectRoot: string;
  /** Where the thread's files are: `projectRoot`, a worktree of it, or a folder on another computer. */
  readonly root: string;
  /** That it is on another computer, where `PluginContext.computerOf` leads. To this one its files are not there. */
  readonly elsewhere?: true;
  /** The thread (Foundry conversation), when the workspace is a thread's. */
  readonly threadId?: string;
}

/**
 * Something in a project the person must allow before it runs, because it is
 * the project's code or widens what runs without asking: a language server
 * that loads the project's plugins, an MCP server from `.mcp.json`, a hook.
 */
export interface TrustItem {
  /**
   * Stable while what would run stays the same, e.g. `lsp:` and a hash of the
   * command and root. When the definition changes so does the key, and the
   * item waits for the person again.
   */
  readonly key: string;
  /** A short kind clients group by: `lsp`, `mcp`, `hooks`, `settings`. */
  readonly kind: string;
  /** What it is, in a few words: "typescript-language-server". */
  readonly title: string;
  /** What would run or change: a command line, a URL, the permissions it adds. */
  readonly detail: string;
  /** Where it is defined: ".mcp.json", "mitt.json", "installed on this computer". */
  readonly source: string;
  /** Only threads that work on this computer have it. For one that works elsewhere there is nothing to allow. */
  readonly onlyHere?: true;
  /**
   * It starts a program the person installed or set up themselves, so whoever
   * may answer for them may allow it too. What the project defines, or an
   * agent could have written there, is only the person's to allow.
   */
  readonly delegable?: true;
}

/** One turn: a run of the app's agent in a thread. */
export interface Turn {
  readonly runId: string;
  readonly workspace: Workspace;
  /** The thread the run belongs to. */
  readonly threadId: string;
}

export type TurnStatus = "completed" | "failed" | "cancelled" | "suspended";

export interface TurnEnd extends Turn {
  readonly status: TurnStatus;
}

/** Files a turn changed, as the agent reports them right after it changes them. */
export interface FilesChanged extends Turn {
  /** Absolute paths. */
  readonly files: ReadonlyArray<string>;
  readonly signal: AbortSignal;
}

/** A request for a thread's workspace: one of its own, such as `{ kind: "worktree" }`, or the project's. */
export interface ProvisionRequest {
  /** The project's own workspace the new one comes from. */
  readonly project: Workspace;
  readonly threadId: string;
  readonly kind: string;
  readonly title?: string;
}

export interface ProvisionedWorkspace {
  /** Unlike any other workspace's, also when it is on another computer. */
  readonly root: string;
  /** What clients show about it, e.g. `{ branch: "mitt/fix-login" }`. */
  readonly detail?: Readonly<Record<string, unknown>>;
}

/** The commits of a thread that has the code to itself. The project's repository has them. */
export interface ThreadBranch {
  /** `mitt/fix-login-3f9a`. The project may not have a branch of that name yet, or not with every commit. */
  readonly branch: string;
  /** The thread's last commit. */
  readonly commit: string;
  /** The commit it started from. */
  readonly base: string;
  /** The branch that was on, as a full ref, unless it was on none. */
  readonly baseBranch?: string;
  /** Whether it has work that it hasn't committed, which none of its commits have. */
  readonly uncommitted: boolean;
}

/** What a plugin method is called with besides its params. */
export interface CallContext {
  /** Aborts when the caller goes away. */
  readonly signal: AbortSignal;
}

export interface DaemonEvent {
  /** Namespaced by plugin: `checkpoints.saved`, `lsp.started`. */
  readonly type: string;
  readonly data: unknown;
  readonly runId?: string;
  readonly agentId?: string;
  readonly conversationId?: string;
}

/** What the daemon gives a plugin when it starts. */
export interface PluginContext {
  /** A directory only this plugin writes to. */
  readonly home: string;
  log(message: string): void;
  /**
   * Whether this trust key is allowed in the project. With `wantedBy` it is
   * for something that thread has a use for now: when it isn't allowed,
   * whoever drives the thread is told, and clients see `trust.changed`.
   */
  isTrusted(instanceId: string, key: string, wantedBy?: string): Promise<boolean>;
  /** The computer a workspace's root is on: this one, but for what a plugin with `hands` provisioned. */
  computerOf(root: string): Promise<Computer>;
  /** The folders of the projects there are. */
  projects(): Promise<ReadonlyArray<string>>;
  /** Where a thread works, and what it is called. */
  thread(threadId: string): Promise<{ readonly workspace: Workspace; readonly title?: string }>;
  /** The commits of the thread a workspace is of; undefined when it works in the project's own folder. */
  branchOf(workspace: Workspace): Promise<ThreadBranch | undefined>;
  /** Puts an event on the daemon's event stream, where clients see it. */
  emit(event: DaemonEvent): void;
}

/** A method clients and runs call as `<plugin>.<method>` with JSON params; it returns JSON. */
export type PluginMethod = (params: unknown, call: CallContext) => Promise<unknown>;

/** The query a file is asked for, or sent, with: `?threadId=…&id=…`. */
export type FileQuery = Readonly<Record<string, string>>;

/** A file on this machine that a plugin hands to a client. */
export interface ServedFile {
  /** Where it is: an absolute path. */
  readonly path: string;
  /** What to call it when it is saved: the part after the last `/`. */
  readonly name: string;
  readonly mediaType: string;
  /** What the query names will never be anything else (an exact version, say): a client may keep it. */
  readonly lasting?: boolean;
}

export type FileMethod = (query: FileQuery, call: CallContext) => Promise<ServedFile>;
export type UploadMethod = (query: FileQuery, body: Readable, call: CallContext) => Promise<unknown>;

/** A file or folder on this computer that is there for a thread, or for a project, alone. */
export interface Kept {
  /** Absolute. */
  readonly path: string;
  /** What of it is nowhere else and somebody may miss, such as "changes that aren't committed". */
  readonly unsaved?: string;
}

export interface DaemonPlugin {
  /** Lowercase, unique: the prefix of its methods and events. */
  readonly name: string;
  start?(context: PluginContext): Promise<void> | void;
  /** Stops everything the plugin started: processes, connections, timers. */
  stop?(): Promise<void> | void;
  /** Callable over HTTP as POST /daemon/call/<plugin>.<method>. Validate params: they come from outside. */
  readonly methods?: Readonly<Record<string, PluginMethod>>;
  /** Files clients read: GET (or HEAD) /daemon/files/<plugin>.<name>?<query> streams the one it names. */
  readonly files?: Readonly<Record<string, FileMethod>>;
  /** Files clients send: PUT /daemon/files/<plugin>.<name>?<query>, the file as the body. What it returns is the answer's `result`. */
  readonly uploads?: Readonly<Record<string, UploadMethod>>;
  /**
   * What whoever drives a thread should know of it from this plugin, as fields
   * of its state: what it handed over, say. Asked each time the state is.
   */
  threadState?(threadId: string): Promise<Readonly<Record<string, unknown>>>;
  /**
   * For the plugin that keeps what threads are to hand over. Reads the list
   * someone gives with a message, throws InvalidRequestError for one it won't
   * take, and returns how to ask a thread for it.
   */
  expecting?(expects: unknown): (threadId: string) => Promise<void>;
  /** What in this workspace waits for the person before the plugin runs it. */
  trustItems?(workspace: Workspace): Promise<ReadonlyArray<TrustItem>>;
  /** Changes to the plugin's files as their formats change, run once each before the plugin starts. Their directory is the plugin's own folder. */
  readonly migrations?: ReadonlyArray<Migration>;
  /**
   * A thread is about to be made, wherever it is to work. Awaited, so it
   * starts from what this leaves in the project. What it returns is what the
   * person is told of that start, as `detail.note` of the thread's workspace,
   * in place of what the workspace's maker would say.
   */
  beforeThread?(request: ProvisionRequest): Promise<string | void>;
  /** Makes a thread's workspace of `request.kind`, or returns undefined when this plugin doesn't make that kind. */
  provision?(request: ProvisionRequest): Promise<ProvisionedWorkspace | undefined>;
  /**
   * What the plugin keeps on this computer for the workspace's thread alone;
   * without a `threadId`, for the project itself. Clients see how large it is,
   * and the daemon deletes it with the thread or the project, after `release`.
   */
  keeps?(workspace: Workspace): Promise<ReadonlyArray<Kept>>;
  /** The workspace's thread is gone, whoever made the workspace; without a `threadId`, the project is. */
  release?(workspace: Workspace): Promise<void>;
  /** The commits of the thread that this plugin made the workspace for, when that has the code to itself. */
  branchOf?(workspace: Workspace): Promise<ThreadBranch | undefined>;
  /**
   * For a plugin whose workspaces are on other computers: starts the hands
   * there (`handsCommand` of `mitt-daemon/computer`) for the workspace with
   * this root, waking its computer first when it sleeps. Undefined for a root
   * that isn't this plugin's. Each call is a line of its own, and may take
   * long: `signal` aborts when nobody waits for it any more.
   */
  hands?(root: string, call: CallContext): Promise<Process | undefined>;
  /**
   * A turn is about to change files. Awaited before the agent starts work.
   * A suspended run that resumes starts the same turn again: be idempotent per runId.
   */
  onTurnStart?(turn: Turn): Promise<void>;
  /**
   * A turn ended. Returns what clients should know about it, e.g. how many
   * files it changed. Also called when a run dies without saying so.
   */
  onTurnEnd?(turn: TurnEnd): Promise<Readonly<Record<string, unknown>> | void>;
  /** Files changed. Returns notes for the model, such as type errors in them; empty when there's nothing to say. */
  onFilesChanged?(change: FilesChanged): Promise<ReadonlyArray<string>>;
}
