/**
 * The person's own agent, end to end and offline: what it sends, the work it
 * gives sessions and what it hears of them, what it puts on the clock and
 * keeps in mind. The daemon and its runs are real, their models scripted (see
 * demo-scripts.ts). Run with `pnpm test`.
 */
import assert from "node:assert/strict";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { FolderHost } from "../../mitt-daemon/test/fixtures/folder-host.js";
import { PARTNER, SEND_MESSAGE_TOOL, asPerson, type SentMessage } from "../src/protocol.js";
import { stage } from "./fixtures/stage.js";

const on = await stage("partner");
const { project, scratch, check } = on;

const { DaemonClient, daemonPaths } = await import("mitt-daemon/client");
const { runDaemon } = await import("../src/daemon/launch.js");
const { daemonHome } = await import("../src/state/paths.js");

// What the sessions do that it starts: two commands that ask, then a word on how they went.
process.env.MITT_DEMO_SCRIPT = "waits";
const cleanups: Array<() => unknown> = [];
const host = await FolderHost.open({ after: (cleanup: () => unknown) => void cleanups.push(cleanup) } as unknown as TestContext);
await host.repository("acme/shop");
const outside = { machines: [], hosts: [host] };
let daemon = await runDaemon(outside);
let client = new DaemonClient(daemon.url, daemon.token);
const start = async () => {
  daemon = await runDaemon(outside);
  client = new DaemonClient(daemon.url, daemon.token);
};

const { threadId } = await client.callApp<{ threadId: string }>("partner.get");

interface Heard extends SentMessage {
  readonly text: string;
}

/** What it has sent the person, oldest first: all they see of it. */
async function sent(): Promise<Heard[]> {
  const { messages } = await client.foundry.conversationTranscript(PARTNER, threadId, { limit: 500 });
  const results = new Map(messages.flatMap(({ tool_results = [] }) => tool_results.map((one) => [one.call_id, one.result] as const)));
  return messages.flatMap(({ tool_calls = [] }) =>
    tool_calls.flatMap(({ id, tool_name, input_args }) => {
      const result = results.get(id);
      return tool_name === SEND_MESSAGE_TOOL && result?.status === "success" ? [{ text: (input_args as Heard).text, ...(result.data as SentMessage) }] : [];
    }));
}

async function until<T>(what: string, look: () => Promise<T | undefined | false>, seconds = 40): Promise<T> {
  for (const deadline = Date.now() + seconds * 1_000; Date.now() < deadline; await sleep(200)) {
    const seen = await look();
    if (seen) return seen;
  }
  throw new Error(`Waited ${seconds} s for ${what}. It sent: ${JSON.stringify(await sent())}`);
}

/** The next messages it sends after `body` has begun something, once there are as many as are looked for. */
async function after(count: number, body: () => Promise<unknown>): Promise<Heard[]> {
  const before = (await sent()).length;
  await body();
  return until(`${count} messages`, async () => {
    const more = (await sent()).slice(before);
    return more.length >= count && more;
  });
}
const say = (text: string) => client.foundry.send(PARTNER, threadId, text);
const texts = (all: ReadonlyArray<Heard>) => all.map(({ text }) => text);
const idle = () => until("it to be done", async () => !(await client.standing())[0]!.running);
const brief = async () => (await daemon.runtime.listActivations(`standing-${PARTNER}`)).find(({ scheduleName }) => scheduleName === "morning-brief");
/** The session a message is about, answered as the person does on its page. */
const allow = async ({ session }: Heard) => {
  const { approvals } = await client.state(session!.id);
  await client.foundry.resolveApproval(approvals[0]!.id, "approve");
};

try {
  await check("it is there before anything is said, and answers with what it sends alone", async () => {
    assert.deepEqual((await client.standing()).map(({ id, name, running }) => [id, name, running]), [[PARTNER, "Mitt", false]]);
    assert.deepEqual(await sent(), []);
    assert.deepEqual(texts(await after(1, () => say("Hello"))), ["I'm here. What can I do for you?"]);
    await idle();
    assert.equal((await sent()).length, 1);
  });

  await check("one that forgets to send its answer is sent back once", async () => {
    assert.deepEqual(texts(await after(1, () => say("psst"))), ["Sorry, here I am."]);
    await idle();
  });

  await check("it gives no work in a folder that the person hasn't opened", async () => {
    await after(1, () => say(`in ${project}: Publish the numbers.`));
    await idle();
    assert.deepEqual(await client.instances(), []);
    await client.open(project);
  });

  await check("it gives a session work, and hears when it needs the person and when it is done", async () => {
    const [first, asks] = await after(2, () => say(`in ${project}: Publish the numbers.`));
    assert.equal(first!.text, "On it. I'll tell you when it's done.");
    assert.equal(asks!.text, "It wants to do something that needs your yes.");
    const { id, projectId, title } = asks!.session!;
    const thread = await client.thread(projectId, id);
    assert.deepEqual([title, thread.workspace.kind, thread.settings.mode, thread.settings.from], ["Publish the numbers.", "worktree", "build", { name: "Mitt" }]);

    const [again] = await after(1, () => allow(asks!));
    assert.equal(again!.text, "It wants to do something that needs your yes.");
    const [done] = await after(1, () => allow(again!));
    assert.deepEqual([done!.text, done!.session?.id], ["It's done. Have a look.", id]);
    await idle();
    await access(join(thread.workspace.root, "waited.txt"));
  });

  await check("it goes on hearing of a session when the daemon has started again", async () => {
    const [, asks] = await after(2, () => say(`in ${project}: Publish them again.`));
    await idle();
    await daemon.stop();
    await start();
    const [ended] = await after(1, () => client.stopThread(asks!.session!.id));
    assert.deepEqual([ended!.text, ended!.session?.id], ["It didn't get to the end.", asks!.session!.id]);
    await idle();
  });

  await check("a repository becomes a project it can give work in", async () => {
    const [, asks] = await after(2, () => say("in acme/shop: Publish the shop."));
    const { root } = await client.instance(asks!.session!.projectId);
    assert.equal(root, join(scratch, "person", "Mitt", "acme", "shop"));
    await client.stopThread(asks!.session!.id);
    await until("the news", async () => (await sent()).at(-1)?.text === "It didn't get to the end.");
    await idle();
  });

  await check("work that belongs to no project gets a folder of its own", async () => {
    const [, asks] = await after(2, () => say("Make a page about lamps"));
    const { id, projectId } = asks!.session!;
    const { root, made } = await client.instance(projectId);
    assert.deepEqual([root, made], [join(scratch, "person", "Mitt", "sessions", "make-a-page-about-lamps"), true]);
    assert.equal((await client.thread(projectId, id)).workspace.kind, "project");
    await client.stopThread(id);
    await until("the news", async () => (await sent()).at(-1)?.text === "It didn't get to the end.");
    await idle();
  });

  await check("what the person says while it works is answered too", async () => {
    const event = { id: "late-1", content: "psst", ...asPerson("build") };
    const [answer] = await after(1, () => client.foundry.emitEvent({ agentId: PARTNER, conversationId: threadId }, event, { whenIdle: "wake" }));
    assert.equal(answer!.text, "Sorry, here I am.");
    await idle();
  });

  await check("it looks things up with what the person set up, and does nothing they would be asked for", async () => {
    let asked = 0;
    const service = createServer((_request, response) => {
      asked++;
      response.end(JSON.stringify({ results: [{ title: "Lamps", url: "https://lamps.example/", highlights: ["All about lamps."] }] }));
    });
    await new Promise<void>((listening) => service.listen(0, "127.0.0.1", listening));
    cleanups.push(() => service.close());
    const mine = join(process.env.XDG_CONFIG_HOME!, "mitt");
    await mkdir(mine, { recursive: true });
    await writeFile(join(mine, "config.json"), JSON.stringify({ web: { services: { exa: { apiKey: "made-up-key", baseURL: `http://127.0.0.1:${(service.address() as AddressInfo).port}` } } } }), { mode: 0o600 });
    assert.deepEqual(texts(await after(1, () => say("look up lamps"))), ["I found https://lamps.example/."]);
    await idle();
    assert.deepEqual(texts(await after(1, () => say("read https://lamps.example/"))), ["A session has to ask you for that one."]);
    await idle();
    assert.equal(asked, 1);
  });

  await check("a reminder comes when it is due, also when the daemon was away then", async () => {
    const [promise, due] = await after(2, () => say("remind me in 2s to stretch"));
    assert.deepEqual(texts([promise!, due!]), ["I'll remind you to stretch.", "Time to stretch."]);
    await after(1, () => say("remind me in 3s to drink"));
    await idle();
    const [late] = await after(1, async () => {
      await daemon.stop();
      await sleep(3_000);
      await start();
    });
    assert.equal(late!.text, "Time to drink.");
    await idle();
  });

  await check("it keeps in mind what it is told, on disk", async () => {
    await after(1, () => say("remember that I take my tea without milk"));
    await idle();
    await daemon.stop();
    await start();
    const [knows] = await after(1, () => say("what do you know of me?"));
    assert.match(knows!.text, /tea without milk/);
    assert.equal((await readFile(join(daemonPaths(daemonHome()).data, "memory.sqlite"))).subarray(0, 6).toString(), "SQLite");
    await idle();
  });

  await check("its name and the time of the brief change at once, whoever changes them", async () => {
    await after(1, () => say("call yourself Ada"));
    await idle();
    assert.equal((await client.standing())[0]!.name, "Ada");
    const before = (await sent()).length;
    await client.callApp("partner.set", { brief: "06:45", timeZone: "Europe/Rome" });
    await until("the brief to move", async () => JSON.stringify((await brief())?.timing) === JSON.stringify({ kind: "cron", expression: "45 6 * * *", timezone: "Europe/Rome" }));
    await idle();
    assert.equal((await sent()).length, before, "it says nothing of it");
  });

  await check("a change made while it works moves the brief too", async () => {
    await after(1, () => say("brief me at 05:30"));
    await until("the brief to move", async () => (await brief())?.status !== "cancelled" && JSON.stringify((await brief())?.timing).includes("30 5 * * *"));
    await idle();
  });

  console.log(`\n${on.passed} checks passed`);
} finally {
  await daemon.stop();
  for (const cleanup of cleanups) await cleanup();
  await on.clear();
}
