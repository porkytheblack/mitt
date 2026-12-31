import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { after, describe, test } from "node:test";
import type { ModelAdapter } from "glove-core";
import { runConformance, type ConformanceContext, type S2SAdapter } from "glove-voice-s2s";
import { WebSocketServer } from "ws";
import type { VoiceServiceId } from "../src/project/voice-config.js";
import { Cascade, type EarEvents, type MouthEvents } from "../src/voice/speech/cascade.js";
import { geminiLive } from "../src/voice/speech/gemini-live.js";
import { gptLive } from "../src/voice/speech/gpt-live.js";
import { LiveSession, type LiveService } from "../src/voice/speech/live.js";
import { bytesOf } from "../src/voice/speech/sound.js";
import { inWords } from "../src/voice/speech/trouble.js";
import type { VoiceService } from "../src/voice/service.js";

/*
 * Glove's own checks of what a speech session must do, for each of ours, with
 * a service at the other end that says only what the check has it say.
 */

type Said =
  | { readonly __conformance: "tool_call"; readonly callId: string; readonly name: string; readonly arguments: string }
  | { readonly __conformance: "user_transcript"; readonly text: string }
  | { readonly __conformance: "audio"; readonly samples: number[] };

/** How a service says it, and what it answers by itself. */
interface Wire {
  say(said: Said): object[];
  answer(message: Record<string, unknown>): { readonly tell: object; readonly close?: boolean } | undefined;
  service(service: VoiceService): LiveService;
}

const base64 = (samples: number[]): string => bytesOf(Int16Array.from(samples)).toString("base64");

const WIRES: Readonly<Record<Exclude<VoiceServiceId, "elevenlabs">, Wire>> = {
  openai: {
    service: gptLive,
    say(said) {
      if (said.__conformance === "audio") return [{ type: "session.output_audio.delta", delta: base64(said.samples) }];
      if (said.__conformance === "user_transcript") return [{ type: "session.input_transcript.delta", delta: said.text, start_ms: 0, end_ms: 100 }];
      const event = (type: string, more: object) => ({ type: "response.event", delegation_id: "d1", event: { type, ...more } });
      return [
        { type: "session.delegation.created", delegation: { id: "d1" } },
        event("response.created", { response: { id: "r1" } }),
        event("response.output_item.done", { item: { type: "function_call", call_id: said.callId, name: said.name, arguments: said.arguments } }),
        event("response.completed", { response: { id: "r1" } }),
      ];
    },
    answer({ type }) {
      if (type === "session.start") return { tell: { type: "session.started", session: { id: "s1" } } };
      if (type === "session.close") return { tell: { type: "session.closed", usage: { seconds: 1 } }, close: true };
      return undefined;
    },
  },
  gemini: {
    service: (service) => geminiLive(service, { tag: "it" }),
    say(said) {
      if (said.__conformance === "audio") return [{ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: base64(said.samples) } }] } } }];
      if (said.__conformance === "user_transcript") return [{ serverContent: { inputTranscription: { text: said.text } } }];
      return [{ toolCall: { functionCalls: [{ id: said.callId, name: said.name, args: JSON.parse(said.arguments) as unknown }] } }];
    },
    answer: ({ setup }) => (setup ? { tell: { setupComplete: {} } } : undefined),
  },
};

/** What the person says is only known to be over once they have been quiet for a while. */
const QUIET_MS = 1_500;

const running: S2SAdapter[] = [];
const servers: WebSocketServer[] = [];
after(async () => {
  await Promise.all(running.map((session) => session.disconnect().catch(() => undefined)));
  for (const server of servers) server.close();
});

async function overTheWire(id: keyof typeof WIRES): Promise<ConformanceContext> {
  const wire = WIRES[id];
  const outbound: unknown[] = [];
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  servers.push(server);
  await new Promise((resolve) => server.once("listening", resolve));
  server.on("connection", (socket) =>
    socket.on("message", (data) => {
      const message = JSON.parse((data as Buffer).toString()) as Record<string, unknown>;
      outbound.push(message);
      const answer = wire.answer(message);
      if (!answer) return;
      socket.send(JSON.stringify(answer.tell));
      if (answer.close) socket.close(1_000);
    }),
  );
  const { port } = server.address() as AddressInfo;
  const adapter = new LiveSession(wire.service({ id, name: id, apiKey: "test-key", baseURL: `http://127.0.0.1:${port}/v1`, voice: "test-voice", speech: "test-model" }));
  running.push(adapter);
  let wait = 100;
  return {
    adapter,
    outbound: () => outbound,
    inbound(message) {
      const said = message as Said;
      if (said.__conformance === "user_transcript") wait = QUIET_MS;
      for (const socket of server.clients) for (const one of wire.say(said)) socket.send(JSON.stringify(one));
    },
    settle: () => sleep(wait),
  };
}

/** Ears, a model and a mouth that do what the check says. */
function inParts(): ConformanceContext {
  const outbound: unknown[] = [];
  let heard: EarEvents | undefined;
  let made: MouthEvents | undefined;
  let next: object | undefined;
  const model = {
    name: "test",
    setSystemPrompt: (text: string) => void outbound.push({ instructions: text }),
    async prompt(request: unknown) {
      outbound.push(JSON.parse(JSON.stringify(request)));
      const call = next;
      next = undefined;
      return { messages: [{ sender: "agent", text: call ? "" : "<speech>Well.</speech>", ...(call ? { tool_calls: [call] } : {}) }], tokens_in: 1, tokens_out: 1 };
    },
  } as unknown as ModelAdapter;
  const adapter = new Cascade({
    model,
    ears: () => ({ open: async (events) => void (heard = events), hear: () => undefined, close: async () => undefined }),
    mouth: async () => ({
      begin(events) {
        made = events;
        return { say: () => undefined, end: () => events.done(), cut: () => undefined };
      },
    }),
  });
  running.push(adapter);
  // The model hears of its tools with the first thing it is asked, as each call begins with one.
  adapter.on("connected", () => adapter.injectText("Say hello.", { respond: true, role: "system" }));
  return {
    adapter,
    outbound: () => outbound,
    inbound(message) {
      const said = message as Said;
      // Once the greeting is over.
      setTimeout(() => {
        if (said.__conformance === "tool_call") next = { id: said.callId, tool_name: said.name, input_args: JSON.parse(said.arguments) as unknown };
        heard!.final(said.__conformance === "user_transcript" ? said.text : "Go on.");
        if (said.__conformance === "audio") made!.sound(Int16Array.from(said.samples));
      }, 20);
    },
    settle: () => sleep(80),
  };
}

describe("what Glove asks of a speech session", () => {
  const all: ReadonlyArray<readonly [string, () => Promise<ConformanceContext> | ConformanceContext]> = [
    ["GPT-Live", () => overTheWire("openai")],
    ["Gemini Live", () => overTheWire("gemini")],
    ["one of parts, as with ElevenLabs", inParts],
  ];
  for (const [name, context] of all)
    test(name, async () => {
      const results = await runConformance(context);
      assert.ok(results.length >= 9);
      assert.deepEqual(results.filter(({ passed }) => !passed).map(({ error }) => error), []);
    });
});

test("a model that a provider doesn't have is said on the call, with where to choose another", async () => {
  const refuses = { name: "test", setSystemPrompt: () => undefined, prompt: async () => Promise.reject(new Error("400 Unsupported model old-flash")) } as unknown as ModelAdapter;
  const adapter = new Cascade({
    model: refuses,
    troubled: (error) => inWords({ name: "Example AI", what: "old-flash" }, error),
    ears: () => ({ open: async () => undefined, hear: () => undefined, close: async () => undefined }),
    mouth: async () => ({ begin: () => ({ say: () => undefined, end: () => undefined, cut: () => undefined }) }),
  });
  running.push(adapter);
  const told = new Promise<Error>((resolve) => void adapter.on("error", resolve));
  await adapter.connect();
  adapter.injectText("Say hello.", { respond: true, role: "system" });
  assert.equal((await told).message, "Example AI doesn't have old-flash for your key. Choose another under Voice in the settings.");
});
