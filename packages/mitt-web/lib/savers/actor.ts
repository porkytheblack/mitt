import { FRAME, MIDDLE, paint as paintPose, REST, type Legs, type Pose } from "../mitt/draw";
import type { Glove } from "../mitt/gloves";
import { wayOf } from "../mitt/gloves";
import { INK, type Ink } from "../mitt/ink";
import { lengthOf, type Frame, type Mood } from "../mitt/moods";
import { dice, Field, paint, type Paint } from "./field";
import { noiseOf, RHYTHM, type Heard } from "./noises";
import type { Moment } from "./scene";

// The glove as somebody in a scene: the same poses and the same paint as over
// the message box, with somewhere to be and something to do there.

/** Something it does in a scene, and where. */
export interface Errand {
  readonly mood: Mood;
  /** How long, in seconds: at least one of the reel. */
  readonly for: number;
  /** Where along the ground, in cells. Without one it does it where it is. */
  readonly at?: number | (() => number);
  /** How often it comes up beside the others. */
  readonly odds?: number;
  /** Which way it looks there. */
  readonly turn?: -1 | 0 | 1;
  /** Whether there is reason for it now. */
  readonly when?: () => boolean;
}

const POSES = new WeakMap<Frame, Pose>();
const mirrored = (legs: Legs): Legs => legs.map(([across, up]) => [-across, up]) as unknown as Legs;

export class Actor {
  x: number;
  mood: Mood = "idle";
  turn: -1 | 0 | 1 = 0;
  /** What it does goes this much faster than its reel, to keep the beat. */
  private rate = 1;
  private since = 0;
  private now = 0;
  private beat = 0;
  private bps = 1.3;
  private last: Pose | undefined;
  private until = 2;
  private errand: Errand | undefined;
  private target: number | undefined;
  private nextBlink = 3;
  private readonly random: () => number;
  private readonly inks: ReadonlyMap<Ink, Paint>;
  private readonly frame = new Field(FRAME.width, FRAME.height);
  private shown = "";

  constructor(
    readonly glove: Glove,
    private readonly errands: ReadonlyArray<Errand>,
    { x = 0, seed = 1 }: { x?: number; seed?: number } = {},
  ) {
    this.x = x;
    this.random = dice(seed);
    this.inks = new Map(Object.entries({ ...INK, ...glove.inks }).flatMap(([ink, value]) => (value?.startsWith("#") ? [[ink as Ink, paint(value)] as const] : [])));
  }

  get walking(): boolean {
    return this.target !== undefined;
  }

  /** How fast it walks, in cells a second. */
  get pace(): number {
    return this.glove.temper.pace * 1.15;
  }

  /** Walks on the spot, as on ground that goes by under it. */
  stroll(turn: -1 | 1): void {
    if (this.mood !== "walk") this.begin("walk", 0);
    this.turn = turn;
    this.until = this.now + 1;
  }

  /** Does this now, whatever it was at; then goes on. */
  act(mood: Mood, seconds = 0): void {
    this.target = undefined;
    this.errand = undefined;
    this.turn = 0;
    this.begin(mood, seconds);
  }

  private begin(mood: Mood, seconds: number): void {
    this.mood = mood;
    this.last = undefined;
    const reel = wayOf(this.glove, mood);
    const wait = this.keepTime(mood);
    this.since = this.now + wait;
    this.until = this.since + Math.max(seconds, reel.then ? lengthOf(reel) / 1000 / this.rate : 0.5);
  }

  /** Sets how fast the reel goes, so that its blows are a whole part of a beat apart. Says how long to wait for the first to fall on one. */
  private keepTime(mood: Mood): number {
    const rhythm = RHYTHM[mood];
    this.rate = 1;
    if (!rhythm) return 0;
    const parts = [0.125, 0.25, 0.5, 1, 2].map((part) => part / this.bps);
    const every = rhythm.every / 1000;
    const part = parts.reduce((best, one) => (Math.abs(Math.log(one / every)) < Math.abs(Math.log(best / every)) ? one : best));
    this.rate = every / part;
    const first = this.beat + (rhythm.first / 1000 / this.rate) * this.bps;
    const grid = Math.max(0.25, part * this.bps);
    return ((Math.ceil(first / grid - 0.001) * grid - first) / this.bps) % (grid / this.bps);
  }

  private next(): void {
    if (this.errand && this.target === undefined && this.mood !== "idle") {
      // A breath between two things.
      this.errand = undefined;
      this.turn = 0;
      return this.begin("idle", 1.2 + this.random() * 2.5 * this.glove.temper.patience);
    }
    const open = this.errands.filter(({ when }) => !when || when());
    let draw = this.random() * open.reduce((sum, { odds = 1 }) => sum + odds, 0);
    const errand = open.find(({ odds = 1 }) => (draw -= odds) < 0) ?? open[0];
    if (!errand) return this.begin("idle", 4);
    this.errand = errand;
    const at = typeof errand.at === "function" ? errand.at() : errand.at;
    if (at !== undefined && Math.abs(at - this.x) > 2) {
      this.target = at;
      this.turn = at > this.x ? 1 : -1;
      const { turn } = this;
      this.begin("walk", 0);
      this.turn = turn;
    } else {
      this.turn = errand.turn ?? 0;
      this.begin(errand.mood, errand.for);
    }
  }

  /** Lets time pass. Without `say` it is as quiet as a mouse. */
  go({ dt, beat, pace, say }: Moment, how: Heard = {}): void {
    this.now += dt;
    this.beat = beat;
    this.bps = pace;
    const pose = this.pose();
    if (pose !== this.last) {
      const noise = noiseOf(this.mood, pose, this.last);
      if (noise) say(noise[0], { ...how, ...noise[1], loud: (how.loud ?? 1) * (noise[1]?.loud ?? 1) });
      this.last = pose;
    }
    if (this.target !== undefined) {
      const gap = this.target - this.x;
      if (Math.abs(gap) > this.pace * dt) {
        this.x += Math.sign(gap) * this.pace * dt;
        return;
      }
      this.x = this.target;
      this.target = undefined;
      this.turn = this.errand?.turn ?? 0;
      return this.begin(this.errand?.mood ?? "idle", this.errand?.for ?? 2);
    }
    if (this.now >= this.until) this.next();
  }

  /** The frame of its reel it is at: the same object as long as that lasts. */
  private pose(): Pose {
    const reel = wayOf(this.glove, this.mood);
    const elapsed = Math.max(0, (this.now - this.since) * 1000 * this.rate);
    const over = reel.then !== undefined && elapsed >= lengthOf(reel);
    const shown = over ? wayOf(this.glove, reel.then!) : reel;
    let rest = over ? (elapsed - lengthOf(reel)) % lengthOf(shown) : elapsed % lengthOf(reel);
    const frame = shown.frames.find(({ ms }) => (rest -= ms) < 0) ?? shown.frames[shown.frames.length - 1]!;
    let pose = POSES.get(frame);
    if (!pose) POSES.set(frame, (pose = { ...REST, ...frame.pose }));
    return pose;
  }

  /** Paints it with its fingers on row `y`, at its own x unless told otherwise. */
  paint(field: Field, y: number, { x = this.x, wash, share, pose: extra, from }: { x?: number; wash?: Paint; share?: number; pose?: Partial<Pose>; /** Only from this row of its frame up, as when it sits in something. */ from?: number } = {}): void {
    const { free } = wayOf(this.glove, this.mood);
    let pose = this.pose();
    if (this.turn && !pose.turn) pose = { ...pose, turn: this.turn, legs: this.mood === "walk" && this.turn < 0 ? mirrored(pose.legs) : pose.legs };
    if (free && pose.eyes === "open") {
      if (this.now > this.nextBlink + 0.13) this.nextBlink = this.now + 2 + this.random() * 4;
      else if (this.now > this.nextBlink) pose = { ...pose, eyes: "blink" };
    }
    if (extra) pose = { ...pose, ...extra };
    const key = JSON.stringify(pose);
    if (key !== this.shown) {
      this.shown = key;
      const drawn = paintPose({ ...REST, ...pose }, false, this.glove.dress);
      for (let row = 0; row < FRAME.height; row++) for (let column = 0; column < FRAME.width; column++) this.frame.cells[row * FRAME.width + column] = this.inks.get(drawn.at(column, row)) ?? 0;
    }
    const [left, top] = [Math.round(x - MIDDLE), Math.round(y) - FRAME.ground];
    if (from === undefined) return field.stamp(this.frame, left, top, { ...(wash === undefined ? {} : { wash }), ...(share === undefined ? {} : { share }) });
    for (let row = 0; row < from; row++) for (let column = 0; column < FRAME.width; column++) {
      const colour = this.frame.at(column, row);
      if (colour) field.put(left + column, top + row, colour);
    }
  }
}
