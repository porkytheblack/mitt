import { isAudible, msOf } from "./sound.js";

/** What reaches the person is played this much later than it left: the way there, and what the page keeps in hand. */
const TRAVEL_MS = 200;

export interface PlaybackEvents {
  started(): void;
  /** All of it has been heard. */
  stopped(): void;
}

/**
 * What the person has heard by now. Speech is made faster than it is spoken,
 * so that it has all been sent says nothing: this keeps the time it takes to
 * play. Silence at its end isn't speech.
 */
export class Playback {
  private isSpeaking = false;
  /** When all that was sent will have been played, and when the last of it that can be heard will. */
  private endsAt = 0;
  private audibleUntil = 0;
  /** Of what is being said, how long all of it takes that was sent so far. */
  private givenMs = 0;
  private complete = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  /** `restMs`: how long nothing may come before what is said counts as over, for speech whose end nobody marks. */
  constructor(private readonly events: PlaybackEvents, private readonly restMs: number) {}

  get speaking(): boolean {
    return this.isSpeaking;
  }

  /** How long the person still hears of it. */
  get aheadMs(): number {
    return Math.max(0, this.endsAt - Date.now());
  }

  get heardMs(): number {
    return Math.max(0, this.givenMs - this.aheadMs);
  }

  /** How much of what was sent they have heard, from 0 to 1. */
  get heardShare(): number {
    return this.givenMs ? this.heardMs / this.givenMs : 0;
  }

  play(pcm: Int16Array, rate: number): void {
    const ms = msOf(pcm.length, rate);
    const audible = isAudible(pcm);
    this.endsAt = Math.max(this.endsAt, Date.now()) + ms;
    // Silence before anything is said is nothing to wait for.
    if (!this.isSpeaking && !audible) return;
    if (!this.isSpeaking) {
      this.isSpeaking = true;
      this.givenMs = 0;
      this.complete = false;
      this.events.started();
    }
    this.givenMs += ms;
    if (audible) this.audibleUntil = this.endsAt;
    this.wait();
  }

  /** Nothing more belongs to what is being said. */
  finish(): void {
    this.complete = true;
    if (this.isSpeaking) this.wait();
  }

  /** What is left of it is played no more. Says nothing: whoever stops it knows. */
  clear(): void {
    clearTimeout(this.timer);
    this.isSpeaking = false;
    this.endsAt = 0;
    this.audibleUntil = 0;
  }

  private wait(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.clear();
      this.events.stopped();
    }, this.audibleUntil - Date.now() + TRAVEL_MS + (this.complete ? 0 : this.restMs));
  }
}
