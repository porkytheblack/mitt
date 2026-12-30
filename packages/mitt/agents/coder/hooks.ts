import { resolve } from "node:path";
import type { GloveFoldArgs, ToolCallContext, ToolResultData } from "glove-core";
import type { HookRunner, PostToolOutcome, PreToolOutcome, SessionSource } from "../../src/project/hooks.js";
import { HOOK_HALTED_EVENT } from "../../src/protocol.js";
import type { RunContext } from "./run-context.js";
import { fail, type AnyTool } from "../../src/tools/result.js";

/**
 * The person's and the project's hooks (src/project/hooks.ts) applied to
 * Mitt's tools and turns. Hooks are written against Claude Code's tools,
 * so every call is shown to them under Claude Code's tool name and, where
 * Mitt's fields differ, Claude Code's field names.
 */

// ── Claude Code's names ────────────────────────────────────────────────────

/** Mitt's tools under Claude Code's names, for matchers like `Write|Edit`. */
const CLAUDE_NAMES: ReadonlyMap<string, string> = new Map([
  ["read_file", "Read"],
  ["view_image", "Read"],
  ["write_file", "Write"],
  ["edit_file", "Edit"],
  ["bash", "Bash"],
  ["run_checks", "Bash"],
  ["grep", "Grep"],
  ["list", "Glob"],
  ["web_fetch", "WebFetch"],
  ["web_search", "WebSearch"],
]);

/** Claude Code's name for a tool. One it has no match for stays as it is; an MCP server's, `mcp__server__tool`, is the same in both. */
export function claudeToolName(name: string): string {
  return CLAUDE_NAMES.get(name) ?? name;
}

type Fields = Readonly<Record<string, unknown>>;

export interface InputContext {
  /** The project root: Claude Code's file tools take absolute paths. */
  readonly root: string;
  /** The project's checks, so a Bash hook sees the commands run_checks would run. */
  readonly checks: Readonly<Record<string, string>>;
}

const absolute = (root: string, path: unknown): unknown => (typeof path === "string" ? resolve(root, path) : path);

const withFilePath = ({ path, ...rest }: Fields, { root }: InputContext): Fields => ({ file_path: absolute(root, path), ...rest });

function checkCommands(names: unknown, checks: Readonly<Record<string, string>>): string[] {
  const wanted = Array.isArray(names) && names.length > 0 ? names : Object.keys(checks);
  return wanted.map((name) => (typeof name === "string" && Object.hasOwn(checks, name) ? checks[name] : undefined)).filter((command) => command !== undefined);
}

/** Mitt's inputs in Claude Code's field names, for the tools whose fields differ. */
const CLAUDE_INPUTS: ReadonlyMap<string, (input: Fields, context: InputContext) => Fields> = new Map([
  ["read_file", withFilePath],
  ["view_image", withFilePath],
  ["write_file", withFilePath],
  ["edit_file", withFilePath],
  ["grep", ({ path, include, ignore_case, ...rest }: Fields, { root }: InputContext) => ({
    ...rest,
    ...(path !== undefined ? { path: absolute(root, path) } : {}),
    ...(include !== undefined ? { glob: include } : {}),
    ...(ignore_case !== undefined ? { "-i": ignore_case } : {}),
  })],
  ["list", ({ path, pattern }: Fields, { root }: InputContext) => ({ pattern: pattern ?? "**/*", path: absolute(root, path ?? ".") })],
  ["bash", ({ timeout_ms, ...rest }: Fields) => ({ ...rest, ...(timeout_ms !== undefined ? { timeout: timeout_ms } : {}) })],
  ["run_checks", ({ names }: Fields, { checks }: InputContext) => ({ command: checkCommands(names, checks).join("\n") })],
]);

/** A call's input as a hook reads it: `file_path` (absolute) for `path`, Bash's `command` for run_checks, and so on. */
export function claudeToolInput(name: string, input: unknown, context: InputContext): unknown {
  const convert = CLAUDE_INPUTS.get(name);
  return convert && typeof input === "object" && input !== null && !Array.isArray(input) ? convert(input as Fields, context) : input;
}

// ── Tools ──────────────────────────────────────────────────────────────────

export interface ToolHookOptions {
  readonly runner: HookRunner;
  /** The project root, for Claude Code's absolute paths. */
  readonly root: string;
  /** The project's checks (mitt.json's `checks`), which run_checks shows to Bash hooks as commands. */
  readonly checks?: Readonly<Record<string, string>>;
  /** Stops the hooks' commands when the run stops; a tool's own signal takes over where Glove gives one. */
  readonly signal?: AbortSignal;
  /** Called when a hook answers `continue: false`, with its reason: the turn should stop. */
  readonly onHalt: (reason: string) => void;
}

/** The most PreToolUse outcomes kept waiting for `do`: a call that's refused or invalid never reaches `do` to collect its own. */
const KEPT_OUTCOMES = 64;

/** The tool's own answer to whether this call needs the person's approval. */
async function needsApproval<I>(tool: GloveFoldArgs<I>, input: I, call?: ToolCallContext): Promise<boolean> {
  const gate = tool.requiresPermission;
  return typeof gate === "function" ? Boolean(await gate(input, call)) : Boolean(gate);
}

function refusedByHook(reason: string | undefined): ToolResultData {
  return fail(`A hook blocked this call${reason ? `: ${reason}` : "."}`);
}

/** The model reads a successful result's `data`, so what PostToolUse hooks say is added there. */
function withHookNotes(result: ToolResultData, post: PostToolOutcome): ToolResultData {
  const notes = [
    post.block ? `A hook flagged this result${post.reason ? `: ${post.reason}` : "."}` : undefined,
    post.context ? `Context from a hook:\n${post.context}` : undefined,
  ].filter((note) => note !== undefined);
  if (notes.length === 0) return result;
  const shown = typeof result.data === "string" ? result.data : result.data == null ? "" : JSON.stringify(result.data);
  return { ...result, data: [shown, ...notes].filter(Boolean).join("\n\n") };
}

/**
 * A tool with the hooks that match it around every call.
 *
 * Glove awaits `requiresPermission(input, call)` once per call, before it
 * validates the input, looks for a stored answer or asks the person, and
 * calls `do` after that with the same `call.uid`. So PreToolUse runs in
 * `requiresPermission`, the one place `ask` and `allow` can still change
 * whether the person is asked, and its outcome is kept under the call's uid
 * for `do`; the hooks run once per call. `deny` skips the approval (there is
 * nothing to approve) and `do` answers with the hook's reason without running
 * the tool. `ask` needs the approval even where the tool wouldn't; `allow`
 * (only ever from the person's own hooks) waives one it would. `do` runs the
 * hooks itself only when no outcome is waiting: a caller that runs the tool
 * without asking `requiresPermission`, or a call resumed in another run. An
 * outcome stays kept if the tool throws, so Glove's retry doesn't run the
 * hooks again.
 *
 * PostToolUse runs after a successful result, and what it says is added to
 * the result the model reads. Wrap this outermost, over auto mode's reviewer,
 * so a hook's `ask` reaches the person rather than the reviewer.
 */
export function hookedTool<I>(tool: GloveFoldArgs<I>, options: ToolHookOptions): GloveFoldArgs<I> {
  const { runner } = options;
  const name = claudeToolName(tool.name);
  if (!runner.handles("PreToolUse", name) && !runner.handles("PostToolUse", name)) return tool;
  const context: InputContext = { root: options.root, checks: options.checks ?? {} };
  const outcomes = new Map<string, Promise<PreToolOutcome>>();

  const pre = (input: I, call: ToolCallContext | undefined, signal: AbortSignal | undefined): Promise<PreToolOutcome> => {
    const run = () => runner.preToolUse({ name, input: claudeToolInput(tool.name, input, context) }, signal ?? options.signal);
    if (!call) return run();
    let outcome = outcomes.get(call.uid);
    if (!outcome) {
      outcome = run();
      outcomes.set(call.uid, outcome);
      if (outcomes.size > KEPT_OUTCOMES) outcomes.delete(outcomes.keys().next().value!);
    }
    return outcome;
  };
  const forget = (call: ToolCallContext | undefined) => {
    if (call) outcomes.delete(call.uid);
  };

  return {
    ...tool,
    async requiresPermission(input, call) {
      const { decision } = await pre(input, call, undefined);
      if (decision === "deny" || decision === "allow") return false;
      if (decision === "ask") return true;
      return needsApproval(tool, input, call);
    },
    async do(input, display, glove, signal, selection, call) {
      const outcome = await pre(input, call, signal);
      if (outcome.decision === "deny") {
        forget(call);
        if (outcome.halt) options.onHalt(outcome.halt);
        return refusedByHook(outcome.reason);
      }
      const result = await tool.do(input, display, glove, signal, selection, call);
      forget(call);
      if (result.status !== "success") return result;
      // What the model would read; renderData is for clients to show.
      const response = { status: result.status, data: result.data, ...(result.message !== undefined ? { message: result.message } : {}) };
      const post = await runner.postToolUse({ name, input: claudeToolInput(tool.name, input, context), response }, signal ?? options.signal);
      if (post.halt) options.onHalt(post.halt);
      return withHookNotes(result, post);
    },
  };
}

/** `hookedTool` over a list. */
export function hookedTools(tools: ReadonlyArray<AnyTool>, options: ToolHookOptions): AnyTool[] {
  return tools.map((tool) => hookedTool(tool, options));
}

/**
 * A run's tools behind its hooks. A hook that answers `continue: false` stops
 * the turn: the person's client hears why, and the daemon cancels the run.
 */
export function withHooks(tools: ReadonlyArray<AnyTool>, run: Pick<RunContext, "hooks" | "ws" | "config" | "emit" | "host">, signal: AbortSignal): AnyTool[] {
  return hookedTools(tools, {
    runner: run.hooks,
    root: run.ws.root,
    checks: run.config.checks,
    signal,
    onHalt: (reason) => {
      run.emit({ type: HOOK_HALTED_EVENT, data: { reason } });
      void run.host.stopRun();
    },
  });
}

// ── Turns ──────────────────────────────────────────────────────────────────

/** What becomes of the person's message once UserPromptSubmit hooks have run. */
export type PromptHookResult =
  /** Refused: show the person `reason`. The message goes no further. */
  | { readonly block: true; readonly reason: string }
  /** It goes ahead, with `context`, when hooks gave some, to put in front of the model beside it. */
  | { readonly block: false; readonly context?: string };

export async function promptHooks(runner: HookRunner, text: string, signal?: AbortSignal): Promise<PromptHookResult> {
  const outcome = await runner.userPromptSubmit(text, signal);
  if (outcome.block) return { block: true, reason: outcome.reason ?? "A hook blocked this message." };
  return outcome.context ? { block: false, context: `Hooks added this context to the person's message:\n${outcome.context}` } : { block: false };
}

/** Whether the agent may finish once Stop hooks have run, and if not, the message that sets it back to work. */
export type StopHookResult = { readonly keepWorking: false } | { readonly keepWorking: true; readonly message: string };

/**
 * `active` is true when the agent is already working on because a Stop hook
 * asked it to: hooks read it as `stop_hook_active` so they don't ask forever.
 */
export async function stopHooks(runner: HookRunner, { active }: { readonly active: boolean }, signal?: AbortSignal): Promise<StopHookResult> {
  const outcome = await runner.stop(active, signal);
  if (!outcome.block) return { keepWorking: false };
  return { keepWorking: true, message: `A hook asked you to keep working before you finish${outcome.reason ? `: ${outcome.reason}` : "."}` };
}

/** How many times Stop hooks may send the agent back in one turn. */
const STOP_ROUNDS = 3;

/** The Stop hooks, asked each time the agent would finish. */
export class StopRounds {
  private sent = 0;

  constructor(private readonly runner: HookRunner) {}

  /** What to send the agent back with, or undefined when it may finish. */
  async next(signal?: AbortSignal): Promise<string | undefined> {
    if (this.sent >= STOP_ROUNDS || !this.runner.handles("Stop")) return undefined;
    const verdict = await stopHooks(this.runner, { active: this.sent > 0 }, signal);
    if (!verdict.keepWorking) return undefined;
    this.sent++;
    return verdict.message;
  }
}

/** What SessionStart hooks give the model as the session starts, framed to put in front of it, or undefined when they gave nothing. */
export async function sessionStartHooks(runner: HookRunner, source: SessionSource, signal?: AbortSignal): Promise<string | undefined> {
  const { context } = await runner.sessionStart(source, signal);
  return context ? `Context from the session's start hooks:\n${context}` : undefined;
}
