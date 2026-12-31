import type { Glove } from "../mitt/gloves";
import { Actor } from "./actor";
import { airOf, LONG, mouth, PAINTERS, rockOf, seam, tunnel, type Stretch, type Stuff } from "./between";
import { clamp, dither, ease, Field, hash, lerp, mix, noise, paint, picture, wrap, type Paint } from "./field";
import { betweenHours, hourAt, type Hour } from "./light";
import type { Noise } from "./noises";
import { BUSY, puff, ride, rideFor, type Ride, type Way } from "./rides";
import type { Moment, Show, Size } from "./scene";
import type { SaverId } from "./savers";

// The way from one scene to the next. They are all places in one world, some
// over others: from a small world one comes down past the stars and through
// the clouds, and under the rails there is the earth, and under that the
// works. So nothing is ever cut: the screen goes along, with the glove in the
// middle of it, until the next one is there.

/** From the highest to the lowest. */
const HIGH: Readonly<Record<SaverId, number>> = { worlds: 0, bridge: 0.15, moon: 0.3, space: 0.6, flight: 1, tower: 2, train: 3, rain: 3, drive: 3, cafe: 3, sushi: 3, writer: 3, coder: 3, deep: 4, works: 5 };
/** What there is on the way down from one to the other. */
function below(from: SaverId, to: SaverId): Stuff[] {
  // Up there, where there is no air, there is nothing but stars between them.
  if (HIGH[from] < 1 && HIGH[to] <= 1) return ["stars"];
  if (from === "flight") return to === "tower" ? ["sky"] : ["clouds", ...(to === "deep" ? ["sea" as const] : to === "works" ? ["earth" as const] : [])];
  if (HIGH[from] < 1) return to === "tower" ? ["stars", "sky"] : [...(["stars", "sky", "clouds"] as const), ...(to === "deep" ? ["sea" as const] : to === "works" ? ["earth" as const] : [])];
  if (from === "tower") return ["house", to === "deep" ? "sea" : to === "works" ? "earth" : "clouds"];
  if (from === "deep") return ["earth"];
  const under: Stuff = to === "deep" ? "sea" : "earth";
  // Under the roofs there are the houses they are on.
  return from === "rain" ? ["house", under] : [under];
}

/** What lies between them, in the order it is come to. */
export function wayTo(from: SaverId, to: SaverId): { readonly way: Way; readonly past: ReadonlyArray<Stuff> } {
  if (HIGH[from] === HIGH[to]) return { way: "along", past: ["tunnel"] };
  return HIGH[from] < HIGH[to] ? { way: "down", past: below(from, to) } : { way: "up", past: below(to, from).reverse() };
}

/** How fast it goes, in cells a second, and how long it takes to get to that. */
const SPEED = { easy: 62, quick: 190 } as const;
const START = { easy: 3.4, quick: 1.2 } as const;

/** How long a piece of the way is that is painted in one go, and how long a scene takes to go over into the air, in cells. */
const PIECE = 32;
const FADE = 44;

interface Place {
  readonly id: SaverId;
  readonly show: Show;
}
interface Part {
  readonly stuff: Stuff | "from" | "to";
  /** Where it begins and ends on the whole way, from the top or the left. */
  readonly from: number;
  readonly to: number;
}

export class Passage {
  private readonly way: Way;
  /** From the top down, or from left to right. */
  private readonly parts: ReadonlyArray<Part>;
  /** How far there is to go. */
  private readonly far: number;
  private readonly speed: number;
  private readonly start: number;
  private readonly actor: Actor;
  private readonly under: Field;
  private readonly hours: readonly [Hour, Hour];
  private t = 0;
  private gone = 0;
  private x: number;
  private y: number;
  private readonly began: { readonly x: number; readonly y: number };
  private ride: Ride | undefined;
  private rode: number = -9;
  private doing = 0;
  private due = 1;
  /** What of the way never moves, piece by piece: painted when it is come to, and gone when it is past. */
  private readonly pieces = new Map<string, Field>();
  /** What the two look like where they border on something: at their top and at their foot. */
  private readonly rims = new Map<Show, readonly [Paint, Paint]>();
  private readonly shows: { readonly from: Show; readonly to: Show };
  private readonly ids: { readonly from: SaverId; readonly to: SaverId };

  constructor(
    private readonly size: Size,
    glove: Glove,
    private readonly seed: number,
    from: Place,
    to: Place,
    private readonly quick = false,
  ) {
    const { way, past } = wayTo(from.id, to.id);
    this.way = way;
    this.shows = { from: from.show, to: to.show };
    this.ids = { from: from.id, to: to.id };
    this.speed = quick ? SPEED.quick : SPEED.easy;
    this.start = quick ? START.quick : START.easy;
    const across = way === "along" ? size.width : size.height;
    let at = 0;
    const order: Part["stuff"][] = ["from", ...past, "to"];
    this.parts = (way === "up" ? order.reverse() : order).map((stuff) => {
      const long = stuff === "from" || stuff === "to" ? across : LONG[stuff];
      return { stuff, from: at, to: (at += long) };
    });
    this.far = at - across;
    this.hours = [hourAt(from.show.day), hourAt(to.show.day)];
    this.under = new Field(size.width, size.height);
    this.began = from.show.glove;
    this.x = this.began.x;
    this.y = this.began.y;
    this.actor = new Actor(glove, [], { x: this.x, seed: seed + 11 });
    this.actor.act("hello");
    to.show.seat?.(0);
    for (const show of [from.show, to.show]) this.lookAt(show);
  }

  /** How much of the way is behind it. */
  get share(): number {
    return this.gone / this.far;
  }
  /** Seconds since it left. */
  get age(): number {
    return this.t;
  }
  get over(): boolean {
    return this.gone >= this.far;
  }
  get glove(): { readonly x: number; readonly y: number } {
    return { x: this.x, y: this.y };
  }
  poke(): void {
    if (this.ride && this.ride !== "ladder" && this.ride !== "plane") this.actor.act("five");
  }

  /** Where the top, or the left, of the screen is on the whole way. */
  private get camera(): number {
    return this.way === "up" ? this.far - this.gone : this.gone;
  }

  private lookAt(show: Show): void {
    show.paint(this.under, true);
    const { width, cells } = this.under;
    const mean = (row: number): Paint => {
      const sum = [0, 0, 0];
      for (let x = 0; x < width; x += 3) for (const part of [0, 1, 2]) sum[part]! += (cells[row * width + x]! >>> (part * 8)) & 255;
      const [r, g, b] = sum.map((all) => Math.round(all / Math.ceil(width / 3)));
      return ((255 << 24) | (b! << 16) | (g! << 8) | r!) >>> 0;
    };
    this.rims.set(show, [mean(0), mean(this.size.height - 1)]);
  }

  /** What is where the glove is. */
  private get here(): Stuff {
    const at = this.camera + (this.way === "along" ? this.x : this.y - 12);
    const parts = this.parts.filter((part): part is Part & { stuff: Stuff } => part.stuff !== "from" && part.stuff !== "to");
    return (parts.find(({ to }) => at < to) ?? parts[parts.length - 1]!).stuff;
  }

  go(moment: Moment): void {
    const { dt, say } = moment;
    this.t += dt;
    const { way, start, speed, far, size } = this;
    // Off slowly, on at one pace, and slowly up to where it is going.
    const slow = (part: number) => Math.max(0.05, ease(part, -0.1, 1));
    const left = far - this.gone;
    const pace = Math.min(slow(this.t / start), slow(left / (speed * start * 0.55)));
    this.gone = Math.min(far, this.gone + pace * speed * dt);
    // Out of the seat it sat in, and at the end into the other.
    this.shows.from.seat?.(1 - ease(this.t / (start * 0.6)));
    this.shows.to.seat?.(ease(1 - (far - this.gone) / (speed * start * 0.5)));

    const here = this.here;
    const next = this.t > (this.quick ? 0.2 : 0.7) ? rideFor(here, way, this.seed, this.ride) : undefined;
    if (next !== this.ride) {
      this.ride = next;
      this.rode = this.t;
      this.doing = 0;
      this.next();
      say(here === "sea" ? "splash" : "leap", { loud: 0.6 });
    }
    this.actor.go(moment, { loud: 0.6 });
    if (this.ride && (this.actor.mood === "idle" || BUSY[this.ride].length === 1) && this.t > this.due) this.next();

    // To the middle, and at the end to where it will stand.
    const { from, to } = this.shows;
    const off = ease(this.t / (start * 1.1));
    const on = ease(1 - left / (speed * start * 0.8));
    const straight = here === "earth" || here === "house";
    const drift = straight ? 0 : Math.sin(this.t * 0.43 + this.seed) * Math.min(70, size.width * 0.13);
    const middle = { x: way === "along" ? size.width * 0.42 : size.width / 2 + drift, y: way === "along" ? this.road : size.height * (way === "down" ? 0.52 : 0.62) + (straight ? 0 : Math.sin(this.t * 0.9) * 5) };
    this.x += (middle.x - this.x) * Math.min(1, dt * 1.6);
    const goal = to.glove;
    if (this.t < start * 1.1) this.x = lerp(from.glove.x, this.x, off);
    if (on > 0) this.x = lerp(this.x, goal.x, on * on);
    const shift = way === "along" ? 0 : way === "down" ? left : -left;
    this.y = lerp(lerp(this.began.y, middle.y, off), goal.y + shift * (1 - on), on);

    if (this.t > this.due + 0.6) return;
    // Something is to be heard of what goes by.
    if (Math.floor(this.t / 1.9) !== Math.floor((this.t - dt) / 1.9)) {
      const what: Readonly<Record<Stuff, ReadonlyArray<Noise>>> = { stars: ["chime", "comet", "chime"], sky: ["bird", "chime", "gull"], clouds: ["bird", "chime", "gull"], sea: ["bubble", "bubble", "whale"], earth: ["drop", "marble", "tap"], house: ["bell", "cat", "tap"], tunnel: ["joint", "drop", "joint"] };
      const count = Math.floor(this.t / 1.9);
      say(what[here][Math.floor(hash(count, this.seed) * 3)]!, { loud: 0.45, side: hash(count, 4) - 0.5, step: Math.floor(hash(count, 5) * 5) });
    }
  }

  /** The next of what it does in what it is in. */
  private next(): void {
    if (!this.ride) return;
    const [mood, seconds] = BUSY[this.ride][this.doing++ % BUSY[this.ride].length]!;
    this.actor.act(mood, seconds);
    this.due = this.t + Math.max(seconds, 1.4);
  }

  private get road(): number {
    return Math.round(this.size.height * 0.68);
  }

  paint(field: Field, away: boolean): void {
    const { way, size, shows, t, seed } = this;
    const camera = Math.round(this.camera);
    const along = way === "along";
    const across = along ? size.width : size.height;
    const hour = betweenHours(this.hours[0], this.hours[1], this.share);
    const seen = this.parts.filter(({ from, to }) => from < camera + across && to > camera);
    const stretch = ({ from, to }: Part, index: number): Stretch => {
      const [before, after] = [this.parts[index - 1], this.parts[index + 1]];
      const rim = (part: Part | undefined, end: 0 | 1): Paint | undefined => {
        if (!part) return undefined;
        if (part.stuff === "from" || part.stuff === "to") return this.rims.get(shows[part.stuff])![end];
        const [one, two] = [airOf(this.parts[index]!.stuff as Stuff, hour)[end ? 0 : 1], airOf(part.stuff, hour)[end]];
        // Two that meet halfway.
        return ["stars", "sky", "clouds"].includes(part.stuff) ? mix(one, two, 0.5) : undefined;
      };
      return { from: from - camera, to: to - camera, before: rim(before, 1), after: rim(after, 0), t, seed: seed + index * 7, hour, sand: before?.stuff === "sea" || (before?.stuff === "from" && this.ids.from === "deep") || (before?.stuff === "to" && this.ids.to === "deep") };
    };
    const live: (() => void)[] = [];
    for (const part of seen) {
      if (part.stuff === "from" || part.stuff === "to") {
        shows[part.stuff].paint(this.under, true);
        const at = part.from - camera;
        field.lay(this.under, along ? at : 0, along ? 0 : at);
        if (!along) this.fade(field, part, at);
        continue;
      }
      const index = this.parts.indexOf(part);
      const view = stretch(part, index);
      if (part.stuff === "tunnel") {
        tunnel(field, view, this.road);
        this.still(field, index, view, (piece, moved) => rockOf(piece, moved, this.road));
      } else {
        const painter = PAINTERS[part.stuff];
        if (painter.still) this.still(field, index, view, painter.still);
        live.push(() => painter.live(field, view));
      }
    }
    // What is in the one may hang over into the next.
    for (const draw of live) draw();
    // Over where two of them meet.
    for (const part of this.parts.slice(1)) {
      const at = part.from - camera;
      if (at < -80 || at > across + 80) continue;
      const above = this.parts[this.parts.indexOf(part) - 1]!;
      const scene = part.stuff === "from" || part.stuff === "to";
      if (along) mouth(field, at, seed + part.from, scene ? -1 : 1);
      else if ((part.stuff === "clouds" && above.stuff !== "sky") || (above.stuff === "clouds" && scene)) seam(field, at, stretch(part, this.parts.indexOf(part)));
      else if (above.stuff === "earth") rock(field, at, seed);
    }
    if (along) this.rails(field, camera);
    if (this.ride) ride(field, this.ride, this.actor, this.x, this.y, { t, seed, way, pace: 1, hour, away });
    else if (!away) this.actor.paint(field, this.y, { x: this.x });
    puff(field, this.x, this.y, (t - this.rode) / 0.6);
  }

  /** Lays the pieces of a stretch that are in sight, each painted once. */
  private still(field: Field, index: number, view: Stretch, draw: (piece: Field, view: Stretch) => void): void {
    const along = this.way === "along";
    const across = along ? field.width : field.height;
    const long = view.to - view.from;
    for (let piece = Math.max(0, Math.floor(-view.from / PIECE)); piece * PIECE < long && view.from + piece * PIECE < across; piece++) {
      const key = `${index} ${piece}`;
      let done = this.pieces.get(key);
      if (!done) {
        const size = Math.min(PIECE, long - piece * PIECE);
        done = picture(along ? size : field.width, along ? field.height : size, (into) => draw(into, { ...view, from: -piece * PIECE, to: long - piece * PIECE }));
        this.pieces.set(key, done);
        if (this.pieces.size > across / PIECE + 6) this.pieces.delete(this.pieces.keys().next().value!);
      }
      const at = view.from + piece * PIECE;
      if (along) field.stamp(done, at, 0);
      else field.lay(done, 0, at);
    }
  }

  /** Where a scene borders on nothing but air it goes over into it dot by dot. */
  private fade(field: Field, part: Part, at: number): void {
    const index = this.parts.indexOf(part);
    const { height, width } = field;
    for (const [next, end] of [[this.parts[index - 1], 0], [this.parts[index + 1], 1]] as const) {
      if (!next || !["stars", "sky", "clouds", "sea"].includes(next.stuff) || (end && next.stuff === "sea")) continue;
      const rim = this.rims.get(this.shows[part.stuff as "from" | "to"])![end];
      const edge = end ? at + height : at;
      for (let step = 0; step < FADE; step++) {
        const y = end ? edge - 1 - step : edge + step;
        if (y < 0 || y >= height) continue;
        for (let x = 0; x < width; x++) if (dither(x, y) > step / FADE) field.put(x, y, rim);
      }
    }
  }

  private rails(field: Field, camera: number): void {
    const { road } = this;
    const [first, last] = [this.parts[1]!.from - camera - 60, this.parts[1]!.to - camera + 60];
    for (let x = Math.max(0, Math.floor(first)); x < Math.min(field.width, last); x++) {
      if (wrap(x + camera, 9) < 5) field.rect(x, road + 4, 1, 2, paint("#5e3e2c"));
      field.put(x, road + 3, paint("#c9d3e2"));
    }
  }
}

/** Where the earth ends and somebody's ceiling begins. */
function rock(field: Field, y: number, seed: number): void {
  const [body, light, shade] = [paint("#3f3a5a"), paint("#6a6396"), paint("#2c2842")];
  for (let x = 0; x < field.width; x++) {
    const down = 5 + noise(x / 11, seed) * 13 + clamp(noise(x / 5, seed + 1) - 0.6) * 34;
    for (let row = -7; row < down; row++) if (row > -5 + noise(x / 7, seed + 2) * 5) field.put(x, y + row, row > down - 2 ? light : hash(x, row) > 0.85 ? shade : body);
  }
}

