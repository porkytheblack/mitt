import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocket } from "ws";
import type { FromPage, ToPage } from "../../src/voice/line.js";
import { LINE_RATE, bytesOf, isAudible, samplesFor, samplesOf } from "../../src/voice/speech/sound.js";

const PIECE_MS = 20;
const LOUD = 6_000;

export type Heard = ToPage & { readonly at: number };

/**
 * A page on a call, without the page: it sends sound at the pace of a
 * microphone, loud while it talks and quiet else, and keeps what it is told.
 */
export class Caller {
  readonly heard: Heard[] = [];
  /** When the first audible piece of speech came after `talk` or `clear`. */
  spokenAt: number | undefined;
  /** How much speech it was sent. */
  soundMs = 0;
  closed: { readonly code: number; readonly reason: string } | undefined;
  private loudUntil = 0;
  private readonly microphone = setInterval(() => this.capture(), PIECE_MS);

  private constructor(private readonly socket: WebSocket) {
    socket.on("message", (data, isBinary) => {
      if (isBinary) {
        const pcm = samplesOf(data as Buffer);
        this.soundMs += (pcm.length / LINE_RATE) * 1_000;
        if (isAudible(pcm)) this.spokenAt ??= Date.now();
        return;
      }
      const message = JSON.parse((data as Buffer).toString()) as ToPage;
      if (message.t === "clear") this.spokenAt = undefined;
      this.heard.push({ ...message, at: Date.now() });
    });
    socket.on("close", (code, reason) => {
      clearInterval(this.microphone);
      this.closed = { code, reason: reason.toString() };
    });
  }

  /** Joins a call at this address. */
  static async join(address: string, headers: Readonly<Record<string, string>> = {}): Promise<Caller> {
    const socket = new WebSocket(address, { headers });
    const caller = new Caller(socket);
    await new Promise<void>((resolve, reject) => {
      socket.on("open", resolve);
      socket.on("error", reject);
      socket.on("unexpected-response", (_request, response) => reject(new Error(`It was turned down with ${response.statusCode}.`)));
    });
    return caller;
  }

  private capture(): void {
    // The page listens from when it is told that the call is open.
    if (this.socket.readyState !== 1 || !this.heard.length) return;
    const isLoud = Date.now() < this.loudUntil;
    this.socket.send(bytesOf(Int16Array.from({ length: samplesFor(PIECE_MS) }, (_, index) => (isLoud ? Math.round(LOUD * Math.sin((2 * Math.PI * 180 * index) / LINE_RATE)) : 0))));
  }

  /** Makes sound for this long, and waits until it is over. */
  async talk(ms = 1_200): Promise<number> {
    this.loudUntil = Date.now() + ms;
    await sleep(ms);
    this.spokenAt = undefined;
    return Date.now();
  }

  send(message: FromPage): void {
    this.socket.send(JSON.stringify(message));
  }

  /** Goes, as a page does that is closed. */
  leave(): void {
    this.socket.close();
  }

  async until<T extends ToPage["t"]>(t: T, fits: (message: Extract<Heard, { t: T }>) => boolean = () => true, { from = 0, seconds = 20 }: { readonly from?: number; readonly seconds?: number } = {}): Promise<Extract<Heard, { t: T }>> {
    for (const deadline = Date.now() + seconds * 1_000; Date.now() < deadline; await sleep(20)) {
      const found = this.heard.slice(from).find((message): message is Extract<Heard, { t: T }> => message.t === t && fits(message as Extract<Heard, { t: T }>));
      if (found) return found;
      if (this.closed) break;
    }
    return assert.fail(`No fitting "${t}" within ${seconds} s${this.closed ? `; the line was closed: ${JSON.stringify(this.closed)}` : ""}. It was told: ${JSON.stringify(this.heard.slice(from), (key, value: unknown) => (key === "at" ? undefined : value))}`);
  }

  async untilClosed(seconds = 20): Promise<{ readonly code: number; readonly reason: string }> {
    for (const deadline = Date.now() + seconds * 1_000; !this.closed && Date.now() < deadline; ) await sleep(20);
    return this.closed ?? assert.fail(`The line is still open after ${seconds} s.`);
  }

  /** All the agent said since `from`, turn by turn. */
  speech(from = 0): string[] {
    const turns = new Map<number, string>();
    for (const message of this.heard.slice(from)) if (message.t === "speech") turns.set(message.turnId, (turns.get(message.turnId) ?? "") + message.text);
    return [...turns.values()];
  }
}
