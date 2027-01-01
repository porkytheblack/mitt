import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CALL_EVENT, CALL_SOURCE, PARTNER, VOICE, WORD_SOURCE } from "../src/protocol.js";
import type { CallRecord } from "../src/voice/calls.js";
import { missing, refusal, scene } from "./fixtures/mitt-api.js";

const KEY = "openai-key-0123456789";
const HERE = `${PARTNER}-thread`;
const config = { providers: { openai: { apiKey: KEY } }, voice: { voices: { openai: "halo" } } };

interface Begun {
  readonly id: string;
  readonly path: string;
}

describe("the methods of a call", () => {
  test("say what is missing before there is a call", async (t) => {
    const { api } = await scene(t);
    const { ready, problem } = await api.call<{ ready: boolean; problem: string }>("voice.get");
    assert.equal(ready, false);
    assert.match(problem, /Add a key for ElevenLabs, OpenAI or Gemini/);
    await assert.rejects(api.call("voice.start", { threadId: HERE }), refusal(/Add a key/));
    await assert.rejects(api.call("voice.voices", { service: "gemini" }), refusal(/no key yet/));
    assert.deepEqual(await api.call("voice.calls", { threadId: HERE }), { calls: [] });
  });

  test("begin one at a time, whoever asks at once, from a conversation there is", async (t) => {
    const { api } = await scene(t, { config, secrets: [KEY] });
    assert.deepEqual(await api.call("voice.get"), { ready: true, service: "openai", voice: { id: "halo", name: "Halo" } });
    await assert.rejects(api.call("voice.start", { threadId: "nobody" }), missing);
    const asked = await Promise.allSettled([1, 2].map(() => api.call<Begun>("voice.start", { threadId: HERE })));
    // Either may be the one that arrives first.
    const first = asked.find((one) => one.status === "fulfilled");
    const second = asked.find((one) => one.status === "rejected");
    assert.ok(first && second);
    assert.match(String(second.reason), /on a call already/);
    const { id, path } = first.value;
    assert.equal(path, `/voice/${id}`);
    assert.deepEqual(api.told, [`${VOICE} mitt:call`, CALL_EVENT]);
    assert.deepEqual((await api.call<{ call: unknown }>("voice.get")).call, { id, threadId: HERE });

    // It hasn't been open to anybody yet.
    await api.call("voice.end", { id });
    await api.call("voice.end", { id });
    assert.equal((await api.call<{ call?: unknown }>("voice.get")).call, undefined);
    const { calls } = await api.call<{ calls: CallRecord[] }>("voice.calls", { threadId: HERE });
    assert.deepEqual(calls.map(({ id, endedBecause, lines }) => [id, endedBecause, lines]), [[id, "ended", []]]);
    await assert.rejects(api.call("voice.end", { id: "nobody" }), missing);
  });

  test("carry word between the two agents, to the call only while it is on and from its own conversation", async (t) => {
    const { api } = await scene(t, { config });
    const word = (threadId = HERE) => api.call<{ told: boolean }>("voice.word", { threadId, word: "w", text: "It is done." });
    assert.deepEqual(await word(), { told: false });
    const { id } = await api.call<Begun>("voice.start", { threadId: HERE });
    api.told.length = 0;
    assert.deepEqual(await word("another"), { told: false });
    assert.deepEqual(await word(), { told: true });
    await api.call("voice.ask", { id, ask: "a", text: "Plan the trip" });
    assert.deepEqual(api.told, [`${VOICE} ${WORD_SOURCE}`, `${PARTNER} ${CALL_SOURCE}`]);

    // Nobody said a word: there is nothing for the agent to know.
    await api.call("voice.end", { id });
    api.told.length = 0;
    await api.call("voice.over", { id });
    assert.deepEqual(api.told, [CALL_EVENT]);
    assert.deepEqual(await word(), { told: false });
  });
});
