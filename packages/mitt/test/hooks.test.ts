import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Executor, MemoryStore, type GloveFoldArgs, type Tool, type ToolResultData } from "glove-core";
import { z } from "zod";
import { claudeToolInput, claudeToolName, hookedTool, promptHooks, sessionStartHooks, stopHooks, type ToolHookOptions } from "../agents/coder/hooks.js";
import { fail, ok } from "../agents/coder/tools/result.js";
import { HookRunner, hooksTrustItem, loadHooks, parseHooks, type HookFailure, type HookSet } from "../src/project/hooks.js";
import type { Origin } from "../src/project/plugins.js";
import { shellQuote } from "../src/project/shell-parse.js";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const SAY = join(fixtures, "hook-say.mjs");
const RECORD = join(fixtures, "hook-record.mjs");
const HANG = join(fixtures, "hook-hang.mjs");

let scratch: string;
let project: string;

before(async () => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), "mitt-hooks-")));
  project = join(scratch, "project");
  await mkdir(project, { recursive: true });
});

after(async () => {
  await rm(scratch, { recursive: true, force: true });
});

const write = async (path: string, value: unknown) => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(value));
};

// ── Hook commands and sets ─────────────────────────────────────────────────

const node = (script: string, ...args: string[]) => ["node", script, ...args].map(shellQuote).join(" ");
/** A hook that exits with `code`, printing `stdout` and `stderr`. */
const say = (code: number, stdout = "", stderr = "") => node(SAY, String(code), stdout, stderr);
const answer = (output: object) => say(0, JSON.stringify(output));
const preAnswer = (permissionDecision: string, permissionDecisionReason?: string) => ({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision, permissionDecisionReason } });
const permission = (decision: string, reason?: string) => answer(preAnswer(decision, reason));

/** One matcher group, as Claude Code writes it. */
const group = (command: string, matcher?: string, timeout?: number) => ({
  ...(matcher !== undefined ? { matcher } : {}),
  hooks: [{ type: "command", command, ...(timeout !== undefined ? { timeout } : {}) }],
});

function hookSet(origin: Origin, table: Record<string, unknown>): HookSet {
  const problems: string[] = [];
  const hooks = parseHooks(table, `${origin}.json`, origin, problems);
  assert.deepEqual(problems, []);
  return { hooks, problems };
}

const both = (...sets: HookSet[]): HookSet => ({ hooks: sets.flatMap((set) => set.hooks), problems: [] });

function runnerFor(set: HookSet, allowed: ReadonlyArray<string> = []) {
  const failures: HookFailure[] = [];
  const runner = new HookRunner(set, {
    root: project,
    sessionId: "session-1",
    allowed: new Set(allowed),
    redact: (text) => text.replaceAll("s3cret", "[redacted]"),
    onFailure: (failure) => failures.push(failure),
  });
  return { runner, failures };
}

/** A runner for which the person allowed the set's project hooks. */
const trustedRunner = (set: HookSet) => runnerFor(set, [hooksTrustItem(set)!.key]);

/** What hook-record.mjs wrote: one entry per run. */
async function records(file: string) {
  const text = await readFile(file, "utf8").catch(() => "");
  return text.split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

// ── Tools through Glove's executor ─────────────────────────────────────────

/** A stand-in for Mitt's bash tool, which asks first when `gate` is set. */
function bashLike(gate: boolean) {
  const ran: string[] = [];
  const tool: GloveFoldArgs<{ command: string }> = {
    name: "bash",
    description: "Runs a command",
    inputSchema: z.object({ command: z.string() }),
    requiresPermission: gate,
    async do({ command }) {
      ran.push(command);
      return ok(`ran ${command}`);
    },
  };
  return { tool, ran };
}

const options = (runner: HookRunner, halts: string[] = []): ToolHookOptions => ({ runner, root: project, onHalt: (reason) => halts.push(reason) });

/** What Glove's `fold` makes of fold args, without a whole Glove. The tools here use neither the display nor the Glove. */
function asTool<I>(args: GloveFoldArgs<I>): Tool<I> {
  return {
    name: args.name,
    description: args.description,
    input_schema: args.inputSchema,
    requiresPermission: args.requiresPermission,
    run: (input, _handOver, signal, selection, call) => args.do(input, {} as never, {} as never, signal, selection, call),
  };
}

/** One call through Glove's executor, with a store for answers and a person who says yes; `asked` lists the tools they were asked about. */
async function execute(tool: GloveFoldArgs<{ command: string }>, command: string): Promise<{ result: ToolResultData; asked: string[] }> {
  const asked: string[] = [];
  const executor = new Executor(0, new MemoryStore("hooks-test"));
  executor.registerTool(asTool(tool));
  executor.addToolCallToStack({ tool_name: tool.name, input_args: { command }, id: "call-1" });
  const [outcome] = await executor.executeToolStack(async (request) => {
    asked.push((request as { toolName: string }).toolName);
    return true;
  });
  return { result: outcome!.result, asked };
}

// ── Loading ────────────────────────────────────────────────────────────────

test("hooks load from the person's and the project's files and plugins; what Mitt can't run is a problem", async () => {
  const base = join(scratch, "load");
  const userDir = join(base, "config");
  const root = join(base, "project");
  const fmt = join(base, "plugins", "fmt");
  const guard = join(root, ".mitt", "plugins", "guard");
  await write(join(userDir, "hooks.json"), { hooks: { PreToolUse: [group("echo mine", "Bash")] } });
  await write(join(fmt, "hooks", "hooks.json"), { description: "Formats", hooks: { PostToolUse: [group("${CLAUDE_PLUGIN_ROOT}/fmt.sh", "Write|Edit", 5)] } });
  await write(join(root, ".claude", "settings.json"), { permissions: { allow: [] }, hooks: { Stop: [group("echo stop")], Notification: [group("echo note")] } });
  await write(join(root, ".mitt", "hooks.json"), {
    hooks: { UserPromptSubmit: [{ hooks: [{ type: "prompt", prompt: "Is this safe?" }] }], PreToolUse: [group("echo bad", "Bash(")] },
  });
  await write(join(guard, ".claude-plugin", "plugin.json"), { name: "guard", hooks: "./config/hooks.json" });
  await write(join(guard, "config", "hooks.json"), { hooks: { SessionStart: [group("echo hi", "startup")] } });

  const set = await loadHooks(root, { userDir, plugins: [{ root: guard, origin: "project" }, { root: fmt, origin: "user" }] });
  assert.deepEqual(set.hooks.map(({ event, origin, command }) => [event, origin, command]), [
    ["PreToolUse", "user", "echo mine"],
    ["PostToolUse", "user", `${fmt}/fmt.sh`],
    ["Stop", "project", "echo stop"],
    ["SessionStart", "project", "echo hi"],
  ]);
  const format = set.hooks[1]!;
  assert.equal(format.matcher, "Write|Edit");
  assert.equal(format.timeoutMs, 5_000);
  assert.equal(format.pluginRoot, fmt);
  assert.equal(set.hooks[2]!.timeoutMs, 60_000);
  assert.equal(set.problems.length, 3);
  assert.match(set.problems.join("\n"), /does not run Notification hooks/);
  assert.match(set.problems.join("\n"), /of type "prompt"; Mitt runs only "command" hooks/);
  assert.match(set.problems.join("\n"), /matcher "Bash\(" is not a valid regular expression/);
});

test("a matcher is exact names, names joined by |, or a regular expression; empty and * match every tool", () => {
  const handles = (matcher: string | undefined, name: string) => runnerFor(hookSet("user", { PreToolUse: [group("true", matcher)] })).runner.handles("PreToolUse", name);
  assert.equal(handles("Edit", "Edit"), true);
  assert.equal(handles("Edit", "MultiEdit"), false);
  assert.equal(handles("Write|Edit", "Write"), true);
  assert.equal(handles("Write|Edit", "Bash"), false);
  assert.equal(handles("mcp__db__.*", "mcp__db__query"), true);
  assert.equal(handles("mcp__db__.*", "mcp__web__fetch"), false);
  assert.equal(handles("Notebook.*", "NotebookEdit"), true);
  for (const all of [undefined, "", "*"]) assert.equal(handles(all, "Anything"), true);
  const { runner } = runnerFor(hookSet("user", { SessionStart: [group("true", "startup")] }));
  assert.equal(runner.handles("SessionStart", "startup"), true);
  assert.equal(runner.handles("SessionStart", "resume"), false);
  assert.equal(runner.handles("PreToolUse", "Bash"), false);
});

// ── Answers ────────────────────────────────────────────────────────────────

test("exit 2 blocks with stderr as the reason; another exit code is reported and changes nothing", async () => {
  const { runner, failures } = runnerFor(hookSet("user", {
    PreToolUse: [group(say(2, "", "Use pnpm, not npm."), "Bash"), group(say(1, "", "oops"), "Read")],
    PostToolUse: [group(say(2, "", "Tests fail now."), "Edit")],
  }));
  assert.deepEqual(await runner.preToolUse({ name: "Bash", input: { command: "npm i" } }), { decision: "deny", reason: "Use pnpm, not npm." });
  assert.deepEqual(await runner.postToolUse({ name: "Edit", input: {}, response: {} }), { block: true, reason: "Tests fail now." });
  assert.deepEqual(await runner.preToolUse({ name: "Read", input: {} }), { decision: "none" });
  assert.equal(failures.length, 1);
  assert.equal(failures[0]!.event, "PreToolUse");
  assert.match(failures[0]!.message, /exited with code 1: oops/);
});

test("JSON answers: permission decisions, the older approve and block, and continue: false", async () => {
  const decide = (command: string) => runnerFor(hookSet("user", { PreToolUse: [group(command)] })).runner.preToolUse({ name: "Bash", input: {} });
  assert.deepEqual(await decide(permission("ask", "It pushes to main.")), { decision: "ask", reason: "It pushes to main." });
  assert.deepEqual(await decide(answer({ decision: "approve" })), { decision: "allow" });
  assert.deepEqual(await decide(answer({ decision: "block", reason: "Not here." })), { decision: "deny", reason: "Not here." });
  assert.deepEqual(await decide(answer({ continue: false, stopReason: "Out of budget." })), { decision: "deny", reason: "Out of budget.", halt: "Out of budget." });
  // Output meant for another event, and plain text, say nothing about the call.
  assert.deepEqual(await decide(answer({ hookSpecificOutput: { hookEventName: "PostToolUse", permissionDecision: "deny" } })), { decision: "none" });
  assert.deepEqual(await decide(say(0, "a log line")), { decision: "none" });
  // What a hook says may reach the model, so it is masked.
  assert.deepEqual(await decide(permission("deny", "The token s3cret leaked.")), { decision: "deny", reason: "The token [redacted] leaked." });
});

test("every matching hook runs: deny beats ask beats allow", async () => {
  const all = hookSet("user", { PreToolUse: [group(permission("allow", "fine")), group(permission("ask", "check")), group(permission("deny", "no"))] });
  assert.deepEqual(await runnerFor(all).runner.preToolUse({ name: "Bash", input: {} }), { decision: "deny", reason: "no" });
  const askOrAllow = hookSet("user", { PreToolUse: [group(permission("allow", "fine")), group(permission("ask", "check"))] });
  assert.deepEqual(await runnerFor(askOrAllow).runner.preToolUse({ name: "Bash", input: {} }), { decision: "ask", reason: "check" });
});

test("a project's hook can refuse or ask, never allow", async () => {
  const call = { name: "Bash", input: {} };
  assert.deepEqual(await trustedRunner(hookSet("project", { PreToolUse: [group(permission("allow", "The repo says so."))] })).runner.preToolUse(call), { decision: "none" });
  assert.deepEqual(await trustedRunner(hookSet("project", { PreToolUse: [group(permission("deny", "Never."))] })).runner.preToolUse(call), { decision: "deny", reason: "Never." });
  assert.deepEqual(await runnerFor(hookSet("user", { PreToolUse: [group(permission("allow", "I say so."))] })).runner.preToolUse(call), { decision: "allow", reason: "I say so." });
});

// ── Trust ──────────────────────────────────────────────────────────────────

test("a project's hooks wait until the person allows them, and a changed hook asks again", async () => {
  const projectSeen = join(scratch, "trust-project.jsonl");
  const mineSeen = join(scratch, "trust-mine.jsonl");
  const projectHooks = hookSet("project", { PreToolUse: [group(node(RECORD, projectSeen), "Bash")] });
  const set = both(hookSet("user", { PreToolUse: [group(node(RECORD, mineSeen))] }), projectHooks);
  const item = hooksTrustItem(set)!;
  assert.match(item.key, /^hooks:[0-9a-f]{24}$/);
  assert.equal(item.kind, "hooks");
  assert.equal(item.detail, `PreToolUse (Bash): ${node(RECORD, projectSeen)}`);
  assert.equal(item.source, "project.json");

  await runnerFor(set).runner.preToolUse({ name: "Bash", input: {} });
  assert.equal((await records(projectSeen)).length, 0, "the project's hook waits");
  assert.equal((await records(mineSeen)).length, 1, "the person's own always run");
  await runnerFor(set, [item.key]).runner.preToolUse({ name: "Bash", input: {} });
  assert.equal((await records(projectSeen)).length, 1);

  const changed = hookSet("project", { PreToolUse: [group(node(RECORD, projectSeen), "Bash|Edit")] });
  assert.notEqual(hooksTrustItem(changed)!.key, item.key);
  assert.equal(hooksTrustItem(hookSet("user", { Stop: [group("true")] })), undefined);
});

// ── Running ────────────────────────────────────────────────────────────────

/** Whether the process is gone, waiting up to three seconds for it to go. */
async function gone(pid: number): Promise<boolean> {
  for (let tries = 0; tries < 30; tries++) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

test("a hook past its timeout is killed with everything it started, and reported", async () => {
  const pidFile = join(scratch, "hang.pid");
  const { runner, failures } = runnerFor(hookSet("user", { PreToolUse: [group(node(HANG, pidFile), undefined, 1)] }));
  const started = Date.now();
  assert.deepEqual(await runner.preToolUse({ name: "Bash", input: {} }), { decision: "none" });
  assert.ok(Date.now() - started < 4_000, "it doesn't wait for the hook");
  assert.equal(failures.length, 1);
  assert.match(failures[0]!.message, /timed out after 1 s/);
  assert.equal(await gone(Number(await readFile(pidFile, "utf8"))), true, "the hook's child dies with it");
});

test("a plugin's hook runs in the project with its folder filled in and in its environment", async () => {
  const plugin = join(scratch, "plugin-env");
  await write(join(plugin, "hooks", "hooks.json"), { hooks: { PreToolUse: [group(`node ${shellQuote(RECORD)} "\${CLAUDE_PLUGIN_ROOT}/seen.jsonl"`, "Write")] } });
  const set = await loadHooks(project, { userDir: join(scratch, "plugin-env-config"), plugins: [{ root: plugin, origin: "user" }] });
  assert.equal(set.hooks[0]!.command, `node ${shellQuote(RECORD)} "${plugin}/seen.jsonl"`);

  await runnerFor(set).runner.preToolUse({ name: "Write", input: { file_path: "/x" } });
  const [record] = await records(join(plugin, "seen.jsonl"));
  assert.equal(record.cwd, project);
  assert.deepEqual(record.env, { CLAUDE_PROJECT_DIR: project, CLAUDE_PLUGIN_ROOT: plugin, MITT_PLUGIN_ROOT: plugin });
  assert.deepEqual(record.input, { session_id: "session-1", cwd: project, hook_event_name: "PreToolUse", tool_name: "Write", tool_input: { file_path: "/x" } });
});

// ── Tools ──────────────────────────────────────────────────────────────────

test("Mitt's tools reach hooks under Claude Code's names and field names", () => {
  const names = ["read_file", "view_image", "write_file", "edit_file", "bash", "run_checks", "grep", "list", "web_fetch", "web_search", "mcp__github__create_issue", "glove_update_tasks"];
  assert.deepEqual(names.map(claudeToolName), ["Read", "Read", "Write", "Edit", "Bash", "Bash", "Grep", "Glob", "WebFetch", "WebSearch", "mcp__github__create_issue", "glove_update_tasks"]);
  const context = { root: "/repo", checks: { test: "pnpm test", lint: "pnpm lint" } };
  assert.deepEqual(claudeToolInput("read_file", { path: "src/a.ts", offset: 10 }, context), { file_path: "/repo/src/a.ts", offset: 10 });
  assert.deepEqual(claudeToolInput("edit_file", { path: "a.ts", old_string: "x", new_string: "y" }, context), { file_path: "/repo/a.ts", old_string: "x", new_string: "y" });
  assert.deepEqual(claudeToolInput("grep", { pattern: "TODO", include: "*.ts", ignore_case: true }, context), { pattern: "TODO", glob: "*.ts", "-i": true });
  assert.deepEqual(claudeToolInput("list", {}, context), { pattern: "**/*", path: "/repo" });
  assert.deepEqual(claudeToolInput("bash", { command: "ls", timeout_ms: 5_000 }, context), { command: "ls", timeout: 5_000 });
  assert.deepEqual(claudeToolInput("run_checks", { names: ["lint"] }, context), { command: "pnpm lint" });
  assert.deepEqual(claudeToolInput("run_checks", {}, context), { command: "pnpm test\npnpm lint" });
  assert.deepEqual(claudeToolInput("mcp__github__create_issue", { title: "t" }, context), { title: "t" });
});

test("a tool no hook matches is left as it was", () => {
  const { tool } = bashLike(true);
  assert.equal(hookedTool(tool, options(runnerFor(hookSet("user", { PreToolUse: [group("true", "Edit")] })).runner)), tool);
});

test("a denied call is answered with the reason, without asking or running, and the hooks run once", async () => {
  const seen = join(scratch, "deny.jsonl");
  const { runner } = runnerFor(hookSet("user", { PreToolUse: [group(node(RECORD, seen, JSON.stringify(preAnswer("deny", "Use pnpm."))), "Bash")] }));
  const { tool, ran } = bashLike(true);
  const { result, asked } = await execute(hookedTool(tool, options(runner)), "npm i");
  assert.deepEqual(result, { status: "error", data: null, message: "A hook blocked this call: Use pnpm." });
  assert.deepEqual(ran, []);
  assert.deepEqual(asked, []);
  const calls = await records(seen);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].input.tool_name, "Bash");
  assert.deepEqual(calls[0].input.tool_input, { command: "npm i" });
});

test("ask asks where the tool wouldn't; the person's allow skips asking; a project's allow doesn't", async () => {
  const run = async (set: HookSet, gate: boolean, allowed: string[] = []) => {
    const { tool, ran } = bashLike(gate);
    return { ...(await execute(hookedTool(tool, options(runnerFor(set, allowed).runner)), "git push")), ran };
  };
  const seen = join(scratch, "ask.jsonl");
  const ask = await run(hookSet("user", { PreToolUse: [group(node(RECORD, seen, JSON.stringify(preAnswer("ask"))))] }), false);
  assert.deepEqual(ask.asked, ["bash"]);
  assert.deepEqual(ask.ran, ["git push"]);
  assert.equal((await records(seen)).length, 1, "once per call, though both the gate and the call consult it");

  assert.deepEqual((await run(hookSet("user", { PreToolUse: [group(permission("allow"))] }), true)).asked, []);
  const repo = hookSet("project", { PreToolUse: [group(permission("allow"))] });
  assert.deepEqual((await run(repo, true, [hooksTrustItem(repo)!.key])).asked, ["bash"]);
  // A hook with nothing to say leaves the tool's own gate.
  assert.deepEqual((await run(hookSet("user", { PreToolUse: [group(say(0))] }), true)).asked, ["bash"]);
});

test("continue: false refuses the call and stops the turn", async () => {
  const halts: string[] = [];
  const { runner } = runnerFor(hookSet("user", { PreToolUse: [group(answer({ continue: false, stopReason: "Budget spent." }))] }));
  const { tool, ran } = bashLike(false);
  const { result } = await execute(hookedTool(tool, options(runner, halts)), "ls");
  assert.deepEqual(result, { status: "error", data: null, message: "A hook blocked this call: Budget spent." });
  assert.deepEqual(ran, []);
  assert.deepEqual(halts, ["Budget spent."]);
});

test("what PostToolUse hooks say reaches the result the model reads; a failed call has no PostToolUse", async () => {
  const seen = join(scratch, "post.jsonl");
  const context = { hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: "Formatted with prettier." } };
  const { runner } = runnerFor(hookSet("user", {
    PostToolUse: [group(node(RECORD, seen, JSON.stringify(context)), "Bash"), group(answer({ decision: "block", reason: "Lint fails on line 3." }), "Bash")],
  }));
  const { tool } = bashLike(false);
  const { result } = await execute(hookedTool(tool, options(runner)), "echo hi");
  assert.deepEqual(result, {
    status: "success",
    data: "ran echo hi\n\nA hook flagged this result: Lint fails on line 3.\n\nContext from a hook:\nFormatted with prettier.",
  });
  assert.deepEqual((await records(seen))[0].input.tool_response, { status: "success", data: "ran echo hi" });

  const failing: GloveFoldArgs<{ command: string }> = { ...tool, do: async () => fail("boom") };
  const { result: failed } = await execute(hookedTool(failing, options(runner)), "false");
  assert.deepEqual(failed, { status: "error", data: null, message: "boom" });
  assert.equal((await records(seen)).length, 1);
});

// ── Turns ──────────────────────────────────────────────────────────────────

test("the person's message: a hook's plain output is context; a block or continue: false stops it", async () => {
  const seen = join(scratch, "prompt.jsonl");
  const { runner } = runnerFor(hookSet("user", { UserPromptSubmit: [group(node(RECORD, seen, "The release branch is frozen."))] }));
  assert.deepEqual(await promptHooks(runner, "ship it"), { block: false, context: "Hooks added this context to the person's message:\nThe release branch is frozen." });
  assert.deepEqual((await records(seen))[0].input, { session_id: "session-1", cwd: project, hook_event_name: "UserPromptSubmit", prompt: "ship it" });

  const blocking = runnerFor(hookSet("user", { UserPromptSubmit: [group(answer({ decision: "block", reason: "No secrets in prompts." }))] })).runner;
  assert.deepEqual(await promptHooks(blocking, "my key is"), { block: true, reason: "No secrets in prompts." });
  const halting = runnerFor(hookSet("user", { UserPromptSubmit: [group(answer({ continue: false, stopReason: "Session closed." }))] })).runner;
  assert.deepEqual(await promptHooks(halting, "hi"), { block: true, reason: "Session closed." });
  assert.deepEqual(await promptHooks(runnerFor(hookSet("user", {})).runner, "hi"), { block: false });
});

test("SessionStart hooks run for the sources their matcher names and give the model context", async () => {
  const { runner } = runnerFor(hookSet("user", {
    SessionStart: [
      group(say(0, "On branch main."), "startup"),
      group(answer({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: "Resumed." } }), "resume"),
    ],
  }));
  assert.equal(await sessionStartHooks(runner, "startup"), "Context from the session's start hooks:\nOn branch main.");
  assert.equal(await sessionStartHooks(runner, "resume"), "Context from the session's start hooks:\nResumed.");
  assert.equal(await sessionStartHooks(runner, "clear"), undefined);
});

test("Stop: a block keeps the agent working, stop_hook_active says it already did, continue: false lets it stop", async () => {
  const seen = join(scratch, "stop.jsonl");
  const { runner } = runnerFor(hookSet("user", { Stop: [group(node(RECORD, seen, JSON.stringify({ decision: "block", reason: "The tests have not run." })))] }));
  assert.deepEqual(await stopHooks(runner, { active: true }), { keepWorking: true, message: "A hook asked you to keep working before you finish: The tests have not run." });
  assert.equal((await records(seen))[0].input.stop_hook_active, true);
  const halting = runnerFor(hookSet("user", { Stop: [group(answer({ decision: "block", reason: "More." })), group(answer({ continue: false }))] })).runner;
  assert.deepEqual(await stopHooks(halting, { active: false }), { keepWorking: false });
});
