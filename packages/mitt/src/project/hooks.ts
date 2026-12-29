import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { parseJson } from "./json.js";
import { readManifest, type Manifest } from "./plugins/manifest.js";
import { fillRoot, type Root } from "./plugins/roots.js";
import type { Origin } from "./plugins/types.js";
import type { Redactor } from "./redact.js";
import { commandEnv } from "./computer.js";
import { shellWord } from "./shell-parse.js";
import { hash, type TrustItem } from "./trust.js";

/**
 * Hooks in Claude Code's format, so an existing plugin's or project's hooks
 * work unchanged: commands Mitt runs at set points of a session, which can
 * refuse or flag a tool call, add context to a message, or keep the agent
 * working when it would stop.
 *
 * Where Mitt looks:
 * - yours, always run: `hooks.json` in your Mitt config folder, and the
 *   `hooks/hooks.json` of each of your plugins and of the kit in use;
 * - the project's: `"hooks"` in `.claude/settings.json`, `.mitt/hooks.json`,
 *   and each of its plugins' `hooks/hooks.json`.
 *
 * A hook is a program, so a project's run only once the person allows them
 * for that project (see `hooksTrustItem`), and a changed hook asks again.
 */

/** The points of a session a hook can run at. */
export const HOOK_EVENTS = ["PreToolUse", "PostToolUse", "UserPromptSubmit", "Stop", "SessionStart"] as const;
export type HookEvent = (typeof HOOK_EVENTS)[number];

/** Why a session started: what a SessionStart hook's matcher is tested against. */
export type SessionSource = "startup" | "resume" | "clear" | "compact";

/** What a PreToolUse hook can say about a call. */
export type PermissionDecision = "allow" | "deny" | "ask";

/** One command to run at one event. */
export interface Hook {
  readonly event: HookEvent;
  /** The tool names (at SessionStart, the sources) it runs for, as Claude Code writes them. Unset: all. */
  readonly matcher?: string;
  /** What `bash -c` runs, with `${CLAUDE_PLUGIN_ROOT}` (in a kit, `${KIT_ROOT}` too) filled in. */
  readonly command: string;
  readonly timeoutMs: number;
  readonly origin: Origin;
  /** The file that defines it. */
  readonly source: string;
  /** Set for a plugin's hook: the plugin's name, and its folder. A kit's has its folder there too. */
  readonly plugin?: string;
  readonly pluginRoot?: string;
  /** Set for the hook of a kit: its id. */
  readonly kit?: string;
}

export interface HookSet {
  readonly hooks: ReadonlyArray<Hook>;
  /** The hooks of plugins that are switched off. None of them runs. */
  readonly off?: ReadonlyArray<Hook>;
  /** Definitions Mitt could not use, and why. */
  readonly problems: ReadonlyArray<string>;
  /** The project they were read for. */
  readonly root?: string;
}

/** A plugin's folder to read hooks from, as the catalogue found it, or a kit's, which has them in the same place. */
export interface HookPlugin extends Root {
  readonly name?: string;
  readonly origin: Origin;
  /** It is switched off: its hooks are read, for what the person allowed them as, and don't run. */
  readonly off?: boolean;
}

export interface HookSources {
  /** The person's Mitt config folder, which holds their own `hooks.json`. */
  readonly userDir: string;
  /** The person's and the project's plugins. */
  readonly plugins: ReadonlyArray<HookPlugin>;
}

const DEFAULT_TIMEOUT_S = 60;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isEvent = (name: string): name is HookEvent => (HOOK_EVENTS as ReadonlyArray<string>).includes(name);
const isPermission = (value: unknown): value is PermissionDecision => value === "allow" || value === "deny" || value === "ask";

/** The object without its unset fields, so an outcome holds only what hooks said. */
function compact<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
}

// ── Reading ────────────────────────────────────────────────────────────────

/** Where one hooks table was read from. */
interface Place {
  readonly file: string;
  readonly origin: Origin;
  readonly plugin?: Pick<HookPlugin, "name" | "root" | "kit">;
}

/** Claude Code's rule: names joined by `|` match those names exactly; anything else is a regular expression. */
const isNameList = (matcher: string) => /^[\w|]+$/.test(matcher);

function compiles(pattern: string): boolean {
  try {
    new RegExp(pattern);
    return true;
  } catch {
    return false;
  }
}

/** Whether a hook with this matcher runs for this tool name or source. Unset matches everything. */
function matches(matcher: string | undefined, subject: string): boolean {
  if (matcher === undefined) return true;
  return isNameList(matcher) ? matcher.split("|").includes(subject) : new RegExp(matcher).test(subject);
}

function timeoutOf(value: unknown, event: HookEvent, place: Place, problems: string[]): number {
  if (value === undefined) return DEFAULT_TIMEOUT_S;
  if (typeof value === "number" && value > 0) return value;
  problems.push(`${place.file}: a ${event} hook's "timeout" must be a positive number of seconds; it gets ${DEFAULT_TIMEOUT_S}`);
  return DEFAULT_TIMEOUT_S;
}

/** A hook's command as a shell takes it. With `args` it names a program, and each of them reaches that as it is written. */
function commandLine({ command, args }: Record<string, unknown>, plugin: Place["plugin"]): string {
  const fill = (text: string) => fillRoot(text, plugin);
  if (!Array.isArray(args)) return fill(command as string);
  return [command, ...args].filter((word) => typeof word === "string").map((word) => shellWord(fill(word))).join(" ");
}

function parseCommand(entry: unknown, event: HookEvent, matcher: string | undefined, place: Place, problems: string[]): Hook[] {
  if (!isRecord(entry) || entry.type !== "command" || typeof entry.command !== "string" || !entry.command.trim()) {
    const type = isRecord(entry) && typeof entry.type === "string" && entry.type !== "command" ? entry.type : undefined;
    problems.push(type
      ? `${place.file}: a ${event} hook is of type "${type}"; Mitt runs only "command" hooks`
      : `${place.file}: a ${event} hook needs "type": "command" and a "command"`);
    return [];
  }
  return [compact<Hook>({
    event,
    matcher,
    command: commandLine(entry, place.plugin),
    timeoutMs: timeoutOf(entry.timeout, event, place, problems) * 1_000,
    origin: place.origin,
    source: place.file,
    plugin: place.plugin?.name,
    pluginRoot: place.plugin?.root,
    kit: place.plugin?.kit,
  })];
}

function parseGroup(group: unknown, event: HookEvent, place: Place, problems: string[]): Hook[] {
  if (!isRecord(group) || !Array.isArray(group.hooks)) {
    problems.push(`${place.file}: each ${event} entry needs a "hooks" list`);
    return [];
  }
  const raw = group.matcher;
  if (raw !== undefined && typeof raw !== "string") {
    problems.push(`${place.file}: a ${event} "matcher" must be a string`);
    return [];
  }
  const written = typeof raw === "string" ? raw.trim() : "";
  const matcher = written === "" || written === "*" ? undefined : written;
  if (matcher !== undefined && !compiles(matcher)) {
    problems.push(`${place.file}: the ${event} matcher "${matcher}" is not a valid regular expression`);
    return [];
  }
  return group.hooks.flatMap((entry) => parseCommand(entry, event, matcher, place, problems));
}

/**
 * The hooks in one `"hooks"` table:
 * `{ "<Event>": [{ "matcher": "Write|Edit", "hooks": [{ "type": "command", "command": "…", "timeout": 30 }] }] }`.
 * Events Mitt doesn't run and hooks that aren't commands go to `problems`.
 */
export function parseHooks(table: unknown, file: string, origin: Origin, problems: string[], plugin?: Place["plugin"]): Hook[] {
  if (!isRecord(table)) {
    problems.push(`${file}: "hooks" is not an object`);
    return [];
  }
  const place: Place = compact({ file, origin, plugin });
  const hooks: Hook[] = [];
  for (const [event, groups] of Object.entries(table)) {
    if (!isEvent(event)) {
      problems.push(`${file}: Mitt does not run ${event} hooks`);
      continue;
    }
    if (!Array.isArray(groups)) {
      problems.push(`${file}: ${event} is not a list`);
      continue;
    }
    hooks.push(...groups.flatMap((group) => parseGroup(group, event, place, problems)));
  }
  return hooks;
}

/** A file's JSON, or undefined when it isn't there; a file that doesn't parse is a problem. */
async function readJson(file: string, problems: string[]): Promise<unknown> {
  const text = await readFile(file, "utf8").catch(() => undefined);
  if (text === undefined) return undefined;
  try {
    return parseJson(text, file);
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error));
    return undefined;
  }
}

/** A hooks document, `{ "hooks": { … } }`, as a plugin's `hooks/hooks.json` is written (a `"description"` beside it is fine). */
function parseDocument(raw: unknown, place: Place, problems: string[]): Hook[] {
  if (!isRecord(raw) || raw.hooks === undefined) {
    problems.push(`${place.file}: no "hooks" object`);
    return [];
  }
  return parseHooks(raw.hooks, place.file, place.origin, problems, place.plugin);
}

async function readHooksFile(place: Place, problems: string[]): Promise<Hook[]> {
  const raw = await readJson(place.file, problems);
  return raw === undefined ? [] : parseDocument(raw, place, problems);
}

/** `.claude/settings.json` holds other settings too: only its `"hooks"`, when it has some. */
async function readSettings(file: string, problems: string[]): Promise<Hook[]> {
  const raw = await readJson(file, problems);
  return isRecord(raw) && raw.hooks !== undefined ? parseHooks(raw.hooks, file, "project", problems) : [];
}

/** The hooks a plugin's manifest names, or its marketplace's entry. What is wrong with either is for the catalogue to say. */
const manifestHooks = (root: string): Promise<Manifest["hooks"]> => readManifest(root, []).then(({ hooks }) => hooks, () => []);

/** A plugin's hooks: `hooks/hooks.json`, and whatever its manifest's `"hooks"` names (files, or the hooks themselves). */
async function readPluginHooks(plugin: HookPlugin, problems: string[]): Promise<Hook[]> {
  const usual = join(plugin.root, "hooks", "hooks.json");
  const declared = await manifestHooks(plugin.root);
  const place = (file: string): Place => ({ file, origin: plugin.origin, plugin });
  const files = new Set([usual, ...declared.flatMap((at) => ("file" in at ? [at.file] : []))]);
  const fromFiles = await Promise.all([...files].map((file) => readHooksFile(place(file), problems)));
  const inline = declared.flatMap((at) => ("table" in at ? parseHooks(at.table, at.writtenIn, plugin.origin, problems, plugin) : []));
  return [...fromFiles.flat(), ...inline];
}

/** Every hook the person's and the project's files and plugins define, the person's first. Without a project, only the person's. */
export async function loadHooks(root: string | undefined, sources: HookSources): Promise<HookSet> {
  const problems: string[] = [];
  const plugins = (origin: Origin, off = false) =>
    sources.plugins.filter((plugin) => plugin.origin === origin && Boolean(plugin.off) === off).map((plugin) => readPluginHooks(plugin, problems));
  const lists = await Promise.all([
    readHooksFile({ file: join(sources.userDir, "hooks.json"), origin: "user" }, problems),
    ...plugins("user"),
    ...(root === undefined ? [] : [
      readSettings(join(root, ".claude", "settings.json"), problems),
      readHooksFile({ file: join(root, ".mitt", "hooks.json"), origin: "project" }, problems),
      ...plugins("project"),
    ]),
  ]);
  const off = (await Promise.all([...plugins("user", true), ...plugins("project", true)])).flat();
  return { hooks: lists.flat(), ...(off.length ? { off } : {}), problems, ...(root === undefined ? {} : { root }) };
}

// ── Trust ──────────────────────────────────────────────────────────────────

function describeHook(hook: Hook): string {
  return `${hook.event}${hook.matcher ? ` (${hook.matcher})` : ""}: ${hook.command}`;
}

/**
 * What the person is asked before the project's hooks run, or undefined when
 * it has none. The key hashes what would run in a stable order: moving a
 * hook to another file or reordering them doesn't ask again, nor does the
 * same project somewhere else (a thread's worktree); any other change does.
 * With what the person `trusted`, the key is the one they allowed these under.
 */
export function hooksTrustItem(set: HookSet, trusted: ReadonlySet<string> = new Set()): TrustItem | undefined {
  const ofProject = (hooks: ReadonlyArray<Hook> = []) => hooks.filter((hook) => hook.origin === "project");
  const hooks = ofProject(set.hooks);
  if (hooks.length === 0) return undefined;
  const local = (path: string) => (set.root ? path.split(set.root).join("<root>") : path);
  const keyOf = (some: ReadonlyArray<Hook>) => {
    const definitions = some
      .map(({ event, matcher, command, timeoutMs, pluginRoot }) => JSON.stringify([event, matcher ?? "", command, timeoutMs, local(pluginRoot ?? "")]))
      .sort();
    return `hooks:${hash(definitions)}`;
  };
  // With a plugin switched off, fewer run than the person allowed, and none
  // they didn't see: their answer to all of them still holds.
  const withOff = keyOf([...hooks, ...ofProject(set.off)]);
  return {
    key: trusted.has(withOff) ? withOff : keyOf(hooks),
    kind: "hooks",
    title: `This project's hooks (${hooks.length} command${hooks.length === 1 ? "" : "s"})`,
    detail: hooks.map(describeHook).join("\n"),
    source: [...new Set(hooks.map((hook) => hook.source))].join(", "),
    onlyHere: true,
  };
}

// ── Running ────────────────────────────────────────────────────────────────

const MAX_OUTPUT = 50_000;
const KILL_GRACE_MS = 2_000;

interface Execution {
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly aborted: boolean;
  /** Why bash could not start, when it couldn't. */
  readonly spawnError?: string;
}

interface ExecuteOptions {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly input: string;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
}

/** A stream's text, up to MAX_OUTPUT characters, so a hook that floods its output can't flood Mitt's memory. */
function collect(stream: Readable): () => string {
  let text = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk: string) => {
    if (text.length < MAX_OUTPUT) text = (text + chunk).slice(0, MAX_OUTPUT);
  });
  return () => text;
}

/** Stops a hook and everything it started: politely, then for good. */
function killGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  const send = (signal: NodeJS.Signals) => {
    try {
      process.kill(-pid, signal);
    } catch { /* already gone */ }
  };
  send("SIGTERM");
  setTimeout(() => send("SIGKILL"), KILL_GRACE_MS).unref();
}

/** Runs one hook's command with bash in its own process group, its input on stdin. */
function execute(command: string, options: ExecuteOptions): Promise<Execution> {
  return new Promise((resolve) => {
    const child = spawn("bash", ["-c", command], { cwd: options.cwd, env: options.env, detached: true, stdio: ["pipe", "pipe", "pipe"] });
    const stdout = collect(child.stdout);
    const stderr = collect(child.stderr);
    let timedOut = false;
    let aborted = false;
    let settled = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(child.pid);
    }, options.timeoutMs);
    const onAbort = () => {
      aborted = true;
      killGroup(child.pid);
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });
    if (options.signal?.aborted) onAbort();

    const finish = (ending: Pick<Execution, "exitCode" | "signal" | "spawnError">) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      resolve({ ...ending, stdout: stdout(), stderr: stderr(), timedOut, aborted });
    };
    child.on("error", (error) => finish({ exitCode: null, signal: null, spawnError: error.message }));
    child.on("close", (exitCode, signal) => finish({ exitCode, signal }));
    // A hook may exit without reading its input, which closes the pipe early: its choice, not a failure.
    child.stdin.on("error", () => undefined);
    child.stdin.end(options.input);
  });
}

/** Why a run gave no answer, or undefined when it answered: exit 0, or 2 where 2 blocks. */
function failureOf(event: HookEvent, run: Execution, timeoutMs: number): string | undefined {
  if (run.spawnError !== undefined) return `could not start: ${run.spawnError}`;
  if (run.timedOut) return `timed out after ${timeoutMs / 1_000} s`;
  // SessionStart has nothing to block, so its exit 2 is an error like any other.
  if (run.exitCode === 0 || (run.exitCode === 2 && event !== "SessionStart")) return undefined;
  const how = run.exitCode === null ? `was killed by ${run.signal}` : `exited with code ${run.exitCode}`;
  const said = run.stderr.trim();
  return said ? `${how}: ${said}` : how;
}

/** What one hook answered, before every matching hook's answers are combined. */
interface Reply {
  readonly origin: Origin;
  readonly decision?: PermissionDecision;
  readonly block?: boolean;
  readonly reason?: string;
  readonly context?: string;
  /** Set when it answered `continue: false`: its stopReason. */
  readonly halt?: string;
}

/** Events whose plain stdout is context for the model, as in Claude Code. */
const PLAIN_CONTEXT: ReadonlySet<HookEvent> = new Set(["UserPromptSubmit", "SessionStart"]);

/** PreToolUse's older `decision` field. */
const LEGACY_DECISIONS: ReadonlyMap<string, PermissionDecision> = new Map([["approve", "allow"], ["block", "deny"]]);

function jsonObject(stdout: string): Record<string, unknown> | undefined {
  const text = stdout.trim();
  if (!text.startsWith("{")) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A finished run's answer. Exit 2 blocks, with stderr as the reason. Exit 0
 * may print JSON (`continue`, `stopReason`, `decision`, `reason`, and
 * `hookSpecificOutput` for this event); `suppressOutput` only hides output
 * from Claude Code's transcript, and Mitt never shows a hook's output, so
 * it is ignored. Every text passes through the redactor: it may reach the model.
 */
function interpret(event: HookEvent, run: Execution, origin: Origin, redact: Redactor): Reply {
  const say = (value: unknown) => (typeof value === "string" && value.trim() ? redact(value.trim()) : undefined);
  if (run.exitCode === 2) {
    const reason = say(run.stderr);
    return compact<Reply>(event === "PreToolUse" ? { origin, decision: "deny", reason } : { origin, block: true, reason });
  }
  const output = jsonObject(run.stdout);
  if (!output) return compact<Reply>({ origin, context: PLAIN_CONTEXT.has(event) ? say(run.stdout) : undefined });
  const forEvent = output.hookSpecificOutput;
  const specific: Record<string, unknown> = isRecord(forEvent) && (forEvent.hookEventName ?? event) === event ? forEvent : {};
  const halt = output.continue === false ? (say(output.stopReason) ?? "A hook stopped the turn.") : undefined;
  if (event === "PreToolUse") {
    const legacy = typeof output.decision === "string" ? LEGACY_DECISIONS.get(output.decision) : undefined;
    const decision = isPermission(specific.permissionDecision) ? specific.permissionDecision : legacy;
    return compact<Reply>({ origin, decision, reason: say(specific.permissionDecisionReason) ?? say(output.reason), halt });
  }
  return compact<Reply>({ origin, block: output.decision === "block", reason: say(output.reason), context: say(specific.additionalContext), halt });
}

// ── Combining ──────────────────────────────────────────────────────────────

/** What PreToolUse hooks decided about a call. `allow` only ever comes from the person's own hooks. */
export interface PreToolOutcome {
  readonly decision: PermissionDecision | "none";
  readonly reason?: string;
  /** Set when a hook answered `continue: false`: the turn should stop. The call is denied too. */
  readonly halt?: string;
}

/** What PostToolUse hooks said about a result the tool already produced. */
export interface PostToolOutcome {
  /** A hook objected to the result; `reason`, for the model, says why. */
  readonly block: boolean;
  readonly reason?: string;
  readonly context?: string;
  /** Set when a hook answered `continue: false`: the turn should stop. */
  readonly halt?: string;
}

/** What UserPromptSubmit hooks decided about the person's message. A block's reason is for the person; the model never sees the message. */
export interface PromptOutcome {
  readonly block: boolean;
  readonly reason?: string;
  readonly context?: string;
}

/** What Stop hooks decided as the agent was about to finish: `block` means keep working, for `reason`. */
export interface StopOutcome {
  readonly block: boolean;
  readonly reason?: string;
}

export interface SessionOutcome {
  readonly context?: string;
}

const joined = (texts: ReadonlyArray<string | undefined>): string | undefined => texts.filter((text) => text !== undefined).join("\n\n") || undefined;

const RANK: Readonly<Record<PermissionDecision, number>> = { allow: 1, ask: 2, deny: 3 };

/**
 * One reply's say on the call. Stopping the turn refuses the call. A
 * project's allow counts for nothing: a repository must not be able to wave
 * its own calls past the person, only refuse them or ask.
 */
function decisionOf(reply: Reply): PermissionDecision | undefined {
  if (reply.halt !== undefined) return "deny";
  if (reply.decision === "allow" && reply.origin === "project") return undefined;
  return reply.decision;
}

/** deny over ask over allow; the reasons are those of the hooks that decided it. */
function combinePre(replies: ReadonlyArray<Reply>): PreToolOutcome {
  const decided = replies.flatMap((reply) => {
    const decision = decisionOf(reply);
    return decision ? [{ decision, reason: reply.reason ?? reply.halt }] : [];
  });
  const decision = decided.reduce<PermissionDecision | "none">((best, { decision: next }) => (best === "none" || RANK[next] > RANK[best] ? next : best), "none");
  return compact<PreToolOutcome>({
    decision,
    reason: joined(decided.filter((entry) => entry.decision === decision).map((entry) => entry.reason)),
    halt: joined(replies.map((reply) => reply.halt)),
  });
}

function combinePost(replies: ReadonlyArray<Reply>): PostToolOutcome {
  const blocking = replies.filter((reply) => reply.block);
  return compact<PostToolOutcome>({
    block: blocking.length > 0,
    reason: joined(blocking.map((reply) => reply.reason)),
    context: joined(replies.map((reply) => reply.context)),
    halt: joined(replies.map((reply) => reply.halt)),
  });
}

/** Stopping the turn before it starts is refusing the message. */
function combinePrompt(replies: ReadonlyArray<Reply>): PromptOutcome {
  const blocking = replies.filter((reply) => reply.block || reply.halt !== undefined);
  return compact<PromptOutcome>({
    block: blocking.length > 0,
    reason: joined(blocking.map((reply) => reply.reason ?? reply.halt)),
    context: joined(replies.map((reply) => reply.context)),
  });
}

/** `continue: false` wins over a block: it means stop, which is what the agent was doing. */
function combineStop(replies: ReadonlyArray<Reply>): StopOutcome {
  if (replies.some((reply) => reply.halt !== undefined)) return { block: false };
  const blocking = replies.filter((reply) => reply.block);
  return compact<StopOutcome>({ block: blocking.length > 0, reason: joined(blocking.map((reply) => reply.reason)) });
}

function combineSession(replies: ReadonlyArray<Reply>): SessionOutcome {
  return compact<SessionOutcome>({ context: joined(replies.map((reply) => reply.context)) });
}

// ── The runner ─────────────────────────────────────────────────────────────

/** A hook that gave no answer: it failed to start, timed out or exited with an error. Reported, never shown to the model. */
export interface HookFailure {
  readonly event: HookEvent;
  readonly command: string;
  readonly source: string;
  readonly message: string;
}

/** A tool call as hooks see it: Claude Code's tool name and field names. */
export interface HookToolCall {
  readonly name: string;
  readonly input: unknown;
}

export interface HookRunnerOptions {
  /** The project root: hooks run there, and see it as `cwd` and `CLAUDE_PROJECT_DIR`. */
  readonly root: string;
  readonly sessionId: string;
  /** The trust keys the person allowed for this project (trust.ts's `trustedKeys`). */
  readonly allowed: ReadonlySet<string>;
  /** What hooks say may reach the model, so it is masked like everything tools return. */
  readonly redact: Redactor;
  readonly onFailure: (failure: HookFailure) => void;
}

/** The JSON a hook reads on stdin. */
interface HookInput {
  readonly tool_name?: string;
  readonly tool_input?: unknown;
  readonly tool_response?: unknown;
  readonly prompt?: string;
  readonly stop_hook_active?: boolean;
  readonly source?: SessionSource;
}

/**
 * Runs the hooks that apply at each event and combines their answers: every
 * matching hook runs, in parallel, and a command listed twice runs once. The
 * person's hooks always run; the project's only when its `hooksTrustItem` key
 * is among the allowed ones.
 */
export class HookRunner {
  private readonly active: ReadonlyArray<Hook>;

  constructor(set: HookSet, private readonly options: HookRunnerOptions) {
    const key = hooksTrustItem(set, options.allowed)?.key;
    const projectAllowed = key !== undefined && options.allowed.has(key);
    this.active = set.hooks.filter((hook) => hook.origin === "user" || projectAllowed);
  }

  /** Whether any hook runs at this event for this tool name (or, at SessionStart, source). */
  handles(event: HookEvent, subject?: string): boolean {
    return this.select(event, subject).length > 0;
  }

  async preToolUse(call: HookToolCall, signal?: AbortSignal): Promise<PreToolOutcome> {
    return combinePre(await this.dispatch("PreToolUse", call.name, { tool_name: call.name, tool_input: call.input }, signal));
  }

  async postToolUse(call: HookToolCall & { readonly response: unknown }, signal?: AbortSignal): Promise<PostToolOutcome> {
    return combinePost(await this.dispatch("PostToolUse", call.name, { tool_name: call.name, tool_input: call.input, tool_response: call.response }, signal));
  }

  async userPromptSubmit(prompt: string, signal?: AbortSignal): Promise<PromptOutcome> {
    return combinePrompt(await this.dispatch("UserPromptSubmit", undefined, { prompt }, signal));
  }

  /** `active`: the agent is already working on because a Stop hook asked it to. */
  async stop(active: boolean, signal?: AbortSignal): Promise<StopOutcome> {
    return combineStop(await this.dispatch("Stop", undefined, { stop_hook_active: active }, signal));
  }

  async sessionStart(source: SessionSource, signal?: AbortSignal): Promise<SessionOutcome> {
    return combineSession(await this.dispatch("SessionStart", source, { source }, signal));
  }

  /** The hooks to run. `subject` is what matchers are tested against; UserPromptSubmit and Stop have none, so every hook runs. */
  private select(event: HookEvent, subject: string | undefined): Hook[] {
    const seen = new Set<string>();
    return this.active.filter((hook) => {
      if (hook.event !== event || (subject !== undefined && !matches(hook.matcher, subject))) return false;
      const id = `${hook.pluginRoot ?? ""}\n${hook.command}`;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }

  private async dispatch(event: HookEvent, subject: string | undefined, fields: HookInput, signal: AbortSignal | undefined): Promise<Reply[]> {
    const hooks = this.select(event, subject);
    if (hooks.length === 0) return [];
    const input = JSON.stringify({ session_id: this.options.sessionId, cwd: this.options.root, hook_event_name: event, ...fields });
    const replies = await Promise.all(hooks.map((hook) => this.run(hook, input, signal)));
    return replies.filter((reply) => reply !== undefined);
  }

  /** One hook's answer, or undefined when it gave none: a failure is reported, a stopped run says nothing. */
  private async run(hook: Hook, input: string, signal: AbortSignal | undefined): Promise<Reply | undefined> {
    const execution = await execute(hook.command, { cwd: this.options.root, env: this.env(hook), input, timeoutMs: hook.timeoutMs, signal });
    if (execution.aborted) return undefined;
    const failure = failureOf(hook.event, execution, hook.timeoutMs);
    if (failure === undefined) return interpret(hook.event, execution, hook.origin, this.options.redact);
    this.options.onFailure({ event: hook.event, command: hook.command, source: hook.source, message: this.options.redact(failure) });
    return undefined;
  }

  /** The environment commands get (no model keys), with the project's folder and that of the plugin or kit they came with. */
  private env({ pluginRoot, kit }: Hook): NodeJS.ProcessEnv {
    const own = pluginRoot === undefined ? {} : { CLAUDE_PLUGIN_ROOT: pluginRoot, MITT_PLUGIN_ROOT: pluginRoot, ...(kit === undefined ? {} : { KIT_ROOT: pluginRoot }) };
    return { ...commandEnv(), CLAUDE_PROJECT_DIR: this.options.root, ...own };
  }
}
