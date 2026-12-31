import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocketServer, type RawData, type WebSocket } from "ws";
import type { DemoStep } from "../../src/models/demo-model.js";
import { demoScript } from "../../src/models/demo-scripts.js";
import type { VoiceServiceId } from "../../src/project/voice-config.js";
import { DemoEars } from "../../src/voice/speech/demo.js";
import { bytesOf, loudness, msOf, samplesFor, samplesOf } from "../../src/voice/speech/sound.js";

/*
 * Stand-ins for the services calls go through, on this computer, written from
 * their documentation: the addresses, the messages and their order. Each
 * hears its next line when there is sound and then quiet, as Mitt's demo
 * does, and those that think themselves play the script of the demo's model,
 * so that the same call can be held with every one of them.
 */

export const TEST_KEY = "test-key-of-nobody";

export interface VoiceServiceStandIn {
  readonly id: VoiceServiceId;
  /** What goes into the config as `providers.<id>.baseURL`. */
  readonly baseURL: string;
  /** What the person is heard to say from now on. */
  hears(...lines: string[]): void;
  /** Every message it was sent, but for the sound. */
  readonly sent: ReadonlyArray<Record<string, unknown>>;
  /** The longest it went without sound while a call was on. */
  readonly longestGapMs: number;
  /** How many calls are open. */
  readonly open: number;
  /** Lets go of every connection without a word. */
  drop(): void;
  stop(): Promise<void>;
}

const CHAR_MS = 60;
const PIECE_MS = 100;

/** What a service speaks: louder than silence, at a rate of its own. */
const speechOf = (ms: number, rate: number): Buffer => bytesOf(Int16Array.from({ length: samplesFor(ms, rate) }, (_, index) => Math.round(2_000 * Math.sin((2 * Math.PI * 200 * index) / rate))));

const read = (data: RawData): Record<string, unknown> => JSON.parse((data as Buffer).toString()) as Record<string, unknown>;

/** What a model says or calls for next, by the demo's script. */
interface Turn {
  readonly text: string;
  readonly called: string[];
  lastResult: string;
}
/** A service that thinks itself speaks all it says, and knows of no <speech>. */
const itself = (step: DemoStep): DemoStep => JSON.parse(JSON.stringify(step).replace(/<\/?speech>/g, "")) as DemoStep;

const nextOf = (turn: Turn): { readonly say?: string; readonly call?: string; readonly input?: Record<string, unknown>; readonly along?: string } =>
  itself(demoScript("voice")({ text: turn.text, called: turn.called, results: turn.lastResult ? [turn.lastResult] : [], lastResult: turn.lastResult, context: "" } as unknown as Parameters<ReturnType<typeof demoScript>>[0])) as never;

type Answer = readonly [status: number, body: unknown];

/** What answers for one service. */
interface Kind {
  http(request: IncomingMessage): Answer;
  /** The status a socket is turned down with. */
  refuses?(request: IncomingMessage): number | undefined;
  socket(socket: WebSocket, url: URL): void;
}

interface Hears {
  lines: string[];
}

interface Kept {
  readonly sent: Record<string, unknown>[];
  readonly hears: Hears;
  /** To be called with each piece of sound that comes. */
  heardSound(): void;
}

/** The ears of one connection, whose lines come from the stand-in's list. */
const earsOf = (hears: Hears): DemoEars => {
  const lines = { get length() { return 1; }, get 0() { return hears.lines[0] ?? "Hello?"; } } as unknown as ReadonlyArray<string>;
  return new DemoEars(lines);
};
const lineHeard = ({ lines }: Hears): void => void (lines.length > 1 && lines.shift());

// ── ElevenLabs ─────────────────────────────────────────────────────────────

const VOICES = [
  { voice_id: "voice-of-ann", name: "Ann", labels: { accent: "british", gender: "female" } },
  { voice_id: "voice-of-ben", name: "Ben", labels: { accent: "american", gender: "male" } },
];

function elevenLabs(kept: Kept): Kind {
  const tokens = new Set<string>();
  const token = (url: URL, name: string): boolean => tokens.delete(url.searchParams.get(name) ?? "");
  return {
    http({ headers, method, url = "" }: IncomingMessage): Answer {
      const { pathname, searchParams } = new URL(url, "http://localhost");
      if (headers["xi-api-key"] !== TEST_KEY) return [401, { detail: { status: "invalid_api_key", message: "Invalid API key" } }];
      if (method === "POST" && /^\/v1\/single-use-token\/(realtime_scribe|tts_websocket)$/.test(pathname)) {
        const one = randomUUID();
        tokens.add(one);
        return [200, { token: one }];
      }
      if (pathname === "/v2/voices" || pathname === "/v1/voices") {
        const search = searchParams.get("search")?.toLowerCase() ?? "";
        return [200, { voices: VOICES.filter(({ name }) => name.toLowerCase().includes(search)), has_more: false }];
      }
      return [404, { detail: "Not Found" }];
    },
    socket(socket: WebSocket, url: URL): void {
      if (url.pathname === "/v1/speech-to-text/realtime") return hear(socket, url);
      if (/^\/v1\/text-to-speech\/[\w-]+\/stream-input$/.test(url.pathname)) return speak(socket, url);
      socket.close(1008, "Unknown path");
    },
  };

  function hear(socket: WebSocket, url: URL): void {
    const tell = (message: object): void => socket.send(JSON.stringify(message));
    if (!token(url, "token")) {
      tell({ message_type: "auth_error", error: "Invalid token" });
      return socket.close(1008, "Invalid token");
    }
    kept.sent.push({ type: "listen", ...Object.fromEntries(url.searchParams), token: "…" });
    tell({ message_type: "session_started", session_id: randomUUID(), config: {} });
    const ears = earsOf(kept.hears);
    void ears.open({
      partial: (text) => tell({ message_type: "partial_transcript", text }),
      final: (text) => {
        lineHeard(kept.hears);
        tell({ message_type: "committed_transcript", text });
      },
      lost: () => undefined,
    });
    socket.on("message", (data) => {
      const { message_type, audio_base_64 } = read(data);
      if (message_type !== "input_audio_chunk") return;
      kept.heardSound();
      ears.hear(samplesOf(Buffer.from(String(audio_base_64), "base64")));
    });
  }

  function speak(socket: WebSocket, url: URL): void {
    if (!token(url, "single_use_token")) return socket.close(1008, "Invalid token");
    let work = Promise.resolve();
    socket.on("message", (data) => {
      const { text } = read(data) as { text?: string };
      kept.sent.push({ type: "speak", text });
      if (text === " ") return;
      work = work.then(async () => {
        if (text === "") {
          socket.send(JSON.stringify({ isFinal: true }));
          return socket.close();
        }
        for (let ms = 0; ms < text!.length * CHAR_MS && socket.readyState === 1; ms += PIECE_MS * 2) {
          socket.send(JSON.stringify({ audio: speechOf(PIECE_MS * 2, 16_000).toString("base64"), isFinal: null }));
          await sleep(20);
        }
      });
    });
  }
}

// ── GPT-Live ───────────────────────────────────────────────────────────────

/** Hears and speaks at once. It goes on speaking until it is told to stop, and has a helper that calls the tools. */
function gptLive(kept: Kept): Kind {
  return {
    http: (): Answer => [404, {}],
    refuses: ({ headers }: IncomingMessage): number | undefined => (headers.authorization === `Bearer ${TEST_KEY}` ? undefined : 401),
    socket(socket: WebSocket, url: URL): void {
      if (url.pathname !== "/v1/live/sessions") return socket.close(1008, "Unknown path");
      const started = Date.now();
      let rate = 24_000;
      let sentMs = 0;
      let spoken = 0;
      let turn: Turn | undefined;
      let waiting = "";
      let isStarted = false;
      const tell = (type: string, more: object = {}): void => {
        if (socket.readyState === 1) socket.send(JSON.stringify({ type, event_id: randomUUID(), ...more }));
      };
      const usage = () => ({ usage: { seconds: Math.round((Date.now() - started) / 1_000) } });

      let mouth = Promise.resolve();
      const speak = (text: string): void => {
        const mine = ++spoken;
        mouth = mouth.then(async () => {
          const words = text.split(/(?<= )/);
          for (const word of words) {
            if (mine < stopBefore) return;
            const ms = Math.max(PIECE_MS, word.length * CHAR_MS);
            tell("session.output_transcript.delta", { delta: word, start_ms: Date.now() - started, end_ms: Date.now() - started + ms });
            tell("session.output_audio.delta", { delta: speechOf(ms, rate).toString("base64") });
            await sleep(ms / 3);
          }
          await sleep(500);
        });
      };
      let stopBefore = 0;

      const think = (): void => {
        const { say, call, input, along } = nextOf(turn!);
        if (along) speak(along);
        if (!call) {
          if (say) speak(say);
          return;
        }
        turn!.called.push(call);
        const delegation_id = `dlg_${randomUUID()}`;
        const id = `resp_${randomUUID()}`;
        const event = (type: string, more: object): void => tell("response.event", { delegation_id, event: { type, ...more } });
        tell("session.delegation.created", { delegation: { id: delegation_id } });
        event("response.created", { response: { id } });
        event("response.output_item.done", { item: { type: "function_call", call_id: `call_${randomUUID()}`, name: call, arguments: JSON.stringify(input ?? {}) } });
        event("response.completed", { response: { id } });
      };
      const hears = (text: string): void => {
        turn = { text, called: [], lastResult: "" };
        think();
      };

      const ears = earsOf(kept.hears);
      let told = "";
      void ears.open({
        partial: (text) => {
          tell("session.input_transcript.delta", { delta: text.slice(told.length), start_ms: sentMs - 200, end_ms: sentMs });
          told = text;
        },
        final: (text) => {
          if (text.length > told.length) tell("session.input_transcript.delta", { delta: text.slice(told.length), start_ms: sentMs - 700, end_ms: sentMs - 500 });
          told = "";
          lineHeard(kept.hears);
          hears(text);
        },
        lost: () => undefined,
      });
      socket.on("message", (data) => {
        const message = read(data);
        if (message.type === "session.input_audio.append") {
          const pcm = samplesOf(Buffer.from(String(message.audio), "base64"));
          sentMs += msOf(pcm.length, rate);
          kept.heardSound();
          return ears.hear(pcm);
        }
        kept.sent.push(message);
        switch (message.type) {
          case "session.start": {
            const { audio } = message.session as { audio: { format: { rate: number } } };
            rate = audio.format.rate;
            isStarted = true;
            return tell("session.started", { session: { id: `live_${randomUUID()}` } });
          }
          case "session.commentary.append":
            // One text may come in several pieces.
            waiting += String(message.content);
            return void setTimeout(() => {
              const text = waiting;
              waiting = "";
              if (text) hears(text);
            }, 30);
          case "session.thinking.append":
            return;
          case "session.instructions.append":
            // It stops after a word or two.
            if (/Stop speaking/.test(String(message.content))) setTimeout(() => (stopBefore = spoken + 1), 150);
            return;
          case "response.item.create": {
            const { output } = message.item as { output: string };
            if (turn) turn.lastResult = output;
            return;
          }
          case "response.create":
            return void (turn && think());
          case "session.close":
            tell("session.closed", { ...usage(), reason: "close_requested" });
            return socket.close(1000);
          default:
            if (!isStarted) tell("error", { error: { type: "invalid_request_error", message: "session.start comes first" } });
        }
      });
    },
  };
}

// ── Gemini Live ────────────────────────────────────────────────────────────

/** Hears, thinks and speaks. It says that it stopped when it is spoken over while it makes speech, and sends JSON as bytes. */
function geminiLive(kept: Kept): Kind {
  return {
    http({ headers, url = "" }: IncomingMessage): Answer {
      if (headers["x-goog-api-key"] !== TEST_KEY) return [400, { error: { status: "INVALID_ARGUMENT", message: "API key not valid" } }];
      const { pathname, searchParams } = new URL(url, "http://localhost");
      if (pathname !== "/v1beta/voices" || searchParams.get("type") !== "prebuilt") return [404, {}];
      const search = searchParams.get("search")?.toLowerCase() ?? "";
      const voices = [{ id: "voices/puck", display_name: "Puck", language_code: "en-US", gender: "male" }, { id: "voices/kore", display_name: "Kore", language_code: "de-DE", gender: "female" }];
      return [200, { voices: voices.filter(({ display_name }) => display_name.toLowerCase().includes(search)), next_page_token: search ? undefined : "2" }];
    },
    socket(socket: WebSocket, url: URL): void {
      if (url.pathname !== "/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent") return socket.close(1008, "Unknown path");
      const tell = (message: object): void => {
        if (socket.readyState === 1) socket.send(Buffer.from(JSON.stringify(message)));
      };
      let isSetUp = false;
      let making = 0;
      let isMaking = false;
      let turn: Turn | undefined;
      const speak = async (text: string): Promise<void> => {
        const mine = ++making;
        isMaking = true;
        for (const word of text.split(/(?<= )/)) {
          tell({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: speechOf(word.length * CHAR_MS, 24_000).toString("base64") } }] }, outputTranscription: { text: word } } });
          await sleep(15);
          if (mine !== making) return;
        }
        isMaking = false;
        tell({ serverContent: { generationComplete: true } });
        tell({ serverContent: { turnComplete: true } });
      };
      const stop = (): void => {
        if (!isMaking) return;
        making++;
        isMaking = false;
        tell({ serverContent: { interrupted: true } });
        tell({ serverContent: { turnComplete: true } });
      };
      const think = async (): Promise<void> => {
        const { say, call, input, along } = nextOf(turn!);
        if (along) await speak(along);
        if (!call) return say ? speak(say) : undefined;
        turn!.called.push(call);
        tell({ toolCall: { functionCalls: [{ id: `fn-${randomUUID()}`, name: call, args: input ?? {} }] } });
      };
      const hears = (text: string): void => {
        turn = { text, called: [], lastResult: "" };
        void think();
      };
      const ears = earsOf(kept.hears);
      let told = "";
      void ears.open({
        partial: (text) => {
          stop();
          tell({ serverContent: { inputTranscription: { text: text.slice(told.length) } } });
          told = text;
        },
        final: (text) => {
          if (text.length > told.length) tell({ serverContent: { inputTranscription: { text: text.slice(told.length) } } });
          told = "";
          lineHeard(kept.hears);
          hears(text);
        },
        lost: () => undefined,
      });
      socket.on("message", (data) => {
        const message = read(data) as {
          readonly setup?: { readonly model?: string };
          readonly realtimeInput?: { readonly audio?: { readonly data: string }; readonly text?: string };
          readonly clientContent?: { readonly turns: ReadonlyArray<{ readonly role: string }> };
          readonly toolResponse?: { readonly functionResponses: ReadonlyArray<{ readonly response: unknown }> };
        };
        if (!isSetUp) {
          kept.sent.push(message);
          if (!message.setup) return socket.close(1007, "setup must be the first message");
          if (url.searchParams.get("key") !== TEST_KEY) return socket.close(1008, "API key not valid. Please pass a valid API key.");
          isSetUp = true;
          return void setTimeout(() => tell({ setupComplete: {} }), 50);
        }
        if (message.realtimeInput?.audio) {
          const pcm = samplesOf(Buffer.from(message.realtimeInput.audio.data, "base64"));
          kept.heardSound();
          // Sound of a voice is enough for it to stop.
          if (loudness(pcm) > 2_000) stop();
          return ears.hear(pcm);
        }
        kept.sent.push(message);
        // How Glove's adapter marks what isn't the person's.
        if (message.realtimeInput?.text) return hears(message.realtimeInput.text.replace(/^\[system\]\s*/, ""));
        if (message.clientContent) {
          if (message.clientContent.turns.some(({ role }) => role !== "user")) return socket.close(1007, "Only the role user is taken");
          return stop();
        }
        if (message.toolResponse && turn) {
          turn.lastResult = JSON.stringify(message.toolResponse.functionResponses[0]?.response);
          void think();
        }
      });
    },
  };
}

// ── All of them ────────────────────────────────────────────────────────────

const KINDS = { elevenlabs: elevenLabs, openai: gptLive, gemini: geminiLive };
const PATHS: Readonly<Record<VoiceServiceId, string>> = { elevenlabs: "", openai: "/v1", gemini: "/v1beta/openai" };

export async function voiceStandIn(id: VoiceServiceId): Promise<VoiceServiceStandIn> {
  const hears: Hears = { lines: ["Can you hear me?"] };
  const sent: Record<string, unknown>[] = [];
  let lastSound: number | undefined;
  let longestGapMs = 0;
  const kind = KINDS[id]({
    sent,
    hears,
    heardSound() {
      const now = Date.now();
      if (lastSound !== undefined) longestGapMs = Math.max(longestGapMs, now - lastSound);
      lastSound = now;
    },
  });
  const server = createServer((request, response) => {
    const [status, body] = kind.http(request);
    response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  });
  const sockets = new WebSocketServer({ noServer: true });
  server.on("upgrade", (request, socket, head) => {
    const refused = kind.refuses?.(request);
    if (refused) return void socket.end(`HTTP/1.1 ${refused} Refused\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`);
    sockets.handleUpgrade(request, socket, head, (one) => {
      one.on("close", () => (lastSound = undefined));
      kind.socket(one, new URL(request.url ?? "", "http://localhost"));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const drop = (): void => {
    for (const one of sockets.clients) one.terminate();
  };
  return {
    id,
    baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}${PATHS[id]}`,
    hears: (...lines) => void (hears.lines = lines),
    sent,
    get longestGapMs() {
      return longestGapMs;
    },
    get open() {
      return sockets.clients.size;
    },
    drop,
    async stop() {
      drop();
      sockets.close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
