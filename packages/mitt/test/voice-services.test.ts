import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { S2SAdapter } from "glove-voice-s2s";
import { VOICE_SERVICE_IDS, type VoiceServiceId } from "../src/project/voice-config.js";
import { LINE_RATE, samplesFor } from "../src/voice/speech/sound.js";
import { TEST_KEY, voiceStandIn, type VoiceServiceStandIn } from "./fixtures/voice-services.js";

// The same call with each service, in its session alone: what Foundry's voiceCall relies on has to hold for all of them.
const scratch = mkdtempSync(join(tmpdir(), "mitt-voice-"));
Object.assign(process.env, { HOME: scratch, MITT_HOME: join(scratch, "home"), XDG_CONFIG_HOME: join(scratch, "config"), MITT_DEMO: "1" });
const { speechFor } = await import("../src/voice/speech/index.js");
const { SETTLED } = await import("../agents/voice/tools/index.js");

const TOOLS = ["ask_mitt", "background_work", "hang_up"].map((name) => ({ name, description: name, parameters: { type: "object", properties: { message: { type: "string" } } } }));
const GREETING = "Your user has just called.";
const STORY = /^Once upon a time/;

type Told = { readonly at: number } & ({ readonly event: "started" | "stopped" | "interrupted" | "heard-started" | "heard-stopped" | "connected" | "disconnected" } | { readonly event: "said" | "heard" | "tool" | "error"; readonly text: string });

/** Whoever holds the speakers and the microphone of a call. */
class Host {
  readonly told: Told[] = [];
  audioAt = 0;
  private loudUntil = 0;
  private readonly microphone = setInterval(() => {
    const isLoud = Date.now() < this.loudUntil;
    this.session.sendAudio(Int16Array.from({ length: samplesFor(20) }, (_, index) => (isLoud ? Math.round(6_000 * Math.sin((2 * Math.PI * 180 * index) / LINE_RATE)) : 0)));
  }, 20);

  constructor(readonly session: S2SAdapter) {
    const tell = (told: object): void => void this.told.push({ ...told, at: Date.now() } as Told);
    session.on("agent_speech_started", () => tell({ event: "started" }));
    session.on("agent_speech_stopped", () => tell({ event: "stopped" }));
    session.on("interrupted", () => tell({ event: "interrupted" }));
    session.on("user_speech_started", () => tell({ event: "heard-started" }));
    session.on("user_speech_stopped", () => tell({ event: "heard-stopped" }));
    session.on("connected", () => tell({ event: "connected" }));
    session.on("disconnected", () => tell({ event: "disconnected" }));
    session.on("agent_transcript_done", (text) => tell({ event: "said", text }));
    session.on("user_transcript", (text, isFinal) => isFinal && tell({ event: "heard", text }));
    session.on("error", (error) => tell({ event: "error", text: error.message }));
    session.on("audio", () => (this.audioAt = Date.now()));
    session.on("tool_call", ({ callId, name }) => {
      tell({ event: "tool", text: name });
      setTimeout(() => session.sendToolResult(callId, { status: "success", data: "Nothing has been begun yet." }), 50);
    });
  }

  async talk(ms = 1_000): Promise<void> {
    this.loudUntil = Date.now() + ms;
    await sleep(ms);
  }

  async until(event: Told["event"], text: RegExp = /(?:)/, from = 0): Promise<Told> {
    for (const deadline = Date.now() + 25_000; Date.now() < deadline; await sleep(10)) {
      const found = this.told.slice(from).find((told) => told.event === event && text.test("text" in told ? told.text : ""));
      if (found) return found;
    }
    return assert.fail(`No "${event}" with ${text}: ${this.since(from).join(" | ")}`);
  }

  readonly since = (from: number): string[] => this.told.slice(from).map((told) => ("text" in told ? `${told.event}: ${told.text}` : told.event));

  async leave(): Promise<void> {
    clearInterval(this.microphone);
    await this.session.disconnect();
  }
}

const configFor = ({ id, baseURL }: Pick<VoiceServiceStandIn, "id" | "baseURL">, apiKey = TEST_KEY) => ({
  // What thinks between ElevenLabs' ears and its voices is the demo's model.
  providers: { ...(id === "elevenlabs" ? { mimo: { apiKey: "unused" } } : {}), [id]: { apiKey, baseURL } },
  voice: { use: id },
});

const hosts = new Set<Host>();
// One that a check gave up on would go on hearing, and keep the process.
afterEach(async () => {
  await Promise.all([...hosts].map((host) => host.leave()));
  hosts.clear();
});

const spent: string[] = [];
async function call(service: VoiceServiceStandIn, apiKey?: string): Promise<Host> {
  const { session } = speechFor(configFor(service, apiKey) as never, { language: { tag: "it", name: "Italian", others: ["fr"] }, settled: SETTLED, spent: (model) => void spent.push(model) });
  const host = new Host(session);
  hosts.add(host);
  await session.connect({ instructions: "You are on a call.", tools: TOOLS });
  return host;
}

for (const id of VOICE_SERVICE_IDS) {
  describe(`a call with ${id}`, async () => {
    const service = await voiceStandIn(id);
    after(() => service.stop());

    it("is held from the greeting to the goodbye", async () => {
      service.hears("Can you hear me?", "Tell me a story.", "Wait, stop it right there.", "Now another story please.", "No, that's enough of it.", "Ask Mitt to plan my trip.", "What are my sessions at?");
      const host = await call(service);
      const { session, told } = host;
      const language = { elevenlabs: /"language_code":"it",.*"secondary_languages":"fr"/, openai: /./, gemini: /"speechConfig":\{[^}]*"languageCode":"it"/ }[id];
      session.injectText("Runtime context: it is Monday.", { respond: false, role: "system" });
      session.injectText(GREETING, { respond: true, role: "system" });
      await host.until("said", /^Hi, it's me/);
      await host.until("stopped");
      // It is heard as long as it takes to say, though it was made faster.
      const [began, ended] = [told.find(({ event }) => event === "started")!, told.find(({ event }) => event === "stopped")!];
      assert.ok(ended.at - began.at > 1_800, `The greeting took ${ended.at - began.at} ms`);
      assert.deepEqual(host.since(0).filter((one) => /started|stopped|interrupted/.test(one)), ["started", "stopped"]);

      let from = told.length;
      await host.talk();
      await host.until("said", /^You said: Can you hear me\?$/, from);
      const seen = host.since(from);
      assert.equal(seen.filter((one) => one === "heard: Can you hear me?").length, 1, seen.join(" | "));
      assert.ok(seen.indexOf("heard-started") < seen.indexOf("heard: Can you hear me?") && seen.indexOf("heard: Can you hear me?") < seen.indexOf("heard-stopped"), seen.join(" | "));
      await host.until("stopped", undefined, from);

      // Spoken over, twice: it goes quiet each time, says how far it was heard, and is heard again after.
      for (const [words, length] of [["Wait, stop it right there.", 2_000], ["No, that's enough of it.", 1_200]] as const) {
        from = told.length;
        await host.talk();
        const { at } = await host.until("started", undefined, from);
        await sleep(length);
        await host.talk();
        const interrupted = await host.until("interrupted", undefined, from);
        assert.ok(interrupted.at - at < length + 1_000, `It went on for ${interrupted.at - at - length} ms`);
        const cut = await host.until("said", STORY, from);
        assert.ok("text" in cut && cut.text.length > 5 && cut.text.length < 80, `It was heard to say: ${"text" in cut && cut.text}`);
        await host.until("said", new RegExp(`^You said: ${words}$`), from);
        const after = host.since(from);
        assert.ok(after.indexOf("stopped") < after.lastIndexOf("started"), after.join(" | "));
        assert.equal(after.filter((one) => one === `heard: ${words}`).length, 1, after.join(" | "));
        assert.equal(after.filter((one) => one.startsWith("said: Once")).length, 1, after.join(" | "));
        await sleep(400);
      }

      // Its tools, and what it says as it calls one.
      from = told.length;
      await host.talk();
      await host.until("tool", /^ask_mitt$/, from);
      await host.until("said", /passing that on/, from);
      await host.until("stopped", undefined, from);
      await sleep(1_500);
      from = told.length;
      await host.talk();
      await host.until("tool", /^background_work$/, from);
      await host.until("said", /^Nothing is going on right now\.$/, from);
      await host.until("stopped", undefined, from);

      // Word that comes from elsewhere is told once it is quiet.
      from = told.length;
      session.injectText("<word-from-mitt>\nYour trip is planned.\n</word-from-mitt>\nTell them.", { respond: true, role: "system" });
      await host.until("said", /^Mitt says: Your trip is planned\.$/, from);
      await host.until("stopped", undefined, from);

      assert.deepEqual(host.since(0).filter((one) => /^(error|disconnected)/.test(one)), []);
      assert.match(JSON.stringify(service.sent), language);
      assert.ok(service.longestGapMs < 700, `The sound had a hole of ${service.longestGapMs} ms`);
      await host.leave();
      assert.equal(session.isConnected, false);
      await host.until("disconnected");
      await sleep(100);
      assert.equal(service.open, 0, "a connection was left open");
    });

    it("goes on when the line to the service breaks", async () => {
      service.hears("Tell me something.", "Are you still there?");
      const host = await call(service);
      await host.talk();
      await host.until("said", /^You said: Tell me something\.$/);
      await host.until("stopped");
      service.drop();
      await sleep(2_500);
      const from = host.told.length;
      await host.talk();
      await host.until("said", /^You said: Are you still there\?$/, from);
      assert.ok(host.session.isConnected);
      assert.deepEqual(host.since(0).filter((one) => one === "disconnected"), []);
      if (id !== "elevenlabs") {
        const begun = service.sent.filter((message) => message.type === "session.start" || message.setup);
        assert.match(JSON.stringify(begun.at(-1)), /The line broke for a moment.*User: Tell me something\./);
      }
      await host.leave();
    });

    it("says in words what is wrong with the key", async () => {
      await assert.rejects(call(service, "a-wrong-key"), (error: Error) => {
        assert.match(error.message, /refused the key/);
        assert.doesNotMatch(error.message, /a-wrong-key/);
        return true;
      });
    });
  });
}

const gone: Readonly<Record<VoiceServiceId, string>> = { elevenlabs: "", openai: "/v1", gemini: "/v1beta/openai" };
it("says that a service can't be reached", async () => {
  for (const id of VOICE_SERVICE_IDS) {
    // ElevenLabs' adapters know the address of the first call of a process alone, but its tokens are asked for first.
    const nobody = { id, baseURL: `http://127.0.0.1:9${gone[id]}` } as VoiceServiceStandIn;
    await assert.rejects(call(nobody), /can't be reached/, id);
  }
});

it("counts what the model of a call took", () => assert.ok(spent.length > 0 && spent.every((model) => model.startsWith("mimo/")), spent.join(", ")));
