import type { Legs, Pose } from "./draw";
import { MITT, wayOf, type Glove } from "./gloves";
import { lengthOf, poseAt, stillOf, type Mood, type Reel } from "./moods";
import type { Story } from "./stories";

// What the glove does with itself. The page says what is true (`base`: it
// reads, it waits on you, nothing is going on) and what just happened
// (`play`); with nothing going on it finds its own things to do: looks
// around, drums its fingers, strolls along its ledge, and in the end naps.
// Once in a while it is told a story (`tell`), and sees that through: only
// something that needs the person, or that just happened, cuts one short.
// No DOM and no clock of its own, so a test can run a minute of it at once.

/** One moment of it: how to paint it, where it stands, and when it next changes. */
export interface Moment {
  readonly pose: Pose;
  /** Pixels of its own along the ledge, and above it. */
  readonly x: number;
  readonly y: number;
  /** How much of the line it climbs by is there, up from the ledge. */
  readonly rope: number;
  /** Milliseconds until it needs looking at again. */
  readonly next: number;
}

/** The edge of a message it can stand on: where along the ledge it goes up, where it then stands, and how far above the ledge. */
export interface Perch {
  readonly x: number;
  readonly stand: number;
  readonly height: number;
}

export interface LifeOptions {
  /** 0 to 1; Math.random unless a test says otherwise. */
  readonly random?: () => number;
  /** Which glove it is. */
  readonly glove?: Glove;
  /** Holds still: one pose a mood, no strolls. */
  readonly still?: boolean;
}

const DASH = 70;
/** To the foot of a message, and up it. */
const PURPOSE = 46;
const CLIMB = 42;
/** However high that is, it is up in this many seconds. */
const LONGEST_CLIMB = 6;
const OVER = 12;
/** How high it flies. */
const FLIGHT = 44;
/** The stories that take it from one end of the ledge to the other, and how fast. */
const ROAMS: Readonly<Partial<Record<Mood, number>>> = { drive: 58, ride: 78, flight: 52 };
/** What it is in the middle of when a story is being told. */
const TELLING: ReadonlySet<Mood> = new Set(["yoyo", "hammer", "swat", "drive", "rev", "ride", "throw", "climb", "perch", "flight", "flag", "rain"]);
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
  /** On its way up a message, or on top of it. */
  private ascent: "go" | "throw" | "up" | "top" | undefined;
  private perch: Perch | undefined;
  private heading: -1 | 1 = 1;
  private last = 0;
  private stirred = 0;
  private nextAct = 4_000;
  private nextBlink = 2_500;
  private readonly random: () => number;
  private readonly still: boolean;
  private worn: Glove;

  constructor(options: LifeOptions = {}) {
    this.random = options.random ?? Math.random;
    this.worn = options.glove ?? MITT;
    this.still = options.still ?? false;
  }

  get doing(): Mood {
    return this.mood;
  }

  /** Whether a story is being told. */
  get telling(): boolean {
    return this.ascent !== undefined || TELLING.has(this.mood);
  }

  /** Whether it goes by a message, which may move under it. */
  get climbing(): boolean {
    return this.ascent !== undefined;
  }

  get glove(): Glove {
    return this.worn;
  }

  /** Another glove, in the same place. */
  wear(glove: Glove): void {
    this.worn = glove;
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
    if (this.telling) {
      // A story goes on over whatever the work is at, but never over a question.
      if (base !== "ask") return;
      if (this.y > 0) return this.letGo(now);
      this.ascent = undefined;
    }
    if (this.carried || this.y > 0) return;
    const quiet = base === "idle" || base === "watch";
    if (quiet && this.reel.then) return;
    this.target = undefined;
    this.to(base, now);
    if (!quiet) this.stirred = now;
  }

  /** Something happened: plays it once, then goes back to what is true. */
  play(mood: Mood, now: number): void {
    this.stirred = now;
    if (this.carried) return;
    this.ascent = undefined;
    this.target = undefined;
    this.to(mood, now);
  }

  /** Begins a story. False when it can't now: it is held, in the air, or in the middle of another. */
  tell(story: Story, now: number, perch?: Perch): boolean {
    if (this.carried || this.y > 0 || this.telling) return false;
    if (story === "climb") {
      if (!perch || this.still) return false;
      this.perch = perch;
      this.ascent = "go";
      this.to("walk", now);
      this.target = this.beside(perch.x);
    } else {
      if (story === "flight" && this.still) return false;
      this.target = undefined;
      this.to(story, now);
    }
    this.stirred = now;
    return true;
  }

  /** The message it climbs moved, as when the thread scrolls. Gone from under it, it falls. */
  hold(perch: Perch | undefined, now: number): void {
    if (!this.ascent) return;
    this.perch = perch;
    if (perch) return;
    if (this.y > 0) return this.letGo(now);
    this.ascent = undefined;
    this.target = undefined;
    this.to(this.base, now);
  }

  private letGo(now: number): void {
    this.ascent = undefined;
    this.target = undefined;
    this.speed = 0;
    this.to("fall", now);
  }

  /** The person did something near it. Wakes it. */
  stir(now: number): void {
    this.stirred = now;
    if (this.mood === "sleep" || this.mood === "nap") this.play("stretch", now);
  }

  /** Runs along the ledge to stand under x, as for a file about to drop. */
  chase(x: number, now: number): void {
    this.stirred = now;
    this.ascent = undefined;
    if (this.mood !== "catch") this.to("catch", now);
    this.target = this.within(x);
  }

  /** Held by a finger at this spot. */
  carry(x: number, y: number, now: number): void {
    this.stirred = now;
    if (!this.carried) {
      this.carried = true;
      this.ascent = undefined;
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
    if (this.still) return { pose: stillOf(wayOf(this.worn, this.mood === "fall" || this.mood === "land" ? "idle" : this.settled(now))), x: Math.round(this.x), y: Math.round(this.y), rope: 0, next: this.lasts(now) };
    const elapsed = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.fall(elapsed, now);
    this.move(elapsed, now);
    this.climb(elapsed, now);
    this.settled(now);
    this.idle(now);
    const { free } = this.reel;
    const { pose, until } = poseAt(this.reel, now - this.since);
    const shown = this.alive(pose, free, now);
    const blink = this.nextBlink > now ? this.nextBlink - now : this.nextBlink + BLINK - now;
    const flying = this.carried || (this.y > 0 && this.ascent !== "top") || this.ascent === "throw";
    const next = flying ? MOVING : Math.max(MOVING, Math.min(until - (now - this.since), free ? blink : Infinity, this.stride()));
    return { pose: shown, x: Math.round(this.x), y: Math.round(this.y), rope: this.rope(now), next };
  }

  private get reel(): Reel {
    return wayOf(this.worn, this.mood);
  }

  /** The line flies up as it throws, and it pulls it in once it is on top. */
  private rope(now: number): number {
    if (!this.worn.rope || !this.perch || (this.ascent !== "throw" && this.ascent !== "up")) return 0;
    if (this.ascent === "up") return Math.round(this.perch.height);
    const share = (now - this.since) / lengthOf(this.reel);
    return Math.round(this.perch.height * Math.min(1, Math.max(0, (share - 0.45) / 0.35)));
  }

  /** Goes on to what follows a reel that has played through. */
  private settled(now: number): Mood {
    const { then } = this.reel;
    if (!then || now - this.since < lengthOf(this.reel)) return this.mood;
    if (this.ascent === "top") {
      // It has seen what it came for.
      this.letGo(now);
    } else {
      if (this.mood === "flight") this.y = 0;
      this.to(then === "idle" ? this.base : then, now);
    }
    return this.mood;
  }

  private lasts(now: number): number {
    return this.reel.then ? Math.max(MOVING, lengthOf(this.reel) - (now - this.since)) : 1_000;
  }

  private fall(elapsed: number, now: number): void {
    if (this.carried || this.y <= 0 || this.ascent || this.mood === "flight") return;
    const { gravity, fastest } = this.worn.temper;
    this.speed = Math.min(fastest, this.speed + gravity * elapsed);
    this.y -= this.speed * elapsed;
    if (this.y <= 0) {
      this.y = 0;
      this.speed = 0;
      // With a question open it has no time to be dizzy.
      this.to(this.base === "ask" ? "ask" : "land", now);
    }
  }

  /** Up the message in front of it, to stand on its edge. */
  private climb(elapsed: number, now: number): void {
    if (!this.ascent || !this.perch) return;
    const { x, stand, height } = this.perch;
    if (this.ascent === "go") {
      if (this.target !== undefined) return;
      this.ascent = "throw";
      this.to("throw", now);
    } else if (this.ascent === "throw") {
      if (this.mood === "climb") this.ascent = "up";
    } else {
      // Over the edge, it steps on to it.
      const step = this.ascent === "top" ? Math.min(1, (now - this.since) / 420) : 0;
      this.x = this.beside(x + (stand - x) * step);
      this.y = this.ascent === "top" ? height : Math.min(height, this.y + Math.max(CLIMB, height / LONGEST_CLIMB) * elapsed);
      if (this.ascent === "up" && this.y >= height) {
        this.ascent = "top";
        this.to("perch", now);
      }
    }
  }

  private move(elapsed: number, now: number): void {
    if (this.mood === "flight") {
      const [gone, length] = [now - this.since, lengthOf(this.reel)];
      const share = Math.min(1, Math.max(0, Math.min((gone - 700) / 1_600, (length - 900 - gone) / 1_600)));
      this.y = share === 0 ? 0 : FLIGHT * share * share * (3 - 2 * share) + share * 3 * Math.sin(gone / 420);
    }
    if (this.target === undefined || this.carried) return;
    const gap = this.target - this.x;
    const reach = this.pace * elapsed;
    if (Math.abs(gap) <= Math.max(reach, 0.5)) {
      this.x = this.target;
      this.target = undefined;
      if (this.ascent) return;
      if (this.mood === "walk") this.to(this.base, now);
      // At the end of the ledge it turns round, while there is story left.
      else if (ROAMS[this.mood] && lengthOf(this.reel) - (now - this.since) > 1_200) this.roam();
    } else {
      this.x += Math.sign(gap) * reach;
    }
  }

  private get pace(): number {
    if (this.ascent) return PURPOSE;
    return this.mood === "catch" ? DASH : (ROAMS[this.mood] ?? this.worn.temper.pace);
  }

  /** Off to the end of the ledge that is further. */
  private roam(): void {
    const { min, max } = this.bounds;
    if (max - min < 24) return;
    this.target = this.x - min > max - this.x ? min : max;
    this.heading = this.target > this.x ? 1 : -1;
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
    if (now - this.stirred > this.worn.temper.sleepAfter) return this.to("nap", now);
    if (now - this.since < this.nextAct) return;
    const room = this.bounds.max - this.bounds.min;
    const act = this.pick();
    if (act === "walk" && room > 24) {
      const away = 14 + this.random() * Math.min(90, room - 14);
      const left = this.x - this.bounds.min;
      const right = this.bounds.max - this.x;
      const direction = left < away ? 1 : right < away ? -1 : this.random() < 0.5 ? -1 : 1;
      this.target = this.within(this.x + direction * away);
      this.to("walk", now);
    } else {
      this.to(act === "walk" ? "glance" : act, now);
    }
  }

  /** One of the things it does by itself, as often as is like it. */
  private pick(): "walk" | "glance" | "wiggle" | "habit" | "stretch" {
    const { odds } = this.worn.temper;
    const acts = ["walk", "glance", "wiggle", "habit", "stretch"] as const;
    let draw = this.random() * acts.reduce((sum, act) => sum + odds[act], 0);
    return acts.find((act) => (draw -= odds[act]) < 0) ?? "glance";
  }

  /** The small things over any pose: eyes that follow and blink, and a face turned where it walks. */
  private alive(pose: Pose, free: boolean, now: number): Pose {
    let next = pose;
    if (this.target !== undefined) next = { ...next, turn: this.target > this.x ? 1 : -1, legs: this.target > this.x ? next.legs : mirrored(next.legs) };
    else if (ROAMS[this.mood]) next = { ...next, turn: this.heading };
    if (free && next.eyes === "open") next = { ...next, look: this.gaze };
    if (now >= this.nextBlink + BLINK) this.nextBlink = now + 2_200 + this.random() * 3_800;
    else if (now >= this.nextBlink && free && next.eyes === "open") next = { ...next, eyes: "blink" };
    return next;
  }

  private to(mood: Mood, now: number): void {
    this.mood = mood;
    this.since = now;
    this.nextAct = (2_600 + this.random() * 5_200) * this.worn.temper.patience;
    if (ROAMS[mood]) this.roam();
  }

  /** Up the side of a message it may hang a little past the end of its ledge. */
  private beside(x: number): number {
    return Math.min(this.bounds.max + OVER, Math.max(this.bounds.min - OVER, x));
  }

  private within(x: number): number {
    return Math.min(this.bounds.max, Math.max(this.bounds.min, x));
  }
}

/** The same step the other way. */
const mirrored = (legs: Legs): Legs => legs.map(([across, up]) => [-across, up]) as unknown as Legs;

/** Two poses that paint the same picture. */
export const samePose = (a: Pose | undefined, b: Pose): boolean => a === b || (a !== undefined && JSON.stringify(a) === JSON.stringify(b));
