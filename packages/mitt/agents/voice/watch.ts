import type { WebSocket } from "ws";
import type { EndedBecause } from "../../src/voice/line.js";

/** Nobody has said anything for this long: they have gone, and the line is still open. */
const SILENT_MS = 3 * 60_000;
/** The longest a call may take. Foundry ends it a little later by itself. */
export const LONGEST_MS = 30 * 60_000;
/** How long a call waits for a page that is gone. */
export const WAITS_MS = 30_000;

const EVERY_MS = 5_000;
/** A line that doesn't answer for this long is dead, though nobody closed it. */
const DEAD_MS = 15_000;

/**
 * Sees that no call goes on by itself: a service may cost by the second for
 * as long as it is open. It goes by the clock on the wall, so that the
 * computer's sleep counts.
 */
export class Watch {
  private startedAt = 0;
  private stirredAt = 0;
  private lookedAt = 0;
  private answeredAt = 0;
  private page: WebSocket | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly end: (because: EndedBecause) => void) {}

  start(): void {
    this.startedAt = this.stirredAt = this.lookedAt = this.answeredAt = Date.now();
    this.timer = setInterval(() => this.look(), EVERY_MS);
  }

  stop(): void {
    clearInterval(this.timer);
  }

  /** Somebody said something. */
  stir(): void {
    this.stirredAt = Date.now();
  }

  /** There is a page, and it is to be seen to be there. */
  follow(page: WebSocket): void {
    this.page = page;
    this.answeredAt = Date.now();
    page.on("pong", () => {
      if (this.page === page) this.answeredAt = Date.now();
    });
  }

  lose(): void {
    this.page = undefined;
  }

  private look(): void {
    const now = Date.now();
    const slept = now - this.lookedAt > EVERY_MS + WAITS_MS;
    this.lookedAt = now;
    if (slept) return this.end("ended");
    if (now - this.startedAt > LONGEST_MS) return this.end("time");
    if (now - this.stirredAt > SILENT_MS) return this.end("idle");
    if (!this.page) return;
    if (now - this.answeredAt > DEAD_MS) this.page.terminate();
    else this.page.ping();
  }
}
