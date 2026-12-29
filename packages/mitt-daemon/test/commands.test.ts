import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { after, test, type TestContext } from "node:test";
import { thisComputer, type Process } from "../src/computer/index.js";
import type { DaemonEvent } from "../src/plugin.js";
import { commandsPlugin, type CommandInfo, type CommandOutput, type CommandsOptions } from "../src/plugins/commands/index.js";
import { OutputLog } from "../src/plugins/commands/log.js";
import { pluginContext } from "./fixtures/context.js";

const scratch = await mkdtemp(join(tmpdir(), "mitt-commands-"));
after(() => rm(scratch, { recursive: true, force: true }));

let homes = 0;
interface Setup extends CommandsOptions {
  readonly home?: string;
  /** The threads work on a computer of their own. */
  readonly elsewhere?: boolean;
}
async function harness(t: TestContext, { home = join(scratch, `home-${++homes}`), elsewhere = false, ...options }: Setup = {}) {
  const plugin = commandsPlugin(options);
  const events: DaemonEvent[] = [];
  const root = join(scratch, "project");
  await mkdir(root, { recursive: true });
  // A computer elsewhere tells nobody the groups of what it runs.
  const away = { ...thisComputer, start: async (...asked: Parameters<typeof thisComputer.start>): Promise<Process> => ({ ...(await thisComputer.start(...asked)), group: undefined }) };
  const workspace = (threadId: string) => ({ instanceId: "p1", projectRoot: root, root, threadId, ...(elsewhere ? { elsewhere: true as const } : {}) });
  await plugin.start!(
    pluginContext(home, { emit: (event) => events.push(event), computerOf: async () => away, thread: async (threadId) => ({ workspace: workspace(threadId) }) }),
  );
  t.after(() => plugin.stop!());
  const call = <T>(method: string, params: unknown, signal = new AbortController().signal) => plugin.methods![method]!(params, { signal }) as Promise<T>;
  return {
    plugin, events, home, root,
    start: (command: string, more: object = {}) => call<CommandInfo>("start", { threadId: "t1", command, ...more }),
    read: (id: string, waitMs = 0) => call<CommandOutput>("read", { threadId: "t1", id, waitMs }),
    tail: (id: string) => call<CommandOutput>("tail", { threadId: "t1", id }),
    stop: (more: object = {}) => call<{ commands: CommandInfo[] }>("stop", { threadId: "t1", ...more }).then(({ commands }) => commands),
    list: (threadId?: string) => call<{ commands: CommandInfo[] }>("list", { threadId }).then(({ commands }) => commands),
    turn: (threadId = "t1") => ({ runId: "r1", threadId, workspace: workspace(threadId) }),
    call,
  };
}

async function until<T>(what: string, look: () => Promise<T | undefined | false>, ms = 10_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) {
    const found = await look();
    if (found) return found;
  }
  throw new Error(`Waited in vain for ${what}.`);
}

/** Serves on a free port, which it prints. */
const SERVE = `node -e 'const s=require("http").createServer((q,r)=>r.end("hi"));s.listen(0,"127.0.0.1",()=>console.log("on "+s.address().port))'`;
const portOf = (tail: (id: string) => Promise<CommandOutput>, id = "bg1"): Promise<number> => until("the server", async () => Number(/on (\d+)/.exec((await tail(id)).output)?.[1]));
const answers = (port: number) => fetch(`http://127.0.0.1:${port}/`).then((response) => response.text(), () => undefined);

test("a command goes on after the turn that started it, until it is stopped", async (t) => {
  const { plugin, start, tail, stop, list, turn, events } = await harness(t);
  await plugin.onTurnStart!(turn());
  const begun = await start(SERVE, { description: "The gallery" });
  assert.deepEqual([begun.id, begun.description, begun.ended, begun.threadId], ["bg1", "The gallery", undefined, "t1"]);
  const port = await portOf(tail);
  await plugin.onTurnEnd!({ ...turn(), status: "completed" });

  assert.equal(await answers(port), "hi");
  // It is told where it can be reached.
  const known = await until("its port", async () => (await list("t1")).find(({ ports }) => ports.length));
  assert.deepEqual(known.ports, [port]);
  assert.deepEqual(await plugin.threadState!("t1"), { commands: [known] });
  assert.deepEqual(await plugin.threadState!("t2"), {});

  const [stopped] = await stop({ id: "bg1" });
  assert.equal(stopped!.ended?.by, "person");
  assert.equal(await answers(port), undefined);
  assert.deepEqual(await plugin.threadState!("t1"), {});
  assert.deepEqual(events.map(({ type, conversationId, data }) => [type, conversationId, (data as CommandInfo).ports.length, (data as CommandInfo).ended?.by]), [
    ["commands.changed", "t1", 0, undefined],
    ["commands.changed", "t1", 1, undefined],
    ["commands.changed", "t1", 0, "person"],
  ]);
});

test("the agent reads what it hasn't read, and whoever watches reads the end without changing that", async (t) => {
  const { start, read, tail, list } = await harness(t);
  await start("echo one; sleep 0.4; echo two >&2; exit 3");
  await until("the first line", async () => (await tail("bg1")).output === "one\n");
  assert.equal((await list("t1"))[0]!.unread, true);
  assert.equal((await read("bg1")).output, "one\n");
  assert.equal((await list("t1"))[0]!.unread, false);

  const rest = await read("bg1", 5_000);
  assert.equal(rest.output, "two\n");
  assert.deepEqual([rest.command.ended?.code, rest.command.ended?.by, rest.command.unread], [3, undefined, false]);
  assert.deepEqual([(await read("bg1")).output, (await tail("bg1")).output], ["", "one\ntwo\n"]);
});

test("one that ends by itself is news for the agent until it has looked", async (t) => {
  const { start, read, list } = await harness(t);
  await start("true");
  await until("its end", async () => (await list("t1"))[0]!.ended);
  assert.equal((await list("t1"))[0]!.unread, true);
  assert.deepEqual([(await read("bg1")).command.ended?.code, (await list("t1"))[0]!.unread], [0, false]);
});

test("what a command leaves behind is stopped with it, and said", async (t) => {
  const { start, read } = await harness(t);
  await start("sleep 30 > /dev/null 2>&1 & echo started");
  const { command, output } = await read("bg1", 5_000);
  assert.deepEqual([output, command.ended?.code, command.ended?.leftRunning], ["started\n", 0, true]);
});

test("a thread runs a few at once, stops them all, and knows no other thread's", async (t) => {
  const { start, stop, call } = await harness(t, { most: 2 });
  await start("sleep 30");
  await start("sleep 30");
  await assert.rejects(start("sleep 30"), /2 background commands are running already/);
  await call("start", { threadId: "t2", command: "sleep 30" });
  assert.deepEqual((await stop({ by: "agent" })).map(({ id, ended }) => [id, ended?.by]), [["bg1", "agent"], ["bg2", "agent"]]);
  const others = await call<{ commands: CommandInfo[] }>("list", {});
  assert.deepEqual(others.commands.map(({ threadId, ended }) => [threadId, ended !== undefined]), [["t1", true], ["t1", true], ["t2", false]]);
  assert.equal((await start("true")).id, "bg3");
});

test("only the last ones that ended are kept, with what they printed", async (t) => {
  const { start, read, list, home } = await harness(t);
  for (let index = 1; index <= 13; index++) {
    await start(`echo ${index}`);
    await read(`bg${index}`, 5_000);
  }
  assert.deepEqual((await list("t1")).map(({ id }) => id), Array.from({ length: 11 }, (_, index) => `bg${index + 3}`));
  assert.equal((await readdir(join(home, "output", "t1"))).length, 11);
  await assert.rejects(read("bg1"), /No background command bg1. There are: bg3,/);
});

test("everything stops with the daemon, and the next one still knows of it", async (t) => {
  const first = await harness(t);
  await first.start(SERVE);
  const port = await portOf(first.tail);
  await first.plugin.stop!();
  assert.equal(await answers(port), undefined);

  const second = await harness(t, { home: first.home });
  const [known] = await second.list("t1");
  assert.deepEqual([known!.ended?.by, known!.unread], ["daemon", true]);
  assert.match((await second.read("bg1")).output, /^on \d+\n$/);
  assert.equal((await second.start("true")).id, "bg2");
});

test("a daemon that was killed left it running: the next one stops it, but no stranger that has its number", async (t) => {
  const { home, plugin } = await harness(t);
  await plugin.stop!();
  const orphans = [spawn("sleep", ["30"], { detached: true, stdio: "ignore" }), spawn("sleep", ["30"], { detached: true, stdio: "ignore" })];
  t.after(() => orphans.forEach((orphan) => orphan.kill("SIGKILL")));
  const record = (index: number, startedAt: Date) => ({ about: { id: `bg${index + 1}`, command: "sleep 30", startedAt: startedAt.toISOString() }, group: orphans[index]!.pid, read: 0 });
  await mkdir(join(home, "threads"), { recursive: true });
  await writeFile(join(home, "threads", "t1.json"), JSON.stringify({ threadId: "t1", commands: [record(0, new Date()), record(1, new Date(Date.now() - 3_600_000))] }));

  const { list } = await harness(t, { home });
  assert.deepEqual((await list("t1")).map(({ ended }) => ended?.by), ["daemon", "daemon"]);
  await until("the end of the orphan", async () => orphans[0]!.signalCode !== null);
  assert.equal(orphans[1]!.signalCode, null);
});

test("on a computer of its own a command stops once its thread has rested a while", async (t) => {
  const { plugin, start, list, turn } = await harness(t, { elsewhere: true, elsewhereIdleMs: 150 });
  await plugin.onTurnStart!(turn());
  assert.equal((await start("sleep 30")).elsewhere, true);
  await sleep(500);
  assert.equal((await list("t1"))[0]!.ended, undefined, "not while a turn runs");
  await plugin.onTurnEnd!({ ...turn(), status: "completed" });
  assert.equal((await until("its end", async () => (await list("t1"))[0]!.ended)).by, "idle");
});

test("only what makes sense is taken", async (t) => {
  const { call, start } = await harness(t);
  await assert.rejects(start("  "), /"command" must be/);
  await assert.rejects(call("start", { threadId: "../x", command: "true" }), /"threadId" must be/);
  await assert.rejects(call("tail", { threadId: "t1", id: "../bg1" }), /"id" must be/);
  await assert.rejects(call("read", { threadId: "t1", id: "bg1", waitMs: 90_000 }), /"waitMs" must be/);
  await assert.rejects(call("stop", { threadId: "t1", id: "bg9" }), /No background command bg9/);
  await assert.rejects(call("stop", { threadId: "t1", by: "daemon" }), /"by" must be/);
});

test("a command finds the environment it is given", async (t) => {
  const { start, read } = await harness(t, { env: () => ({ GREETING: "hello" }) });
  await start("echo $GREETING");
  assert.equal((await read("bg1", 5_000)).output, "hello\n");
});

test("a log told much at once is whole when it is read, and leaves no file of what is gone", async (t) => {
  // The disk is slow to open a file, and slowest with the oldest one.
  const { open } = fs;
  let opened = 0;
  t.mock.method(fs, "open", ((...asked: Parameters<typeof open>) => void setTimeout(() => open(...asked), Math.max(0, 80 - 10 * opened++))) as typeof open);
  const dir = join(scratch, "log-at-once");
  const log = await OutputLog.open(dir);
  const lines = Array.from({ length: 1_800 }, (_, index) => `${String(index).padStart(1_023, ".")}\n`);
  for (const line of lines) log.add(line);
  // From the last three files, of which only one is still written to.
  const { text } = await log.since(log.end - 500 * 1_024, 4_000_000);
  assert.ok(text === lines.slice(-500).join(""), "every line is there, in its place");
  await log.close();
  assert.equal((await readdir(dir)).length, 4);
});

test("a log keeps the last of what it is told, whole characters, and its places mean the same later", async () => {
  const dir = join(scratch, "log");
  const log = await OutputLog.open(dir);
  const line = `${"é".repeat(511)}\n\n`;
  for (let index = 0; index < 2_000; index++) log.add(line);
  assert.equal(log.end, 2_000 * 1_024);
  assert.equal((await log.tail(10)).text, "éééé\n\n");
  assert.equal((await log.tail(9)).text, "ééé\n\n", "half a character is none");
  assert.equal((await log.since(log.end - 3_000, 1_024)).text.split("\n\n")[1], "… 2 KB cut …");
  await log.close();
  const files = await readdir(dir);
  assert.equal(files.length, 4);
  assert.ok((await readFile(join(dir, files[0]!))).length <= 256 * 1_024 + 1_024);

  const later = await OutputLog.open(dir);
  assert.equal(later.end, log.end);
  assert.match((await later.since(0, 4_000_000)).text, /^… 1\.\d MB cut …\n\né/);
  later.add("more");
  assert.deepEqual(await later.since(log.end, 100), { text: "more", end: log.end + 4 });
  await later.close();
});
