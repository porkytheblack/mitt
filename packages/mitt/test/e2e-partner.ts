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
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type { ThreadState } from "mitt-daemon/client";
import type { SignInState } from "mitt-daemon/plugins/mcp";
import { fakeService } from "../../mitt-daemon/test/fixtures/fake-service.js";
import { FolderHost } from "../../mitt-daemon/test/fixtures/folder-host.js";
import { AGAIN_NOTE, AGAIN_SOURCE, MODEL_WAIT_EVENT, OPEN_TERMINAL_TOOL, PARTNER, SEND_MESSAGE_TOOL, SUGGEST_SERVER_TOOL, VOICE, asPerson, mittNote, type ModelWaitEvent, type SentMessage, type SuggestedServer } from "../src/protocol.js";
import type { SignInAnswer } from "../src/setup/accounts.js";
import type { SuggestionView } from "../src/setup/types.js";
import { fakeRegistry } from "./fixtures/fake-registry.js";
import { stage } from "./fixtures/stage.js";

const on = await stage("partner");
const { project, scratch, check } = on;

const { DaemonClient, daemonPaths } = await import("mitt-daemon/client");
const { runDaemon } = await import("../src/daemon/launch.js");
const { openOutput } = await import("../src/client/save.js");
const { daemonHome } = await import("../src/state/paths.js");

// What the sessions do that it starts, in auto mode: a command that is let through, one left to whoever may answer, and an edit only the person may allow.
process.env.MITT_DEMO_SCRIPT = "auto";
// A language server of the person's, which nobody has allowed in any project.
const configFile = join(process.env.XDG_CONFIG_HOME!, "mitt", "config.json");
const lsp = { servers: [{ name: "fake", command: process.execPath, args: [fileURLToPath(new URL("../../mitt-daemon/test/fixtures/fake-lsp.mjs", import.meta.url))], extensions: [".fake"] }] };
const configure = async (more: object = {}) => {
  await mkdir(dirname(configFile), { recursive: true });
  await writeFile(configFile, JSON.stringify({ lsp, ...more }), { mode: 0o600 });
};
await configure();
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
async function sent(conversation = threadId): Promise<Heard[]> {
  const { messages } = await client.foundry.conversationTranscript(PARTNER, conversation, { limit: 500 });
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
/** Writes to it. A session it starts for this plays the script `demo`. */
const say = (text: string, demo?: string) => client.foundry.send(PARTNER, threadId, text, demo ? { context: { demo } } : {});
const texts = (all: ReadonlyArray<Heard>) => all.map(({ text }) => text);
const idle = () => until("it to be done", async () => !(await client.standing())[0]!.running);
const brief = async () => (await daemon.runtime.listActivations(`standing-${PARTNER}`)).find(({ scheduleName }) => scheduleName === "morning-brief");
/** What it opened for the person last. */
async function opened(): Promise<{ readonly id: string; readonly url: string }> {
  const { messages } = await client.foundry.conversationTranscript(PARTNER, threadId, { limit: 500 });
  const result = messages.flatMap(({ tool_results = [] }) => tool_results).filter(({ tool_name }) => tool_name === OPEN_TERMINAL_TOOL).at(-1)?.result;
  assert.equal(result?.status, "success", JSON.stringify(result));
  return (result!.renderData as { terminal: { id: string; url: string } }).terminal;
}
/** What a turn ended with. */
async function reply(run: Awaited<ReturnType<typeof say>>): Promise<unknown> {
  const { status, output, error } = await run.wait({ timeoutMs: 40_000 });
  assert.equal(status, "completed", error);
  return (output as { value?: unknown }).value;
}
/** Has it put a bus before the person, whose button gives `value`. */
const offers = (value: string) =>
  say(`let me choose: ${JSON.stringify({ title: "Which bus?", tabs: [{ id: "early", label: "6:30 departure", buttons: [{ id: "pick", label: "Pick this one", value }] }, { id: "late", label: "8:00 departure", buttons: [{ id: "pick", label: "Pick this one", value: "KQ-0800" }] }] })}`);
/** Taps the button of the early one, as the person's page does. */
async function tap(url: string): Promise<unknown> {
  const body = JSON.stringify({ key: `tap ${url}`, revision: 1, acts: [{ act: "tap", tab: "early", button: "pick" }] });
  const reply = await fetch(`${daemon.url}${url}/acts`, { method: "POST", headers: { authorization: `Bearer ${daemon.token}`, "content-type": "application/json" }, body });
  return ((await reply.json()) as { outcome?: string }).outcome;
}
/** The session a message is about, answered as the person does on its page. */
const allow = async ({ session }: Heard) => {
  const { approvals } = await client.state(session!.id);
  await client.foundry.resolveApproval(approvals[0]!.id, "approve");
};

try {
  await check("it is there before anything is said, and answers with what it sends alone", async () => {
    assert.deepEqual((await client.standing()).map(({ id, name, running }) => [id, name, running]), [[PARTNER, "Mitt", false], [VOICE, "Voice", false]]);
    assert.deepEqual(await sent(), []);
    assert.deepEqual(texts(await after(1, () => say("Hello"))), ["I'm here. What can I do for you?"]);
    await idle();
    assert.equal((await sent()).length, 1);
  });

  await check("an answer it only wrote is left as it is, but not with a link that leads nowhere", async () => {
    const before = (await sent()).length;
    /** What the turn had after the person's message. */
    const turn = async (message: string) => {
      const run = await say(message);
      await run.wait({ timeoutMs: 40_000 });
      await idle();
      const { messages } = await client.foundry.conversationTranscript(PARTNER, threadId, { limit: 500 });
      return messages.slice(messages.findIndex(({ text }) => text === message) + 1);
    };
    assert.deepEqual((await turn("murmur It is Tuesday.")).map(({ sender, text }) => [sender, text]), [["agent", "It is Tuesday."]]);
    assert.equal((await sent()).length, before);
    const again = await turn("murmur It runs at http://localhost:1.");
    assert.match(again[1]!.text, /kind="dead-link"[^]*nothing answers at http:\/\/localhost:1\. mitt_look/);
    assert.deepEqual(texts((await sent()).slice(before)), ["It isn't running any more."]);
  });

  await check("what the person writes gets an answer, also when it first has nothing to say", async () => {
    const run = await say("nod");
    assert.equal(await reply(run), "Any time.");
    const { messages } = await client.foundry.conversationTranscript(PARTNER, threadId, { limit: 500 });
    const all = messages.map(({ text }) => text);
    const turn = all.slice(all.lastIndexOf("nod"));
    assert.equal(turn.length, 4, JSON.stringify(turn));
    assert.match(turn[2]!, /kind="unanswered"/);
  });

  await check("a turn waits for a model that is away, tries at once when asked to, and goes on where one was cut off", async () => {
    const again = () => client.foundry.emitEvent({ agentId: PARTNER, conversationId: threadId }, { id: `again-${Date.now()}`, source: AGAIN_SOURCE, content: mittNote(AGAIN_NOTE, "Try again.") }, { whenIdle: "wake" });
    const waits = async (runId: string) => {
      const events = await fetch(`${daemon.url}/v1/runs/${runId}/events`, { headers: { authorization: `Bearer ${daemon.token}` } });
      return ((await events.json()) as Array<{ type: string; data: ModelWaitEvent }>).flatMap(({ type, data }) => (type === `agent.${MODEL_WAIT_EVENT}` ? [data] : []));
    };
    // The provider asks for four minutes.
    const run = await say("outage");
    await until("the wait", async () => (await waits(run.id)).length === 1);
    const told = await again();
    assert.equal(await reply(run), "It's back.");
    assert.ok(told.runId === undefined || told.runId === run.id, "it is told to the turn that waits");
    assert.deepEqual(await waits(run.id), [{ trouble: "busy", delayMs: 240_000, error: "503 Overloaded." }, {}]);
    await idle();
    const refused = await say("refuse");
    await assert.rejects(reply(refused), /refused/);
    await idle();
    const { runId } = await again();
    await until("the turn that goes on", async () => (await client.foundry.conversationTranscript(PARTNER, threadId, { limit: 500 })).messages.at(-1)?.text === "I went on.");
    assert.ok(runId, "no turn was under way, so one began");
  });

  await check("what it opens for the person needs no words beside it, and it goes on with what they choose", async () => {
    const before = (await sent()).length;
    await offers("KQ-0630");
    await until("a terminal", async () => (await daemon.runtime.terminals.list({ status: "open" })).length === 1);
    await idle();
    assert.equal((await sent()).length, before, "a terminal is an answer");
    await daemon.stop();
    await start();
    const { url } = await opened();
    assert.deepEqual(texts(await after(1, async () => assert.equal(await tap(url), "answered"))), ["KQ-0630 it is."]);
    await idle();
    assert.equal((await sent()).length, before + 1);
  });

  await check("a picture on it is got before it is opened, and the person has it from the daemon", async () => {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    let asked = 0;
    const site = createServer((_request, response) => void (asked++, response.writeHead(200, { "content-type": "image/png" }).end(png))).listen(0, "127.0.0.1");
    cleanups.push(() => site.close());
    await configure({ web: { allow: ["localhost"] } });
    const address = `http://localhost:${(site.address() as AddressInfo).port}/porto.png`;
    const chart = "```chart\ntype: bar\nCity, Rent\nPorto, 900\n```";
    const run = await say(`let me choose: ${JSON.stringify({ title: "Porto", tabs: [{ id: "a", label: "Porto", content: chart, images: [{ url: address, alt: "Porto" }, { url: "https://a.example/made-up.png" }] }] })}`);
    await run.wait({ timeoutMs: 40_000 });
    const { url } = await opened();
    const get = (path: string) => fetch(`${daemon.url}${path}`, { headers: { authorization: `Bearer ${daemon.token}`, accept: "application/vnd.glove.terminal+json" } });
    const { document } = (await (await get(url)).json()) as { document: { tabs: [{ content: string; images: Array<{ url: string; alt: string }> }] } };
    const [{ content, images }] = document.tabs;
    assert.equal(content, chart);
    assert.equal(images.length, 1, "one it never came across isn't asked for");
    const { host: at, pathname } = new URL(images[0]!.url);
    const [conversation, name] = pathname.slice(1).split("/");
    assert.deepEqual([at, conversation, images[0]!.alt, asked], ["pictures.mitt.invalid", threadId, "Porto", 1]);
    const picture = await get(`/daemon/files/pictures.kept?${new URLSearchParams({ threadId, name: name! })}`);
    assert.deepEqual([picture.headers.get("content-type"), Buffer.from(await picture.arrayBuffer()).equals(png)], ["image/png", true]);
    assert.equal((await get(`/daemon/files/pictures.kept?${new URLSearchParams({ threadId, name: "../../foundry.json" })}`)).status, 400);
    await configure();
  });

  await check("it gives no work in a folder that the person hasn't opened", async () => {
    await after(1, () => say(`in ${project}: Publish the numbers.`));
    await idle();
    assert.deepEqual(await client.instances(), []);
    await client.open(project);
  });

  await check("it gives a session work, answers what it may, asks the person the rest, and hears when it is done", async () => {
    const [first, asks] = await after(2, () => say(`in ${project}: Publish the numbers.`));
    assert.equal(first!.text, "On it. I'll tell you when it's done.");
    assert.equal(asks!.text, "It wants to do something that needs your yes.");
    const { id, projectId, title } = asks!.session!;
    const thread = await client.thread(projectId, id);
    assert.deepEqual([title, thread.workspace.kind, thread.settings.mode, thread.settings.from], ["Publish the numbers.", "worktree", "auto", { name: "Mitt", thread: threadId }]);
    // The push that auto mode left open, it has answered itself by then.
    const [{ id: approval, tool, reserved }] = (await client.state(id)).approvals as [ThreadState["approvals"][number]];
    assert.deepEqual([tool, reserved, asks!.asks?.map((ask) => ask.id)], ["write_file", true, [approval]]);
    await access(join(thread.workspace.root, "notes.txt"));

    const [done] = await after(1, () => allow(asks!));
    assert.deepEqual([done!.text, done!.session?.id, done!.asks], ["It's done. Have a look.", id, undefined]);
    await idle();
    assert.equal(await readFile(join(thread.workspace.root, "mitt.json"), "utf8"), "{}\n");
  });

  await check("it sends what a session handed over, and what it only left in its folder", async () => {
    const send = async (name: string) => {
      const [letter] = await after(1, () => say(`send me ${name}`));
      await idle();
      return letter!;
    };
    const [, done] = await after(2, () => say("Make a note of the lines", "deliver"));
    await idle();
    const { id, projectId } = done!.session!;
    const given = await send("lines.svg");
    assert.deepEqual([given.session?.id, given.files?.map(({ name, title }) => [name, title])], [id, [["lines.svg", "Lines by folder"]]], given.text);

    const { root } = await client.instance(projectId);
    await writeFile(join(root, "watch-list.md"), "# To watch\n");
    await writeFile(join(root, ".env"), "KEY=1\n");
    const { files } = await send("watch-list.md");
    const [list] = files!;
    assert.equal(list!.name, "watch-list.md");
    assert.equal(await (await openOutput(client, id, list!)).text(), "# To watch\n");
    // A file that isn't there, may hold credentials or is elsewhere isn't sent: the first answer it can give is why.
    for (const [name, why] of [["nothing.md", /handed over nothing called/], [".env", /may hold credentials/], [join(project, "package.json"), /only those in its folder/]] as const) {
      const letter = await send(name);
      assert.match(letter.text, why);
      assert.equal(letter.files, undefined);
    }
  });

  await check("a web page a session made is sent whole, and never its page without the rest", async () => {
    await after(2, () => say("Make a gallery of tide pools", "gallery"));
    await idle();
    const send = async (name: string) => {
      const [letter] = await after(1, () => say(`send me ${name}`));
      await idle();
      return letter!;
    };
    const [page] = (await send("gallery")).files!;
    assert.deepEqual([page!.title, page!.page, page!.version], ["Tide pools", "index.html", 1]);
    const alone = await send("gallery/index.html");
    assert.equal(alone.files, undefined);
    assert.match(alone.text, /styles\.css.+app\.js.+Name its folder instead/);
  });

  await check("it allows a language server that a session has a use for, while that works", async () => {
    const [, done] = await after(2, () => say("Make a note of the tide", "mistake"));
    await idle();
    const { id, projectId } = done!.session!;
    assert.equal(done!.text, "It's done. Have a look.", "nothing was asked of the person");
    assert.equal(done!.untrusted, undefined);
    assert.deepEqual((await client.trust(projectId)).map(({ kind, allowed }) => [kind, allowed]), [["lsp", true]]);
    assert.match((await client.state(id)).reply ?? "", /found ERROR/, "it hears of the mistake from the next edit on");
  });

  await check("a file the person sends it can go on to a session", async () => {
    const { path } = await client.upload<{ path: string }>("uploads.put", { threadId, name: "map.txt" }, "Two steps north.");
    const [, done] = await after(2, () => say(`Pass this on\n\n<attachment name="map.txt" path="${path}" bytes="16" />`, "attached"));
    await idle();
    const { reply } = await client.state(done!.session!.id);
    assert.match(reply ?? "", /Two steps north/);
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

  await check("it hands work over with the skill it is to be done by", async () => {
    const folder = join(process.env.XDG_CONFIG_HOME!, "mitt", "skills", "letters");
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "SKILL.md"), "---\nname: letters\ndescription: Writes letters.\n---\nBegin with the date.\n");
    const [, done] = await after(2, () => say("Make a letter to the landlord by /letters", "reply"));
    const { id, projectId, title } = done!.session!;
    const { messages } = await client.foundry.conversationTranscript(projectId, id, { limit: 50 });
    assert.match(JSON.stringify(messages), /asked you to use the letters skill[^]*letter to the landlord[^]*Begin with the date/);
    assert.equal(title, "Make a letter to the landlord");
    await idle();
  });

  await check("what the person says while it works is answered too", async () => {
    const event = { id: "late-1", content: "Are you there?", ...asPerson("build") };
    const [answer] = await after(1, () => client.foundry.emitEvent({ agentId: PARTNER, conversationId: threadId }, event, { whenIdle: "wake" }));
    assert.equal(answer!.text, "I'm here. What can I do for you?");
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
    await configure({ web: { services: { exa: { apiKey: "made-up-key", baseURL: `http://127.0.0.1:${(service.address() as AddressInfo).port}` } } } });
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

  await check("a new conversation begins afresh, knows what it remembers, and each hears of the sessions it began", async () => {
    const [, asks] = await after(2, () => say(`in ${project}: Publish what is left.`));
    await idle();
    const before = (await sent()).length;
    const { threadId: other, threads } = await client.callApp<{ threadId: string; threads: { id: string; title?: string }[] }>("partner.open", {});
    assert.deepEqual(threads.find(({ id }) => id === threadId)?.title, "Hello");
    assert.deepEqual(await sent(other), []);
    await client.foundry.send(PARTNER, other, "what do you know of me?");
    const [knows] = await until("an answer there", async () => (await sent(other)).length > 0 && sent(other));
    assert.match(knows!.text, /tea without milk/);
    await idle();
    assert.equal((await sent()).length, before);
    const [ended] = await after(1, () => client.stopThread(asks!.session!.id));
    assert.deepEqual([ended!.text, ended!.session?.id], ["It didn't get to the end.", asks!.session!.id]);
    await idle();
    assert.equal((await sent(other)).length, 1);
    assert.equal((await client.callApp<{ threadId: string }>("partner.open", { threadId })).threadId, threadId);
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

  await check("a server it puts before the person works once they have added it and signed in, and so do those of sessions", async () => {
    const service = await fakeService();
    const registry = await fakeRegistry({ remotes: [{ type: "streamable-http", url: service.url }] });
    cleanups.push(service.close, registry.close);
    await configure({ mcpRegistry: registry.url });
    // A turn that news of the server begins is no client's message, so it goes by the daemon's script.
    await daemon.stop();
    process.env.MITT_DEMO_SCRIPT = "connects";
    await start();
    const projectId = (await client.instances()).find(({ root }) => root === project)!.id;
    const messagesOf = async (agent: string, thread: string) => (await client.foundry.conversationTranscript(agent, thread, { limit: 500 })).messages;
    /** The server that a conversation has put before the person. */
    const suggested = (agent: string, thread: string) =>
      until("a server to add", async () => {
        const results = (await messagesOf(agent, thread)).flatMap(({ tool_results = [] }) => tool_results).filter(({ tool_name }) => tool_name === SUGGEST_SERVER_TOOL);
        assert.ok(results.every(({ result }) => result.status === "success"), JSON.stringify(results));
        const { suggestion } = (results.at(-1)?.result.data ?? {}) as { suggestion?: SuggestedServer };
        return suggestion && { threadId: suggestion.threadId, id: suggestion.id };
      });
    const add = (which: object) => client.callApp<SuggestionView>("suggestions.add", { ...which, everywhere: true });
    const signIn = async (who: string) => {
      const begun = await client.callApp<SignInAnswer>("mcp.signIn", { name: "lamp" });
      assert.ok("id" in begun);
      await service.signIn(begun.url, who);
      assert.equal((await client.callApp<SignInState>("mcp.signInState", { id: begun.id, waitMs: 10_000 })).state, "done");
    };
    /** A session that is asked for the lamp, in auto mode: that adds nothing by itself either. */
    const session = async (text: string) => {
      const { id } = await client.createThread(projectId);
      await client.configureThread(projectId, id, { mode: "auto" });
      await client.foundry.send(projectId, id, text, { context: { demo: "connects" } });
      return id;
    };
    const said = async (id: string) => (await messagesOf(projectId, id)).filter(({ sender, text }) => sender === "agent" && text).map(({ text }) => text);

    const before = (await sent()).length;
    await say("connect lamp");
    const here = await suggested(PARTNER, threadId);
    await idle();
    assert.equal((await sent()).length, before, "the card is an answer");
    const [idling, busy] = [await session("Add lamp"), await session("Add lamp, and do the rest meanwhile")];
    const [inIdling, inBusy] = [await suggested(projectId, idling), await suggested(projectId, busy)];
    assert.equal(JSON.parse(await readFile(configFile, "utf8")).mcpServers, undefined, "only the person adds one");

    // A session that is still at work has its tools in that turn, and one that has ended begins another.
    const wanting = await add(inBusy);
    assert.deepEqual([wanting.state, wanting.now?.state], ["added", "sign-in"]);
    await signIn("ada");
    assert.equal((await client.callApp<SuggestionView>("suggestions.check", inBusy)).state, "done");
    const used = (id: string) => until("it to be used", async () => (await said(id)).find((text) => /You are ada\./.test(text)), 60);
    await used(busy);
    assert.equal((await client.threadRuns(busy)).length, 1, "in the turn that asked for it");
    await add(inIdling);
    await used(idling);
    assert.equal((await client.threadRuns(idling)).length, 2);
    assert.deepEqual(texts(await after(1, () => add(here))), ["Your sessions have lamp now."]);
    await idle();
  });

  console.log(`\n${on.passed} checks passed`);
} finally {
  await daemon.stop();
  for (const cleanup of cleanups) await cleanup();
  await on.clear();
}
