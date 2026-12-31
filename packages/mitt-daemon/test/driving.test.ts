import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { get } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, test } from "node:test";
import { daemonPaths, startDaemon, type Daemon, type DaemonApp } from "../src/index.js";
import { DaemonClient, DaemonError, UnreachableError, type ThreadState } from "../src/client/index.js";
import { outputsPlugin } from "../src/plugins/outputs/index.js";

let base: string;
let home: string;
let project: string;
let daemon: Daemon;
let client: DaemonClient;

const app: DaemonApp = {
  name: "Fixture",
  foundry: { rootDir: fileURLToPath(new URL("./fixtures/app/", import.meta.url)) },
  route: "talker",
  trustItems: async (instance) =>
    instance.root.endsWith("wary")
      ? [
          { key: "tool:1", kind: "tool", title: "A tool", detail: "runs something", source: "app.json" },
          { key: "tool:2", kind: "tool", title: "A program", detail: "runs here", source: "this computer", onlyHere: true, delegable: true },
        ]
      : [],
  joining: ({ settings }) => ({ source: "test", metadata: { mood: settings.mood } }),
  aboutApproval: async ({ toolInput }) => {
    const { what } = toolInput as { what: string };
    if (what === "the unknown") throw new Error("no idea");
    return what.startsWith("the locks") ? { reserved: true, reason: "it changes the locks" } : { reason: "it changes something" };
  },
  aboutTurn: (events) => events.flatMap(({ type, data }) => (type === "agent.test.ignored" ? [`it ignored ${(data as { why: string }).why}`] : [])),
};

const start = async () => {
  daemon = await startDaemon({ home, app, plugins: [outputsPlugin()], log: () => undefined });
  client = new DaemonClient(daemon.url, daemon.token);
};

before(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "mitt-driving-")));
  home = join(base, "home");
  project = join(base, "project");
  await mkdir(project, { recursive: true });
  process.env.DAEMON_TEST_DATA = daemonPaths(home).data;
  await start();
});

after(async () => {
  await daemon?.stop();
  await rm(base, { recursive: true, force: true });
});

const release = (file: string) => writeFile(file, "");
/** Waits until a thread needs someone or is over. */
const settled = (threadId: string): Promise<ThreadState> => client.state(threadId, { wait: 30 });
/** Waits until a condition holds, or says what didn't come. */
async function until<T>(what: string, look: () => Promise<T | undefined | false>): Promise<T> {
  for (const deadline = Date.now() + 20_000; Date.now() < deadline; await new Promise((resolve) => setTimeout(resolve, 100))) {
    const seen = await look();
    if (seen) return seen;
  }
  throw new Error(`Waited 20 s for ${what}.`);
}
/** Waits until a thread's turn runs a tool. */
const doing = (threadId: string) => until("a tool to run", async () => (await client.state(threadId)).doing);
/** Waits until a turn that asked for an answer has ended without one. */
const suspended = (threadId: string) => until("the turn that asks to end", async () => (await client.state(threadId)).run?.finishedAt);

/** Has a thread ask whether it may change something, or do something else that needs an answer. */
async function ask(what: string, word = "change") {
  const { thread } = await client.start({ root: project, message: `${word} ${what}` });
  const state = await settled(thread.id);
  assert.equal(state.state, "waiting", state.error);
  return { thread, approval: state.approvals[0]! };
}

/** Refused with this status, and words that say why. */
const refused = (status: number, words: RegExp) => (error: unknown) => {
  assert.ok(error instanceof DaemonError, String(error));
  assert.equal(error.status, status, error.message);
  assert.match(error.message, words);
  return true;
};

describe("starting work", () => {
  test("one request makes the thread, says what is expected of it and sends its message", async () => {
    const { instance, thread, run } = await client.start({
      root: project,
      message: "say hello\nto the whole wide world",
      settings: { mood: "good", from: { name: "test" } },
      expects: [{ name: "model", kind: "file", match: ["*.glb"] }],
    });
    assert.equal(instance.root, project);
    assert.equal(thread.title, "say hello to the whole wide world", "called what its message begins with");
    assert.deepEqual(thread.settings, { mood: "good", from: { name: "test" } });
    assert.ok(run?.id);
    assert.equal("input" in run, false, "the message isn't sent back");

    const state = await settled(thread.id);
    assert.equal(state.state, "done");
    assert.equal(state.reply, "hello");
    assert.equal(state.root, project);
    assert.equal(state.instanceId, instance.id);
    assert.equal(state.run?.id, run.id);
    assert.ok(state.run?.finishedAt);
    assert.deepEqual(state.approvals, []);
    assert.deepEqual(state.outputs, []);
    assert.deepEqual(state.expects?.map(({ name, met }) => ({ name, met })), [{ name: "model", met: false }]);
  });

  test("work that names no project gets a folder, unless it is to start from what is in one", async () => {
    const { instance, thread } = await client.start({ message: "say hello, from nowhere" });
    assert.deepEqual([instance.root, instance.made], [join(home, "folders", "say-hello-from-nowhere"), true]);
    assert.equal(thread.workspace.root, instance.root);
    assert.equal((await settled(thread.id)).reply, "hello, from nowhere");
    await assert.rejects(client.start({ message: "say hello", workspace: "worktree" }), refused(400, /nothing in it that a worktree could start from/));
    assert.deepEqual(await readdir(join(home, "folders")), ["say-hello-from-nowhere"], "nothing is made for work that is refused");
  });

  test("a thread can be made first, and gets its message once what it needs is handed in", async () => {
    const { thread, run } = await client.start({ root: project, title: "Later" });
    assert.equal(run, undefined);
    assert.equal((await client.state(thread.id, { wait: 30 })).state, "new", "and nobody waits for one that has nothing to do");
    assert.ok((await client.say(thread.id, { message: "say hi" })).run);
    assert.equal((await settled(thread.id)).reply, "hi");
  });

  test("a turn whose agent never began isn't taken for the one before it, and what the app has to say of it is told", async () => {
    const { thread } = await client.start({ root: project, message: "say hello" });
    const first = await settled(thread.id);
    assert.deepEqual([first.reply, first.notices], ["hello", undefined]);
    await client.say(thread.id, { message: "ignore this" });
    const { state, reply, notices } = await settled(thread.id);
    assert.deepEqual([state, reply, notices], ["done", undefined, ["it ignored this"]]);
  });

  test("a folder that isn't there is made when it is asked for, and only then", async () => {
    const root = join(base, "new", "project");
    await assert.rejects(client.start({ root, message: "say hi" }), refused(400, /doesn't exist/));
    assert.equal((await client.start({ root, create: true })).instance.root, root);
    assert.ok((await stat(root)).isDirectory());
    await writeFile(join(base, "file"), "");
    await assert.rejects(client.start({ root: join(base, "file"), create: true }), refused(400, /file in its place/));
    await assert.rejects(client.start({ root: join(base, "file", "below"), create: true }), refused(400, /file in its place/));
  });

  test("a folder is named by an absolute path, or from the home on the daemon's machine", async () => {
    await assert.rejects(client.start({ root: "project" }), refused(400, /absolute path/));
    assert.equal((await client.open("~")).root, await realpath(homedir()));
    await assert.rejects(client.open("~/there is no such folder"), refused(400, new RegExp(`${homedir()}/there is no such folder doesn't exist`)));
  });

  test("a folder reached by a link is the project it leads to", async () => {
    await symlink(project, join(base, "link"));
    assert.equal((await client.start({ root: join(base, "link") })).instance.root, project);
  });

  test("whoever may not choose any folder gets the projects there are, and new folders", async () => {
    const start = (root: string, create?: boolean) => client.start({ root, knownOnly: true, ...(create ? { create } : {}) });
    const there = join(base, "there");
    await mkdir(there);
    assert.equal((await start(project)).instance.root, project);
    assert.equal((await start(project, true)).instance.root, project, "making one that is a project already makes nothing");
    for (const create of [false, true]) await assert.rejects(start(there, create), refused(403, /only the person can make it one/));
    await assert.rejects(start(join(base, "made")), refused(403, /only the person/));
    assert.equal((await start(join(base, "made", "for", "this"), true)).instance.root, join(base, "made", "for", "this"));
    await assert.rejects(start(join(base, "made"), true), refused(403, /only the person/), "a folder above one that was made is no project");
    await assert.rejects(client.start({ root: there, knownOnly: "yes" as never }), refused(400, /knownOnly must be true or false/));
  });

  test("nor may they have one made where nobody sees it", async () => {
    const hidden = join(base, ".hidden");
    await mkdir(hidden);
    await symlink(hidden, join(base, "plain"));
    const start = (root: string) => client.start({ root, create: true, knownOnly: true });
    for (const root of [join(hidden, "new"), join(base, ".new"), join(base, "new", ".git", "hooks"), join(base, "plain", "new"), `${base}/nowhere/../.hidden/new`]) {
      await assert.rejects(start(root), refused(403, /hidden name in its path/), root);
    }
    assert.deepEqual(await readdir(hidden), []);

    const before = process.env.HOME;
    process.env.HOME = join(base, ".people", "me");
    try {
      await mkdir(process.env.HOME, { recursive: true });
      assert.equal((await start("~/work/lamp")).instance.root, join(base, ".people", "me", "work", "lamp"), "where the home folder is says nothing");
      await assert.rejects(start("~/.ssh/new"), refused(403, /hidden name/));
      for (const root of ["~/Library/LaunchAgents", "~/bin"]) await assert.rejects(start(root), refused(403, /other programs look/), root);
    } finally {
      process.env.HOME = before;
    }
  });

  test("nothing is made for a request that can't be done", async () => {
    const root = join(base, "untouched");
    const threads = (await client.recentThreads(500)).length;
    const wrong = async (request: object, words: RegExp) => assert.rejects(client.start({ root, create: true, ...request }), refused(400, words));
    await wrong({ message: "  " }, /message must be a text/);
    await wrong({ message: [{ type: "image" }] }, /message must be a text/);
    await wrong({ message: "say hi", expects: [{ name: "model" }] }, /"kind" must be/);
    await wrong({ message: "say hi", settings: ["mode"] }, /settings must be an object/);
    await wrong({ message: "say hi", settings: { long: "x".repeat(20_000) } }, /at most 16 KB/);
    await wrong({ message: "say hi", create: "yes" }, /create must be true or false/);
    await assert.rejects(stat(root));
    await assert.rejects(client.start({ root: project, workspace: "worktree", message: "say hi" }), refused(400, /No plugin makes "worktree"/));
    assert.equal((await client.recentThreads(500)).length, threads);
  });

  test("a message may hold pictures", async () => {
    const picture = { type: "image" as const, source: { type: "base64" as const, media_type: "image/png", data: "iVBORw0KGgo=" } };
    const { thread } = await client.start({ root: project, message: [{ type: "text", text: "say I see it" }, picture] });
    assert.equal(thread.title, "say I see it");
    assert.equal((await settled(thread.id)).reply, "I see it");
  });
});

describe("a turn under way", () => {
  test("says what it does, takes a message at its next step, and is waited for no longer than asked", async () => {
    const file = join(base, "hold-1");
    const { thread } = await client.start({ root: project, message: `hold ${file}` });
    const { tool, input } = await doing(thread.id);
    assert.deepEqual({ tool, input }, { tool: "hold", input: { what: file } });
    const state = await client.state(thread.id, { wait: 1 });
    assert.equal(state.state, "working");
    assert.equal(state.reply, undefined, "nothing is its reply yet");

    assert.deepEqual(await client.say(thread.id, { message: "by the way, it rains", settings: { mood: "wet" } }), { joined: true });
    const waiting = settled(thread.id);
    await release(file);
    const over = await waiting;
    assert.equal(over.state, "done");
    // That turn reads it, or it came too late for that and starts the next one: the work isn't over before.
    assert.match(over.reply!, /source="test".*by the way, it rains/s, "as the app says it comes");
    assert.deepEqual((await client.thread(over.instanceId, thread.id)).settings, { mood: "wet" });
  });

  test("of two messages at once, the second joins the turn the first starts", async () => {
    const file = join(base, "hold-2");
    const { thread } = await client.start({ root: project });
    const said = await Promise.all([client.say(thread.id, { message: `hold ${file}` }), client.say(thread.id, { message: "by the way, hello" })]);
    assert.ok(said[0].run && said[1].joined, JSON.stringify(said));
    await release(file);
    assert.match((await settled(thread.id)).reply!, /by the way, hello/, "though it was sent before that turn listened");
  });

  test("a message it hasn't read can be taken back, and then nothing reads it", async () => {
    const file = join(base, "hold-3");
    const { instance, thread, run } = await client.start({ root: project, message: `hold ${file}` });
    await doing(thread.id);
    const send = (id: string, content: string) => daemon.runtime.emitEvent({ agentId: instance.id, conversationId: thread.id }, { id, source: "test", content }, { whenIdle: "wake" });
    await send("m-1", "by the way, it rains");
    await send("m-2", "by the way, it snows");
    const later = await daemon.runtime.send(instance.id, thread.id, "say this later");
    assert.deepEqual(await client.takeBack(thread.id, { event: "m-1" }), { taken: true, message: "by the way, it rains" });
    assert.deepEqual(await client.takeBack(thread.id, { event: "m-1" }), { taken: false }, "only once");
    assert.deepEqual(await client.takeBack(thread.id, { run: later.id }), { taken: true, message: "say this later" });
    assert.deepEqual(await client.takeBack(thread.id, { run: run!.id }), { taken: false }, "a turn under way has read its message");
    const told = daemon.runtime.observability.list({ runId: run!.id }).filter(({ type }) => type === "message.taken-back");
    assert.deepEqual(told.map(({ data }) => (data as { messageId: string }).messageId), ["m-1"]);
    assert.equal((await client.state(thread.id)).state, "working");

    await release(file);
    const over = await settled(thread.id);
    assert.equal(over.state, "done");
    assert.match(over.reply!, /it snows/);
    assert.deepEqual(await client.takeBack(thread.id, { event: "m-2" }), { taken: false }, "it was read");
    const { messages } = await client.foundry.conversationTranscript(instance.id, thread.id);
    assert.doesNotMatch(JSON.stringify(messages), /it rains|this later/);
    const begun = (await client.threadRuns(thread.id)).filter(({ status }) => status !== "cancelled");
    assert.doesNotMatch(JSON.stringify(begun), /it rains|this later/, "and nothing starts for it");
  });

  test("stopping it stops what a message it hadn't read would start, too", async () => {
    const { thread } = await client.start({ root: project, message: `hold ${join(base, "never")}` });
    await doing(thread.id);
    await client.say(thread.id, { message: "say this too" });
    assert.deepEqual(await client.stopThread(thread.id), { stopped: true });
    const state = await client.state(thread.id, { wait: 5 });
    assert.equal(state.state, "stopped");
    assert.equal((await client.recentThreads(500)).find(({ id }) => id === thread.id)?.running, false);
    assert.deepEqual(await client.stopThread(thread.id), { stopped: false }, "there is nothing left to stop");
    assert.ok((await client.say(thread.id, { message: "say go on" })).run, "and it can go on");
    assert.equal((await settled(thread.id)).reply, "go on");
  });

  test("a message sent since it was stopped starts a turn as ever, whoever takes it", async (t) => {
    const { instance, thread } = await client.start({ root: project, message: `hold ${join(base, "never")}` });
    await doing(thread.id);
    const { runtime } = daemon;
    const cancel = runtime.cancel.bind(runtime);
    const stopping = new Promise<void>((resolve) => {
      t.mock.method(runtime, "cancel", (...asked: Parameters<typeof cancel>) => {
        resolve();
        return cancel(...asked);
      });
    });
    const behind = stopping.then(() => client.say(thread.id, { message: "say go on" }));
    assert.deepEqual(await client.stopThread(thread.id), { stopped: true });
    assert.ok((await behind).run, "sent as the stop was at work");
    assert.equal((await settled(thread.id)).reply, "go on");

    await client.say(thread.id, { message: `hold ${join(base, "never")}` });
    await doing(thread.id);
    await client.stopThread(thread.id);
    // The stopped turn's process may not have let go yet: Foundry holds this for the next one.
    await runtime.emitEvent({ agentId: instance.id, conversationId: thread.id }, { id: "since", source: "test", content: "say and on" }, { whenIdle: "wake" });
    assert.equal(await until("it to be read", async () => (await client.state(thread.id)).reply?.includes("and on")), true);
  });

  test("one that fails says why, and doesn't pass off what was said before as its reply", async () => {
    const { thread } = await client.start({ root: project, message: "say fine" });
    assert.equal((await settled(thread.id)).reply, "fine");
    await client.say(thread.id, { message: "fail no more paper" });
    const state = await settled(thread.id);
    assert.equal(state.state, "failed");
    assert.match(state.error!, /no more paper/);
    assert.equal(state.reply, undefined);
  });
});

describe("answers", () => {
  test("a call that waits says what it is and why, and the turn goes on once it is answered", async () => {
    const { thread, approval } = await ask("the lamp");
    assert.equal(approval.tool, "change");
    assert.deepEqual(approval.input, { what: "the lamp" });
    assert.equal(approval.reason, "it changes something");
    assert.equal(approval.reserved, undefined);
    assert.deepEqual(await client.answer(thread.id, { approvalId: approval.id, decision: "approve" }), { status: "approved" });
    const state = await settled(thread.id);
    assert.equal(state.state, "done");
    assert.equal(state.reply, "changed the lamp");
  });

  test("a message with the answer is read by the turn that waited, and isn't sent when somebody else had answered", async () => {
    const { thread, approval } = await ask("the lamp");
    const { run } = await client.state(thread.id);
    const why = { approvalId: approval.id, decision: "deny" as const, message: "Not the lamp: the door." };
    assert.deepEqual(await client.answer(thread.id, why), { status: "denied" });
    const over = await settled(thread.id);
    assert.equal(over.run?.id, run!.id);
    assert.match(over.reply!, /Not the lamp: the door\./);
    assert.deepEqual(await client.answer(thread.id, { ...why, message: "And not the door." }), { status: "denied", already: true });
    const { run: last, reply } = await client.state(thread.id);
    assert.deepEqual([last?.id, reply], [run!.id, over.reply]);
  });

  test("whoever answers second is told how it was answered, and changes nothing", async () => {
    const { thread, approval } = await ask("the lamp");
    const answers = await Promise.all([
      client.answer(thread.id, { approvalId: approval.id, decision: "deny" }),
      client.answer(thread.id, { approvalId: approval.id, decision: "approve" }),
    ]);
    const [first, second] = answers[0].already ? [answers[1], answers[0]] : answers;
    assert.equal(first.already, undefined);
    assert.deepEqual(second, { status: first.status, already: true });
    assert.deepEqual(await client.answer(thread.id, { approvalId: approval.id, decision: "approve" }), { status: first.status, already: true });
    await settled(thread.id);
  });

  test("the person's own answer, given elsewhere, stands", async () => {
    const { thread, approval } = await ask("the lamp");
    await client.foundry.resolveApproval(approval.id, "deny");
    assert.deepEqual(await client.answer(thread.id, { approvalId: approval.id, decision: "approve" }), { status: "denied", already: true });
    assert.match((await settled(thread.id)).reply!, /went wrong/);
  });

  test("what is the person's to allow can be denied by whoever drives, and never allowed", async () => {
    const { thread, approval } = await ask("the locks");
    assert.equal(approval.reserved, true);
    await assert.rejects(client.answer(thread.id, { approvalId: approval.id, decision: "approve" }), refused(403, /Only the person can allow this: it changes the locks/));
    assert.deepEqual(await client.answer(thread.id, { approvalId: approval.id, decision: "deny" }), { status: "denied" });
    await settled(thread.id);
  });

  test("a call the app can't say anything about is the person's", async () => {
    const { thread, approval } = await ask("the unknown");
    assert.equal(approval.reserved, true);
    await assert.rejects(client.answer(thread.id, { approvalId: approval.id, decision: "approve" }), refused(403, /couldn't tell whose it is.*no idea/));
    await client.stopThread(thread.id);
  });

  test("another thread's approval isn't there, nor is one nobody asked for", async () => {
    const { thread, approval } = await ask("the lamp");
    const other = await client.start({ root: project });
    await assert.rejects(client.answer(other.thread.id, { approvalId: approval.id, decision: "approve" }), refused(404, /has no approval/));
    await assert.rejects(client.answer(thread.id, { approvalId: "approval_0", decision: "approve" }), refused(404, /has no approval/));
    await assert.rejects(client.answer(thread.id, { approvalId: approval.id, decision: "maybe" as "deny" }), refused(400, /"approve" or "deny"/));
    await client.stopThread(thread.id);
  });

  test("whoever can't answer waits past what they know of", async () => {
    const { thread, approval } = await ask("the lamp");
    const waiting = client.state(thread.id, { wait: 20, known: [approval.id] });
    await client.foundry.resolveApproval(approval.id, "approve");
    assert.equal((await waiting).reply, "changed the lamp");
  });

  test("one nobody answers in time ends its turn, and the thread still waits; an answer then starts the next turn", async () => {
    const { thread, approval } = await ask("the lamp");
    const asking = (await client.state(thread.id)).run!;
    await suspended(thread.id);
    const state = await client.state(thread.id, { wait: 30 });
    assert.equal(state.state, "waiting");
    assert.equal(state.run?.id, asking.id);
    assert.equal(state.approvals[0]?.id, approval.id);
    assert.deepEqual(await client.answer(thread.id, { approvalId: approval.id, decision: "deny", message: "Not the lamp: the door." }), { status: "denied" });
    const over = await settled(thread.id);
    assert.equal(over.state, "done");
    assert.notEqual(over.run?.id, asking.id);
    assert.match(over.reply!, /denied your earlier request to run change|Not the lamp: the door/);
    await until("the message to be read", async () => (await client.state(thread.id)).reply?.includes("the door"));
  });

  test("stopping a thread that waits voids what it waits for, also when its turn is over", async () => {
    const { thread, approval } = await ask("the lamp");
    await suspended(thread.id);
    assert.deepEqual(await client.stopThread(thread.id), { stopped: true });
    assert.equal((await settled(thread.id)).state, "stopped");
    assert.deepEqual(await client.answer(thread.id, { approvalId: approval.id, decision: "approve" }), { status: "cancelled", already: true });
  });
});

describe("what the state says besides", () => {
  test("what the project wants and the person hasn't allowed", async () => {
    const root = join(base, "wary");
    const { instance, thread } = await client.start({ root, create: true });
    assert.deepEqual((await client.state(thread.id)).untrusted, [
      { key: "tool:1", kind: "tool", title: "A tool", detail: "runs something", source: "app.json", reserved: true },
      { key: "tool:2", kind: "tool", title: "A program", detail: "runs here", source: "this computer" },
    ]);
    await client.allow(instance.id, ["tool:1", "tool:2"]);
    assert.equal((await client.state(thread.id)).untrusted, undefined);
  });

  test("whoever drives a thread may allow what the person set up, and not what the project brings", async () => {
    const { thread } = await client.start({ root: join(base, "also", "wary"), create: true });
    const answer = (approvalId: string, decision: "approve" | "deny") => client.answer(thread.id, { approvalId, decision });
    await assert.rejects(answer("tool:1", "approve"), refused(403, /Only the person can allow this: it is from app\.json/));
    await assert.rejects(answer("tool:3", "approve"), refused(404, /no approval tool:3/));
    assert.deepEqual(await answer("tool:2", "deny"), { status: "denied" });
    assert.equal((await client.state(thread.id)).untrusted?.length, 2, "the person may still allow it");
    assert.deepEqual(await answer("tool:2", "approve"), { status: "approved" });
    assert.deepEqual(await answer("tool:2", "deny"), { status: "approved", already: true });
    assert.deepEqual((await client.state(thread.id)).untrusted?.map(({ key }) => key), ["tool:1"]);
  });

  test("a thread that isn't there, and a time that isn't one", async () => {
    await assert.rejects(client.state("nobody"), refused(404, /No thread nobody/));
    await assert.rejects(client.say("nobody", { message: "say hi" }), refused(404, /No thread nobody/));
    await assert.rejects(client.stopThread("nobody"), refused(404, /No thread nobody/));
    const { thread } = await client.start({ root: project });
    await assert.rejects(client.state(thread.id, { wait: Number.NaN }), refused(400, /wait must be a number of seconds/));
    assert.equal((await client.state(thread.id, { wait: 1e9 })).state, "new", "longer than anyone waits is no error");
  });
});

describe("requests", () => {
  /** The status a path gets when it is sent as it is: fetch would tidy it up first. */
  const ask = (path: string, headers: Record<string, string> = { authorization: `Bearer ${daemon.token}` }) =>
    new Promise<number | undefined>((resolve, reject) => {
      const { hostname, port } = new URL(daemon.url);
      get({ hostname, port, path, headers }, (response) => resolve(response.resume().statusCode)).once("error", reject);
    });

  test("a path is taken as it was sent, and never as another address", async () => {
    const elsewhere = ["//elsewhere.example/v1/approvals", "/\\elsewhere.example/v1/approvals", "http://elsewhere.example/v1/approvals", "//elsewhere.example/daemon/info", "/daemon//elsewhere.example/info", "/daemon/threads/%2F%2Felsewhere.example/state"];
    for (const path of elsewhere) assert.equal(await ask(path), 404, path);
    assert.equal(await ask("/v1/approvals"), 200);
    assert.equal(await ask("//elsewhere.example/health", {}), 401, "and only /health itself needs no token");
  });

  test("a path that isn't encoded as one is refused, and the daemon goes on", async () => {
    assert.equal(await ask("/daemon/threads/%zz/state"), 400);
    assert.equal(await ask("/daemon/info"), 200);
  });
});

describe("a daemon that starts again", () => {
  test("a thread that was stopped stays so, whatever it had been given and hadn't read", async () => {
    const { thread: told } = await client.start({ root: project, message: `hold ${join(base, "never")}` });
    await doing(told.id);
    assert.deepEqual(await client.say(told.id, { message: "say this too" }), { joined: true });
    assert.deepEqual(await client.stopThread(told.id), { stopped: true });

    // What is allowed here takes its time, so it is still at work when it is stopped, however slow the machine.
    const { thread: allowed, approval } = await ask(join(base, "never"), "guard");
    await client.answer(allowed.id, { approvalId: approval.id, decision: "approve" });
    assert.deepEqual(await client.stopThread(allowed.id), { stopped: true });

    // The turn that asked has ended, so the answer starts the next one, and that is stopped.
    const { thread: resumed, approval: late } = await ask(join(base, "never"), "guard");
    await suspended(resumed.id);
    await client.answer(resumed.id, { approvalId: late.id, decision: "approve" });
    assert.deepEqual(await client.stopThread(resumed.id), { stopped: true });

    const threads = [told, allowed, resumed];
    const standing = () => Promise.all(threads.map(async ({ id }) => `${(await client.state(id)).state} after ${(await client.threadRuns(id)).length}`));
    const stopped = ["stopped after 1", "stopped after 1", "stopped after 2"];
    assert.deepEqual(await standing(), stopped);
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    assert.deepEqual(await standing(), stopped, "nothing starts as the stopped turns let go");

    await daemon.stop();
    await start();
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    assert.deepEqual(await standing(), stopped, "nor as the daemon starts");
    assert.ok((await client.say(resumed.id, { message: "say go on" })).run, "and it can go on");
    assert.equal((await settled(resumed.id)).reply, "go on");
  });

  test("a wait ends with the connection, and the thread stands as it was left", async () => {
    const { thread } = await client.start({ root: project, message: `hold ${join(base, "never")}` });
    await doing(thread.id);
    const { thread: asking } = await client.start({ root: project, message: "change the lamp" });
    const waits = (await settled(asking.id)).approvals[0]!;

    const cut = assert.rejects(settled(thread.id), (error: unknown) => error instanceof UnreachableError && error.sent);
    await daemon.stop();
    await cut;
    await assert.rejects(client.state(thread.id), (error: unknown) => error instanceof UnreachableError && !error.sent && /nothing listens there/.test(error.message));

    await start();
    const state = await client.state(thread.id);
    assert.equal(state.state, "failed");
    assert.match(state.error!, /Foundry stopped while this run was at work/);
    assert.equal(state.root, project);

    const still = await client.state(asking.id, { wait: 5 });
    assert.deepEqual(still.approvals.map(({ id }) => id), [waits.id], "what waited for an answer still does");
    await client.answer(asking.id, { approvalId: waits.id, decision: "deny" });
    assert.equal((await settled(asking.id)).state, "done");
    assert.equal(JSON.parse(await readFile(daemonPaths(home).info, "utf8")).url, daemon.url);
  });
});
