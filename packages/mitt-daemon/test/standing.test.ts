import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Effect } from "effect";
import { DaemonClient, DaemonError, type StandingState } from "../src/client/index.js";
import { THREAD_NEWS, daemonPaths, startDaemon, type Daemon, type DaemonApp, type DaemonPlugin, type PluginContext, type ThreadNews } from "../src/index.js";

let base: string;
let home: string;
let project: string;
let daemon: Daemon;
let client: DaemonClient;

const app: DaemonApp = {
  name: "Fixture",
  foundry: { rootDir: fileURLToPath(new URL("./fixtures/app/", import.meta.url)) },
  route: "talker",
  standing: [{ route: "talker", id: "helper", name: "Helper", settings: { mood: "good" } }],
  methods: {
    "helper.set": (params, { standing }) => standing.configure("helper", () => params as { name?: string; settings?: Record<string, unknown> }),
    "helper.count": (_params, { standing }) => standing.configure("helper", ({ settings }) => ({ settings: { count: Number(settings.count ?? 0) + 1 } })),
    "thread.tell": async (params, { tell }) => {
      const { instanceId, threadId, ...news } = params as { instanceId: string; threadId: string; id: string; source: string; content: string };
      return tell(instanceId, threadId, news);
    },
    "helper.tell": async (params, { standing }) => {
      const { threadId, ...news } = params as { threadId?: string; id: string; source: string; content: string; canWait?: boolean };
      return standing.tell("helper", news, threadId);
    },
    "helper.begin": async (_params, { standing, emit }) => {
      const id = await standing.begin("helper");
      emit({ type: "fixture.begun", conversationId: id, data: { by: "the app" } });
      return { id };
    },
    "helper.open": async (params, { standing }) => standing.open("helper", (params as { threadId?: string }).threadId),
  },
};

const refused = (status: number, words: RegExp) => (error: unknown) => error instanceof DaemonError && error.status === status && words.test(error.message);

/** Would run a program of the person's when a thread needs it. */
let context: PluginContext;
const tidier: DaemonPlugin = {
  name: "tidier",
  start: (given) => void (context = given),
  trustItems: async () => [{ key: "tidier:1", kind: "tool", title: "tidier", detail: "tidier --all", source: "this computer", delegable: true }],
  methods: {
    async tidy(params) {
      const { threadId } = params as { threadId: string };
      const { workspace } = await context.thread(threadId);
      return { did: await context.isTrusted(workspace.instanceId, "tidier:1", threadId) };
    },
  },
};

const start = async () => {
  daemon = await startDaemon({ home, app, plugins: [tidier], log: () => undefined });
  client = new DaemonClient(daemon.url, daemon.token);
};

before(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "mitt-standing-")));
  home = join(base, "home");
  project = join(base, "project");
  await mkdir(project);
  process.env.DAEMON_TEST_DATA = daemonPaths(home).data;
  await start();
});

after(async () => {
  await daemon?.stop();
  await rm(base, { recursive: true, force: true });
});

const helper = async () => (await client.standing())[0]!;
/** What the helper was told, oldest first. */
const told = async (source: string) => {
  const records = await Effect.runPromise(daemon.runtime.data.listEvents!());
  return records.filter(({ event, target }) => target.agentId === "helper" && event.source === source).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(({ event }) => event);
};
const news = async (threadId: string) => (await told(THREAD_NEWS)).map(({ metadata }) => metadata as unknown as ThreadNews).filter((one) => one.threadId === threadId);
async function until<T>(what: string, look: () => Promise<T | undefined | false>): Promise<T> {
  for (const deadline = Date.now() + 20_000; Date.now() < deadline; await new Promise((resolve) => setTimeout(resolve, 100))) {
    const seen = await look();
    if (seen) return seen;
  }
  throw new Error(`Waited 20 s for ${what}.`);
}
/** Waits until the helper has heard of a thread this often, and answers with how it stood each time. */
const heard = (threadId: string, times: number) =>
  until(`${times} pieces of news`, async () => {
    const all = await news(threadId);
    return all.length >= times && all.map(({ state }) => state);
  });
/** Whether anybody would still be told of a thread. */
const isWatched = async (threadId: string) => (await readdir(daemonPaths(home).telling)).includes(`${threadId}.json`);
const nobodyIsTold = (threadId: string) => until("the watch to end", async () => !(await isWatched(threadId)));

describe("an agent without a project", () => {
  test("is there with one thread, before anybody speaks to it, and is no project", async () => {
    const { running, threads, ...is } = await helper();
    assert.deepEqual(is, { id: "helper", route: "talker", name: "Helper", workspaceId: "standing-helper", threadId: "helper-thread", settings: { mood: "good" } });
    assert.equal(running, false);
    assert.deepEqual(threads.map(({ id, title, running }) => [id, title, running]), [["helper-thread", undefined, false]]);
    assert.deepEqual(await client.instances(), []);
    assert.deepEqual(await client.recentThreads(), []);
  });

  test("keeps its name and settings, whoever changes them at once", async () => {
    await client.callApp("helper.set", { name: "Ada", settings: { mood: null, zone: "Europe/Rome" } });
    await Promise.all([1, 2, 3, 4].map(() => client.callApp("helper.count")));
    await daemon.stop();
    await start();
    const { name, settings, threadId } = await helper();
    assert.deepEqual([name, settings, threadId], ["Ada", { zone: "Europe/Rome", count: 4 }, "helper-thread"]);
  });

  test("is told a thing once, in a turn of its own when it is idle", async () => {
    const once = { id: "news-1", source: "test", content: "say it is new" };
    await client.callApp("helper.tell", once);
    await client.callApp("helper.tell", once);
    await until("its turn to end", async () => (await client.threadRuns("helper-thread")).some(({ status }) => status === "completed"));
    assert.equal((await told("test")).length, 1);
    assert.equal((await client.threadRuns("helper-thread")).length, 1);
  });

  test("is stopped like any thread", async () => {
    await client.foundry.send("helper", "helper-thread", `hold ${join(base, "never")}`);
    await until("it to run", async () => (await helper()).running);
    assert.deepEqual(await client.stopThread("helper-thread"), { stopped: true });
    await until("it to stop", async () => !(await helper()).running);
  });
});

describe("the threads of an agent without a project", () => {
  const open = (threadId?: string) => client.callApp<StandingState>("helper.open", threadId ? { threadId } : {});
  const ran = (threadId: string) => until("its turn to end", async () => (await client.threadRuns(threadId)).some(({ status }) => status === "completed"));

  test("a new one is empty, and there is only ever one that is", async () => {
    const { threadId, threads } = await open();
    assert.notEqual(threadId, "helper-thread");
    assert.deepEqual(new Set(threads.map(({ id }) => id)), new Set([threadId, "helper-thread"]));
    assert.deepEqual(await client.threadRuns(threadId), []);
    assert.equal((await open()).threadId, threadId, "nothing was said in it yet");
    await open("helper-thread");
    assert.equal((await open()).threadId, threadId);
  });

  test("each has its own messages, and the agent stays where it was opened last", async () => {
    const { threadId } = await open();
    await client.foundry.send("helper", threadId, "say hello");
    await ran(threadId);
    const heard = async (id: string) => JSON.stringify((await client.foundry.conversationTranscript("helper", id, { limit: 50 })).messages);
    assert.doesNotMatch(await heard("helper-thread"), /say hello/);

    await daemon.stop();
    await start();
    const back = await helper();
    assert.deepEqual([back.threadId, back.threads[0]!.id], [threadId, threadId], "the latest comes first");
    assert.notEqual((await open()).threadId, threadId, "one that was used isn't new");
    assert.equal((await open("helper-thread")).threadId, "helper-thread");
    await assert.rejects(open("nobody"), refused(404, /has no thread nobody/));
  });

  test("it is told things where it is, or in the thread they belong to", async () => {
    const { threadId } = await open();
    await client.callApp("helper.tell", { id: "news-here", source: "threads", content: "say here" });
    await client.callApp("helper.tell", { id: "news-there", source: "threads", content: "say there", threadId: "helper-thread" });
    await assert.rejects(client.callApp("helper.tell", { id: "news-lost", source: "threads", content: "say lost", threadId: "nobody" }), refused(404, /has no thread nobody/));
    const records = await Effect.runPromise(daemon.runtime.data.listEvents!());
    const where = new Map(records.filter(({ event }) => event.source === "threads").map(({ event, target }) => [event.id, target.conversationId]));
    assert.deepEqual(Object.fromEntries(where), { "news-here": threadId, "news-there": "helper-thread" });
    await until("both turns to end", async () => !(await helper()).running);
    await open("helper-thread");
  });

  test("the app begins one for itself, which the agent doesn't go to, and says so to the clients", async () => {
    const { threadId } = await helper();
    const { id } = await client.callApp<{ id: string }>("helper.begin");
    assert.equal((await helper()).threadId, threadId);
    await client.callApp("helper.tell", { id: "news-begun", source: "begun", content: "say hello", threadId: id });
    await ran(id);
    const [begun] = (await client.foundry.getEvents()).filter(({ type }) => type.endsWith("fixture.begun"));
    assert.deepEqual(begun?.data, { conversationId: id, by: "the app" });
  });

  test("what can wait begins no turn, and is read with the next one", async () => {
    const { id } = await client.callApp<{ id: string }>("helper.begin");
    const isRead = async () => (await Effect.runPromise(daemon.runtime.data.listEvents!())).find(({ event }) => event.id === "news-waits")!.status === "acknowledged";
    await client.callApp("helper.tell", { id: "news-waits", source: "waits", content: "it rained", threadId: id, canWait: true });
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    assert.deepEqual([await client.threadRuns(id), await isRead()], [[], false]);
    const file = join(base, "go-on");
    await client.foundry.send("helper", id, `hold ${file}`);
    await until("it to run", async () => (await helper()).running);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    await writeFile(file, "");
    await until("it to be read", isRead);
    assert.equal((await client.threadRuns(id)).length, 1);
  });

  test("news moves its time on, as a message does", async () => {
    const timeOf = async () => (await helper()).threads.find(({ id }) => id === "helper-thread")!.updatedAt;
    const before = await timeOf();
    await client.callApp("helper.tell", { id: "news-late", source: "times", content: "say it is late", threadId: "helper-thread" });
    await until("its time to move on", async () => (await timeOf()) > before);
    assert.equal((await helper()).running, false, "with the end of the turn");
  });

  test("only the one at work says so, and it is stopped by itself", async () => {
    const { threadId } = await open();
    await client.foundry.send("helper", threadId, `hold ${join(base, "never")}`);
    await until("it to run", async () => (await helper()).running);
    assert.deepEqual((await helper()).threads.filter(({ running }) => running).map(({ id }) => id), [threadId]);
    assert.deepEqual(await client.stopThread(threadId), { stopped: true });
    await until("it to stop", async () => !(await helper()).running);
    await open("helper-thread");
  });
});

describe("a thread that the app tells something", () => {
  test("hears it once, in a turn of its own when it is idle", async () => {
    const { id } = await client.open(project);
    const thread = await client.createThread(id);
    const news = { instanceId: id, threadId: thread.id, id: "news-2", source: "test", content: "say it is there" };
    await client.callApp("thread.tell", news);
    await client.callApp("thread.tell", news);
    await until("its turn to end", async () => (await client.threadRuns(thread.id)).some(({ status }) => status === "completed"));
    assert.equal((await client.threadRuns(thread.id)).length, 1);
    await assert.rejects(client.callApp("thread.tell", { ...news, threadId: "nobody" }), refused(404, /No thread nobody/));
  });
});

describe("telling one thread of another", () => {
  test("it hears once that a thread is done, and again only after the next message", async () => {
    const { thread } = await client.start({ root: project, message: "say hello", tell: "helper-thread" });
    assert.deepEqual(await heard(thread.id, 1), ["done"]);
    const [first] = await news(thread.id);
    assert.deepEqual([first!.title, first!.approvals], ["say hello", []]);
    await nobodyIsTold(thread.id);

    await client.say(thread.id, { message: "say something nobody waits for" });
    await client.state(thread.id, { wait: 30 });
    await client.say(thread.id, { message: "fail for a reason", tell: "helper-thread" });
    assert.deepEqual(await heard(thread.id, 2), ["done", "failed"]);
  });

  test("of one that stopped short of the end it hears again when it goes on, whoever sees to that", async () => {
    const { instance, thread } = await client.start({ root: project, message: "fail for a reason", tell: "helper-thread" });
    assert.deepEqual(await heard(thread.id, 1), ["failed"]);
    await client.say(thread.id, { message: "fail once more" });
    assert.deepEqual(await heard(thread.id, 2), ["failed", "failed"]);
    await daemon.stop();
    await start();
    assert.ok(await isWatched(thread.id), "it outlasts the daemon");
    await client.foundry.emitEvent({ agentId: instance.id, conversationId: thread.id }, { id: "go-on", source: "test", content: "say it is there" }, { whenIdle: "wake" });
    assert.deepEqual(await heard(thread.id, 3), ["failed", "failed", "done"]);
    await nobodyIsTold(thread.id);
  });

  test("it is told no more of one that failed once that is deleted", async () => {
    const { thread } = await client.start({ root: project, message: "fail for good", tell: "helper-thread" });
    assert.deepEqual(await heard(thread.id, 1), ["failed"]);
    await client.removeThread(thread.id);
    await nobodyIsTold(thread.id);
  });

  test("it hears of each question, and then of the end", async () => {
    const { thread } = await client.start({ root: project, message: "change the lamp", tell: "helper-thread" });
    assert.deepEqual(await heard(thread.id, 1), ["waiting"]);
    const { approvals } = await client.state(thread.id);
    assert.deepEqual((await news(thread.id))[0]!.approvals, approvals.map(({ id }) => id));
    await client.answer(thread.id, { approvalId: approvals[0]!.id, decision: "approve" });
    assert.deepEqual(await heard(thread.id, 2), ["waiting", "done"]);
    await nobodyIsTold(thread.id);
  });

  test("it hears in the middle of a turn of what the thread could use, once, and may allow it", async () => {
    const gate = join(base, "tidy-gate");
    const { thread } = await client.start({ root: project, message: `hold ${gate}`, tell: "helper-thread" });
    const tidy = () => client.call<{ did: boolean }>("tidier.tidy", { threadId: thread.id });
    assert.deepEqual([await tidy(), await tidy()], [{ did: false }, { did: false }]);
    assert.deepEqual(await heard(thread.id, 1), ["working"]);
    assert.deepEqual((await news(thread.id))[0]!.approvals, ["tidier:1"]);
    assert.deepEqual((await client.state(thread.id)).untrusted, [{ key: "tidier:1", kind: "tool", title: "tidier", detail: "tidier --all", source: "this computer", wanted: true }]);
    assert.equal((await client.state(thread.id, { wait: 1 })).state, "working", "who waits for the turn still waits");
    assert.deepEqual(await client.answer(thread.id, { approvalId: "tidier:1", decision: "approve" }), { status: "approved" });
    assert.equal((await client.state(thread.id)).untrusted, undefined);
    assert.deepEqual(await tidy(), { did: true });
    await writeFile(gate, "");
    assert.deepEqual(await heard(thread.id, 2), ["working", "done"]);
    await nobodyIsTold(thread.id);
  });

  test("a daemon that starts again goes on with it", async () => {
    const { thread } = await client.start({ root: project, message: "change the door", tell: "helper-thread" });
    assert.deepEqual(await heard(thread.id, 1), ["waiting"]);
    await daemon.stop();
    await start();
    await client.stopThread(thread.id);
    const states = await heard(thread.id, 2);
    assert.equal(states.filter((state) => state === "waiting").length, 1, "the question isn't told again");
    assert.notEqual(states.at(-1), "waiting");
  });

  test("a message that joins the turn has the thread told of too", async () => {
    const gate = join(base, "gate");
    const { thread } = await client.start({ root: project, message: `hold ${gate}` });
    await until("the tool to run", async () => (await client.state(thread.id)).doing);
    assert.deepEqual(await client.say(thread.id, { message: "say more", tell: "helper-thread" }), { joined: true });
    await writeFile(gate, "");
    assert.deepEqual(await heard(thread.id, 1), ["done"]);
  });

  test("only a thread that is there can be told, and not of itself", async () => {
    await assert.rejects(client.start({ root: project, message: "say hello", tell: "nobody" }), refused(404, /No thread nobody/));
    const { thread } = await client.start({ root: project });
    await assert.rejects(client.say(thread.id, { message: "say hello", tell: thread.id }), refused(400, /itself/));
    assert.equal((await client.state(thread.id)).state, "new", "nothing was sent");
  });
});
