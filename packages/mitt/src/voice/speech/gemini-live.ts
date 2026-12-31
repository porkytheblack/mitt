import { createS2SAdapter, type WebSocketLike } from "glove-voice-s2s";
import type { Language } from "../../project/language.js";
import type { VoiceService } from "../service.js";
import type { LiveService } from "./live.js";
import { openLine, type LineStory } from "./sockets.js";
import { inWords } from "./trouble.js";

const PATH = "/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";

/**
 * Google's Gemini Live: one model hears, thinks, uses tools and speaks. It
 * makes speech much faster than it is heard, and may keep quiet when it finds
 * that there is nothing to say.
 */
export function geminiLive(service: VoiceService, { tag }: Pick<Language, "tag">): LiveService {
  return {
    open() {
      const story: LineStory = {};
      let line: SetUpLine | undefined;
      let isReady!: () => void;
      let failed!: (error: Error) => void;
      const ready = new Promise<void>((resolve, reject) => {
        isReady = resolve;
        failed = reject;
      });
      const session = createS2SAdapter({
        provider: "gemini",
        apiKey: service.apiKey,
        model: `models/${service.speech}`,
        ...(service.voice ? { voice: service.voice } : {}),
        url: `${new URL(service.baseURL).origin.replace(/^http/, "ws")}${PATH}`,
        socketFactory: (url) => (line = new SetUpLine(openLine(url, {}, story), tag, isReady, failed)),
      });
      session.once("disconnected", () => line?.close());
      return { session, ready, why: (error) => inWords(service, error, story) };
    },
    yields: true,
    hushesForNotes: true,
    tell: (session, text, { respond, byPerson }) => session.injectText(text, { respond, role: byPerson ? "user" : "system" }),
  };
}

const TAKES_MS = 15_000;

/**
 * The adapter's connection, held back until the service has taken the setup:
 * nothing else may be sent before that, and only then is it known that key,
 * model and voice are right. The setup is where the language goes, which the
 * adapter has no word for: without it every voice speaks as an American would.
 */
class SetUpLine implements WebSocketLike {
  private waiting: Array<string | ArrayBufferLike> | undefined = [];
  private isFirst = true;

  constructor(private readonly socket: WebSocketLike, private readonly language: string, ready: () => void, failed: (error: Error) => void) {
    const late = setTimeout(() => failed(new Error("the connection timed out")), TAKES_MS);
    socket.addEventListener("message", ({ data }: { readonly data: unknown }) => {
      if (!this.waiting || !/"setupComplete"/.test(String(data).slice(0, 200))) return;
      const { waiting } = this;
      this.waiting = undefined;
      clearTimeout(late);
      for (const message of waiting) this.send(message);
      ready();
    });
    socket.addEventListener("close", () => {
      clearTimeout(late);
      failed(new Error("the connection was closed"));
    });
  }

  get readyState(): number {
    return this.socket.readyState;
  }

  send(data: string | ArrayBufferLike): void {
    if (this.waiting && !this.isFirst) return void this.waiting.push(data);
    const message = this.isFirst ? this.inItsLanguage(String(data)) : data;
    this.isFirst = false;
    if (this.readyState === 1) this.socket.send(message);
  }

  private inItsLanguage(message: string): string {
    const { setup = {}, ...rest } = JSON.parse(message) as { readonly setup?: { readonly generationConfig?: { readonly speechConfig?: object } } };
    const { generationConfig = {} } = setup;
    return JSON.stringify({ ...rest, setup: { ...setup, generationConfig: { ...generationConfig, speechConfig: { ...generationConfig.speechConfig, languageCode: this.language } } } });
  }

  close(): void {
    this.socket.close();
  }

  addEventListener(...listener: Parameters<WebSocketLike["addEventListener"]>): void {
    this.socket.addEventListener(...listener);
  }
}
