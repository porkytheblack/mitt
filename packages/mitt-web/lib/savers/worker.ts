import type { Glove } from "../mitt/gloves";
import { Actor, type Errand } from "./actor";
import { clamp, lerp, noise, type Field, type Paint } from "./field";
import { Hands, type GripId, type Hand } from "./hands";
import type { Heard, Noise } from "./noises";
import type { Moment, Show, Size } from "./scene";

// Somebody at work, seen with their own eyes: two hands, a head that goes
// along with what they do, and things that are taken, used and put back. What
// the work is, and where, is each scene's own.

/** Somewhere at the place of work, in its own measure. */
export type Spot = readonly [x: number, y: number];
export type Side = "left" | "right";

/** Something that is in a hand, or lies somewhere. */
export interface Kept {
  at: Side | Spot;
  /** How far it is still from where it is held, in cells: it doesn't jump into the hand. */
  slip: [number, number];
}
export const kept = (at: Spot): Kept => ({ at, slip: [0, 0] });

/** A part of what the hands do. `run` is told how much of it is done, and how much was the last time. */
export interface Step {
  readonly long: number;
  /** What one looks at meanwhile, and how far one leans over it. */
  readonly look?: number;
  readonly nod?: number;
  run(share: number, was: number): void;
}

/** A small thing that flies about, falls, or drifts off. */
export interface Crumb<Kind extends string = string> {
  x: number;
  y: number;
  vx: number;
  vy: number;
  left: number;
  /** Falls no further than this. */
  readonly floor: number;
  readonly colour: Paint;
  readonly kind: Kind;
}
export interface Aimed {
  readonly x: number;
  readonly y: number;
  readonly grip: GripId;
  readonly turn?: number;
  readonly haste?: number;
}

/** Whether it came to this just now. */
export const past = (at: number, share: number, was: number): boolean => was < at && share >= at;

interface Post {
  readonly size: Size;
  readonly glove: Glove;
  readonly seed: number;
  readonly day: number;
  /** As far as one looks to the left and to the right, and where one looks when there is nothing to do. */
  readonly cams: readonly [low: number, high: number, home: number];
  /** How far down what one works at begins. */
  readonly edge: number;
  /** What the glove does on its break, and where it is then. */
  readonly errands: ReadonlyArray<Errand>;
  readonly from?: number;
  /** Half as wide as a palm. */
  readonly palm?: number;
  /** What is worn over the arms, where that isn't up to oneself. */
  readonly suit?: boolean;
}

/** How long one takes for a crumb to have fallen: cells a second, every second. */
const FALL = 420;

export abstract class Worker<Kind extends string = string> implements Show {
  protected readonly size: Size;
  protected readonly who: Glove;
  protected readonly seed: number;
  protected readonly edge: number;
  protected readonly cams: readonly [low: number, high: number, home: number];
  protected readonly hands: Hands;
  /** The right hand as itself, on its break. */
  protected readonly me: Actor;

  protected t = 0;
  protected at: number;
  protected cam: number;
  protected look: number;
  protected nod = 0;
  protected bow = 0;
  protected inside = 1;
  /** Called away, and how far the hands are gone. */
  protected called = false;
  protected gone = 0;

  protected job: Step[] = [];
  protected step: { of: Step; share: number } | undefined;
  /** Its break: since when, or not on one. */
  protected pause: { since: number; until: number; off?: number } | undefined = { since: 0, until: 7 };
  protected wave = 0;
  protected readonly aims: { left: Aimed; right: Aimed };
  protected readonly said: [Noise, Heard][] = [];
  protected crumbs: Crumb<Kind>[] = [];

  constructor({ size, glove, seed, day, cams, edge, errands, from = cams[2] - 30, palm = 15, suit = false }: Post) {
    this.size = size;
    this.who = glove;
    this.seed = seed;
    this.at = day;
    this.cams = cams;
    this.edge = edge;
    this.cam = this.look = cams[2];
    this.hands = new Hands(glove, size.width, size.height, palm, suit);
    const y = this.low;
    this.aims = { left: { x: this.look - 62, y, grip: "easy" }, right: { x: this.look + 62, y, grip: "easy" } };
    this.me = new Actor(glove, errands, { x: from, seed: seed + 3 });
    this.me.act("hello");
  }

  get day(): number {
    return this.at;
  }
  get glove(): { readonly x: number; readonly y: number } {
    if (this.pause) return { x: this.sx(this.me.x), y: this.meAt + this.drop };
    const { x, y } = this.hands.right;
    return { x: clamp(x, 0, this.size.width), y: y + 22 + this.drop };
  }
  poke(): void {
    if (this.pause) return this.me.act("five");
    this.wave = 1.5;
    this.said.push(["hello", {}]);
  }
  seat(share: number): void {
    this.inside = share;
  }
  abstract go(moment: Moment): void;
  abstract paint(field: Field, away: boolean): void;

  // ── Where things are ────────────────────────────────────────────────────

  protected sx(x: number): number {
    return this.size.width / 2 + x - this.cam;
  }
  protected sy(y: number): number {
    return this.edge + y - this.bow * 20;
  }
  /** Where the hands lie when they do nothing. */
  protected get low(): number {
    return Math.min(84, this.size.height - this.edge - 16);
  }
  /** Where it stands on its break. */
  protected get stand(): number {
    return Math.min(58, this.size.height - this.edge - 40);
  }
  protected get meAt(): number {
    return this.sy(this.stand) + this.leap;
  }
  /** On its way up from below, or down to be a hand again. */
  protected get leap(): number {
    if (!this.pause) return 0;
    const off = this.pause.off === undefined ? 0 : (this.t - this.pause.off) / 0.55;
    const on = this.pause.since === 0 ? 1 : (this.t - this.pause.since) / 0.55;
    const arc = (share: number) => -Math.sin(share * Math.PI) * 26;
    if (off > 0) return lerp(0, 190, clamp(off) ** 2) + arc(clamp(off)) * 0.8;
    return on < 1 ? lerp(190, 0, clamp(on)) + arc(clamp(on)) : 0;
  }
  /** What one works at goes down under one, as one gets up from it. */
  protected get drop(): number {
    return (1 - this.inside) * this.size.height * 0.9;
  }

  // ── What the hands do ───────────────────────────────────────────────────

  protected aim(side: Side, x: number, y: number, grip: GripId, turn = 0, haste = 1): void {
    this.aims[side] = { x, y, grip, turn, haste };
  }
  /** Both at rest, but for one that is busy. */
  protected palms(left = 0, right = 0): void {
    const y = this.low;
    if (!left) this.aim("left", this.look - 66, y + Math.sin(this.t * 1.1) * 1.5, "easy");
    if (!right) this.aim("right", this.look + 66, y + Math.sin(this.t * 1.1 + 1) * 1.5, "easy");
  }
  private heldAt(at: Kept["at"], what: Spot): Spot {
    if (typeof at !== "string") return [this.sx(at[0]), this.sy(at[1])];
    const hand = this.hands[at];
    return [hand.x + what[0] * hand.side, hand.y + what[1]];
  }
  protected placeOf(thing: Kept, what: Spot): Spot {
    const [x, y] = this.heldAt(thing.at, what);
    return [x + thing.slip[0], y + thing.slip[1]];
  }
  /** It goes over into a hand, or out of it. */
  protected give(thing: Kept, to: Kept["at"], what: Spot): void {
    const [x, y] = this.placeOf(thing, what);
    thing.at = to;
    const [a, b] = this.heldAt(to, what);
    thing.slip = [x - a, y - b];
  }
  protected hear(noise: Noise, x: number, how: Heard = {}): void {
    this.said.push([noise, { side: clamp((x - this.cam) / (this.size.width * 0.6), -0.8, 0.8), ...how }]);
  }

  /** The hands can't do anything while one is somewhere else. */
  protected get off(): boolean {
    return this.called || this.gone > 0.3 || this.inside < 0.7;
  }
  /** Goes on with its break. True while it has one. */
  protected breaks(call: boolean): boolean {
    if (!this.pause) return false;
    const { since, until, off } = this.pause;
    if (off !== undefined) {
      if (this.t - off > 0.6) this.pause = undefined;
    } else if ((call && this.t - since > 2.4) || this.t > until) {
      this.pause.off = this.t;
      this.said.push(["leap", { loud: 0.6 }]);
    }
    return true;
  }
  protected takeBreak(seconds: number, mood: Parameters<Actor["act"]>[0] = "hello"): void {
    this.pause = { since: this.t, until: this.t + seconds };
    this.me.act(mood);
    this.said.push(["leap", { loud: 0.6 }]);
  }
  /** Goes on with what it is at. False when there is nothing. */
  protected carryOn(dt: number, haste = 1): boolean {
    if (!this.step && this.job.length) this.step = { of: this.job.shift()!, share: 0 };
    if (!this.step) return false;
    const { of } = this.step;
    const was = this.step.share;
    this.step.share = Math.min(1, was + (dt * haste) / of.long);
    this.look = clamp(of.look ?? this.look, this.cams[0], this.cams[1]);
    this.nod = of.nod ?? 0;
    of.run(this.step.share, was);
    if (this.step.share >= 1) this.step = undefined;
    return true;
  }
  protected atRest(): void {
    this.look = this.cams[2];
    this.nod = 0;
    this.palms();
  }

  // ── Time ────────────────────────────────────────────────────────────────

  /** How far one's head sways by itself, and how quickly it goes along. */
  protected readonly sway: number = 5;
  protected readonly quick: number = 2.3;
  protected readonly fall: number = FALL;
  /** How far down the hands are out of sight. */
  protected readonly hidden: number = 170;

  /** One's head goes along with the hands, and what they have goes with them. */
  protected follow(dt: number, things: ReadonlyArray<Kept>): void {
    this.cam += (this.look + (noise(this.t / 5, this.seed) - 0.5) * this.sway - this.cam) * (1 - Math.exp(-dt * this.quick));
    this.bow += (this.nod * this.inside - this.bow) * (1 - Math.exp(-dt * 2.6));
    for (const side of ["left", "right"] as const) {
      const { x, y, grip, turn, haste } = this.aims[side];
      const waves = side === "right" && this.wave > 0 && !this.pause;
      const rests = this.pause !== undefined;
      this.hands[side].to(waves ? { x: this.sx(this.look + 70) + Math.sin(this.t * 13) * 9, y: this.sy(-6), grip: "wide", turn: Math.sin(this.t * 13) * 0.2, haste: 2 } : { x: this.sx(x), y: this.sy(y) + (rests ? this.hidden : 0), grip, ...(turn === undefined ? {} : { turn }), ...(haste === undefined ? {} : { haste }) });
    }
    this.hands.go(dt);
    for (const thing of things) {
      const fade = Math.exp(-dt * 11);
      thing.slip = [thing.slip[0] * fade, thing.slip[1] * fade];
    }
  }
  /** What flies about. Hearts go up by themselves. */
  protected scatter(dt: number): void {
    for (const crumb of this.crumbs) {
      crumb.left -= dt;
      if (crumb.kind !== "heart") crumb.vy += this.fall * dt;
      crumb.x += crumb.vx * dt;
      crumb.y = Math.min(crumb.floor, crumb.y + crumb.vy * dt);
    }
    this.crumbs = this.crumbs.filter(({ left }) => left > 0).slice(-90);
  }
  protected tell({ say }: Moment): void {
    for (const [noise, how] of this.said.splice(0)) say(noise, how);
  }

  /** How far down the hands are painted: under what one gets up from, and gone when they are called for. */
  protected under(away: boolean): number {
    // Called for, they are gone at once by half, and then by all.
    return this.drop + (away ? Math.max(0.42, this.gone) : this.gone) * this.hidden;
  }
  /** A hand, and what is in it: beside its fingers, or, by its `fist`, under all of them. */
  protected grip(field: Field, hand: Hand, under: number, inIt?: () => void, fist = false): void {
    if (fist) inIt?.();
    hand.back(field, under);
    if (!fist) inIt?.();
    hand.front(field, under);
  }
}
