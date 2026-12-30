import { EventEmitter } from "eventemitter3";
import type { S2SAdapter, S2SEvents, S2SSessionConfig } from "glove-voice-s2s";
import { Listening } from "./listening.js";
import { Playback } from "./playback.js";
import { LINE_FORMAT, isAudible } from "./sound.js";
import { Steady } from "./steady.js";
import { heardOf, isMeant } from "./words.js";

export interface LiveConnection {
  readonly session: S2SAdapter;
  /** Settles once the service takes what is sent, or won't. */
  readonly ready?: Promise<void>;
  /** What went wrong, in words for the person. */
  why(error: Error): Error;
}

export interface Said {
  /** Something is to be said about it. */
  readonly respond: boolean;
  /** The person's own words, typed. */
  readonly byPerson: boolean;
}

/** A service that hears, thinks and speaks in one, and how it differs from the others. */
export interface LiveService {
  /** A new connection, for an agent that goes by these instructions. */
  open(instructions: string): LiveConnection;
  /** It stops by itself when it is spoken over, and says so. Otherwise it is told to. */
  readonly yields: boolean;
  /** What it is told without having to answer cuts off what it says, so that waits for a pause. */
  readonly hushesForNotes: boolean;
  tell(session: S2SAdapter, text: string, said: Said): void;
}

/** What is left of a reply that was cut short, and isn't to be heard. */
interface Cut {
  /** What ends it: the service's own word, the person having finished, or a gap in what comes. */
  readonly until: "yielded" | "finished" | "gap";
  readonly at: number;
  /** When the last of it came. */
  lastAt: number;
  /** What came meanwhile: the next reply may begin before the person is known to have finished. */
  readonly held: Held[];
}

type Held = { readonly at: number } & ({ readonly text: string } | { readonly pcm: Int16Array; readonly rate: number });

/** Speech that rests this long is over, where the service doesn't mark its end. */
const REST_MS = 700;
/** A gap this long lies between one reply and the next. */
const GAP_MS = 400;
/** Longer than this nothing is kept from the person: rather a word too many than silence for good. */
const MOST_CUT_MS = 4_000;
/** What a service takes to say what it heard, and what the way to it takes. */
const HEARD_LATE_MS = 300;

const TRIES = 3;
/** What of the call a new connection is told, which knows nothing of the one before. */
const LINES_KEPT = 30;

/**
 * A call with a service that hears, thinks and speaks in one, as the session
 * that Foundry's `voiceCall` runs. Between them the services leave a good
 * deal to whoever has the speakers: when the agent is heard to begin and to
 * end, how much of a reply was heard, when the person speaks and what they
 * said in one go, that a reply cut short stays quiet and the next one doesn't.
 * That is here, the same for each, and so is a stream of sound without holes
 * and a new connection when one is lost.
 */
export class LiveSession extends EventEmitter<S2SEvents> implements S2SAdapter {
  readonly mode = "transport" as const;
  readonly inputFormat = LINE_FORMAT;
  private config: S2SSessionConfig = {};
  private session: S2SAdapter | undefined;
  private closed = true;
  private isGenerating = false;
  private reply = "";
  private cut: Cut | undefined;
  /** When the agent began to speak. */
  private spokeAt = 0;
  /** When the person last said something, as far as the service tells. */
  private wordsAt = 0;
  /** Where in the stream of what the person says this connection began. */
  private beganAtMs = 0;
  /** It is being told to stop, and what it says to that is known. */
  private isHushing = false;
  /** The calls this connection knows of. */
  private readonly calls = new Map<string, string>();
  private notes: string[] = [];
  private lines: string[] = [];

  private readonly playback = new Playback(
    {
      started: () => {
        this.spokeAt = Date.now();
        this.listening.answered();
        this.emit("agent_speech_started");
      },
      stopped: () => {
        this.said(this.reply);
        this.emit("agent_speech_stopped");
      },
    },
    REST_MS,
  );
  private readonly listening = new Listening({
    started: () => this.emit("user_speech_started"),
    stopped: (text) => {
      if (text) {
        this.keep(`User: ${text}`);
        this.emit("user_transcript", text, true);
      }
      this.emit("user_speech_stopped");
      if (this.cut?.until === "finished") this.letThrough();
    },
  });
  private readonly steady = new Steady(
    (pcm) => {
      this.listening.sound(pcm);
      if (this.session?.isConnected) this.session.sendAudio(pcm);
    },
    () => this.look(),
  );

  constructor(private readonly service: LiveService) {
    super();
  }

  get isConnected(): boolean {
    return !this.closed;
  }

  async connect(config: S2SSessionConfig = {}): Promise<void> {
    this.config = config;
    this.closed = false;
    try {
      await this.open(config);
    } catch (error) {
      this.closed = true;
      throw error;
    }
    this.steady.start();
    this.emit("connected");
  }

  async disconnect(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.steady.stop();
    this.playback.clear();
    const { session } = this;
    this.session = undefined;
    try {
      await session?.disconnect();
    } finally {
      this.emit("disconnected");
    }
  }

  sendAudio(pcm: Int16Array): void {
    this.steady.push(pcm);
  }

  injectText(text: string, { respond = false, role }: { respond?: boolean; role?: "user" | "system" } = {}): void {
    const byPerson = respond && role !== "system";
    if (byPerson) this.keep(`User: ${text}`);
    if (!respond && this.service.hushesForNotes) {
      this.notes.push(text);
      return this.tellNotes();
    }
    if (this.session?.isConnected) this.service.tell(this.session, text, { respond, byPerson });
  }

  sendToolResult(callId: string, output: unknown, options?: { respond?: boolean }): void {
    const { session } = this;
    if (!session?.isConnected) return;
    if (this.calls.delete(callId)) return session.sendToolResult(callId, output, options);
    // It was asked for over a connection that is gone.
    this.service.tell(session, `What you looked up before the line broke came back: ${typeof output === "string" ? output : JSON.stringify(output)}`, { respond: true, byPerson: false });
  }

  updateSession(patch: Partial<S2SSessionConfig>): void {
    this.config = { ...this.config, ...patch };
    this.session?.updateSession(patch);
  }

  interrupt(): void {
    this.quieten("gap");
  }

  // ── The connection ───────────────────────────────────────────────────────

  private async open(config: S2SSessionConfig): Promise<void> {
    const { session, ready, why } = this.service.open(config.instructions ?? "");
    ready?.catch(() => undefined);
    this.session = session;
    this.isGenerating = false;
    this.calls.clear();
    // What a connection says once it has been replaced, or let go, concerns nobody. What it cost does.
    const on = <E extends keyof S2SEvents>(event: E, take: (...args: S2SEvents[E]) => void): void => {
      session.on(event, ((...args: S2SEvents[E]) => {
        if (this.session === session && !this.isHushing) take(...args);
      }) as never);
    };
    session.on("usage", (usage) => this.emit("usage", usage));
    let isOpen = false;
    on("error", (error) => {
      if (isOpen) this.emit("error", why(error));
    });
    on("disconnected", () => {
      if (isOpen) void this.again();
    });
    on("audio", (pcm, { sampleRate }) => this.speak(pcm, sampleRate));
    on("transcript", ({ role, delta, endMs }) => {
      if (role === "user") this.heard(delta, endMs);
    });
    on("user_transcript", (text) => {
      // Those that say when it was said have it above.
      if (session.capabilities?.transcripts !== "continuous") this.heard(text);
    });
    on("agent_transcript_delta", (text) => this.saying(text));
    on("agent_speech_started", () => (this.isGenerating = true));
    on("agent_speech_stopped", () => this.generated());
    on("interrupted", () => this.yielded());
    on("tool_call", (call) => {
      this.calls.set(call.callId, call.name);
      this.emit("tool_call", call);
    });
    try {
      await session.connect(config);
      await ready;
    } catch (error) {
      if (this.session === session) this.session = undefined;
      await session.disconnect().catch(() => undefined);
      throw why(error instanceof Error ? error : new Error(String(error)));
    }
    this.beganAtMs = this.steady.sentMs;
    isOpen = true;
  }

  /** The connection was lost, and the person is still there. */
  private async again(): Promise<void> {
    if (this.closed) return;
    this.session = undefined;
    let trouble: unknown;
    for (let attempt = 0; attempt < TRIES && !this.closed; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
      if (this.closed) return;
      try {
        await this.open({ ...this.config, instructions: [this.config.instructions, this.soFar()].filter(Boolean).join("\n\n") });
        return;
      } catch (error) {
        trouble = error;
      }
    }
    if (this.closed) return;
    this.emit("error", trouble instanceof Error ? trouble : new Error(String(trouble)));
    await this.disconnect();
  }

  private readonly keep = (line: string): void => void (this.lines = [...this.lines, line].slice(-LINES_KEPT));
  private readonly soFar = (): string => (this.lines.length ? `The line broke for a moment, and you are in the middle of a call. What was said last:\n${this.lines.join("\n")}` : "");

  // ── The person ───────────────────────────────────────────────────────────

  /** A piece of what they say. `endMs`: until when it was said, by the stream the connection hears, if the service tells. */
  private heard(piece: string, endMs?: number): void {
    if (!piece) return;
    const saidAt = endMs === undefined ? this.listening.voiceAt : Date.now() - Math.max(0, this.steady.sentMs - this.beganAtMs - endMs);
    this.wordsAt = Math.max(this.wordsAt, saidAt);
    this.listening.words(piece);
    this.emit("user_transcript", this.listening.text, false);
    // What they said before it began to answer comes late, and is no word against the answer.
    if (this.playback.speaking && saidAt > this.spokeAt + HEARD_LATE_MS && isMeant(this.listening.text)) this.quieten(this.service.yields ? "yielded" : "finished");
  }

  // ── The agent ────────────────────────────────────────────────────────────

  private saying(text: string): void {
    if (this.cut) {
      this.cut.held.push({ at: Date.now(), text });
      return;
    }
    this.reply += text;
    this.emit("agent_transcript_delta", text);
  }

  private speak(pcm: Int16Array, rate: number): void {
    const { cut } = this;
    if (cut && !this.isPast(cut)) {
      if (isAudible(pcm)) cut.lastAt = Date.now();
      if (cut.until === "finished") cut.held.push({ at: Date.now(), pcm, rate });
      return;
    }
    if (cut) this.letThrough();
    this.playback.play(pcm, rate);
    this.emit("audio", pcm, { ...LINE_FORMAT, sampleRate: rate });
  }

  /** The service has no more of this reply. */
  private generated(): void {
    this.isGenerating = false;
    if (this.cut?.until === "yielded") this.cut = undefined;
    if (this.playback.speaking) this.playback.finish();
    else this.said(this.reply);
  }

  /** It stopped, spoken over. */
  private yielded(): void {
    this.isGenerating = false;
    if (this.cut?.until === "yielded") this.cut = undefined;
    else if (this.playback.speaking) this.stopped();
  }

  /** Nothing of what the agent is saying is to be heard any more. */
  private quieten(until: Cut["until"]): void {
    const isMore = until === "yielded" ? this.isGenerating : true;
    this.cut = isMore ? { until, at: Date.now(), lastAt: Date.now(), held: [] } : undefined;
    const { session } = this;
    if (until !== "yielded" && session?.isConnected) {
      this.isHushing = true;
      session.interrupt();
      // What comes is kept back here, so that nothing of the next reply is lost.
      session.resumeOutput?.();
      this.isHushing = false;
    }
    this.stopped();
  }

  private stopped(): void {
    const wasSpeaking = this.playback.speaking;
    const heard = heardOf(this.reply, { share: this.playback.heardShare, ms: this.playback.heardMs });
    this.playback.clear();
    this.emit("interrupted");
    this.said(wasSpeaking ? heard : "");
    if (wasSpeaking) this.emit("agent_speech_stopped");
  }

  private said(text: string): void {
    this.reply = "";
    if (!text.trim()) return;
    this.keep(`You: ${text.trim()}`);
    this.emit("agent_transcript_done", text.trim());
  }

  private isPast({ until, at, lastAt }: Cut): boolean {
    const now = Date.now();
    if (now - at > MOST_CUT_MS && !this.listening.speaking) return true;
    return until === "gap" && now - lastAt > GAP_MS;
  }

  /** The reply that was cut short is past. What came since the person was last heard is the next one, or its beginning. */
  private letThrough(): void {
    const { until, held } = this.cut!;
    this.cut = undefined;
    const from = until === "finished" ? Math.max(this.wordsAt, this.listening.voiceAt) : Date.now() - GAP_MS;
    for (const piece of held) {
      if (piece.at < from) continue;
      if ("text" in piece) this.saying(piece.text);
      else this.speak(piece.pcm, piece.rate);
    }
  }

  private look(): void {
    this.listening.look();
    if (this.cut && this.isPast(this.cut)) this.letThrough();
    this.tellNotes();
  }

  /** What it is to know, at a moment when that cuts nothing off. */
  private tellNotes(): void {
    if (!this.notes.length || !this.session?.isConnected) return;
    if (this.service.hushesForNotes && (this.isGenerating || this.playback.speaking || this.listening.speaking)) return;
    this.service.tell(this.session, this.notes.splice(0).join("\n\n"), { respond: false, byPerson: false });
  }
}
