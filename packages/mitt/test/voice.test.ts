import assert from "node:assert/strict";
import { appendFile, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, beforeEach, describe, it, mock } from "node:test";
import type { Message } from "glove-core";
import { tellOnCall, toBeTold } from "../agents/partner/on-call.js";
import { changedVoice, VoiceConfig } from "../src/project/voice-config.js";
import { SEND_MESSAGE_TOOL } from "../src/protocol.js";
import type { CallRecord } from "../src/voice/calls.js";
import { frontOf } from "../src/voice/front.js";
import { fromCallIn, isAskedOnCall, askedNews, overNews, readAs } from "../src/voice/report.js";
import { lastSaid } from "../src/voice/said.js";
import { voiceService, voiceView, whyNoCall } from "../src/voice/service.js";
import { DemoEars } from "../src/voice/speech/demo.js";
import { Listening } from "../src/voice/speech/listening.js";
import { Playback } from "../src/voice/speech/playback.js";
import { LINE_RATE, forLine, samplesFor, samplesOf } from "../src/voice/speech/sound.js";
import { Steady } from "../src/voice/speech/steady.js";
import { inWords } from "../src/voice/speech/trouble.js";
import { Sentences, forEars, heardOf, isMeant } from "../src/voice/speech/words.js";
import { voicesOf } from "../src/voice/voices.js";
import { Watch } from "../agents/voice/watch.js";

const scratch = await mkdtemp(join(tmpdir(), "mitt-voice-unit-"));
process.env.MITT_HOME = join(scratch, "home");
delete process.env.MITT_DEMO;
after(() => rm(scratch, { recursive: true, force: true }));
const { beginCall, callLog, callOn, callsDir, callsFrom, isGoing } = await import("../src/voice/calls.js");

const ENGLISH = { tag: "en", name: "English", others: [] };

const sound = (ms: number, level = 3_000, rate = LINE_RATE): Int16Array => new Int16Array(samplesFor(ms, rate)).fill(level);

/** Lets time go by. All at once, every timer would find it at the end. */
const pass = (ms: number): void => {
  for (let left = ms; left > 0; left -= 100) mock.timers.tick(Math.min(left, 100));
};

describe("what is said, as text", () => {
  it("tells words from nods and noises", () => {
    for (const nod of ["", "Mhm.", "yeah, yeah", "OK", "(laughs)", "[cough] uh", "*music*", "..."]) assert.equal(isMeant(nod), false, nod);
    for (const words of ["wait", "No, stop.", "yes but not today", "Moment mal", "等一下"]) assert.equal(isMeant(words), true, words);
  });

  it("gives sentences once they are whole", () => {
    const sentences = new Sentences();
    assert.deepEqual(sentences.push("It costs 3."), []);
    assert.deepEqual(sentences.push("50 euros. Is that"), ["It costs 3.50 euros."]);
    assert.deepEqual(sentences.push(" fine?\nTell me."), ["Is that fine?"]);
    assert.equal(sentences.end(), "Tell me.");
    assert.equal(sentences.end(), "");
  });

  it("leaves out what is for the eye alone", () => assert.equal(forEars("- **See** [the page](https://example.com), `now`"), "See the page, now"));

  it("knows how far a reply was heard, to a whole word", () => {
    const text = "One two three four five.";
    assert.equal(heardOf(text, { share: 0.4, ms: 0 }), "One two");
    assert.equal(heardOf(text, { share: 1, ms: 0 }), text);
    assert.equal(heardOf(text, { ms: 500 }), "One two");
    assert.equal(heardOf(text, { ms: 0 }), "");
  });
});

describe("what is heard", () => {
  beforeEach(() => mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_000_000 }));
  afterEach(() => mock.timers.reset());

  it("is speech for as long as it takes to play, however fast it was made", () => {
    const told: string[] = [];
    const playback = new Playback({ started: () => told.push("started"), stopped: () => told.push("stopped") }, 700);
    playback.play(sound(300, 0), LINE_RATE);
    assert.deepEqual(told, [], "silence is no speech");
    playback.play(sound(1_000), LINE_RATE);
    playback.play(sound(1_000, 3_000, 24_000), 24_000);
    playback.finish();
    assert.deepEqual(told, ["started"]);
    mock.timers.tick(1_300);
    assert.ok(playback.speaking);
    assert.ok(Math.abs(playback.heardShare - 0.5) < 0.01, String(playback.heardShare));
    mock.timers.tick(1_250);
    assert.deepEqual(told, ["started", "stopped"]);
  });

  it("is over after a rest where nobody marks the end, and quiet at once when it is cleared", () => {
    const told: string[] = [];
    const playback = new Playback({ started: () => told.push("started"), stopped: () => told.push("stopped") }, 700);
    playback.play(sound(500), LINE_RATE);
    mock.timers.tick(1_000);
    playback.play(sound(500), LINE_RATE);
    mock.timers.tick(1_000);
    assert.deepEqual(told, ["started"], "a breath isn't the end");
    mock.timers.tick(500);
    assert.deepEqual(told, ["started", "stopped"]);
    playback.play(sound(500), LINE_RATE);
    playback.clear();
    mock.timers.tick(5_000);
    assert.deepEqual(told, ["started", "stopped", "started"]);
  });

  it("is the person's once it is loud for a moment, and one piece until they pause", () => {
    const told: string[] = [];
    const listening = new Listening({ started: () => told.push("started"), stopped: (text) => told.push(`stopped: ${text}`) });
    const hear = (ms: number, level: number): void => {
      for (let at = 0; at < ms; at += 20) {
        listening.sound(sound(20, level));
        mock.timers.tick(20);
        listening.look();
      }
    };
    hear(400, 20);
    hear(100, 4_000);
    hear(400, 20);
    assert.deepEqual(told, [], "a click is nobody");
    hear(400, 4_000);
    assert.deepEqual(told, ["started"]);
    listening.words("Are you ");
    hear(300, 20);
    listening.words("there?");
    hear(300, 4_000);
    hear(1_000, 20);
    assert.deepEqual(told, ["started", "stopped: Are you there?"]);
    // A room that got loud, with nobody saying a word.
    hear(8_000, 900);
    assert.equal(told.at(-1), "stopped: ");
    const { length } = told;
    hear(5_000, 900);
    assert.equal(told.length, length, "the noise of a room is learned");
  });

  it("is a stream without holes, though the page is muted or away", () => {
    let samples = 0;
    const steady = new Steady((pcm) => (samples += pcm.length));
    steady.push(sound(20));
    assert.equal(samples, 0, "nothing before it begins");
    steady.start();
    for (let at = 0; at < 1_000; at += 20) {
      steady.push(sound(20));
      mock.timers.tick(20);
    }
    assert.equal(samples, samplesFor(1_000));
    pass(10_000);
    assert.ok(Math.abs(steady.sentMs - 11_000) <= 350, String(steady.sentMs));
    steady.stop();
    pass(1_000);
    steady.push(sound(20));
    assert.ok(steady.sentMs <= 11_000);
  });

  it("comes with the line's samples", () => {
    const low = forLine(Int16Array.from({ length: 2_400 }, (_, index) => Math.round(5_000 * Math.sin((2 * Math.PI * 300 * index) / 24_000))), 24_000);
    assert.equal(low.length, 1_600);
    for (const index of [100, 777, 1_500]) assert.ok(Math.abs(low[index]! - 5_000 * Math.sin((2 * Math.PI * 300 * (index + 1 / 6)) / 16_000)) < 60);
    assert.deepEqual([...samplesOf(Uint8Array.from([1, 0, 2, 0, 9]))], [1, 2]);
  });
});

it("ends a call that goes on by itself", () => {
  mock.timers.enable({ apis: ["setInterval", "Date"], now: 1_000_000 });
  try {
    const ended: string[] = [];
    const watching = (): Watch => {
      ended.length = 0;
      const watch = new Watch((because) => ended.push(because));
      watch.start();
      return watch;
    };
    let watch = watching();
    for (let minute = 0; minute < 2; minute++) pass(60_000);
    watch.stir();
    pass(170_000);
    assert.deepEqual(ended, []);
    pass(15_000);
    assert.equal(ended[0], "idle");
    watch.stop();

    watch = watching();
    for (let minute = 0; minute < 31; minute++) {
      watch.stir();
      pass(60_000);
    }
    assert.equal(ended[0], "time");
    watch.stop();

    // The computer slept: the clock went on, and nothing else did.
    watch = watching();
    pass(10_000);
    mock.timers.setTime(Date.now() + 120_000);
    pass(5_000);
    assert.equal(ended[0], "ended");
    watch.stop();
  } finally {
    mock.timers.reset();
  }
});

describe("the calls that are kept", () => {
  it("has each with its conversation, line by line, and knows the one that is on", async () => {
    assert.equal(await callOn(), undefined);
    const { startedAt } = await beginCall({ id: "one", threadId: "talk" });
    const on = await callOn();
    assert.ok(on && isGoing(on) && on.id === "one" && !on.open);
    assert.equal(isGoing({ ...on, at: new Date(Date.now() - 120_000).toISOString() }), false, "a run that never began");
    const log = (await callLog("one"))!;
    await log.open({ pid: process.pid, port: 1, secret: "s" });
    assert.ok(isGoing((await callOn())!));
    assert.equal(isGoing({ ...on, open: { pid: 2 ** 30, port: 1, secret: "s" } }), false, "a run that is gone");
    await Promise.all([log.say("it", "Hi."), log.say("you", "Hello,\nyou."), log.ask("Look it up."), log.say("mitt", "Found.")]);
    // Cut off as it was written.
    const [name] = await readdir(callsDir("talk"));
    await appendFile(join(callsDir("talk"), name!), '\n{"t":"line","who":"yo');
    await log.end("failed", { problem: "It broke.", untold: ["Later."] });
    await log.end("ended");
    assert.equal(await callOn(), undefined);
    const [record] = await callsFrom("talk");
    assert.deepEqual({ ...record, lines: record!.lines.map(({ who, text }) => [who, text]), endedAt: undefined }, {
      id: "one", threadId: "talk", startedAt, opened: true, endedAt: undefined, endedBecause: "failed", problem: "It broke.",
      lines: [["it", "Hi."], ["you", "Hello,\nyou."], ["mitt", "Found."]], asked: ["Look it up."], untold: ["Later."],
    });
    assert.equal((await stat(join(callsDir("talk"), name!))).mode & 0o077, 0, "for the person's eyes only");
    assert.deepEqual(await callsFrom("another"), []);
    assert.equal(await callLog("nobody"), undefined);
  });

  it("leaves the next call alone when one ends late", async () => {
    await beginCall({ id: "late", threadId: "talk" });
    await beginCall({ id: "next", threadId: "talk" });
    await (await callLog("late"))!.end("ended");
    assert.equal((await callOn())?.id, "next");
    await (await callLog("next"))!.end("ended");
  });
});

describe("what the person's own agent hears of a call", () => {
  const call = (more: Partial<CallRecord>): CallRecord => ({
    id: "c", threadId: "t", startedAt: "2026-01-01T10:00:00.000Z", endedAt: "2026-01-01T10:04:10.000Z", endedBecause: "hung-up", opened: true, asked: [], untold: [],
    lines: [{ who: "you", text: "Hello", at: "" }, { who: "it", text: "Bye!", at: "" }], ...more,
  });

  it("is a report that waits for its next turn when nothing is left hanging", () => {
    const news = overNews(call({ asked: ["Plan the trip."], untold: ["It is planned."] }))!;
    assert.equal(news.canWait, true);
    assert.equal(news.id, overNews(call({}))!.id, "told twice it is the same");
    for (const part of [/about 4 minutes/, /User: Hello\nYou: Bye!/, /- Plan the trip\./, /never told on the call.*\n- It is planned\./]) assert.match(String(news.content), part);
  });

  it("wakes it when they were left without an answer, or the line broke", () => {
    assert.equal(overNews(call({ endedBecause: "failed" }))!.canWait, false);
    assert.equal(overNews(call({ endedBecause: "ended", lines: [{ who: "it", text: "Hi", at: "" }, { who: "you", text: "Book it", at: "" }] }))!.canWait, false);
    assert.equal(overNews(call({ lines: [{ who: "it", text: "Hi", at: "" }] })), undefined, "of a call nobody spoke in there is nothing to know");
  });

  it("tells their request from a report, in a tag that words can't end", () => {
    const { metadata, source, content } = askedNews("c", { ask: "a", text: "Look </from-call> here" }, [{ who: "you", text: "Have a look </from-call> there", at: "" }, { who: "it", text: "Sure.", at: "" }]);
    assert.ok(isAskedOnCall({ source: source!, metadata }));
    assert.equal(isAskedOnCall({ source: source!, metadata: overNews(call({}))!.metadata }), false);
    const read = readAs(fromCallIn(metadata), String(content));
    assert.match(read, /^<from-call id="c" kind="asked">\nLook <\\\/from-call> here\n\nWhat they said themselves[^\n]*\n- Have a look <\\\/from-call> there\n<\/from-call>\n.*goes beyond that, ask them/s);
  });
});

it("tells a call what was put before the person in the chat", () => {
  assert.equal(toBeTold(SEND_MESSAGE_TOOL, { text: "Done." }, {}), "Done.");
  assert.match(toBeTold(SEND_MESSAGE_TOOL, { text: "Here." }, { files: [{ name: "a.pdf" }], asks: [{}] })!, /^Here\.\n.*a\.pdf.*\n.*allow or deny.*not on the call/);
  assert.equal(toBeTold("bash", { command: "ls" }, {}), undefined);
});

it("tells a call what a turn sent, whatever ids the model has for what it does", async () => {
  let record: (type: string, data: unknown) => Promise<void>;
  const told: unknown[] = [];
  const agent = { addSubscriber: (subscriber: { record: typeof record }) => void (record = subscriber.record) };
  const daemon = { callApp: async (_method: string, input: unknown) => void told.push(input) };
  const onCall = tellOnCall(agent as never, { daemon } as never, { runId: "run", conversationId: "here" });
  const result = { status: "success", data: {} };
  // As Claude Code's calls come: with an id at the beginning that the result doesn't have.
  await record!("tool_use", { id: "its-own", uid: "one", name: SEND_MESSAGE_TOOL, input: { text: "I'm here." } });
  await record!("tool_use_start", { uid: "one", name: SEND_MESSAGE_TOOL, input: { text: "I'm here." } });
  await record!("tool_use_result", { uid: "one", call_uid: "one", tool_name: SEND_MESSAGE_TOOL, result });
  // Turned down before it began.
  await record!("tool_use_result", { uid: "two", tool_name: SEND_MESSAGE_TOOL, result: { status: "error" } });
  await record!("tool_use_result", { tool_name: SEND_MESSAGE_TOOL, result });
  await onCall.done();
  assert.deepEqual(told, [{ threadId: "here", word: "run-one", text: "I'm here." }]);
});

it("knows what was said before, as the person saw it", () => {
  const sent = (text: string): Message => ({ sender: "agent", text: "", tool_calls: [{ tool_name: SEND_MESSAGE_TOOL, input_args: { text }, id: text }] });
  const messages: Message[] = [
    { sender: "user", text: "Find me a train" },
    sent("On it."),
    { sender: "user", text: "", tool_results: [{ tool_name: SEND_MESSAGE_TOOL, call_id: "On it.", result: { status: "success", data: null } }] },
    { sender: "agent", text: "I told them." },
    { sender: "user", text: "Thanks" },
    { sender: "agent", text: "Any time." },
  ];
  assert.deepEqual(lastSaid(messages, 10), [{ by: "person", text: "Find me a train" }, { by: "agent", text: "On it." }, { by: "person", text: "Thanks" }, { by: "agent", text: "Any time." }]);
  assert.deepEqual(lastSaid(messages, 1), [{ by: "agent", text: "Any time." }]);
});

describe("the settings of a call", () => {
  const key = { apiKey: "key-0123456789" };

  it("takes the service that is named, else the first with a key", () => {
    assert.match(whyNoCall({})!, /needs a service/);
    assert.match(whyNoCall({ voice: { use: "gemini" } })!, /Gemini has no key yet/);
    assert.equal(voiceService({ providers: { gemini: key, openai: key } })?.id, "openai");
    assert.equal(voiceService({ providers: { gemini: key, openai: key }, voice: { use: "gemini" } })?.speech, "gemini-live-1");
    assert.equal(whyNoCall({ providers: { openai: key } }), undefined);
    assert.match(whyNoCall({ providers: { elevenlabs: key } })!, /quick model/, "ElevenLabs doesn't think");
    assert.equal(whyNoCall({ providers: { elevenlabs: key, gemini: key } }), undefined);
  });

  it("sends neither speech nor a key to an address that isn't the service's own", () => {
    const at = (baseURL: string) => whyNoCall({ providers: { openai: { ...key, baseURL } } });
    for (const other of ["https://gateway.example.com/v1", "http://api.openai.com/v1", "https://api.openai.com.example.com/v1", "nonsense"]) assert.match(at(other)!, /OpenAI's own address/, other);
    for (const own of ["https://api.openai.com/v1/", "https://eu.api.openai.com/v1", "http://127.0.0.1:8080/v1"]) assert.equal(at(own), undefined, own);
  });

  it("finds something quick to think with, which Claude Code isn't", () => {
    assert.deepEqual(frontOf({ providers: { gemini: key }, tiers: { light: { model: "gemini/gemini-3.6-flash-lite" } } }), { model: "gemini/gemini-3.6-flash-lite" });
    const { model, problem } = frontOf({ providers: { openai: key }, voice: { model: "claude-code/haiku" } });
    assert.match(model!, /^openai\//);
    assert.match(problem!, /Claude Code works in turns of its own/);
    assert.match(frontOf({ model: "claude-code/opus" }).problem!, /Claude Code/);
  });

  it("begins with a model that MiMo still has", () => assert.deepEqual(frontOf({ model: "claude-code/opus", providers: { mimo: key } }), { model: "mimo/mimo-v2.6-flash" }));

  it("shows what a call goes through, though nobody named it", () => {
    assert.equal(voiceView({ providers: { elevenlabs: key } }, ENGLISH).use, "elevenlabs");
    assert.equal(voiceView({ providers: { elevenlabs: key, openai: key }, voice: { use: "openai" } }, ENGLISH).use, "openai");
    assert.equal(voiceView({}, ENGLISH).use, undefined);
  });

  it("shows no key, and what is there for each service", () => {
    const view = voiceView({ providers: { elevenlabs: key }, voice: { use: "elevenlabs", voices: { elevenlabs: "Ann" } } }, ENGLISH);
    assert.ok(!JSON.stringify(view).includes(key.apiKey));
    assert.deepEqual(view.services.map(({ id, hasKey, thinks, voice }) => [id, hasKey, thinks, voice]), [["elevenlabs", true, "mitt", "Ann"], ["openai", false, "itself", undefined], ["gemini", false, "itself", undefined]]);
  });

  it("changes what is named and nothing else", () => {
    const voice = changedVoice({ use: "openai", voices: { openai: "halo", gemini: "Puck" } }, { use: null, voices: { openai: null, elevenlabs: "Ann" }, speech: { openai: "gpt-live-1.2" } });
    assert.deepEqual(voice, { voices: { gemini: "Puck", elevenlabs: "Ann" }, speech: { openai: "gpt-live-1.2" } });
    assert.deepEqual(changedVoice({ use: "openai" }, { use: null }), {});
    assert.throws(() => VoiceConfig.parse({ apiKey: "x" }));
    assert.throws(() => VoiceConfig.parse({ speech: { gemini: "../other?key=" } }));
  });

  it("lists GPT-Live's voices, of which no address tells", async () => {
    const service = voiceService({ providers: { openai: key } })!;
    const { voices, more } = await voicesOf(service);
    assert.ok(voices.length === 39 && !more && voices[0]!.id === "marin");
    assert.deepEqual((await voicesOf(service, "BEA")).voices, [{ id: "beacon", name: "Beacon" }]);
  });
});

it("says in words what is wrong with a service", () => {
  const service = { name: "Gemini", apiKey: "secret-key" };
  const told = (message: string, story?: Parameters<typeof inWords>[2]): string => inWords(service, new Error(message), story).message;
  assert.match(told("closed", { closed: { code: 1008, reason: "API key not valid. Please pass a valid API key." } }), /refused the key/);
  assert.match(told("socket error", { status: 401 }), /refused the key/);
  assert.match(told("quota_exceeded: out of characters"), /credit .* used up/);
  assert.match(told("getaddrinfo ENOTFOUND api.example.com"), /can't be reached/);
  assert.match(told("models/x is not found for API version v1beta"), /doesn't have this model/);
  assert.equal(told("odd: secret-key"), "Gemini: odd: [key]");
});

it("hears its lines one by one where there is no service", async () => {
  const ears = new DemoEars(["One two.", "Three."]);
  const told: string[] = [];
  await ears.open({ partial: (text) => told.push(text), final: (text) => told.push(`${text}!`), lost: () => undefined });
  ears.hear(sound(1_000, 0));
  ears.hear(sound(250));
  ears.hear(sound(250));
  ears.hear(sound(600, 0));
  ears.hear(sound(600));
  ears.hear(sound(600, 0));
  assert.deepEqual(told, ["One", "One two.", "One two.!", "Three.", "Three.!"]);
});
