import { loudness, msOf } from "./sound.js";

/** Louder than this may be a voice, and so may what is well over the room's own noise. */
const VOICE = 350;
const OVER_NOISE = 3;
/** A voice this long is somebody speaking, not a click. */
const SPEAKS_AFTER_MS = 200;
/** Quiet this long, they have finished. */
const QUIET_MS = 650;
/** With an answer under way they have finished sooner than that. */
const QUIET_BEFORE_ANSWER_MS = 250;
/** Sound without a word for this long is the room, not them. */
const WORDLESS_MS = 4_000;

export interface ListeningEvents {
  started(): void;
  /** They have finished, with all they said. */
  stopped(text: string): void;
}

/**
 * When the person speaks, and what they said in one go: for a service that
 * says neither, and gives only pieces of what it hears. Told from how loud it
 * is and from when the pieces come.
 */
export class Listening {
  private isSpeaking = false;
  private pieces = "";
  private noise = 0;
  private level = 0;
  private loudMs = 0;
  private loudAt = 0;
  private wordsAt = 0;
  private startedAt = 0;
  private quietMs = QUIET_MS;

  constructor(private readonly events: ListeningEvents) {}

  get speaking(): boolean {
    return this.isSpeaking;
  }

  /** What they have said so far. */
  get text(): string {
    return this.pieces.trim();
  }

  /** When something that could be their voice was last heard. */
  get voiceAt(): number {
    return this.loudAt;
  }

  sound(pcm: Int16Array): void {
    const level = (this.level = loudness(pcm));
    const ms = msOf(pcm.length);
    const isVoice = level > Math.max(VOICE, this.noise * OVER_NOISE);
    // It falls to a quieter room at once, and grows with a louder one slowly.
    this.noise += (level - this.noise) * (level < this.noise ? 0.3 : 0.002 * Math.min(ms / 20, 5));
    this.loudMs = isVoice ? this.loudMs + ms : Math.max(0, this.loudMs - ms);
    if (!isVoice) return;
    this.loudAt = Date.now();
    if (this.loudMs >= SPEAKS_AFTER_MS) this.start();
  }

  words(piece: string): void {
    this.pieces += piece;
    this.wordsAt = Date.now();
    if (this.text) this.start();
  }

  /** An answer is under way, so they have finished, or nearly. */
  answered(): void {
    this.quietMs = QUIET_BEFORE_ANSWER_MS;
  }

  /** To be called often: it is time that says they have finished. */
  look(): void {
    if (!this.isSpeaking) return;
    const now = Date.now();
    const isRoom = !this.text && now - this.startedAt > WORDLESS_MS;
    if (isRoom) this.noise = this.level;
    const lastAt = Math.max(this.wordsAt, isRoom ? 0 : this.loudAt);
    if (now - lastAt >= this.quietMs) this.stop();
  }

  private start(): void {
    if (this.isSpeaking) return;
    this.isSpeaking = true;
    this.startedAt = Date.now();
    this.quietMs = QUIET_MS;
    this.events.started();
  }

  private stop(): void {
    const { text } = this;
    this.isSpeaking = false;
    this.pieces = "";
    this.loudMs = 0;
    this.events.stopped(text);
  }
}
