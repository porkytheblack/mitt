/**
 * Calls, end to end and offline: from the page's line through the gate and the
 * daemon to a run of the agent that talks, from there to the person's own
 * agent, and back. The daemon and its runs are real, the services stand-ins
 * on this computer (fixtures/voice-services.ts), the models scripted (see
 * demo-scripts.ts). Run with `pnpm test`.
 */
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { CallRecord } from "../src/voice/calls.js";
import { VOICE_SERVICE_IDS, type VoiceServiceId } from "../src/project/voice-config.js";
import { CALL_EVENT, FROM_CALL_TAG, PARTNER } from "../src/protocol.js";
import { Caller } from "./fixtures/caller.js";
import { stage } from "./fixtures/stage.js";
import { TEST_KEY, voiceStandIn } from "./fixtures/voice-services.js";

const on = await stage("voice");
const { check } = on;

const { DaemonClient } = await import("mitt-daemon/client");
const { runDaemon } = await import("../src/daemon/launch.js");

const services = Object.fromEntries(await Promise.all(VOICE_SERVICE_IDS.map(async (id) => [id, await voiceStandIn(id)] as const))) as Record<VoiceServiceId, Awaited<ReturnType<typeof voiceStandIn>>>;
const configFile = join(process.env.XDG_CONFIG_HOME!, "mitt", "config.json");
/** Has calls go through a service, or with none through the stand-in Mitt brings itself. */
async function use(id?: VoiceServiceId, apiKey = TEST_KEY): Promise<void> {
  const config = id === undefined ? {} : { providers: { ...(id === "elevenlabs" ? { mimo: { apiKey: "unused" } } : {}), [id]: { apiKey, baseURL: services[id].baseURL } }, voice: { use: id } };
  await mkdir(dirname(configFile), { recursive: true });
  await writeFile(configFile, JSON.stringify(config), { mode: 0o600 });
}

const outside = { machines: [], hosts: [] };
let daemon = await runDaemon(outside);
let client = new DaemonClient(daemon.url, daemon.token);

/** What mitt-web has between the page and the daemon, which is plain JavaScript. */
interface Gate {
  lineFor(url: string): { readonly path: string } | undefined;
  lineRefusal(request: IncomingMessage, port: number): string | undefined;
  joinOn(request: IncomingMessage, socket: Duplex, head: Buffer, daemon: { readonly url: URL; readonly token: string }, path: string): Promise<void>;
  turnDown(socket: Duplex, status: number, error: string): void;
}
const { joinOn, lineFor, lineRefusal, turnDown } = (await import(new URL("../../mitt-web/gate.mjs", import.meta.url).href)) as Gate;
const web = createServer((_request, response) => response.writeHead(404).end());
await new Promise<void>((resolve) => web.listen(0, "127.0.0.1", resolve));
const port = (web.address() as AddressInfo).port;
web.on("upgrade", (request, socket, head) => {
  const line = lineFor(request.url ?? "/");
  if (!line) return turnDown(socket, 404, "Nothing here");
  const refused = lineRefusal(request, port);
  if (refused) return turnDown(socket, 403, refused);
  joinOn(request, socket, head, { url: new URL(daemon.url), token: daemon.token }, line.path).catch((error: Error) => turnDown(socket, 502, error.message));
});
/** Joins a call as the page does, which knows no token. */
const joinCall = (path: string, origin = `http://127.0.0.1:${port}`) => Caller.join(`ws://127.0.0.1:${port}/api/mitt${path}`, { origin });

const { threadId } = await client.callApp<{ threadId: string }>("partner.get");

interface Shown {
  readonly ready: boolean;
  readonly problem?: string;
  readonly service?: string;
  readonly voice?: { readonly name: string };
  readonly call?: { readonly id: string; readonly threadId: string };
}
const get = () => client.callApp<Shown>("voice.get");
const start = () => client.callApp<{ id: string; threadId: string; path: string }>("voice.start", { threadId });
const calls = async () => (await client.callApp<{ calls: CallRecord[] }>("voice.calls", { threadId })).calls;
const linesOf = ({ lines }: Pick<CallRecord, "lines">) => lines.map(({ who, text }) => `${who}: ${text}`);

async function until<T>(what: string, look: () => Promise<T | undefined | false>, seconds = 30): Promise<T> {
  for (const deadline = Date.now() + seconds * 1_000; Date.now() < deadline; await sleep(150)) {
    const seen = await look();
    if (seen) return seen;
  }
  throw new Error(`Waited ${seconds} s for ${what}.`);
}

/** All the person's own agent has in the conversation. */
const transcript = async () => (await client.foundry.conversationTranscript(PARTNER, threadId, { limit: 500 })).messages;
/** What it read of calls: each stands in an event, whose text is escaped. */
const fromCalls = async (kind: "asked" | "over") =>
  (await transcript())
    .filter(({ sender, text }) => sender === "user" && text.startsWith("<events"))
    .flatMap(({ text }) => [...text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').matchAll(new RegExp(`<${FROM_CALL_TAG} id="[^"]*" kind="${kind}">.*?</${FROM_CALL_TAG}>`, "gs"))].map(([one]) => one));
/** What clients heard of calls. */
const told = async () => (await client.foundry.getEvents()).flatMap(({ type, data }) => {
  const { conversationId, ...call } = data as { readonly conversationId?: string; readonly id: string; readonly phase: string };
  return type.endsWith(CALL_EVENT) && conversationId === threadId ? [call] : [];
});
const turns = async () => (await client.threadRuns(threadId)).length;
const isIdle = () => until("Mitt to be done", async () => !(await client.standing()).find(({ id }) => id === PARTNER)?.running);

/** From the end of what the person says to the first sound of the answer, by service. */
const waits: Record<string, number[]> = {};

try {
  for (const id of VOICE_SERVICE_IDS) {
    await check(`a call with ${services[id].id}: talk, speak over it twice, ask Mitt, be told, say goodbye`, async () => {
      await use(id);
      const service = services[id];
      service.hears("Can you hear me?", "Tell me a story.", "Wait, stop it right there.", "Now another story please.", "Ask Mitt to plan my trip.", "That's all, goodbye.");
      const before = { calls: (await calls()).length, asked: (await fromCalls("asked")).length };
      assert.deepEqual([(await get()).ready, (await get()).service], [true, id]);

      const call = await start();
      assert.equal(call.path, `/voice/${call.id}`);
      assert.deepEqual((await get()).call, { id: call.id, threadId });
      await assert.rejects(start(), /on a call already/);
      const page = await joinCall(call.path);
      const ready = await page.until("ready", undefined, { seconds: 40 });
      assert.equal(ready.agent, "Mitt");
      assert.deepEqual([...ready.tools].sort(), ["ask_mitt", "background_work", "hang_up"]);
      await page.until("speech_end");
      assert.match(page.speech()[0]!, /^Hi, it's me\./);

      let from = page.heard.length;
      const talked = await page.talk();
      await page.until("utterance", ({ text }) => text === "Can you hear me?", { from });
      await page.until("speech_end", undefined, { from });
      (waits[id] ??= []).push(page.spokenAt! - talked);
      // Those that do all of it may begin to answer before anybody else knows that the person has finished.
      const states = page.heard.slice(from).flatMap((message) => (message.t === "state" ? [message.state] : []));
      assert.deepEqual(states.filter((state) => state !== "thinking"), ["speaking", "listening"]);
      if (id === "elevenlabs") assert.equal(states[0], "thinking");

      // Once with words, once with the page's button.
      from = page.heard.length;
      await page.talk();
      await page.until("speech", undefined, { from });
      await sleep(2_000);
      await page.talk();
      await page.until("clear", undefined, { from });
      await page.until("utterance", ({ text }) => text === "Wait, stop it right there.", { from });
      await until("its answer", async () => page.speech(from).some((said) => /You said/.test(said)));
      await page.until("state", ({ state }) => state === "listening", { from: page.heard.length });
      from = page.heard.length;
      await page.talk();
      await page.until("speech", undefined, { from });
      await sleep(1_500);
      page.send({ t: "barge_in" });
      await page.until("clear", undefined, { from });
      const quietSince = page.soundMs;
      await sleep(1_000);
      assert.equal(page.soundMs, quietSince, "it went on speaking");

      from = page.heard.length;
      await page.talk();
      assert.equal((await page.until("mitt", ({ phase }) => phase === "asked", { from })).text, "plan my trip.");
      await page.until("mitt", ({ phase, text }) => phase === "told" && /What can I do for you/.test(text), { from, seconds: 40 });
      await page.until("speech_end", undefined, { from: page.heard.length });
      assert.ok(page.speech(from).some((said) => /^Mitt says: I'm here/.test(said)), JSON.stringify(page.speech(from)));
      const asked = (await fromCalls("asked")).slice(before.asked);
      assert.equal(asked.length, 1);
      assert.match(asked[0]!, /plan my trip/);

      await isIdle();
      const turnsBefore = await turns();
      from = page.heard.length;
      await page.talk();
      assert.deepEqual(await page.untilClosed(), { code: 1_000, reason: "hung-up" });
      assert.ok(page.speech(from).some((said) => /talk to you soon/.test(said)), "it hung up before its goodbye was spoken");
      assert.deepEqual(page.heard.filter(({ t }) => t === "error"), []);

      const all = await calls();
      assert.equal(all.length, before.calls + 1);
      const lines = linesOf(all.at(-1)!);
      assert.equal(all.at(-1)!.endedBecause, "hung-up");
      for (const line of ["you: Can you hear me?", "you: Wait, stop it right there.", "mitt: I'm here. What can I do for you?", "you: That's all, goodbye."]) assert.equal(lines.filter((one) => one === line).length, 1, `${line} in ${JSON.stringify(lines)}`);
      assert.ok(lines.some((line) => /^it: Once upon a time/.test(line) && !/by the sea/.test(line)), JSON.stringify(lines));
      await until("the call to be over", async () => !(await get()).call);
      // Nothing is left to do: the report waits, and costs no turn.
      await sleep(1_000);
      assert.equal(await turns(), turnsBefore);
      assert.ok(service.longestGapMs < 1_000, `the service went ${service.longestGapMs} ms without sound`);
      await until("the service to be let go", async () => service.open === 0);
    });
  }

  await check("Mitt reads how the calls went with its next turn, and clients hear when one began and ended", async () => {
    // The reports of the others came with the turns that the next call began.
    assert.equal((await fromCalls("over")).length, VOICE_SERVICE_IDS.length - 1);
    await client.foundry.send(PARTNER, threadId, "nod").then((run) => run.wait({ timeoutMs: 40_000 }));
    const reports = (await fromCalls("over")).join("\n");
    assert.equal(reports.match(/The call with your user is over/g)?.length, VOICE_SERVICE_IDS.length);
    assert.match(reports, /User: Can you hear me\?\nYou: You said: Can you hear me\?/);
    assert.match(reports, /Passed on to you during it:\n- plan my trip/);
    assert.deepEqual((await told()).map(({ phase }) => phase), VOICE_SERVICE_IDS.flatMap(() => ["started", "ended"]));
  });

  await check("only the page has a line, and one that is over says so at once", async () => {
    const [last] = (await calls()).slice(-1);
    await assert.rejects(joinCall(`/voice/${last!.id}`, "http://elsewhere.example"), /403/);
    await assert.rejects(Caller.join(`${daemon.url.replace("http", "ws")}/daemon/app/line/voice/${last!.id}`), /401/);
    await assert.rejects(joinCall("/voice/nobody"), /502/);
    const late = await joinCall(`/voice/${last!.id}`);
    assert.deepEqual(await late.untilClosed(), { code: 1_000, reason: "hung-up" });
  });

  await check("a key that is refused is told in words, and Mitt isn't bothered with it", async () => {
    await use("openai", "a-wrong-key");
    const before = await turns();
    const call = await start();
    const page = await joinCall(call.path);
    assert.deepEqual(await page.untilClosed(), { code: 1_000, reason: "failed" });
    assert.match((page.heard.find(({ t }) => t === "error") as { message: string }).message, /OpenAI refused the key/);
    const last = (await calls()).at(-1)!;
    assert.deepEqual([last.endedBecause, linesOf(last)], ["failed", []]);
    // Whoever comes later hears the same.
    const late = await joinCall(call.path);
    assert.deepEqual(await late.untilClosed(), { code: 1_000, reason: "failed" });
    assert.match((late.heard.find(({ t }) => t === "error") as { message: string }).message, /refused the key/);
    assert.equal(await turns(), before);
  });

  await check("the page may go and come back, and a newer line takes over", async () => {
    await use();
    const call = await start();
    const first = await joinCall(call.path);
    await first.until("speech_end", undefined, { seconds: 40 });
    first.leave();
    await sleep(1_500);
    const second = await joinCall(call.path);
    await second.until("state");
    assert.deepEqual(second.heard.slice(0, 2).map(({ t }) => t), ["ready", "state"]);
    second.send({ t: "say", text: "Still here?" });
    await second.until("speech_end");
    assert.deepEqual(second.speech(), ["You said: Still here?"], "it didn't greet them again");
    const third = await joinCall(call.path);
    assert.equal((await second.untilClosed()).code, 4_400);
    await third.until("ready");
    await client.callApp("voice.end", { id: call.id });
    assert.deepEqual(await third.untilClosed(), { code: 1_000, reason: "ended" });
    assert.equal((await calls()).at(-1)!.endedBecause, "ended");
  });

  await check("a call that is ended before it was open never opens", async () => {
    const call = await start();
    await client.callApp("voice.end", { id: call.id });
    const page = await joinCall(call.path);
    assert.deepEqual(await page.untilClosed(), { code: 1_000, reason: "ended" });
    assert.equal((await get()).call, undefined);
    assert.deepEqual(linesOf((await calls()).at(-1)!), []);
  });

  await check("a page that stays away ends the call", async () => {
    await use("openai");
    services.openai.hears("Hello.");
    const page = await joinCall((await start()).path);
    await page.until("speech_end", undefined, { seconds: 40 });
    page.leave();
    const left = Date.now();
    await until("the call to be over", async () => !(await get()).call, 45);
    assert.ok(Date.now() - left > 25_000, `It waited ${Date.now() - left} ms`);
    assert.equal((await calls()).at(-1)!.endedBecause, "ended");
    await until("the service to be let go", async () => services.openai.open === 0);
    // Told to end, not dropped: it is paid by the second.
    assert.ok(services.openai.sent.some(({ type }) => type === "session.close"));
  });

  await check("a daemon that stops mid-call loses nothing of it, and Mitt is woken to see what was left", async () => {
    await use();
    await isIdle();
    const before = await turns();
    const call = await start();
    const page = await joinCall(call.path);
    await page.until("speech_end", undefined, { seconds: 40 });
    page.send({ t: "say", text: "Remember the milk" });
    await page.until("utterance");
    await daemon.stop();
    await page.untilClosed();
    daemon = await runDaemon(outside);
    client = new DaemonClient(daemon.url, daemon.token);
    const again = await joinCall(call.path);
    assert.deepEqual({ ...(await again.untilClosed(40)), code: 0 }, { code: 0, reason: "failed" });
    await until("the call to be over", async () => !(await get()).call);
    const last = (await calls()).at(-1)!;
    assert.deepEqual([last.id, last.endedBecause], [call.id, "failed"]);
    assert.ok(linesOf(last).includes("you: Remember the milk"));
    await until("Mitt's turn", async () => (await turns()) > before);
    await isIdle();
    const reports = (await fromCalls("over")).filter((text) => text.includes(call.id));
    assert.equal(reports.length, 1);
    assert.match(reports[0]!, /It broke off\..*User: Remember the milk.*left without an answer/s);
    assert.deepEqual((await told()).filter(({ id }) => id === call.id).at(-1), { id: call.id, phase: "ended" });
    // And the next one is like any other.
    const next = await joinCall((await start()).path);
    await next.until("speech_end", undefined, { seconds: 40 });
    next.send({ t: "end" });
    assert.deepEqual(await next.untilClosed(), { code: 1_000, reason: "ended" });
  });

  await check("what a call is kept in has no key in it", async () => {
    const log = await readFile(join(process.env.MITT_HOME!, "daemon", "daemon.log"), "utf8").catch(() => "");
    assert.ok(!log.includes(TEST_KEY) && !log.includes("Tell me a story"), "the daemon's log says what was said");
    assert.ok(!JSON.stringify(await calls()).includes(TEST_KEY));
  });

  console.log(`From the last word to the first sound of the answer: ${Object.entries(waits).map(([id, all]) => `${id} ${all.join(", ")} ms`).join("; ")} (the stand-ins take 500 ms of quiet for the end of a turn)`);
  console.log(`\n${on.passed} checks passed`);
} finally {
  await daemon.stop();
  web.closeAllConnections();
  web.close();
  await Promise.all(Object.values(services).map((service) => service.stop()));
  await on.clear();
}
process.exit(0);
