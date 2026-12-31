import type {
  AbilityChoices,
  AbilityId,
  Approval,
  ConfigChange,
  ConfigView,
  ContentPart,
  DaemonInfo,
  FileChange,
  FolderListing,
  GitStatus,
  MittEvent,
  ListedSession,
  Mode,
  Project,
  ProviderModels,
  Run,
  Session,
  SessionInfo,
  Settings,
  StoredMessage,
  Transcript,
  TrustState,
  TurnRecord,
  UndoResult,
  Workplace,
} from "./types";
import type { SessionCommand } from "./commands";
import type { Changes, LookedAt, PluginDetails, PluginLook, SkillLook, TakenAt, UpdateState } from "./additions";
import type { Upload } from "./attachments";
import type { RemoteCheck } from "./drivers";
import type { KitList } from "./kits";
import type { PartnerChange, PartnerView, Remembered } from "./partner";
import { FIRST_PROFILE, daemonBase, profileHere } from "./profile";
import type { NewProfile, ProfileLook, Profiles } from "./profiles";
import type { PullDraft, Repository, RepositoryHost, SessionRepository } from "./repositories";
import type { Expectation, FromResult, SessionResultsList, Wanted } from "./results";
import type { Sandbox, SandboxSource, SandboxWork } from "./sandbox";
import type { OwnClient, SignInAnswer, SignInState } from "./sign-in";
import type { StorageReport } from "./storage";
import type { Decision, FileMatch, PermissionsView, ServerDefinition, ServerView, Setup, SuggestedServer, SuggestionView, WrittenKind } from "./setup";
import type { PastCall, StartedCall, VoiceChoices, VoiceNow } from "./voice/calls";

/** Everything goes through the web front's own server, which adds the token of the daemon of the profile the page is in. */
const BASE = daemonBase(profileHere());

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit = {}, base = BASE): Promise<T> {
  let response: Response;
  try {
    response = await fetch(base + path, {
      ...init,
      cache: "no-store",
      headers: { "content-type": "application/json", "x-mitt": "1", ...init.headers },
    });
  } catch {
    throw new ApiError("The web server isn't answering.", 0);
  }
  const text = await response.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = text;
  }
  if (!response.ok) {
    const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
    const message = String(record.error ?? record.message ?? (typeof body === "string" && body ? body : `HTTP ${response.status}`));
    throw new ApiError(message, response.status);
  }
  return body as T;
}

const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });
const patch = (body: unknown): RequestInit => ({ method: "PATCH", body: JSON.stringify(body) });
const enc = encodeURIComponent;

export interface WebInfo {
  /** The person's other profiles are reached from here too. */
  readonly profiles?: true;
  /** Mitt's tests: the scripted model every message asks for. */
  readonly demo?: string;
  /** What the person calls the other computer this page is about. */
  readonly remote?: string;
  /** The build of the page that is served now: see lib/update.ts. */
  readonly build?: string;
}

/** A unified diff, which is cut short at about 1 MB. */
export interface DiffText {
  readonly diff: string;
  readonly truncated: boolean;
}

/** A daemon plugin's method, such as `checkpoints.undo`. */
async function plugin<T>(method: string, params: Record<string, unknown>): Promise<T> {
  const { result } = await call<{ result: T }>(`/daemon/call/${enc(method)}`, post({ params }));
  return result;
}

/** One of Mitt's own daemon methods, such as `config.get`. */
async function app<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const { result } = await call<{ result: T }>(`/daemon/app/${enc(method)}`, post({ params }));
  return result;
}

/** The same of another profile's daemon. */
async function appIn<T>(profile: string, method: string, params: Record<string, unknown> = {}): Promise<T> {
  const { result } = await call<{ result: T }>(`/daemon/app/${enc(method)}`, post({ params }), daemonBase(profile));
  return result;
}

/** The same of the first profile's, which is there for as long as Mitt is. */
const first = <T>(method: string, params: Record<string, unknown> = {}): Promise<T> => appIn<T>(FIRST_PROFILE, method, params);

type Which = Pick<SuggestedServer, "threadId" | "id">;

/** A method about one project, or, without one, about the person's own setup everywhere. */
const within = (projectId: string | null) => (projectId ? { projectId } : {});

/**
 * The source of a message sent while Mitt works. Mitt's agent reads
 * events from it as the person's own words (mitt/src/events.ts).
 */
export const PERSON_SOURCE = "mitt:person";
/** The source of the event by which the person asks to try again (mitt/src/again.ts), and what it says: the agent is told more by Mitt. */
const AGAIN_SOURCE = "mitt:again";
const AGAIN = '<mitt-note kind="again">Try again.</mitt-note>';

/** Added to every message's context; only Mitt's tests set anything here. */
let messageContext: Record<string, unknown> = {};

export const api = {
  async web(): Promise<WebInfo | undefined> {
    try {
      const response = await fetch("/api/web", { cache: "no-store" });
      if (!response.ok) return undefined;
      const info = (await response.json()) as WebInfo;
      messageContext = info.demo ? { demo: info.demo } : {};
      return info;
    } catch {
      return undefined;
    }
  },
  daemon: () => call<DaemonInfo>("/daemon/info"),
  /** The person's config: which keys are set (never a key), the default model and thinking. */
  config: () => app<ConfigView>("config.get"),
  /** Changes the person's config and returns it as it now stands. */
  setConfig: (change: ConfigChange) => app<ConfigView>("config.set", { ...change }),
  /** Every model the config's providers list; `refresh` reads the lists again rather than the day-old copies. */
  models: (refresh = false) => app<ProviderModels[]>("models.list", refresh ? { refresh: true } : {}),
  /** What there is to choose for an ability at a provider. */
  modelsFor: (ability: AbilityId, provider: string) => app<AbilityChoices>("models.forAbility", { ability, provider }),
  // ── Profiles (lib/profiles.ts) ───────────────────────────────────────────
  profiles: () => app<Profiles>("profiles.list"),
  /** What the agent of another profile goes by. */
  nameAgentOf: (id: string, name: string) => call<unknown>("/daemon/app/partner.set", post({ params: { name } }), daemonBase(id)),
  createProfile: (profile: NewProfile) => app<{ readonly id: string }>("profiles.create", { ...profile }),
  setProfile: (id: string, change: ProfileLook) => app<unknown>("profiles.set", { id, ...change }),
  /** Starts its daemon, when that isn't running. */
  openProfile: (id: string) => first<unknown>("profiles.open", { id }),
  /** For good, with its agent, its sessions and its keys. */
  removeProfile: (id: string) => first<unknown>("profiles.remove", { id }),
  // ── The person's own agent (lib/partner.ts) ──────────────────────────────
  partner: () => app<PartnerView>("partner.get"),
  setPartner: (change: PartnerChange) => app<PartnerView>("partner.set", { ...change }),
  /** Goes to another conversation with it: a new one, unless told which. */
  openPartner: (threadId?: string) => app<PartnerView>("partner.open", threadId ? { threadId } : {}),
  /** What it remembers of the person, the latest first. */
  partnerMemory: () => app<Remembered[]>("partner.memory"),
  /** Answers with what is left. */
  forget: (id: string) => app<Remembered[]>("partner.forget", { id }),
  // ── Talking with it (lib/voice/) ─────────────────────────────────────────
  voice: () => app<VoiceNow>("voice.get"),
  /** Some of a service's voices: those that match, where there are many. */
  voices: (service: string, query?: string) => app<VoiceChoices>("voice.voices", { service, ...(query ? { query } : {}) }),
  startCall: (threadId: string) => app<StartedCall>("voice.start", { threadId }),
  /** A call goes on while the person is in another profile, so it can be ended from there. */
  endCall: (id: string, profile: string) => appIn<unknown>(profile, "voice.end", { id }),
  /** The calls begun from a conversation, oldest first. */
  calls: (threadId: string) => app<{ readonly calls: ReadonlyArray<PastCall> }>("voice.calls", { threadId }).then(({ calls }) => calls),
  // ── What Mitt can use (lib/setup.ts) ──────────────────────────────────
  setup: (projectId: string | null) => app<Setup>("setup.get", within(projectId)),
  /** The markdown behind a skill, command or agent. */
  readWritten: (projectId: string | null, id: string) => app<{ path: string; text: string }>("setup.read", { ...within(projectId), id }),
  /** Writes a skill, command or agent; refuses to overwrite one unless `replace` names it. */
  saveWritten: (projectId: string | null, written: { kind: WrittenKind; name: string; text: string; replace?: string }) =>
    app<Setup>("setup.save", { ...within(projectId), ...written }),
  /** Moves it out of the way, to a folder of removed things: nothing is deleted. */
  removeWritten: (projectId: string | null, id: string) => app<{ setup: Setup; movedTo: string }>("setup.remove", { ...within(projectId), id }),
  /** Switches a skill, command, agent, plugin or server on or off: in this project only, or everywhere. */
  toggle: (projectId: string | null, id: string, on: boolean) => app<Setup>("setup.toggle", { ...within(projectId), id, on }),
  // ── More of it, from elsewhere (lib/additions.ts) ─────────────────────
  /** The skills at a place, from whatever the person pasted. Nothing is added. */
  lookForSkills: (projectId: string | null, text: string) => app<SkillLook>("skills.look", { ...within(projectId), text }),
  readOffered: (from: LookedAt, name: string) => app<{ text: string; files: ReadonlyArray<string> }>("skills.open", { from, name }),
  addSkills: (projectId: string | null, from: LookedAt, names: ReadonlyArray<string>) => app<{ setup: Setup; added: ReadonlyArray<string> }>("skills.add", { ...within(projectId), from, names }),
  /** The plugins at a place; for a folder on the daemon's computer, only that folder. */
  lookForPlugins: (text: string) => app<PluginLook | { readonly folder: string }>("plugins.look", { text }),
  openPlugin: (from: LookedAt, name: string) => app<PluginDetails>("plugins.open", { from, name }),
  addPluginFrom: (from: LookedAt, name: string, commit: string) => app<Setup>("plugins.add", { from, name, commit }),
  /** Lists a plugin's folder, which stays where it is. */
  addPlugin: (path: string) => app<Setup>("plugins.add", { path }),
  /** Whether there is something newer where skills and plugins were brought from. */
  updates: (projectId: string | null) => app<ReadonlyArray<UpdateState>>("updates.look", within(projectId)),
  openUpdate: (projectId: string | null, id: string) => app<Changes>("updates.open", { ...within(projectId), id }),
  takeUpdate: (projectId: string | null, id: string, at: TakenAt) => app<{ setup: Setup; movedTo: string }>("updates.take", { ...within(projectId), id, at }),
  removePlugin: (id: string) => app<{ setup: Setup; movedTo?: string }>("plugins.remove", { id }),
  saveServer: (projectId: string | null, name: string, server: ServerDefinition, replace?: string) =>
    app<Setup>("mcp.save", { ...within(projectId), name, server, ...(replace ? { replace } : {}) }),
  removeServer: (projectId: string | null, name: string) => app<Setup>("mcp.remove", { ...within(projectId), name }),
  /** Connects to a server now and answers with its tools, or why it failed. */
  checkServer: (projectId: string | null, name: string) => app<ServerView>("mcp.check", { ...within(projectId), name }),
  /** Begins a sign-in to a server: for one more account, or for the one that signs in again. The browser ends at `returnTo`. */
  signIn: (projectId: string | null, name: string, asked: { readonly account?: string; readonly client?: OwnClient | null; readonly returnTo?: string }) => app<SignInAnswer>("mcp.signIn", { ...within(projectId), name, ...asked }),
  /** How a sign-in stands, once that changes or the wait is over. */
  signInState: (id: string, waitMs: number) => app<SignInState>("mcp.signInState", { id, waitMs }),
  finishSignIn: (id: string, url: string) => app<unknown>("mcp.finishSignIn", { id, url }),
  cancelSignIn: (id: string) => app<unknown>("mcp.cancelSignIn", { id }),
  /** Signing in with ChatGPT. Who is signed in is in the config. */
  chatGpt: {
    signIn: (asked: { readonly account?: string; readonly returnTo?: string }) => app<Extract<SignInAnswer, { readonly url: string }>>("chatgpt.signIn", asked),
    signInState: (id: string, waitMs: number) => app<SignInState>("chatgpt.signInState", { id, waitMs }),
    finishSignIn: (id: string, url: string) => app<unknown>("chatgpt.finishSignIn", { id, url }),
    cancelSignIn: (id: string) => app<unknown>("chatgpt.cancelSignIn", { id }),
    /** Uses another account's plan. */
    use: (account: string) => app<ConfigView>("chatgpt.use", { account }),
    /** `ended` is false when OpenAI couldn't be told. */
    signOut: (account: string, forget: boolean) => app<{ readonly ended: boolean; readonly config: ConfigView }>("chatgpt.signOut", { account, forget }),
  },
  renameAccount: (projectId: string | null, name: string, account: string, as: string) => app<ServerView>("mcp.renameAccount", { ...within(projectId), name, account, as }),
  signOut: (projectId: string | null, name: string, account: string) => app<ServerView>("mcp.signOut", { ...within(projectId), name, account }),
  /** One an agent suggested, as it stands. */
  suggestedServer: (which: Which) => app<SuggestionView>("suggestions.get", { ...which }),
  /** Adds it, or gives one that doesn't work another key, and connects it: the agent hears once it works. */
  addSuggested: (which: Which & { readonly everywhere: boolean; readonly values: Readonly<Record<string, string>> }) => app<SuggestionView>("suggestions.add", { ...which }),
  checkSuggested: (which: Which) => app<SuggestionView>("suggestions.check", { ...which }),
  declineSuggested: (which: Which) => app<SuggestionView>("suggestions.decline", { ...which }),
  signOutUnused: (projectId: string | null, account: string) => app<Setup>("mcp.signOutUnused", { ...within(projectId), account }),
  /** What a server's tool may do; without a tool, the whole server; `null` goes back to the default. */
  permitTool: (projectId: string | null, server: string, tool: string | undefined, decision: Decision | null) =>
    app<ServerView>("mcp.permit", { ...within(projectId), server, ...(tool ? { tool } : {}), decision }),
  // ── What it is set up for (lib/kits.ts) ──────────────────────────────────
  kits: (projectId: string | null) => app<KitList>("kits.list", within(projectId)),
  /** `null` goes back to what holds without a choice here. */
  useKit: (projectId: string | null, kit: string | null) => app<KitList>("kits.use", { ...within(projectId), kit }),
  addKit: (path: string) => app<KitList>("kits.add", { path }),
  /** Takes it off the list, or moves it to a folder of removed things: nothing is deleted. */
  removeKit: (id: string) => app<KitList>("kits.remove", { id }),
  permissions: (projectId: string | null) => app<PermissionsView>("permissions.get", within(projectId)),
  setPermissions: (projectId: string | null, change: { edit?: Decision | null; command?: { pattern: string; decision: Decision | null } }) =>
    app<PermissionsView>("permissions.set", { ...within(projectId), ...change }),
  /** Whether another computer of the config answers. */
  checkRemote: (name: string) => app<RemoteCheck>("remotes.check", { name }),
  /** Files and folders under a workspace that match, best first; the latest changed for an empty query. */
  searchFiles: (root: string, query: string, limit = 12) => plugin<{ matches: FileMatch[]; truncated?: boolean }>("files.search", { root, query, limit }),
  /** What a session runs on and what it has spent. */
  sessionInfo: (projectId: string, sessionId: string) => app<SessionInfo>("session.info", { projectId, threadId: sessionId }),
  /** A copy of an image the session's agent looked at, by the name view_image recorded. */
  sessionImage: (projectId: string, sessionId: string, image: string) =>
    app<{ mediaType: string; data: string }>("session.image", { projectId, threadId: sessionId, image }),
  // ── What a session hands back, and what is handed to it (lib/results.ts) ──
  results: (sessionId: string) => plugin<SessionResultsList>("outputs.list", { threadId: sessionId }),
  expect: (sessionId: string, expects: ReadonlyArray<Expectation>) => plugin<{ expects: ReadonlyArray<Wanted> }>("outputs.expect", { threadId: sessionId, expects }),
  /** The project that work goes on in from these results, when they say. */
  goesOnIn: async (from: ReadonlyArray<FromResult>) => (await app<{ project?: Pick<Project, "id" | "name" | "root"> & { readonly inPlace?: true } }>("results.find", { from })).project,
  /** Gives a session results of others, and answers with what tells its agent of them. */
  handOn: async (sessionId: string, from: ReadonlyArray<FromResult>) => (await app<{ beside: ReadonlyArray<string> }>("results.handOn", { threadId: sessionId, from })).beside,
  // ── What sessions have running (lib/commands.ts) ─────────────────────────
  commands: async () => (await plugin<{ commands: ReadonlyArray<SessionCommand> }>("commands.list", {})).commands,
  commandOutput: async (sessionId: string, id: string) => (await plugin<{ output: string }>("commands.tail", { threadId: sessionId, id })).output,
  stopCommand: (sessionId: string, id: string) => plugin<unknown>("commands.stop", { threadId: sessionId, id }),
  stopCommands: (sessionId: string) => plugin<unknown>("commands.stop", { threadId: sessionId }),
  /** Stops one call of the turn under way, which goes on without it. */
  stopCall: async (sessionId: string, callUid: string) => {
    const { stopping } = await plugin<{ stopping: boolean }>("calls.stop", { threadId: sessionId, callUid });
    if (!stopping) throw new Error("That can't be stopped by itself. Stop the whole turn instead.");
  },
  /** Puts a file where the session's agent can open it, as it is. */
  upload: async (sessionId: string, file: File): Promise<Upload> => {
    const query = new URLSearchParams({ threadId: sessionId, name: file.name });
    const { result } = await call<{ result: Upload }>(`/daemon/files/uploads.put?${query}`, { method: "PUT", body: file, headers: { "content-type": file.type || "application/octet-stream" } });
    return result;
  },
  /** Where the page has a picture on something the person's own agent opened: `picture` is its conversation and its name. */
  pictureUrl: (threadId: string, name: string) => `${BASE}/daemon/files/pictures.kept?${new URLSearchParams({ threadId, name })}`,
  resultUrl: (sessionId: string, id: string, version: number, download = false) =>
    `${BASE}/daemon/files/outputs.file?${new URLSearchParams({ threadId: sessionId, id, version: String(version), ...(download ? { download: "1" } : {}) })}`,
  projects: () => call<Project[]>("/daemon/instances"),
  project: (id: string) => call<Project>(`/daemon/instances/${enc(id)}`),
  /** Folders to open as projects; without a path, the home folder's. */
  folders: (path?: string) => call<FolderListing>(`/daemon/folders${path ? `?path=${enc(path)}` : ""}`),
  /**
   * Opens the project at `root` again. Unlike reading it, this makes Mitt
   * look at its plugins again, so commands added since show up.
   */
  reopen: (root: string) => call<Project>("/daemon/instances", post({ root })),
  /** A project in a folder made for it, called after what the session is about. */
  openNew: (about: string) => call<Project>("/daemon/folders", post({ about })),
  /** Everything in the project that runs programs or widens permissions, allowed or waiting. */
  trust: (projectId: string) => call<TrustState[]>(`/daemon/instances/${enc(projectId)}/trust`),
  /** Allows these from the next message on, until their definition changes; returns the new list. */
  allow: (projectId: string, keys: ReadonlyArray<string>) => call<TrustState[]>(`/daemon/instances/${enc(projectId)}/trust`, post({ keys })),
  /** Every project's sessions, newest first. */
  sessions: (limit: number) => call<ListedSession[]>(`/daemon/threads?limit=${limit}`),
  /** One project's sessions, newest first: for one older than the list across projects goes. */
  projectSessions: (projectId: string) => call<Session[]>(`/daemon/instances/${enc(projectId)}/threads`),
  session: (projectId: string, sessionId: string) => call<Session>(`/daemon/instances/${enc(projectId)}/threads/${enc(sessionId)}`),
  /** Merges settings into a session's; `null` removes one. */
  configureSession: (projectId: string, sessionId: string, settings: Settings) =>
    call<Session>(`/daemon/instances/${enc(projectId)}/threads/${enc(sessionId)}`, patch({ settings })),
  /** Merges settings into a project's; `null` removes one. */
  configureProject: (projectId: string, settings: Settings) => call<Project>(`/daemon/instances/${enc(projectId)}`, patch({ settings })),
  /** In a worktree or a sandbox of its own it disturbs neither the checkout nor other sessions. */
  createSession: (projectId: string, title: string, workspace: Workplace) =>
    call<Session>(`/daemon/instances/${enc(projectId)}/threads`, post({ title, ...(workspace === "project" ? {} : { workspace }) })),
  /** A thread is a Foundry conversation, so Foundry renames it. */
  renameSession: (projectId: string, id: string, title: string) =>
    call<unknown>(`/api/conversations/${enc(id)}`, { method: "PATCH", body: JSON.stringify({ agentId: projectId, title }) }),
  /** The whole transcript, page by page. */
  async transcript(agentId: string, id: string): Promise<Transcript> {
    const messages: StoredMessage[] = [];
    let offset = 0;
    for (;;) {
      const page = await call<Transcript>(`/api/conversations/${enc(id)}/messages?agent=${enc(agentId)}&offset=${offset}&limit=500`);
      messages.push(...page.messages);
      if (!page.page?.hasLater || page.messages.length === 0) return { ...page, messages };
      offset += page.messages.length;
    }
  },
  send: (agentId: string, id: string, message: string | ContentPart[], mode: Mode) =>
    call<Run>(`/api/conversations/${enc(id)}/messages`, post({ agentId, message, context: { ...messageContext, mode } })),
  /**
   * A message for the run that is working: it joins at the run's next step.
   * If the run ends first, it starts the next one, in this mode.
   */
  inject: (agentId: string, id: string, eventId: string, message: string | ContentPart[], mode: Mode) =>
    call<{ messageId: string; runId?: string }>("/api/events", post({
      target: { agentId, conversationId: id },
      event: { id: eventId, source: PERSON_SOURCE, content: message, metadata: { mode } },
      policy: { whenIdle: "wake" },
    })),
  /** A run that waits for its model tries at once. With none under way, one begins that goes on where the last was cut off. */
  again: (agentId: string, id: string) =>
    call<{ messageId: string; runId?: string }>("/api/events", post({
      target: { agentId, conversationId: id },
      event: { id: `again-${crypto.randomUUID()}`, source: AGAIN_SOURCE, content: AGAIN },
      policy: { whenIdle: "wake" },
    })),
  // ── What there is on the disk (lib/storage.ts) ──────────────────────────
  storage: () => call<StorageReport>("/daemon/storage"),
  /** For good, with all that is kept for it. */
  deleteSession: (sessionId: string) => call<unknown>(`/daemon/threads/${enc(sessionId)}`, { method: "DELETE" }),
  /** For good, with its sessions, and its folder when the daemon made that. */
  deleteProject: (projectId: string) => call<unknown>(`/daemon/instances/${enc(projectId)}`, { method: "DELETE" }),
  /** Stops what a session is doing. What was sent to it and it hasn't read is dropped, so nothing goes on by itself. */
  stopSession: (sessionId: string) => call<{ stopped: boolean }>(`/daemon/threads/${enc(sessionId)}/stop`, post({})),
  /** Takes back a message nobody has read, by the event it was sent in or by its run, and answers with it. */
  takeBack: (sessionId: string, which: { readonly event: string } | { readonly run: string }) =>
    call<{ taken: true; message: string | ContentPart[] } | { taken: false }>(`/daemon/threads/${enc(sessionId)}/take-back`, post(which)),
  /** A session's runs, oldest first, from the daemon's record: those from before it last restarted too. */
  sessionRuns: (sessionId: string) => call<Run[]>(`/daemon/threads/${enc(sessionId)}/runs`),
  run: (id: string) => call<Run>(`/api/runs/${enc(id)}`),
  runEvents: (id: string) => call<MittEvent[]>(`/v1/runs/${enc(id)}/events`),
  /** A run's own events (auto mode's reviews among them), without its streamed text and tool traffic. */
  runSystemEvents: (id: string) => call<MittEvent[]>(`/api/events?runId=${enc(id)}&category=system&limit=5000`),
  pendingApprovals: () => call<Approval[]>("/api/approvals?status=pending"),
  decide: (id: string, decision: "approve" | "deny") => call<Approval>(`/api/approvals/${enc(id)}`, post({ decision })),
  latestEvent: () => call<MittEvent[]>("/api/events?limit=1"),
  /** One of the daemon's own addresses, answered as the daemon does. */
  daemonAt: (path: string, init: RequestInit = {}): Promise<Response> => fetch(BASE + path, { ...init, cache: "no-store", headers: { ...(init.headers as Record<string, string>), "x-mitt": "1" } }),
  eventsUrl: (after: number) => `${BASE}/api/events?after=${after}`,
  /** The git state of a session's workspace: its branch, and what isn't committed. */
  gitStatus: (root: string) => plugin<GitStatus>("git.status", { root }),
  /** The session's turns that changed files, newest first. */
  turns: (session: Session) => plugin<TurnRecord[]>("checkpoints.list", { root: session.workspace.root, threadId: session.id }),
  /** A turn's unified diff, or one file's, which is never cut short where the whole turn's might be. */
  diff: (session: Session, runId: string, path?: string) =>
    plugin<DiffText>("checkpoints.diff", { root: session.workspace.root, runId, ...(path ? { path } : {}) }),
  /** Puts back what a turn changed; refuses if those files changed since, unless `force`. */
  undo: (session: Session, runId: string, force = false) => plugin<UndoResult>("checkpoints.undo", { root: session.workspace.root, runId, force }),
  // ── Repositories (lib/repositories.ts) ───────────────────────────────────
  /** The hosts there are, and who is signed in to each on Mitt's computer. */
  repositoryHosts: () => plugin<RepositoryHost[]>("repositories.hosts", {}),
  /** The person's repositories at a host, or those among them that fit a text. */
  repositories: (host: string, search: string) => plugin<Repository[]>("repositories.list", { host, search }),
  /** The folder of one, once it is here: a new one is copied first, which goes on whether anybody waits for it or not. */
  openRepository: (host: string, id: string) => plugin<{ root: string }>("repositories.open", { host, id }),
  /** Stops the copying of one. */
  giveUpRepository: (host: string, id: string) => plugin<unknown>("repositories.giveUp", { host, id }),
  /** How a session's branch stands at the host of its project; null when it has none to send there. */
  sessionRepository: (sessionId: string) => plugin<SessionRepository | null>("repositories.state", { threadId: sessionId }),
  /** Sends a session's commits to its branch at the host. */
  push: (sessionId: string) => plugin<SessionRepository>("repositories.push", { threadId: sessionId }),
  /** What a pull request for a session's branch could say. */
  draftPull: (sessionId: string) => plugin<PullDraft>("repositories.draft", { threadId: sessionId }),
  /** Sends what is new, and opens the pull request. `draft`: it isn't ready to be merged. */
  proposePull: (sessionId: string, pull: { title: string; body: string; draft: boolean }) => plugin<SessionRepository>("repositories.propose", { threadId: sessionId, ...pull }),
  // ── Sandboxes (lib/sandbox.ts). Reading about one doesn't wake it. ───────
  /** Where they can come from, and why one has none to give. */
  sandboxSources: () => plugin<SandboxSource[]>("machines.sources", {}),
  /** Every session's, last used first. */
  sandboxes: () => plugin<Sandbox[]>("machines.list", {}),
  /** A session's, and what the session has made of the code. */
  sandbox: (sessionId: string) => plugin<Sandbox & SandboxWork>("machines.state", { threadId: sessionId }),
  /** All that a session changed since it started, committed or not. */
  sandboxChanges: (sessionId: string) => plugin<FileChange[]>("machines.changes", { threadId: sessionId }),
  sandboxDiff: (sessionId: string, path: string) => plugin<DiffText>("machines.diff", { threadId: sessionId, path }),
  sleepSandbox: (sessionId: string) => plugin<Sandbox>("machines.sleep", { threadId: sessionId }),
  /** The session stays, and gets another when it needs one. With `force` also when its code can't be brought home first. */
  removeSandbox: (sessionId: string, force = false) => plugin<Sandbox>("machines.remove", { threadId: sessionId, force }),
};

/** A session's title from its first message: the first line, cut at a word. */
export function titleFrom(text: string): string {
  const line = text.trim().split("\n")[0]!.replace(/\s+/g, " ");
  if (line.length <= 60) return line || "New session";
  const cut = line.slice(0, 60);
  return `${cut.slice(0, cut.lastIndexOf(" ") > 30 ? cut.lastIndexOf(" ") : 60)}…`;
}
