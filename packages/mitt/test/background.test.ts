import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test, type TestContext } from "node:test";
import type { DaemonClient } from "mitt-daemon/client";
import { commandsPlugin } from "mitt-daemon/plugins/commands";
import { pluginContext } from "../../mitt-daemon/test/fixtures/context.js";
import { Background, commandsOf } from "../agents/coder/background.js";
import { StoppableCalls } from "../agents/coder/stoppable.js";
import type { AnyTool } from "../agents/coder/tools/index.js";
import { bashOutputTool, bashTool } from "../agents/coder/tools/shell.js";
import { agentsComputer, unwatched } from "../src/project/computer.js";
import { Workspace } from "../src/project/workspace.js";

const scratch = await mkdtemp(join(tmpdir(), "mitt-background-"));
after(() => rm(scratch, { recursive: true, force: true }));
const ALLOWED = { permission: { bash: { "*": "allow" } } } as const;

interface Answer {
  readonly status: string;
  readonly data: string;
  readonly message?: string;
}
const using = (tool: AnyTool, input: unknown, signal?: AbortSignal, uid = "c1") =>
  tool.do(input, undefined as never, undefined as never, signal, undefined as never, { uid } as never) as Promise<Answer>;

/** A session's tools for commands, over the daemon's own plugin. */
async function session(t: TestContext) {
  const plugin = commandsPlugin({ computer: agentsComputer, env: unwatched });
  const root = await mkdtemp(join(scratch, "project-"));
  await plugin.start!(pluginContext(await mkdtemp(join(scratch, "home-")), { thread: async (threadId) => ({ workspace: { instanceId: "p1", projectRoot: root, root, threadId } }) }));
  t.after(() => plugin.stop!());
  const daemon = { call: (name: string, params: unknown, signal = new AbortController().signal) => plugin.methods![name.replace("commands.", "")]!(params, { signal }) } as unknown as Pick<DaemonClient, "call">;
  const commands = commandsOf(daemon, "t1");
  const ws = await Workspace.open(root);
  const bash = bashTool(ws, ALLOWED, undefined, commands) as AnyTool;
  const output = bashOutputTool(commands) as AnyTool;
  return {
    commands,
    bash: (command: string) => using(bash, { command, background: true, description: "For the test" }),
    output: (input: object) => using(output, input),
    byPerson: (id: string) => daemon.call("commands.stop", { threadId: "t1", id }),
  };
}

test("bash starts a command that goes on, and bash_output reads and stops it, in whichever turn", async (t) => {
  const { bash, output } = await session(t);
  const started = await bash("echo listening; sleep 60");
  assert.equal(started.status, "success", started.message);
  assert.match(started.data, /listening\n\[running in the background as bg1: bash_output/);
  assert.match((await bash("echo done")).data, /done\n\[exit code 0\]$/, "one that exits at once just reports");
  const failing = await bash("echo broken >&2; exit 3");
  assert.deepEqual([failing.status, failing.message, failing.data.split("\n").slice(1)], ["error", "Command failed (exit code 3).", ["broken", "[exit code 3]"]]);
  assert.match((await bash("sleep 9 >/dev/null 2>&1 & echo off")).data, /off\n\[exit code 0; what it had left running was stopped\]$/);

  assert.match((await output({ id: "bg1" })).data, /\(nothing new\)\n\[running\]$/);
  assert.match((await output({ id: "bg1", stop: true })).data, /\[stopped\]$/);
  const unknown = await output({ id: "bg9" });
  assert.deepEqual([unknown.status, unknown.message], ["error", "No background command bg9. There are: bg1, bg2, bg3, bg4."]);
});

test("a server's address is told as soon as it is known", async (t) => {
  const { bash } = await session(t);
  const { data } = await bash(`node -e 'const s=require("http").createServer().listen(0,"127.0.0.1",()=>console.log("port "+s.address().port))'`);
  const port = /port (\d+)/.exec(data)![1];
  assert.ok(data.includes(`[running in the background as bg1, at http://localhost:${port}:`), data);
});

test("a turn is told what runs, and what ended since, once", async (t) => {
  const { commands, bash, byPerson } = await session(t);
  const turn = () => new Background(commands);
  assert.equal(await turn().standing(), undefined);
  await bash("sleep 60");
  await bash("sleep 60");
  await byPerson("bg2");

  const next = turn();
  const told = [await next.standing(), await next.standing()];
  assert.equal(told[1], told[0], "with every request of the turn");
  assert.match(told[0]!, /<background-commands note="[^"]+">\n- bg1, running for [^:]+: sleep 60\n- bg2, the user stopped it: sleep 60\n<\/background-commands>/);
  await next.close();
  assert.doesNotMatch((await turn().standing())!, /bg2/);
});

test("the person can stop a command, and the turn goes on; a turn that is stopped says nothing of that", async () => {
  const ws = await Workspace.open(scratch);
  let stop: (yes: boolean) => void = () => undefined;
  const asked: string[] = [];
  const over: AbortSignal[] = [];
  const calls = new StoppableCalls((uid, signal) => {
    asked.push(uid);
    over.push(signal);
    return new Promise((resolve) => (stop = resolve));
  });
  const bash = calls.tool(bashTool(ws, ALLOWED) as AnyTool);

  const long = using(bash, { command: "echo begun; sleep 60" }, new AbortController().signal, "c7");
  await new Promise((resolve) => setTimeout(resolve, 300));
  stop(true);
  const stopped = await long;
  assert.equal(stopped.status, "aborted");
  assert.match(stopped.data, /begun\n\n\[stopped\]$/);
  assert.match(stopped.message!, /^The user stopped this, and only this/);
  assert.deepEqual([asked, over[0]!.aborted], [["c7"], true]);

  const turn = new AbortController();
  const other = using(bash, { command: "sleep 60" }, turn.signal);
  turn.abort();
  assert.equal((await other).message, "The user stopped the command.");
  assert.equal((await using(bash, { command: "echo quick" })).status, "success");
  const reading = { name: "read_file" } as AnyTool;
  assert.equal(calls.tool(reading), reading, "a tool that takes no time is left as it is");
});

test("the person can stop a subagent, and the agent reads that they did", async () => {
  let stop: (yes: boolean) => void = () => undefined;
  const asked: string[] = [];
  const calls = new StoppableCalls((uid) => {
    asked.push(uid);
    return new Promise((resolve) => (stop = resolve));
  });
  let record: ((type: string, data: unknown) => Promise<void>) | undefined;
  calls.watch({ addSubscriber: (subscriber: { record: typeof record }) => (record = subscriber.record) } as never);
  const working = (signal?: AbortSignal) => new Promise((_resolve, reject) => signal?.addEventListener("abort", () => reject(new Error("Aborted"))));
  const explorer = calls.subagent({ name: "explorer", factory: async () => ({ processRequest: (_request: string, signal?: AbortSignal) => working(signal) }) } as never);

  await record!("tool_use_start", { name: "read_file", uid: "c1" });
  await record!("tool_use_start", { name: "glove_invoke_subagent", uid: "c2" });
  const child = await explorer.factory({} as never);
  const work = child.processRequest("Look around", new AbortController().signal);
  stop(true);
  await assert.rejects(work, /The user stopped this, and only this/);
  assert.deepEqual(asked, ["c2"]);
});
