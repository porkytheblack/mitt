// What Mitt's daemon returns, as far as the web front reads it: its own
// routes (/daemon/…), its plugins' methods, and Foundry's API behind it.

import type { RemoteView } from "./drivers";

/** What `/name` runs: a plugin's command, or a skill. */
export interface SlashCommand {
  readonly name: string;
  readonly description: string;
  readonly argumentHint?: string;
  readonly kind: "command" | "skill";
}

/** What Mitt tells clients about a project, kept on its instance's context. */
export interface ProjectSummary {
  /** The `provider/model` its sessions use. */
  readonly model?: string;
  /** Instead of a model, when none can be used: a sentence for the person. */
  readonly modelProblem?: string;
  /** The model's window, when Mitt knows it (built in, or `models` in the config). */
  readonly contextWindow?: number;
  /** Where a session's earlier work is summarised, in tokens. */
  readonly compactAt?: number;
  /** Its plugins' commands (and MCP servers, which the page doesn't list). */
  readonly catalogue?: { readonly commands: ReadonlyArray<SlashCommand> };
}

/** A project, as the daemon hosts it: one instance of the agent for each project root. */
export interface Project {
  readonly id: string;
  readonly root: string;
  readonly name: string;
  /** Mitt made its folder, for a session that was given none. */
  readonly made?: true;
  /** Foundry's agent instance. */
  readonly agent: { readonly context: { readonly summary?: ProjectSummary; readonly settings?: Settings } };
}

/** What the page keeps on a project or a session in the daemon (its `settings`). */
export type Settings = Readonly<Record<string, unknown>>;

/** A session's mode, and the mode a new session in the project starts in. */
export const MODE_SETTING = "mode";
/** Command patterns always allowed in a project: Mitt reads them at each call. */
export const ALLOWED_COMMANDS_SETTING = "allowedCommands";
/** Exact calls (see `allowanceKey`) always allowed in a session, for what no pattern covers. */
export const ALLOWED_CALLS_SETTING = "allowedCalls";

/** A session's model, `provider/model`; without it the session uses the person's default. */
export const MODEL_SETTING = "model";
/** How hard a session's model thinks; without it, the person's default. */
export const THINKING_SETTING = "thinking";

export const THINKING_LEVELS = ["auto", "off", "low", "medium", "high"] as const;
export type Thinking = (typeof THINKING_LEVELS)[number];

export const thinkingOf = (value: unknown): Thinking | undefined =>
  typeof value === "string" && (THINKING_LEVELS as ReadonlyArray<string>).includes(value) ? (value as Thinking) : undefined;
export const modelSettingOf = (settings: Settings | undefined): string | undefined => {
  const model = settings?.[MODEL_SETTING];
  return typeof model === "string" && model.includes("/") ? model : undefined;
};

/** US dollars per million tokens. */
export interface ModelPricing {
  readonly input: number;
  readonly output: number;
  readonly cacheRead?: number;
  readonly cacheWrite?: number;
}

/** A model a provider lists, with what Mitt knows of it. */
export interface ModelInfo {
  /** `provider/model`. */
  readonly id: string;
  readonly provider: string;
  readonly model: string;
  readonly name?: string;
  readonly contextWindow?: number;
  readonly maxOutput?: number;
  readonly pricing?: ModelPricing;
  /** The provider's own price, OpenRouter's list price for the same model, or the person's config. */
  readonly pricingSource?: "provider" | "openrouter" | "config";
  readonly thinking?: boolean;
  readonly images?: boolean;
  /** The thinking levels Mitt can ask of it. */
  readonly levels: ReadonlyArray<Thinking>;
}

export interface ProviderModels {
  readonly provider: string;
  readonly name: string;
  readonly models: ReadonlyArray<ModelInfo>;
  readonly fetchedAt?: string;
  /** Why the list couldn't be read: no key, the provider didn't answer. */
  readonly problem?: string;
}

/** A provider as the config shows it to a client: whether a key is set, never the key. */
export interface ProviderView {
  readonly id: string;
  readonly name: string;
  readonly keyField: "apiKey" | "accessKeyId" | null;
  readonly keySet: boolean;
  readonly baseURL?: string;
  readonly defaultBaseURL?: string;
  readonly region?: string;
  /** Its models make pictures, video or sound and don't chat: none can be the main one. */
  readonly media?: true;
  /** On a plan of the person's, not a key: Claude Code and Codex as they are signed in to them on the daemon's computer, and ChatGPT. `help` says what to do where it isn't ready. */
  readonly signIn?: { readonly state: "ready" | "signed-out" | "outdated" | "missing" | "not-allowed"; readonly help?: string };
  /** Who has signed in with ChatGPT here. */
  readonly accounts?: ReadonlyArray<ChatGptAccount>;
}

/** Somebody who signed in with ChatGPT. */
export interface ChatGptAccount {
  readonly id: string;
  /** Their email address, where OpenAI tells it. */
  readonly name: string;
  /** Its plan is the one that is used. */
  readonly active: boolean;
  /** Signed out or run out otherwise: it can sign in again. */
  readonly signedIn: boolean;
  /** They let Mitt use their plan. */
  readonly usesPlan: boolean;
}

/** One of the models that the person's own agent chooses from when it hands work out. */
export interface TierView {
  readonly name: string;
  readonly model: string;
  readonly thinking?: Thinking;
  /** What work it is for: in the person's words, or as its name usually means. */
  readonly about: string;
  /** Why it can't be used. */
  readonly problem?: string;
}

/** What a model besides the main one can be there for. */
export type AbilityId = "vision" | "images" | "video" | "speech" | "transcription";

export interface AbilityView {
  readonly id: AbilityId;
  readonly name: string;
  readonly what: string;
  /** The providers that can be asked for it. */
  readonly providers: ReadonlyArray<string>;
  /** Unset: nobody does it, unless the main model can. */
  readonly model?: string;
  readonly voice?: string;
  /** Whether the person is asked before each; only of what makes something. */
  readonly ask?: boolean;
  readonly problem?: string;
}

export interface AbilityChoice {
  /** `provider/model`. */
  readonly id: string;
  readonly name?: string;
  readonly about?: string;
  readonly voices?: ReadonlyArray<{ readonly id: string; readonly name: string }>;
}

/** What one provider has for an ability. */
export interface AbilityChoices {
  readonly provider: string;
  readonly name: string;
  readonly models: ReadonlyArray<AbilityChoice>;
  /** Why there is no list. A model can still be named. */
  readonly problem?: string;
}

/** The person's own config (~/.config/mitt/config.json), as clients may see it. */
export interface ConfigView {
  readonly file: string;
  readonly model?: string;
  /** The model new sessions use: the config's, or the first provider with a key. */
  readonly chosen?: string;
  /** Why no model can be chosen. */
  readonly problem?: string;
  readonly thinking: Thinking;
  readonly providers: ReadonlyArray<ProviderView>;
  /** Absent, as the next two are, from an older daemon. */
  readonly tiers?: ReadonlyArray<TierView>;
  /** The names tiers usually have, and what each is for. */
  readonly usualTiers?: Readonly<Record<string, string>>;
  readonly abilities?: ReadonlyArray<AbilityView>;
  /** Absent from an older daemon. */
  readonly language?: LanguageView;
  /** What there is to talk with; absent from an older daemon. */
  readonly voice?: VoiceView;
  readonly auto: AutoView;
  /** Mitt's own browser; absent from an older daemon. */
  readonly browser?: BrowserView;
  /** The machines that sessions can have of their own; absent from an older daemon. */
  readonly sandboxes?: SandboxesView;
  readonly web?: WebView;
  /** How this computer runs Mitt's CLI: `mitt`, or, where that isn't on the PATH, the whole of it. */
  readonly command?: ReadonlyArray<string>;
  /** Other computers Mitt works on; absent from an older daemon. */
  readonly remotes?: ReadonlyArray<RemoteView>;
  /** Where this one listens, for others to reach it. */
  readonly server?: { readonly host?: string; readonly port?: number; readonly tokenSet: boolean };
}

/** What Mitt speaks and writes to the person in. Languages go by their codes: `it`, `pt-BR`. */
export interface LanguageView {
  readonly tag: string;
  readonly name: string;
  /** Others that the daemon's computer is set to, which a call listens for too. */
  readonly others: ReadonlyArray<string>;
  /** The one the person chose. Without it, it is the computer's. */
  readonly set?: string;
  /** The computer's first one. */
  readonly here: string;
  readonly known: ReadonlyArray<string>;
}

/** One of the services a call can go through. All of them hear and speak; they differ in who thinks. */
export interface VoiceServiceView {
  /** A provider's id: it goes by that provider's key. */
  readonly id: string;
  readonly name: string;
  /** How it works, in a line. */
  readonly about: string;
  readonly hasKey: boolean;
  /** The voice the person chose, by its id there. */
  readonly voice?: string;
  /** The speech model it uses. */
  readonly speech?: string;
  /** `mitt`: a model of the person's choice thinks. `itself`: the service does. */
  readonly thinks: "mitt" | "itself";
}

export interface VoiceView {
  /** The one calls go through. */
  readonly use?: string;
  /** What thinks on a call where the service leaves that to Mitt. */
  readonly model?: string;
  readonly modelProblem?: string;
  /** Why its voices can't well speak the language that is set. */
  readonly languageProblem?: string;
  readonly services: ReadonlyArray<VoiceServiceView>;
}

export interface BrowserView {
  readonly on: boolean;
  /** Works out of sight, without a window. */
  readonly headless: boolean;
  /** The browser the person chose; without one, the one found on this computer. */
  readonly executable?: string;
  readonly found?: string;
  /** Closed after this long without use. */
  readonly idleMinutes: number;
}

/** What holds for sandboxes, by where they come from. */
export interface SandboxesView {
  readonly docker: {
    /** How many may be awake. */
    readonly atOnce: number;
    /** Without work, one goes to sleep after this long. */
    readonly idleMinutes: number;
    /** One that nobody used for this long is removed. */
    readonly keepDays: number;
    /** What they are made from, where the person chose it. */
    readonly image?: string;
    /** What each may use, where the person set it. */
    readonly cpus?: number;
    readonly memoryGb?: number;
    /** The hosts that programs in them reach; `*` is the whole web. Absent from an older daemon. */
    readonly network?: ReadonlyArray<string>;
  };
}

export interface WebView {
  /** Hosts pages may be read from without asking. */
  readonly hosts: ReadonlyArray<string>;
  /** The service asked first. */
  readonly search?: WebServiceId;
  /** Those that are set up. Absent from an older daemon. */
  readonly services?: ReadonlyArray<WebServiceView>;
}

/** The services Mitt asks about the web. SearXNG is one the person runs, so it has an address instead of a key. */
export type WebServiceId = "exa" | "parallel" | "brave" | "tavily" | "searxng" | "x";

/** How deep a longer research goes, by Parallel's names. */
export type ResearchLevel = "core" | "core2x" | "pro" | "ultra" | "ultra2x" | "ultra4x" | "ultra8x";

/** One that is set up, with its settings as they hold. Never its key. */
export interface WebServiceView {
  readonly id: WebServiceId;
  readonly name: string;
  readonly url?: string;
  /** Parallel's: `false` for no longer research. */
  readonly research?: ResearchLevel | false;
  readonly ask?: boolean;
  /** X's: the most posts one call may bring. */
  readonly posts?: number;
}

/** What to change of one. What isn't said stays; `null` puts a setting back to its default. */
export interface ServiceChange {
  readonly apiKey?: string;
  readonly url?: string;
  readonly research?: ResearchLevel | false | null;
  readonly ask?: boolean | null;
  readonly posts?: number | null;
}

export type AutoProfileName = "cautious" | "balanced" | "relaxed";

/** Auto mode's settings as the person set them (the rest from the profile). */
export interface AutoConfig {
  readonly profile?: AutoProfileName;
  readonly confidence?: number;
  readonly maxRisk?: number;
  readonly ask?: ReadonlyArray<string>;
}

/** Auto mode: what was set, what the reviewer runs with, and what may be chosen. */
export interface AutoView {
  readonly set: AutoConfig;
  readonly settings: {
    readonly profile: AutoProfileName;
    readonly confidence: number;
    /** 1 is no limit. */
    readonly maxRisk: number;
    /** Each kind the person decides, by name, with its description. */
    readonly ask: Readonly<Record<string, string>>;
  };
  readonly profiles: Readonly<Record<AutoProfileName, { readonly summary: string; readonly confidence: number; readonly maxRisk: number; readonly ask: ReadonlyArray<string> }>>;
  /** The kinds Mitt names, with what each covers. */
  readonly kinds: Readonly<Record<string, string>>;
}

/** A change to the person's config; `null` removes a value. */
export interface ConfigChange {
  readonly model?: string | null;
  readonly thinking?: Thinking | null;
  readonly provider?: {
    readonly id: string;
    readonly apiKey?: string | null;
    readonly baseURL?: string | null;
    readonly region?: string | null;
    readonly accessKeyId?: string | null;
    readonly secretAccessKey?: string | null;
    readonly remove?: boolean;
  };
  /** By name; `null` drops one, or puts a setting of it back. */
  readonly tiers?: Readonly<Record<string, { readonly model?: string; readonly thinking?: Thinking | null; readonly about?: string | null } | null>>;
  /** `null` turns one off, or puts a setting of it back. */
  readonly abilities?: { readonly [Id in AbilityId]?: { readonly model?: string; readonly ask?: boolean | null; readonly voice?: string | null } | null };
  /** By its code; `null` is the computer's. */
  readonly language?: string | null;
  /** `null` puts a setting back to its default. */
  readonly voice?: { readonly use?: string | null; readonly model?: string | null; readonly voices?: Readonly<Record<string, string | null>> };
  /** `null` puts a setting back to the profile's. */
  readonly auto?: {
    readonly profile?: AutoProfileName | null;
    readonly confidence?: number | null;
    readonly maxRisk?: number | null;
    readonly ask?: ReadonlyArray<string> | null;
  };
  readonly browser?: { readonly on?: boolean; readonly headless?: boolean; readonly executable?: string | null; readonly idleMinutes?: number | null };
  /** `null` puts a setting back to its default. */
  readonly sandboxes?: { readonly docker?: { readonly [Setting in keyof SandboxesView["docker"]]?: SandboxesView["docker"][Setting] | null } };
  /** `null` takes one off the list; a token left out stays as it is. */
  readonly remotes?: Readonly<Record<string, { readonly url: string; readonly token?: string; readonly approve?: boolean } | null>>;
  /** Of the services, only those named change; `null` forgets one with its key. */
  readonly web?: { readonly hosts?: ReadonlyArray<string>; readonly search?: WebServiceId | null; readonly services?: { readonly [Id in WebServiceId]?: ServiceChange | null } };
}

/** What one model spent in a session. */
export interface UsageLine {
  readonly model: string;
  readonly requests: number;
  /** Input tokens not read from the provider's cache. */
  readonly input: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly output: number;
  readonly cost?: number;
  readonly pricingSource?: ModelInfo["pricingSource"];
}

/** What a session runs on and what it has spent. */
export interface SessionInfo {
  readonly usage: { readonly lines: ReadonlyArray<UsageLine>; readonly tokens: number; readonly cost?: number; readonly unpriced: ReadonlyArray<string> };
  /** Tokens in the model's context at the last request. */
  readonly contextTokens?: number;
  readonly model?: string;
  /** Whether the session chose its model, rather than using the default. */
  readonly chosen?: boolean;
  readonly thinking?: Thinking;
  readonly levels?: ReadonlyArray<Thinking>;
  readonly contextWindow?: number;
  readonly compactAt?: number;
  readonly info?: ModelInfo;
  readonly modelProblem?: string;
  /** The kit it goes by and what `/name` runs in it, when that isn't what the project's new sessions have. */
  readonly kit?: { readonly id: string };
  readonly commands?: ReadonlyArray<SlashCommand>;
}

export const modeOf = (settings: Settings | undefined): Mode | undefined => {
  const mode = settings?.[MODE_SETTING];
  return mode === "plan" || mode === "build" || mode === "auto" ? mode : undefined;
};

export const stringsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);

/** What `/name` can run in the project. */
export const commandsOf = (project: Project | undefined): ReadonlyArray<SlashCommand> => project?.agent.context.summary?.catalogue?.commands ?? [];

/** `mimo/mimo-v2.6-pro` reads as `mimo-v2.6-pro`. */
export function modelOf(project: Project | undefined): string | undefined {
  const model = project?.agent.context.summary?.model;
  return model?.includes("/") ? model.slice(model.indexOf("/") + 1) : model;
}

/** The daemon itself: the one background process that runs every project. */
export interface DaemonInfo {
  readonly app: string;
  readonly pid: number;
  readonly startedAt: string;
  readonly plugins: ReadonlyArray<string>;
}

/** A folder, as the daemon's folder browser lists it. */
export interface Folder {
  readonly name: string;
  readonly path: string;
  /** It has `.git`, or the daemon opened it already. */
  readonly project: boolean;
}

export interface FolderListing {
  readonly path: string;
  /** Absent at the filesystem's root. */
  readonly parent?: string;
  readonly folders: ReadonlyArray<Folder>;
  /** More folders than the daemon lists in one answer. */
  readonly truncated?: boolean;
}

/** A workspace's git state: its branch and what isn't committed. Paths are from the repository's top, which may be above the workspace. */
export interface GitStatus {
  readonly repository: boolean;
  readonly branch?: string;
  readonly upstream?: string;
  readonly ahead: number;
  readonly behind: number;
  readonly files: ReadonlyArray<{
    readonly path: string;
    readonly change: "added" | "modified" | "deleted" | "untracked";
    readonly added: number;
    readonly removed: number;
  }>;
}

/** Something in a project that runs programs or widens permissions, so it waits for the person to allow it. */
export interface TrustState {
  /** Changes when what would run changes, so a changed definition waits again. */
  readonly key: string;
  readonly kind: "mcp" | "hooks" | "settings" | "lsp";
  readonly title: string;
  /** What would run or change, one line each. */
  readonly detail: string;
  /** Where it is defined: ".mcp.json", "mitt.json", "installed on this computer". */
  readonly source: string;
  /** Only sessions that work on this computer have it: a sandbox hasn't. */
  readonly onlyHere?: true;
  readonly allowed: boolean;
}

/** Where a session works: in the project's own folder, a git worktree of its own, or a sandbox, which is a machine of its own. */
export type Workplace = "project" | "worktree" | "sandbox";

export interface Workspace {
  readonly kind: Workplace;
  /** Its folder. A sandbox's is in the sandbox: nothing on the daemon's computer is there. */
  readonly root: string;
  /** The plugin that made it; absent for the project's own folder. */
  readonly plugin?: string;
  /** The branch it works on, a note about what it starts from, and where a sandbox comes from. */
  readonly detail?: { readonly branch?: string; readonly note?: string; readonly where?: string; readonly [key: string]: unknown };
}

/** A session: one of the daemon's threads, which is a Foundry conversation with the same id. */
export interface Session {
  readonly id: string;
  readonly instanceId: string;
  readonly title?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly workspace: Workspace;
  readonly settings?: Settings;
}

/** A session as the list across every project gives it. */
export interface ListedSession extends Session {
  readonly instance: Pick<Project, "id" | "name" | "root" | "made">;
  /** A run of it is queued or working. */
  readonly running: boolean;
}

/** One file a turn changed, relative to the session's workspace root. */
export interface FileChange {
  readonly path: string;
  readonly change: "added" | "modified" | "deleted";
  /** Both 0 for a binary file. */
  readonly added: number;
  readonly removed: number;
}

/** A turn that changed files, as the checkpoints plugin recorded it. */
export interface TurnRecord {
  readonly runId: string;
  readonly threadId: string;
  readonly root: string;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly status: string;
  readonly files: ReadonlyArray<FileChange>;
  /** Set once the turn's changes were put back. */
  readonly undoneAt?: string;
}

export type UndoResult =
  | { readonly undone: true; readonly files: ReadonlyArray<string> }
  /** Files changed since the turn ended; nothing was written. */
  | { readonly undone: false; readonly conflicts: ReadonlyArray<string> }
  | { readonly undone: false; readonly reason: string };

/** Tokens a session's model requests took and gave, since Mitt last summarised it. */
export interface Usage {
  readonly input: number;
  readonly output: number;
}

/** Part of a message: text, or media the model sees (Glove's ContentPart). */
export interface ContentPart {
  readonly type: "text" | "image" | "video" | "document";
  readonly text?: string;
  readonly name?: string;
  readonly source?: { readonly type: "base64" | "url"; readonly media_type: string; readonly data?: string; readonly url?: string };
}

export interface ToolResultValue {
  readonly status: "success" | "error" | "aborted";
  readonly data?: unknown;
  readonly message?: string;
  /** Kept for showing the call again, not sent to the model: view_image's size and type. */
  readonly renderData?: unknown;
}

export interface StoredToolCall {
  readonly tool_name: string;
  readonly input_args?: Record<string, unknown>;
  readonly id?: string;
  readonly uid?: string;
}

export interface StoredToolResult {
  readonly tool_name: string;
  readonly call_id?: string;
  readonly call_uid?: string;
  readonly result: ToolResultValue;
  readonly duration_ms?: number;
}

export interface StoredMessage {
  readonly sender: "user" | "agent";
  readonly text: string;
  /** Media sent with the message (images), after its text. */
  readonly content?: ReadonlyArray<ContentPart>;
  readonly tool_calls?: ReadonlyArray<StoredToolCall>;
  readonly tool_results?: ReadonlyArray<StoredToolResult>;
  readonly is_compaction?: boolean;
  /** A /command's instructions, sent ahead of the person's message. */
  readonly is_skill_injection?: boolean;
}

export interface Transcript {
  readonly messages: ReadonlyArray<StoredMessage>;
  /** Tokens spent since the last summary: every request added up, not how full the context is. */
  readonly tokenCount?: number;
  /** How full the context was at the latest model request: what Mitt summarises on. */
  readonly contextTokens?: number;
  /** Glove's counters: they start again from zero when Mitt summarises the conversation. */
  readonly tokenConsumption?: { readonly tokens_in: number; readonly tokens_out: number };
  readonly turnCount?: number;
  readonly page?: { readonly offset: number; readonly limit: number; readonly total: number; readonly hasLater: boolean };
}

/** As Foundry reports a run: `pending` while it waits its turn in the conversation. */
export type RunStatus = "pending" | "running" | "completed" | "failed" | "cancelled";

export interface Run {
  readonly id: string;
  readonly status: RunStatus;
  readonly agentId?: string;
  readonly conversationId?: string;
  readonly input?: { readonly message?: unknown; readonly context?: Record<string, unknown>; readonly conversationId?: string; readonly source?: { readonly kind: string } };
  readonly output?: { readonly status?: string; readonly value?: unknown };
  readonly error?: string;
  readonly createdAt?: string;
  /** Unset while it waits its turn in the conversation. */
  readonly startedAt?: string;
  readonly completedAt?: string;
  /** The daemon's record of a run keeps its message's text here, not the whole input. */
  readonly message?: string;
  /** That text is how a longer message began. */
  readonly messageCut?: true;
}

export interface MittEvent {
  readonly id: string;
  readonly sequence: number;
  readonly timestamp: string;
  readonly type: string;
  readonly category?: string;
  readonly runId?: string;
  /** The session it is about, when it is about one. */
  readonly conversationId?: string;
  readonly data: Record<string, unknown>;
}

export interface Approval {
  readonly id: string;
  readonly runId: string;
  /** The project's instance: the daemon's approvals are every project's. */
  readonly agentId: string;
  readonly conversationId: string;
  readonly toolName: string;
  readonly toolInput: Record<string, unknown>;
  readonly toolCallId?: string;
  readonly status: "pending" | "approved" | "denied" | "expired" | "cancelled";
}

/** plan reads only; build asks before what it can't check; auto has a reviewer answer those asks. */
export type Mode = "build" | "plan" | "auto";

/** Auto mode's decision on one call (Mitt's `mitt.review` event). */
export interface Review {
  readonly uid?: string;
  readonly tool: string;
  /** continue: it ran without asking. escalate: it came to the person. */
  readonly verdict: "continue" | "escalate";
  readonly stage: "floor" | "classifier" | "decider" | "error";
  readonly reason: string;
}

/** The order ⇧⇥ walks: from reading only to the most hands-off. */
export const MODES: ReadonlyArray<Mode> = ["plan", "build", "auto"];
export const nextMode = (mode: Mode): Mode => MODES[(MODES.indexOf(mode) + 1) % MODES.length]!;

export const ACTIVE: ReadonlySet<RunStatus> = new Set(["pending", "running"]);
export const TERMINAL_EVENTS: ReadonlySet<string> = new Set(["run.completed", "run.failed", "run.cancelled", "run.timeout", "run.skipped"]);
/** Whether something may have started or stopped working with an event of this type, or moved up its list. */
export const isTurnNews = (type: string): boolean => type === "run.dispatched" || type === "run.started" || TERMINAL_EVENTS.has(type) || type === "daemon.turn.ended";
