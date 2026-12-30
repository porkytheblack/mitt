import { clamp } from "../savers/field";

// How loud a voice is, as the scene shows it: what the ear hears rather than
// what the wire has, quick to rise and slower to fall.

/** Quieter than this is a room, louder than this is a shout, in decibels under the loudest there is. */
const ROOM = -50;
const SHOUT = -14;
/** How often a level comes in while there is sound. */
export const LEVEL_MS = 20;
/** How far back it is remembered: as long as a sound takes along the cord. */
const KEPT = 64;

/** The loudness of a piece of sound (its samples' mean square, rooted), 0 to 1 as it is heard. */
export const loudOf = (rms: number): number => (rms <= 0 ? 0 : clamp((20 * Math.log10(rms) - ROOM) / (SHOUT - ROOM)));

export class Level {
  private readonly past = new Float32Array(KEPT);
  private newest = 0;
  private at = -Infinity;
  private value = 0;

  heard(rms: number, now: number): void {
    const loud = loudOf(rms);
    this.value += (loud - this.value) * (loud > this.value ? 0.65 : 0.22);
    this.newest = (this.newest + 1) % KEPT;
    this.past[this.newest] = this.value;
    this.at = now;
  }

  /** How loud it was this long ago. Nothing heard for a moment is silence. */
  ago(ms: number, now: number): number {
    const back = Math.round((now - this.at + ms) / LEVEL_MS);
    const since = now - this.at;
    if (back >= KEPT || since > 400) return 0;
    const value = this.past[(this.newest - Math.min(back, KEPT - 1) + KEPT) % KEPT]!;
    // Pieces come unevenly: between two it stays, then it goes.
    return back * LEVEL_MS <= since ? value * clamp(1 - (since - 80) / 200) : value;
  }

  /** How loud it is now. */
  loud(now: number): number {
    return this.ago(0, now);
  }

  quiet(): void {
    this.past.fill(0);
    this.value = 0;
    this.at = -Infinity;
  }
}
