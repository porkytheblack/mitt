import { LINE_RATE, msOf, samplesFor } from "./sound.js";

const EVERY_MS = 100;
/** A piece that is this late is made up for with silence. */
const LATE_MS = 250;
/** The most made up for at once: after a longer sleep nobody wants to hear all of it. */
const MOST_MS = 1_000;

/**
 * What the person says, as one stream without holes. A service that hears
 * takes a stream that stops for a line that is dead, and the page sends
 * nothing while it is muted or away.
 */
export class Steady {
  private coveredUntil = 0;
  private sent = 0;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly send: (pcm: Int16Array) => void, private readonly tick: () => void = () => undefined) {}

  /** How much has been sent: the services tell time by it. */
  get sentMs(): number {
    return msOf(this.sent);
  }

  start(): void {
    this.stop();
    this.sent = 0;
    this.coveredUntil = Date.now();
    this.timer = setInterval(() => {
      const behind = Date.now() - this.coveredUntil;
      if (behind > LATE_MS) {
        this.coveredUntil += behind;
        this.pass(new Int16Array(samplesFor(Math.min(behind, MOST_MS), LINE_RATE)));
      }
      this.tick();
    }, EVERY_MS);
  }

  push(pcm: Int16Array): void {
    if (!this.timer) return;
    const now = Date.now();
    // After a hole, what comes now is of now.
    this.coveredUntil = Math.max(this.coveredUntil, now - LATE_MS) + msOf(pcm.length);
    this.pass(pcm);
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  private pass(pcm: Int16Array): void {
    this.sent += pcm.length;
    this.send(pcm);
  }
}
