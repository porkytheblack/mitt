import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { FoundryVoiceCall, FoundryVoiceRoom } from "glove-foundry/voice";
import { WebSocketServer, type RawData, type WebSocket } from "ws";
import type { CallLog } from "../../src/voice/calls.js";
import { END_PATH, LINE_PATH, SECRET_HEADER, TAKEN_OVER, type EndedBecause, type FromPage, type ToPage } from "../../src/voice/line.js";
import { bytesOf, forLine, samplesOf } from "../../src/voice/speech/sound.js";
import type { CallContext } from "./context.js";
import { Watch } from "./watch.js";

/** With nothing said by then, it was no question. */
const THINKS_AT_MOST_MS = 8_000;
/** Spoken for less than this, word from the person's own agent hasn't been told. */
const TOLD_AFTER_MS = 800;
const NORMAL = 1_000;

/**
 * Where the person's page and the call meet: a WebSocket on this computer
 * that the daemon leads the page to. It listens before the service is asked
 * for anything, so that a page hears what is wrong with it too. The page may
 * go and come back; a newer line takes over from the one before.
 */
export class CallRoom implements FoundryVoiceRoom {
  private readonly secret = randomBytes(24).toString("hex");
  private readonly server: Server = createServer((request, response) => {
    if (!this.isOurs(request) || request.method !== "POST" || request.url !== END_PATH) return void response.writeHead(404).end();
    response.writeHead(204).end();
    this.end("ended");
  });
  private readonly sockets = new WebSocketServer({ noServer: true });
  private readonly watch = new Watch((because) => this.end(because));
  private page: WebSocket | undefined;
  private call: FoundryVoiceCall | undefined;
  private because: EndedBecause | undefined;
  private state: Extract<ToPage, { t: "state" }>["state"] = "listening";
  private thinking: ReturnType<typeof setTimeout> | undefined;
  private turnId = 0;
  private isTurnOpen = false;
  /** Word from the person's own agent that the agent has, and hasn't told. */
  private word: string[] = [];
  private telling: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly context: Pick<CallContext, "log" | "signals" | "redact">, private readonly shown: { readonly agent: string; readonly model: string }) {
    context.signals.on("hangUp", () => this.end("hung-up"));
    context.signals.on("asked", (text) => this.send({ t: "mitt", phase: "asked", text }));
    this.server.on("upgrade", (request, socket, head) => {
      if (!this.isOurs(request) || request.url !== LINE_PATH) return void socket.destroy();
      this.sockets.handleUpgrade(request, socket, head, (page) => this.join(page));
    });
  }

  /** Why it ended, once the room was told to end it. */
  get endedBecause(): EndedBecause | undefined {
    return this.because;
  }

  /** Word that never was told. */
  get untold(): ReadonlyArray<string> {
    return this.word;
  }

  /** Is there for the page from now on. */
  async listen(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(0, "127.0.0.1", resolve);
    });
    const { log } = this.context;
    await log.open({ pid: process.pid, port: (this.server.address() as AddressInfo).port, secret: this.secret });
    // They hung up while it was being set up.
    if ((await log.read()).endedAt) this.end("ended");
  }

  /** The agent is about to be given word from the person's own agent. */
  expect(text: string): void {
    this.word.push(text);
  }

  // ── What voiceCall does with it ──────────────────────────────────────────

  open(call: FoundryVoiceCall): void {
    this.call = call;
    const { realtime } = call;
    const { adapter } = realtime;
    adapter.on("user_transcript", (text, isFinal) => {
      this.watch.stir();
      if (!isFinal) return this.send({ t: "hearing", text });
      this.said(text);
    });
    realtime.on("agent_delta", (text) => {
      if (!this.isTurnOpen) this.turnId++;
      this.isTurnOpen = true;
      this.send({ t: "speech", turnId: this.turnId, text: this.context.redact(text) });
    });
    realtime.on("agent_said", (text) => {
      this.keep("it", text);
      this.closeTurn();
    });
    adapter.on("audio", (pcm, { sampleRate }) => {
      if (this.page?.readyState === 1) this.page.send(bytesOf(forLine(pcm, sampleRate)));
    });
    adapter.on("interrupted", () => {
      this.send({ t: "clear" });
      // Broken off as it began, it told them nothing. The next thing it says may.
      clearTimeout(this.telling);
      this.telling = undefined;
    });
    adapter.on("user_speech_started", () => this.become("listening"));
    adapter.on("user_speech_stopped", () => {
      if (this.state === "listening") this.become("thinking");
    });
    adapter.on("agent_speech_started", () => {
      this.watch.stir();
      this.become("speaking");
      if (this.word.length) this.telling = setTimeout(() => this.tell(), TOLD_AFTER_MS);
    });
    adapter.on("agent_speech_stopped", () => {
      this.watch.stir();
      if (this.telling) this.tell();
      this.become("listening");
    });
    // With the call over, it is let go of.
    adapter.on("disconnected", () => {
      if (this.call) this.end("failed");
    });
    realtime.on("tool_started", (name) => this.send({ t: "tool", name, phase: "start" }));
    realtime.on("tool_finished", (name, result) => this.send({ t: "tool", name, phase: (result as { readonly status?: string } | undefined)?.status === "error" ? "error" : "done" }));
    realtime.on("error", (error) => this.send({ t: "error", message: this.context.redact(error.message) }));
    this.watch.start();
    if (this.page) this.welcome();
    // It was ended before it began.
    if (this.because) call.end(this.because);
  }

  /** The call lets go of it. Whoever runs the call says goodbye to the page, with the reason. */
  close(): void {
    this.watch.stop();
    this.call = undefined;
  }

  /** Says goodbye to the page, and is there for nobody any more. */
  async leave(because: EndedBecause, problem?: string): Promise<void> {
    this.watch.stop();
    clearTimeout(this.thinking);
    clearTimeout(this.telling);
    if (problem) this.send({ t: "error", message: problem });
    this.page?.close(NORMAL, because);
    this.sockets.close();
    this.server.close();
    this.server.closeIdleConnections();
  }

  /** Ends the call, once, with the first reason there is. */
  private end(because: EndedBecause): void {
    this.because ??= because;
    this.call?.end(this.because);
  }

  // ── The page ─────────────────────────────────────────────────────────────

  private isOurs({ headers }: IncomingMessage): boolean {
    return headers[SECRET_HEADER] === this.secret;
  }

  private join(page: WebSocket): void {
    const before = this.page;
    this.page = page;
    before?.close(TAKEN_OVER, "taken over");
    page.on("message", (data, isBinary) => {
      if (this.page !== page) return;
      if (isBinary) this.call?.realtime.sendAudio(samplesOf(whole(data)));
      else this.hear(whole(data).toString());
    });
    const gone = (): void => {
      if (this.page !== page) return;
      this.page = undefined;
      this.watch.lose();
      this.call?.left();
    };
    page.on("close", gone);
    page.on("error", gone);
    this.watch.follow(page);
    if (before) return void (this.call && this.greet());
    if (this.call) this.welcome();
  }

  /** The first page there is after none. */
  private welcome(): void {
    // The page is told that it may begin before the agent is heard.
    this.greet();
    this.call!.joined();
  }

  private greet(): void {
    const { realtime, runId } = this.call!;
    this.send({ t: "ready", sessionId: runId, ...this.shown, tools: realtime.exposedTools.map(({ name }) => name) });
    this.send({ t: "state", state: this.state });
  }

  private hear(text: string): void {
    let message: FromPage;
    try {
      message = JSON.parse(text) as FromPage;
    } catch {
      return;
    }
    this.watch.stir();
    switch (message.t) {
      case "say": {
        const words = typeof message.text === "string" ? message.text.trim() : "";
        if (!words || !this.call) return;
        // Typed, it wants an answer as much as when it is said.
        if (this.state === "speaking") this.call.realtime.adapter.interrupt();
        this.said(words);
        this.become("thinking");
        return this.call.say(words);
      }
      case "barge_in":
        return this.call?.realtime.adapter.interrupt();
      case "end":
        return this.end("ended");
    }
  }

  // ── What is said ─────────────────────────────────────────────────────────

  private said(text: string): void {
    this.keep("you", text);
    this.send({ t: "utterance", text });
  }

  /** What it is saying is the word it was given. */
  private tell(): void {
    clearTimeout(this.telling);
    this.telling = undefined;
    for (const text of this.word.splice(0)) {
      this.keep("mitt", text);
      this.send({ t: "mitt", phase: "told", text });
    }
  }

  private closeTurn(): void {
    if (this.isTurnOpen) this.send({ t: "speech_end", turnId: this.turnId });
    this.isTurnOpen = false;
  }

  private keep(who: Parameters<CallLog["say"]>[0], text: string): void {
    this.context.log.say(who, this.context.redact(text)).catch((error: unknown) => this.call?.emit({ type: "mitt.voice.log.error", data: { message: String(error) } }));
  }

  private become(state: typeof this.state): void {
    clearTimeout(this.thinking);
    // Not everything said to it is a question, and a service may find that there is nothing to say.
    if (state === "thinking") this.thinking = setTimeout(() => this.become("listening"), THINKS_AT_MOST_MS);
    if (state === this.state) return;
    this.state = state;
    this.send({ t: "state", state });
  }

  private send(message: ToPage): void {
    if (this.page?.readyState === 1) this.page.send(JSON.stringify(message));
  }
}

const whole = (data: RawData): Buffer => (Buffer.isBuffer(data) ? data : Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data));
