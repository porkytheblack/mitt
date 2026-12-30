/**
 * The person's profiles, end to end and offline: each a Mitt of its own, with
 * agents that know of each other, write to each other and hand files over;
 * and the tiers an agent hands work to. The daemons and their runs are real,
 * their models scripted (see demo-scripts.ts). Run with `pnpm test`.
 */
import assert from "node:assert/strict";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { DaemonClient as Client } from "mitt-daemon/client";
import { FROM_AGENT_TAG, MESSAGE_AGENT_TOOL, MODEL_SETTING, PARTNER, SEND_MESSAGE_TOOL, THINKING_SETTING, type MessagedAgent } from "../src/protocol.js";
import { stage } from "./fixtures/stage.js";

const on = await stage("profiles");
const { scratch, project, check, cli } = on;

const { DaemonClient } = await import("mitt-daemon/client");
const { runDaemon } = await import("../src/daemon/launch.js");
const { connectDaemon, runningDaemon, stopRunningDaemon } = await import("../src/client/local.js");
const { listProfiles } = await import("../src/profiles/store.js");
const { FileStore } = await import("../src/state/file-store.js");

const configs = join(scratch, "config", "mitt");
const own = { model: "ollama/large", providers: { ollama: { baseURL: "http://127.0.0.1:9" } }, tiers: { light: { model: "ollama/small", thinking: "off" }, strong: { model: "ollama/large" } }, models: { "ollama/small": { pricing: { input: 0.1, output: 0.4 }, contextWindow: 32_000, thinking: true } } };
await mkdir(configs, { recursive: true });
await writeFile(join(configs, "config.json"), JSON.stringify(own), { mode: 0o600 });

const daemon = await runDaemon({ machines: [], hosts: [] });
const first = new DaemonClient(daemon.url, daemon.token);

const messagesOf = async (client: Client, threadId: string) => (await client.foundry.conversationTranscript(PARTNER, threadId, { limit: 500 })).messages;
const threadOf = async (client: Client) => (await client.callApp<{ threadId: string }>("partner.get")).threadId;

/** What a profile's agent did with one of its tools, oldest first, where that worked. */
async function did<T>(client: Client, tool: string): Promise<Array<{ readonly given: Record<string, unknown>; readonly data: T }>> {
  const messages = await messagesOf(client, await threadOf(client));
  const results = new Map(messages.flatMap(({ tool_results = [] }) => tool_results.map((one) => [one.call_id, one.result] as const)));
  return messages.flatMap(({ tool_calls = [] }) => tool_calls.flatMap(({ id, tool_name, input_args }) => {
    const result = results.get(id);
    return tool_name === tool && result?.status === "success" ? [{ given: input_args as Record<string, unknown>, data: result.data as T }] : [];
  }));
}
const saidTo = async (client: Client) => (await did(client, SEND_MESSAGE_TOOL)).map(({ given }) => String(given.text));

async function until<T>(what: string, look: () => Promise<T | undefined | false>, seconds = 20): Promise<T> {
  for (const deadline = Date.now() + seconds * 1_000; Date.now() < deadline; await sleep(200)) {
    const seen = await look();
    if (seen) return seen;
  }
  throw new Error(`Waited ${seconds} s for ${what}.`);
}
const idle = (client: Client) => until("it to be done", async () => !(await client.standing())[0]!.running);
/** A session it starts for this plays the script `demo`. */
const say = async (client: Client, text: string, demo?: string) => client.foundry.send(PARTNER, await threadOf(client), text, demo ? { context: { demo } } : {});
/** The words the person gets for what they say, `count` of them. */
async function answers(client: Client, count: number, text: string, demo?: string): Promise<string[]> {
  const before = (await saidTo(client)).length;
  await say(client, text, demo);
  const all = await until(`${count} answers to ${text}`, async () => {
    const more = (await saidTo(client)).slice(before);
    return more.length >= count && more;
  });
  await idle(client);
  return all;
}

interface Listed {
  readonly here: string;
  readonly profiles: ReadonlyArray<{ readonly id: string; readonly name: string; readonly color: string; readonly first: boolean; readonly running: boolean }>;
}

try {
  await check("a new profile is a Mitt of its own, with the models and keys it was given and nothing else", async () => {
    await first.callApp("partner.set", { name: "Ada", person: "Sam", timeZone: "Europe/Rome" });
    await idle(first);
    const made = await first.callApp<{ id: string }>("profiles.create", { name: "Work", color: "teal", copy: "default" });
    assert.equal(made.id, "work");
    const { here, profiles } = await first.callApp<Listed>("profiles.list");
    assert.deepEqual([here, profiles.map(({ id, name, color, first, running }) => [id, name, color, first, running])], ["default", [["default", "Personal", "plain", true, true], ["work", "Work", "teal", false, true]]]);

    const config = JSON.parse(await readFile(join(configs, "profiles", "work", "config.json"), "utf8")) as typeof own;
    assert.deepEqual([config.model, config.providers, config.tiers], [own.model, own.providers, own.tiers]);
    await access(join(scratch, "home", "profiles", "work"));
    const work = await connectDaemon("work");
    assert.notEqual(work.url, first.url);
    const { name, person, timeZone } = await work.callApp<Record<string, string>>("partner.get");
    assert.deepEqual([name, person, timeZone], ["Mitt", "Sam", "Europe/Rome"], "its agent is new, and the person the same");
    await first.open(project);
    assert.deepEqual(await work.instances(), [], "a project of one is none of the other's");
  });

  const work = await connectDaemon("work");
  await work.callApp("partner.set", { name: "Nova" });
  await idle(work);

  await check("one agent asks another, which answers in the conversation that asked, and the person hears of it", async () => {
    const [asked, told] = await answers(first, 2, "ask Work: What is the plan?");
    assert.deepEqual([asked, told], ["I asked Work.", "Nova, in Work, says: It is 17 letters."]);
    const [sent] = await did<MessagedAgent>(first, MESSAGE_AGENT_TOOL);
    assert.deepEqual(sent!.data, { profile: "work", in: "Work", name: "Nova" });
    // Both sides are in the transcripts, for the person to follow.
    const heard = (await messagesOf(work, await threadOf(work))).find(({ text }) => text.includes(FROM_AGENT_TAG));
    assert.match(heard!.text, /from-agent profile=&quot;default&quot; in=&quot;Personal&quot; name=&quot;Ada&quot;[^]*What is the plan\?/);
    assert.deepEqual(await saidTo(work), [], "the other profile's person hears nothing of it");
  });

  await check("a file goes with a message, as a copy of the other's own", async () => {
    const { path } = await first.upload<{ path: string }>("uploads.put", { threadId: await threadOf(first), name: "map.txt" }, "Two steps north.");
    const [, told] = await answers(first, 2, `ask Work: What do you make of this?\n\n<attachment name="map.txt" path="${path}" bytes="16" />`);
    const theirs = /I have (\S+)\.$/.exec(told!)?.[1] ?? "";
    assert.ok(theirs.startsWith(join(scratch, "home", "profiles", "work")), told);
    assert.equal(await readFile(theirs, "utf8"), "Two steps north.");
  });

  await check("something that is somewhere goes as where it is, not as a file", async () => {
    const { thread } = await first.start({ root: project, title: "Put the shop online" });
    await first.call("outputs.deliver", { threadId: thread.id, runId: "run", name: "shop", where: { places: [{ what: "site", url: "https://lamps.example/shop" }], carryOn: "The basket is still empty." } });
    await answers(first, 2, `ask Work about shop of ${thread.id}: What do you make of this?`);
    assert.deepEqual((await did<MessagedAgent>(first, MESSAGE_AGENT_TOOL)).at(-1)!.data.files, ["shop"]);
    const heard = (await messagesOf(work, await threadOf(work))).filter(({ text }) => text.includes(FROM_AGENT_TAG)).at(-1)!.text;
    for (const told of ["handed-over result=", "https://lamps.example/shop", "The basket is still empty."]) assert.ok(heard.includes(told), `${told} isn't in ${heard}`);
  });

  await check("one looks in on what another has its sessions at", async () => {
    assert.deepEqual(await answers(first, 1, "look in on Work"), ["It has none."]);
    assert.equal((await answers(work, 1, "on the light tier: Sort the letters", "reply"))[0], "On it.");
    await until("the session to be done", async () => (await saidTo(work)).some((text) => /It's done/.test(text)));
    await idle(work);
    assert.deepEqual(await answers(first, 1, "look in on Work"), ["Sort the letters"]);
  });

  await check("a session runs on the tier the agent chose for it", async () => {
    const [session] = await work.recentThreads();
    assert.deepEqual([session!.settings[MODEL_SETTING], session!.settings[THINKING_SETTING]], ["ollama/small", "off"]);
  });

  await check("a helper does a task on its tier while the agent waits, and its tokens are counted under its own model", async () => {
    const [said] = await answers(first, 1, "have the light helper say hello");
    assert.match(said!, /^It said: \S/, said);
    const usage = (await FileStore.open(await threadOf(first))).getUsage();
    assert.ok(usage["ollama/small"]?.requests, JSON.stringify(usage));
  });

  await check("two agents that only answer each other come to an end", async () => {
    const before = (await did(first, MESSAGE_AGENT_TOOL)).length;
    await say(first, "ask Work: Echo this");
    const sum = async () => (await did(first, MESSAGE_AGENT_TOOL)).length - before + (await did(work, MESSAGE_AGENT_TOOL)).filter(({ given }) => given.message === "Echo this").length;
    await until("the last one", async () => (await sum()) >= 12, 90);
    await sleep(1_500);
    await Promise.all([idle(first), idle(work)]);
    assert.equal(await sum(), 12);
  });

  await check("an agent the person keeps out of it is not there for the others", async () => {
    await work.callApp("partner.set", { others: false });
    await idle(work);
    const answer = await answers(first, 1, "ask Work: What now?");
    assert.deepEqual(answer, ["I asked Work."]);
    assert.equal((await did(first, MESSAGE_AGENT_TOOL)).filter(({ given }) => given.message === "What now?").length, 0, "it has no tool for it, or was refused");
    await assert.rejects(work.callApp("partner.hear", { from: "default", message: "Hello?", answerTo: "x", count: 1 }), /takes no messages/);
    await work.callApp("partner.set", { others: true });
    await idle(work);
  });

  await check("mitt profiles lists, renames and removes them, and --profile works in one", async () => {
    assert.match(await cli(["profiles"]), /Personal[^]*Work/);
    await cli(["profiles", "rename", "work", "Studio"]);
    assert.deepEqual((await listProfiles()).map(({ name }) => name), ["Personal", "Studio"]);
    assert.match(await cli(["config", "--profile", "studio"]), /profiles\/work\/config\.json/);
    await cli(["profiles", "remove", "studio", "--force"]);
    assert.deepEqual((await listProfiles()).map(({ id }) => id), ["default"]);
    assert.equal(await runningDaemon("work"), undefined);
    await assert.rejects(access(join(scratch, "home", "profiles", "work")));
  });

  console.log(`\n${on.passed} checks passed`);
} finally {
  await daemon.stop();
  await stopRunningDaemon("work");
  await on.clear();
}
