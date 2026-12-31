import { ElevenLabsSTTAdapter, ElevenLabsTTSAdapter } from "glove-voice";
import type { AbilityModel } from "../../models/abilities.js";
import { sendForJson } from "../../models/media/ask.js";
import { voiceId } from "../../models/media/sound.js";
import { plainOf, type Language } from "../../project/language.js";
import type { VoiceService } from "../service.js";
import type { Ears, Mouth, MouthEvents, Utterance } from "./cascade.js";
import { samplesOf } from "./sound.js";
import { inWords } from "./trouble.js";

/*
 * ElevenLabs hears with Scribe and speaks with its text to speech, each over
 * a connection of its own. Those are opened with tokens that are good for one
 * use, which this process gets with the person's key.
 */

/** The one that tells from what is said, and how, whether somebody has finished. */
const SCRIBE = "scribe_v3_live";
const USUAL_ADDRESS = "wss://api.elevenlabs.io";

const asModel = ({ apiKey, baseURL, speech }: VoiceService): AbilityModel => ({ id: `elevenlabs/${speech}`, provider: "elevenlabs", model: speech, baseURL, apiKey, asks: false });

/** A token lasts for fifteen minutes. */
const GOOD_FOR_MS = 10 * 60_000;

/** Tokens for one kind of connection. The next one is there before it is wanted: a reply isn't to wait for it. */
class Tokens {
  private spare: { readonly at: number; readonly token: Promise<string> } | undefined;

  constructor(private readonly service: VoiceService, private readonly kind: "realtime_scribe" | "tts_websocket") {}

  async take(): Promise<string> {
    const { spare } = this;
    const token = await (spare && Date.now() - spare.at < GOOD_FOR_MS ? spare.token : this.ask());
    this.prepare();
    return token;
  }

  prepare(): void {
    const token = this.ask();
    const spare = { at: Date.now(), token };
    this.spare = spare;
    // The one who needs the next one asks again, and hears why there is none.
    token.catch(() => this.spare === spare && (this.spare = undefined));
  }

  private async ask(): Promise<string> {
    const { baseURL } = this.service;
    const { token } = await sendForJson<{ token: string }>(asModel(this.service), { url: `${baseURL}/v1/single-use-token/${this.kind}`, method: "POST", timeoutMs: 10_000 }, {});
    return token;
  }
}

/** What hears: the language Mitt goes by, and the others the person is likely to speak. The tokens go with it, so that a new connection has one at once. */
export function scribe(service: VoiceService, { tag, others }: Language): () => Ears {
  goTo(service);
  const tokens = new Tokens(service, "realtime_scribe");
  return () => {
    const adapter = new ElevenLabsSTTAdapter({ getToken: () => tokens.take(), model: SCRIBE, language: plainOf(tag), ...(others.length ? { secondaryLanguages: [...new Set(others.map(plainOf))] } : {}), commitStrategy: "turn_prediction", maxReconnects: 0 });
    let trouble: Error | undefined;
    return {
      async open(events) {
        adapter.on("partial", events.partial);
        adapter.on("final", events.final);
        // It says what is wrong, and then the connection ends.
        adapter.on("error", (error) => (trouble = error));
        adapter.on("close", () => events.lost(inWords(service, trouble ?? new Error("network"))));
        try {
          await adapter.connect();
        } catch (error) {
          throw inWords(service, trouble ?? (error as Error));
        }
      },
      hear: (pcm) => adapter.sendAudio(pcm),
      async close() {
        adapter.removeAllListeners();
        // What comes late has nobody to go to.
        adapter.on("error", () => undefined);
        adapter.disconnect();
      },
    };
  };
}

/** What speaks, with the voice the person chose, which has to be found first when they named it. */
export async function speech(service: VoiceService): Promise<Mouth> {
  goTo(service);
  const voice = await voiceId(asModel(service), service.voice).catch((error: Error) => {
    throw inWords(service, error);
  });
  const tokens = new Tokens(service, "tts_websocket");
  tokens.prepare();
  return { begin: (events) => new SpokenReply(() => new ElevenLabsTTSAdapter({ getToken: () => tokens.take(), voiceId: voice, model: service.speech, outputFormat: "pcm_16000", autoMode: true }), events, (error) => inWords(service, error)) };
}

interface Line {
  readonly adapter: ElevenLabsTTSAdapter;
  readonly opening: Promise<void>;
}

/**
 * One reply, over a connection of its own that is opened before there is
 * anything to say. ElevenLabs closes one that is idle for twenty seconds,
 * which a tool may take: what is said after that goes over the next.
 */
class SpokenReply implements Utterance {
  private line: Line | undefined;
  private hasText = false;
  private isEnded = false;
  private isOver = false;

  constructor(private readonly make: () => ElevenLabsTTSAdapter, private readonly events: MouthEvents, private readonly why: (error: Error) => Error) {
    this.line = this.open();
  }

  say(sentence: string): void {
    if (this.isOver) return;
    this.hasText = true;
    this.line ??= this.open();
    this.line.adapter.sendText(`${sentence} `);
  }

  async end(): Promise<void> {
    this.isEnded = true;
    const { line } = this;
    if (line && this.hasText) {
      // What was said before it was open goes out as it opens, and the end after that.
      await line.opening;
      if (!this.isOver) line.adapter.flush();
      return;
    }
    if (line) this.leave(line);
    this.done();
  }

  cut(): void {
    this.isOver = true;
    if (this.line) this.leave(this.line);
  }

  private open(): Line {
    const adapter = this.make();
    adapter.on("audio_chunk", (bytes) => {
      if (!this.isOver) this.events.sound(samplesOf(bytes));
    });
    adapter.on("done", () => {
      if (this.isEnded) this.done();
      else this.line = undefined;
    });
    adapter.on("error", (error) => {
      // One that closes without having had anything to say was idle.
      if (this.hasText) this.fail(error);
      else this.line = undefined;
    });
    return { adapter, opening: adapter.open().catch((error: Error) => this.fail(error)) };
  }

  private done(): void {
    if (this.isOver) return;
    this.isOver = true;
    this.events.done();
  }

  private fail(error: Error): void {
    if (this.isOver) return;
    this.isOver = true;
    this.events.failed(this.why(error));
  }

  /** One that is still being opened can only be closed once it is. */
  private leave({ adapter, opening }: Line): void {
    void opening.then(() => adapter.destroy());
  }
}

let isSet = false;

/**
 * Glove's adapters write down what is said on the console, which ends up in
 * the daemon's log, and know ElevenLabs' usual address alone. This process
 * works on one call, so both are set right here for all of it.
 */
function goTo({ baseURL }: VoiceService): void {
  if (isSet) return;
  isSet = true;
  for (const level of ["debug", "warn", "error"] as const) {
    const write = console[level].bind(console);
    console[level] = (...said: unknown[]) => {
      if (!String(said[0]).startsWith("[ElevenLabs")) write(...said);
    };
  }
  const there = new URL(baseURL).origin.replace(/^http/, "ws");
  if (there === USUAL_ADDRESS) return;
  globalThis.WebSocket = class extends globalThis.WebSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(String(url).replace(USUAL_ADDRESS, there), protocols);
    }
  };
}
