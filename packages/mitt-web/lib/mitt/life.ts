import type { Legs, Pose } from "./draw";
import { lengthOf, poseAt, REELS, stillOf, type Mood } from "./moods";

// What the glove does with itself. The page says what is true (`base`: it
// reads, it waits on you, nothing is going on) and what just happened
// (`play`); with nothing going on it finds its own things to do: looks
// around, drums its fingers, strolls along its ledge, and in the end naps.
// No DOM and no clock of its own, so a test can run a minute of it at once.

/** One moment of it: how to paint it, where it stands, and when it next changes. */
export interface Moment {
  readonly pose: Pose;
  /** Pixels of its own along the ledge, and above it. */
  readonly x: number;
  readonly y: number;
  /** Milliseconds until it needs looking at again. */
  readonly next: number;
}

export interface LifeOptions {
  /** 0 to 1; Math.random unless a test says otherwise. */
  readonly random?: () => number;
  /** Quiet this long, it naps. Default 80 seconds. */
  readonly sleepAfter?: number;
  /** Holds still: one pose a mood, no strolls. */
  readonly still?: boolean;
}

const WALK = 18;
const DASH = 70;
const GRAVITY = 300;
const BLINK = 120;
/** In a hand or in the air, every frame counts. */
const MOVING = 16;

export class Life {
  /** Where it looks when its eyes are free: a pixel at most each way. */
  gaze: readonly [number, number] = [0, 0];
  private mood: Mood = "idle";
  private since = 0;
  private base: Mood = "idle";
  private x = 0;
  private y = 0;
  private speed = 0;
  private bounds = { min: 0, max: 0 };
  private target: number | undefined;
  private carried = false;
  private last = 0;
  private stirred = 0;
  private nextAct = 4_000;
  private nextBlink = 2_500;
  private readonly random: () => number;
  private readonly sleepAfter: number;
  private readonly still: boolean;

  constructor(options: LifeOptions = {}) {
    this.random = options.random ?? Math.random;
    this.sleepAfter = options.sleepAfter ?? 80_000;
    this.still = options.still ?? false;
  }

  get doing(): Mood {
    return this.mood;
  }

  /** How far it may walk, in its own pixels. Keeps it on a ledge that got shorter. */
  setBounds(min: number, max: number): void {
    this.bounds = { min, max: Math.max(min, max) };
    this.x = this.within(this.x);
    if (this.target !== undefined) this.target = this.within(this.target);
  }

  place(x: number): void {
    this.x = this.within(x);
    this.target = undefined;
  }

  /** What is true now. A reel that is playing once finishes first, unless the new mood is news of its own. */
  setBase(base: Mood, now: number): void {
    if (base === this.base) return;
    this.base = base;
    if (this.carried || this.y > 0) return;
    const quiet = base === "idle" || base === "watch";
    if (quiet && REELS[this.mood].then) return;
    this.target = undefined;
    this.to(base, now);
    if (!quiet) this.stirred = now;
  }

  /** Something happened: plays it once, then goes back to what is true. */
  play(mood: Mood, now: number): void {
    this.stirred = now;
    if (this.carried) return;
    this.target = undefined;
    this.to(mood, now);
  }

  /** The person did something near it. Wakes it. */
  stir(now: number): void {
    this.stirred = now;
    if (this.mood === "sleep" || this.mood === "nap") this.play("stretch", now);
  }

  /** Runs along the ledge to stand under x, as for a file about to drop. */
  chase(x: number, now: number): void {
    this.stirred = now;
    if (this.mood !== "catch") this.to("catch", now);
    this.target = this.within(x);
  }

  /** Held by a finger at this spot. */
  carry(x: number, y: number, now: number): void {
    this.stirred = now;
    if (!this.carried) {
      this.carried = true;
      this.target = undefined;
      this.to("held", now);
    }
    this.x = this.within(x);
    this.y = Math.max(0, y);
    this.speed = 0;
  }

  drop(now: number): void {
    if (!this.carried) return;
    this.carried = false;
    this.last = now;
    this.to(this.y > 0 && !this.still ? "fall" : "land", now);
    if (this.still) this.y = 0;
  }

  at(now: number): Moment {
    if (this.still) return { pose: stillOf(this.mood === "fall" || this.mood === "land" ? "idle" : this.settled(now)), x: Math.round(this.x), y: Math.round(this.y), next: this.lasts(now) };
    const elapsed = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.fall(elapsed, now);
    this.move(elapsed, now);
    this.settled(now);
    this.idle(now);
    const { pose, until } = poseAt(this.mood, now - this.since);
    const { free } = REELS[this.mood];
    const shown = this.alive(pose, free, now);
    const blink = this.nextBlink > now ? this.nextBlink - now : this.nextBlink + BLINK - now;
    const flying = this.carried || this.y > 0;
    const next = flying ? MOVING : Math.max(MOVING, Math.min(until - (now - this.since), free ? blink : Infinity, this.stride()));
    return { pose: shown, x: Math.round(this.x), y: Math.round(this.y), next };
  }

  /** Goes on to what follows a reel that has played through. */
  private settled(now: number): Mood {
    const { then } = REELS[this.mood];
    if (then && now - this.since >= lengthOf(this.mood)) this.to(then === "idle" ? this.base : then, now);
    return this.mood;
  }

  private lasts(now: number): number {
    return REELS[this.mood].then ? Math.max(MOVING, lengthOf(this.mood) - (now - this.since)) : 1_000;
  }

  private fall(elapsed: number, now: number): void {
    if (this.carried || this.y <= 0) return;
    this.speed += GRAVITY * elapsed;
    this.y -= this.speed * elapsed;
    if (this.y <= 0) {
      this.y = 0;
      this.speed = 0;
      this.to("land", now);
    }
  }

  private move(elapsed: number, now: number): void {
    if (this.target === undefined || this.carried) return;
    const gap = this.target - this.x;
    const reach = this.pace * elapsed;
    if (Math.abs(gap) <= Math.max(reach, 0.5)) {
      this.x = this.target;
      this.target = undefined;
      if (this.mood === "walk") this.to(this.base, now);
    } else {
      this.x += Math.sign(gap) * reach;
    }
  }

  private get pace(): number {
    return this.mood === "catch" ? DASH : WALK;
  }

  /** Milliseconds until it is one of its pixels further along: until then there is nothing new to see. */
  private stride(): number {
    if (this.target === undefined) return Infinity;
    const edge = Math.round(this.x) + (this.target > this.x ? 0.5 : -0.5);
    return (Math.abs(edge - this.x) / this.pace) * 1000 + 1;
  }

  /** With nothing going on, something small every few seconds; after long enough, sleep. */
  private idle(now: number): void {
    if (this.mood !== "idle" || this.base !== "idle") return;
    if (now - this.stirred > this.sleepAfter) return this.to("nap", now);
    if (now - this.since < this.nextAct) return;
    const draw = this.random();
    const room = this.bounds.max - this.bounds.min;
    if (draw < 0.42 && room > 24) {
      const away = 14 + this.random() * Math.min(90, room - 14);
      const left = this.x - this.bounds.min;
      const right = this.bounds.max - this.x;
      const direction = left < away ? 1 : right < away ? -1 : this.random() < 0.5 ? -1 : 1;
      this.target = this.within(this.x + direction * away);
      this.to("walk", now);
    } else {
      this.to(draw < 0.66 ? "glance" : draw < 0.9 ? "wiggle" : "stretch", now);
    }
  }

  /** The small things over any pose: eyes that follow and blink, and a face turned where it walks. */
  private alive(pose: Pose, free: boolean, now: number): Pose {
    let next = pose;
    if (this.target !== undefined) next = { ...next, turn: this.target > this.x ? 1 : -1, legs: this.target > this.x ? next.legs : mirrored(next.legs) };
    if (free && next.eyes === "open") next = { ...next, look: this.gaze };
    if (now >= this.nextBlink + BLINK) this.nextBlink = now + 2_200 + this.random() * 3_800;
    else if (now >= this.nextBlink && free && next.eyes === "open") next = { ...next, eyes: "blink" };
    return next;
  }

  private to(mood: Mood, now: number): void {
    this.mood = mood;
    this.since = now;
    this.nextAct = 2_600 + this.random() * 5_200;
  }

  private within(x: number): number {
    return Math.min(this.bounds.max, Math.max(this.bounds.min, x));
  }
}

/** The same step the other way. */
const mirrored = (legs: Legs): Legs => legs.map(([across, up]) => [-across, up]) as unknown as Legs;

/** Two poses that paint the same picture. */
export const samePose = (a: Pose | undefined, b: Pose): boolean => a === b || (a !== undefined && JSON.stringify(a) === JSON.stringify(b));
