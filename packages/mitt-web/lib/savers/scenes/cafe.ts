import { GLOVES, type Glove } from "../../mitt/gloves";
import { Actor } from "../actor";
import { clamp, ease, hash, lerp, mix, noise, paint, paints, wrap, type Field, type Paint } from "../field";
import { Hands, type GripId, type Hand } from "../hands";
import { hourAt } from "../light";
import type { Heard, Noise } from "../noises";
import { kindAt } from "../pieces";
import type { Moment, Scene, Show, Size } from "../scene";
import { Bar, block, COFFEE, emptyWare, FIGURES, fullOf, jug, kettle, rimOf, sieve, SPOTS, tool, ware, type Drink, type Tool, type Ware } from "./bar";
import { guestOf, person, tallOf, type Doing, type Guest, type Odd } from "./guests";
import { footAt, Parlour, PLACES, sideAt, sizeAt, TABLE } from "./parlour";
import { steam } from "./roofs";

// Behind the bar: one's own two hands make coffee for whoever comes in. Every
// step of it is there to be seen, from the beans to the heart in the milk, and
// what is heard is the café, not a tune. When nobody waits, the right hand
// takes its break up on the counter, as itself.

const DAY = 460;
/** Shut for the night at this part of the day, for so many seconds, and open again somewhere else. */
const SHUT = 0.93;
const NIGHT = [1.6, 5] as const;
/** Where those stand who wait their turn: how far to the side, and how far off. */
const QUEUE = [[430, 0], [512, 0.2], [574, 0.32], [628, 0.42]] as const;
const ODDS: ReadonlyArray<Odd> = ["robot", "cat", "alien", "knight", "astronaut", "ghost"];

type Spot = readonly [x: number, y: number];
type Want = "espresso" | "latte" | "iced" | "tea" | "matcha" | "cocoa" | "cake";
const WANTS: ReadonlyArray<Want> = ["latte", "iced", "espresso", "matcha", "latte", "cocoa", "tea", "cake", "latte"];
const GLAZES = paints("#fffaf0", "#fffaf0", "#cfe4e8", "#f4d8c4", "#d4e0c8", "#fffaf0");

const WHITE = paint("#ffffff");
const DARK = paint("#1c1420");
const [MILK, ESPRESSO, CREMA, LATTE, TEA, GREEN, COCOA] = paints("#fff6e8", "#4a2414", "#b8743a", "#c08048", "#c8702c", "#86b04e", "#6a3a24") as [Paint, Paint, Paint, Paint, Paint, Paint, Paint];

/** What the finished one looks like, for the thought of it. */
function idea(want: Want, seed: number): Drink {
  const glaze = GLAZES[0]!;
  if (want === "latte") return { ...emptyWare("cup", glaze), layers: [{ colour: LATTE, share: 1 }], figure: "heart", drawn: 1 };
  if (want === "espresso") return { ...emptyWare("small", glaze), layers: [{ colour: CREMA, share: 0.9 }] };
  if (want === "iced") return { ...emptyWare("glass", glaze), layers: [{ colour: MILK, share: 0.45 }, { colour: LATTE, share: 0.2 }, { colour: ESPRESSO, share: 0.3 }], ice: 3, straw: true };
  if (want === "tea") return { ...emptyWare("tea", glaze), layers: [{ colour: TEA, share: 0.85 }], bag: true };
  if (want === "matcha") return { ...emptyWare("bowl", glaze), layers: [{ colour: GREEN, share: 0.85 }], froth: 0.6 };
  if (want === "cocoa") return { ...emptyWare("mug", glaze), layers: [{ colour: COCOA, share: 0.95 }], cream: 1, dust: 1 };
  return { ...emptyWare("plate", glaze), cake: seed % 5 };
}

/** Something that is in a hand, or stands somewhere on the counter. */
interface Kept {
  at: "left" | "right" | Spot;
  /** How far it is still from where it is held, in cells: it doesn't jump into the hand. */
  slip: [number, number];
}
const kept = (at: Spot): Kept => ({ at, slip: [0, 0] });

type State = "in" | "queue" | "order" | "wait" | "take" | "leave" | "sit" | "out";
interface Visitor {
  readonly guest: Guest;
  /** One of the other gloves, up on the counter. */
  readonly actor?: Actor;
  readonly want: Want;
  readonly seed: number;
  x: number;
  d: number;
  /** Where it goes, one after the other. */
  way: Spot[];
  state: State;
  /** Seconds since it is at that. */
  since: number;
  steps: number;
  turn: -1 | 0 | 1;
  seat?: number;
  stays: number;
  doing: Doing;
  holds?: Paint;
}

/** A part of what the hands do. `run` is told how much of it is done, and how much was the last time. */
interface Step {
  readonly long: number;
  /** What one looks at meanwhile, and how far one leans over it. */
  readonly look?: number;
  readonly nod?: number;
  run(share: number, was: number): void;
}
interface Crumb {
  x: number;
  y: number;
  vx: number;
  vy: number;
  left: number;
  /** Falls no further than this. */
  readonly floor: number;
  readonly colour: Paint;
  readonly kind: "crumb" | "coin" | "cube" | "heart";
}

/** Where things are in a hand, from the middle of its palm; the right one, the left is its mirror. */
const HELD = { sieve: [0, -32], jug: [-22, 2], kettle: [-27, 6], cup: [-27, 12] } as const satisfies Readonly<Record<string, Spot>>;
const TOOLS: Readonly<Record<Tool, Spot>> = { tamper: [-10, 6], scoop: [-22, -16], whisk: [-13, 20], siphon: [-20, 32], shaker: [-12, 16], cloth: [-3, -8], spoon: [-12, 26], tongs: [-16, 26], glass: [-26, 14], bottle: [0, 0] };
const BY_FIST: ReadonlySet<Tool> = new Set<Tool>(["tamper", "scoop", "siphon", "shaker"]);

class Barista implements Show {
  private readonly edge: number;
  private readonly cams: readonly [low: number, high: number, home: number];
  private readonly hands: Hands;
  private readonly me: Actor;
  private parlour: Parlour;
  private bar: Bar;
  private index: number;

  private t = 0;
  private at: number;
  private cam: number;
  private look: number;
  private nod = 0;
  private bow = 0;
  private inside = 1;
  /** Called away, and how far the hands are gone. */
  private called = false;
  private gone = 0;
  private gust = 0;
  private ajar = 0;
  private dark = 0;

  private visitors: Visitor[] = [];
  private came = 0;
  private due = 6;
  private expected = 0;
  private steps: number | undefined;
  private edits = 0;
  private coins = 3;
  private served = 0;

  private job: Step[] = [];
  private step: { of: Step; share: number } | undefined;
  private rest = 1.5;
  private idled = 0;
  /** Its break: since when, or not on one. */
  private pause: { since: number; until: number; off?: number } | undefined;
  private wave = 0;

  private readonly sieve: Kept & { grounds: number; turn: number; mounted: boolean } = { ...kept(SPOTS.mat), grounds: 0, turn: 0, mounted: false };
  private readonly jug: Kept & { milk: Paint; full: number; tilt: number } = { ...kept(SPOTS.jug), milk: MILK, full: 0, tilt: 0 };
  private readonly kettle: Kept & { tilt: number } = { ...kept(SPOTS.kettle), tilt: 0 };
  private cup: (Kept & { drink: Drink; size: number; tip: number; air: number; large: number; tipped: number; saucer: boolean }) | undefined;
  private tools: { left?: Tool; right?: Tool } = {};
  private dome = 0;
  private flow: { from: "jug" | "kettle"; colour: Paint } | undefined;
  private brewing = 0;
  private hot = 0;
  private spray = 0;
  private crumbs: Crumb[] = [];
  private cat: { since: number; x: number; petted: boolean } | undefined;
  private catDue: number;

  private readonly aims: { left: Aimed; right: Aimed };
  private readonly said: [Noise, Heard][] = [];
  private nextSmall = 3;
  private nextLevel = 0;

  constructor(
    private readonly size: Size,
    private readonly who: Glove,
    private readonly seed: number,
    day?: number,
  ) {
    const { width, height } = size;
    this.edge = width > height ? Math.max(40, Math.min(Math.round(height * 0.6), height - 102)) : Math.round(height * 0.56);
    const [low, high] = [width / 2 - 25, 770 - width / 2];
    const home = low < high ? clamp(430 - Math.max(0, width - 195) * 0.175, low, high) : (low + high) / 2;
    this.cams = [Math.min(low, home), Math.max(high, home), home];
    this.cam = this.look = home;
    this.at = day ?? 0.1 + hash(seed, 1) * 0.3;
    this.index = this.town;
    [this.parlour, this.bar] = this.open();
    this.hands = new Hands(who, width, height, 15);
    const low1 = Math.min(84, height - this.edge - 16);
    this.aims = { left: { x: home - 62, y: low1, grip: "easy" }, right: { x: home + 62, y: low1, grip: "easy" } };
    this.catDue = 120 + hash(seed, 8) * 200;
    const on = (x: number) => clamp(x, home - width * 0.42, home + width * 0.42);
    this.me = new Actor(
      who,
      [
        { mood: "watch", for: 5, at: on(400), odds: 2 },
        { mood: "wiggle", for: 4, at: on(410), odds: 1.4 },
        { mood: "yoyo", for: 6, at: on(380), odds: 1.2 },
        { mood: "habit", for: 4, at: on(420), odds: 1.4 },
        { mood: "stretch", for: 3, odds: 1 },
        { mood: "read", for: 6, at: on(446), odds: 1.2 },
        { mood: "perch", for: 5, at: on(390), odds: 0.7 },
        { mood: "nap", for: 9, at: on(404), odds: 0.8, when: () => hourAt(this.at).night > 0.5 },
      ],
      { x: on(400), seed: seed + 3 },
    );
    this.me.act("hello");
    this.pause = { since: 0, until: 7 };
    // Some were here before one came.
    const seats = this.seats;
    for (let seat = 0; seat < seats.length; seat++) if (hash(seat, seed + 40) < 0.62) this.settle(seat);
  }

  // ── Where it is ─────────────────────────────────────────────────────────

  private get town(): number {
    return Math.floor(this.at + 1 - SHUT);
  }
  private open(): [Parlour, Bar] {
    const { size, edge, cams, seed } = this;
    const parlour = new Parlour(size, edge, cams, kindAt(this.town, PLACES.length, seed), seed + this.town);
    return [parlour, new Bar(size.height, edge, parlour.place, seed + this.town)];
  }
  get day(): number {
    return this.at;
  }
  /** Seconds until it shuts, or, below zero, since it opened. */
  private get left(): number {
    const part = wrap(this.at + 1 - SHUT, 1);
    return part > 0.5 ? (1 - part) * DAY : -part * DAY;
  }

  get glove(): { readonly x: number; readonly y: number } {
    if (this.pause) return { x: this.sx(this.me.x), y: this.meAt + this.drop };
    const { x, y } = this.hands.right;
    return { x: clamp(x, 0, this.size.width), y: y + 22 + this.drop };
  }
  private get meAt(): number {
    return this.sy(Math.min(58, this.size.height - this.edge - 40)) + this.leap;
  }
  /** On its way up from the counter, or down to be a hand again. */
  private get leap(): number {
    if (!this.pause) return 0;
    const off = this.pause.off === undefined ? 0 : (this.t - this.pause.off) / 0.55;
    const on = this.pause.since === 0 ? 1 : (this.t - this.pause.since) / 0.55;
    const arc = (share: number) => -Math.sin(share * Math.PI) * 26;
    if (off > 0) return lerp(0, 190, clamp(off) ** 2) + arc(clamp(off)) * 0.8;
    return on < 1 ? lerp(190, 0, clamp(on)) + arc(clamp(on)) : 0;
  }
  poke(): void {
    if (this.pause) return this.me.act("five");
    this.wave = 1.5;
    this.said.push(["hello", {}]);
  }
  seat(share: number): void {
    this.inside = share;
  }
  /** The counter goes down under one, as one gets up from it. */
  private get drop(): number {
    return (1 - this.inside) * this.size.height * 0.9;
  }
  private sx(x: number): number {
    return this.size.width / 2 + x - this.cam;
  }
  private sy(y: number): number {
    return this.edge + y - this.bow * 20;
  }

  // ── Who comes in ────────────────────────────────────────────────────────

  /** Where one can sit: at both sides of each table. */
  private get seats(): { x: number; side: -1 | 1; table: number }[] {
    const { width } = this.size;
    const home = this.cams[2];
    const door = width / 2 + (this.parlour.door.x - home) * sideAt(1);
    const seats: { x: number; side: -1 | 1; table: number }[] = [];
    let table = 0;
    for (let at = door - 58; at > -120; at -= 98, table++) for (const side of [-1, 1] as const) seats.push({ x: home + (at - width / 2) / sideAt(TABLE) + side * 27, side, table });
    return seats;
  }
  private busyWith(seed: number): Doing {
    return (["cup", "talk", "read", "type", "phone", "cup", "talk", "knit"] as const)[Math.floor(hash(seed, 61) * 8)]!;
  }
  private settle(seat: number): void {
    const { x } = this.seats[seat]!;
    const seed = this.seed * 977 + 500 + seat + this.town * 40;
    this.visitors.push({ guest: guestOf(seed), want: "latte", seed, x, d: TABLE, way: [], state: "sit", since: hash(seed, 4) * 30, steps: 0, turn: 0, seat, stays: 40 + hash(seed, 5) * 130, doing: this.busyWith(seed) });
  }
  private enter(): void {
    const number = this.came++;
    const seed = this.seed * 131 + number * 7 + 90_000;
    const luck = hash(number, this.seed + 14);
    const want = WANTS[kindAt(number, WANTS.length, this.seed + 2)]!;
    const queue = { want, seed, state: "in" as const, since: 0, steps: 0, turn: 0 as const, stays: 60 + hash(seed, 5) * 140, doing: this.busyWith(seed) };
    if (number > 2 && luck > 0.91) {
      // One of the others from the drawer has a day off.
      const others = GLOVES.filter(({ id }) => id !== this.who.id);
      const glove = others[Math.floor(hash(number, 15) * others.length)]!;
      const from = this.cams[2] + this.size.width / 2 + 60;
      return void this.visitors.push({ ...queue, guest: guestOf(seed), actor: new Actor(glove, [], { x: from, seed }), x: from, d: 0, way: [[QUEUE[0][0] + 24, 0]] });
    }
    const odd = number > 1 && luck < 0.12 ? ODDS[kindAt(number, ODDS.length, this.seed)]! : undefined;
    this.said.push(["door", { loud: 0.62, side: 0.6 }]);
    this.gust = 1;
    this.visitors.push({ ...queue, guest: guestOf(seed, odd === "ghost" && hourAt(this.at).night < 0.5 ? "robot" : odd), x: this.parlour.door.x, d: 1, way: [] });
  }

  /** Whose turn it is. */
  private get first(): Visitor | undefined {
    return this.visitors.find(({ state }) => state === "order" || state === "wait" || state === "take") ?? this.visitors.find(({ state }) => state === "queue" || state === "in");
  }

  private walk(visitor: Visitor, dt: number): boolean {
    const [to] = visitor.way;
    if (!to) return true;
    const side = sideAt(visitor.d);
    const [dx, dd] = [(to[0] - visitor.x) * side, (to[1] - visitor.d) * 170];
    const far = Math.hypot(dx, dd);
    const step = (visitor.actor ? 38 : 58) * (visitor.guest.child ? 1.15 : 1) * dt;
    visitor.turn = Math.abs(dx) > Math.abs(dd) * 0.7 ? (dx > 0 ? 1 : -1) : 0;
    if (far <= step) {
      [visitor.x, visitor.d] = to;
      visitor.way.shift();
      return !visitor.way.length;
    }
    visitor.x += ((dx / far) * step) / side;
    visitor.d += ((dd / far) * step) / 170;
    const before = Math.floor(visitor.steps);
    visitor.steps += (step / (sizeAt(visitor.d) * 2.1)) * (visitor.guest.child ? 1.4 : 1);
    if (!visitor.actor && visitor.guest.odd !== "ghost" && Math.floor(visitor.steps) !== before) this.said.push(["step", { loud: 0.5 * (1 - visitor.d * 0.6), side: this.sideOf(visitor) }]);
    return false;
  }
  private sideOf({ x, d }: { x: number; d: number }): number {
    return clamp(((x - this.cam) * sideAt(d)) / (this.size.width * 0.6), -1, 1);
  }

  private visit(dt: number): void {
    const { first } = this;
    const waiting = this.visitors.filter(({ state }) => state === "in" || state === "queue" || state === "order" || state === "wait" || state === "take");
    const door = this.parlour.door.x;
    let near = 0;
    for (const visitor of [...this.visitors]) {
      visitor.since += dt;
      const { state, guest, actor } = visitor;
      const turn = (next: State) => {
        visitor.state = next;
        visitor.since = 0;
      };
      if (!actor && Math.abs(visitor.x - door) < 70 && visitor.d > 0.86 && state !== "sit") near = 1;
      if (state === "in" || state === "queue") {
        const place = waiting.indexOf(visitor);
        const [x, d] = QUEUE[Math.min(place, QUEUE.length - 1)]!;
        if (!actor) visitor.way = [[x, d]];
        const there = this.walk(visitor, dt);
        if (there && place === 0 && visitor === first) {
          turn("order");
          this.said.push(["order", { high: guest.voice, long: 1.5, step: visitor.seed }]);
          actor?.act("hello");
        } else if (there) visitor.state = "queue";
      } else if (state === "order") {
        if (visitor.since > 1.9) turn("wait");
      } else if (state === "take") {
        if (visitor.since > (actor ? 3 : 1.7)) {
          visitor.holds = this.cup?.drink.glaze ?? WHITE;
          if (this.cup && typeof this.cup.at !== "string") this.cup = undefined;
          const taken = new Set(this.visitors.map(({ seat }) => seat));
          const free = this.seats.map((_, seat) => seat).filter((seat) => !taken.has(seat));
          const stays = !actor && this.left > 60 && free.length > 0 && hash(visitor.seed, 77) < 0.75;
          if (stays) {
            visitor.seat = free[Math.floor(hash(visitor.seed, 78) * free.length)]!;
            const seat = this.seats[visitor.seat]!;
            visitor.way = [[visitor.x + (seat.x > visitor.x ? 60 : -60), 0.34], [seat.x, 0.5], [seat.x, TABLE]];
          } else visitor.way = actor ? [[this.cams[2] + this.size.width / 2 + 70, 0]] : [[visitor.x + 70, 0.3], [door, 0.86], [door, 1]];
          turn("leave");
        }
      } else if (state === "leave" || state === "out") {
        if (!this.walk(visitor, dt)) continue;
        if (visitor.seat !== undefined && state === "leave") {
          turn("sit");
          visitor.turn = 0;
          this.said.push(["chair", { loud: 0.5, side: this.sideOf(visitor) }]);
        } else {
          if (!actor && hash(visitor.seed, 12) > 0.6) this.said.push(["door", { loud: 0.28, side: 0.6 }]);
          this.visitors.splice(this.visitors.indexOf(visitor), 1);
        }
      } else if (state === "sit" && (visitor.since > visitor.stays || (this.left > 0 && this.left < 34 - hash(visitor.seed, 9) * 20))) {
        delete visitor.seat;
        delete visitor.holds;
        visitor.way = [[visitor.x, 0.5], [door - 30, 0.6], [door, 0.9], [door, 1]];
        turn("out");
        this.said.push(["chair", { loud: 0.45, side: this.sideOf(visitor) }]);
      }
    }
    this.ajar += (near - this.ajar) * Math.min(1, dt * 5);

    // The next one: by itself now and then, and with every step of the work.
    this.due -= dt;
    const open = this.left < 0 || this.left > 48;
    const full = this.visitors.length >= this.seats.length + 3;
    if (open && !full && waiting.length < QUEUE.length && (this.due < 0 || (this.expected > 0 && this.due < 20 && waiting.length < 3))) {
      if (this.expected > 0) this.expected--;
      this.enter();
      this.due = waiting.length ? 26 + hash(this.came, 4) * 18 : 15 + hash(this.came, 4) * 14;
    }
  }

  // ── What the hands do ───────────────────────────────────────────────────

  private aim(side: "left" | "right", x: number, y: number, grip: GripId, turn = 0, haste = 1): void {
    this.aims[side] = { x, y, grip, turn, haste };
  }
  private palms(left = 0, right = 0): void {
    const y = Math.min(84, this.size.height - this.edge - 16);
    if (!left) this.aim("left", this.look - 66, y + Math.sin(this.t * 1.1) * 1.5, "easy");
    if (!right) this.aim("right", this.look + 66, y + Math.sin(this.t * 1.1 + 1) * 1.5, "easy");
  }
  private heldAt(at: Kept["at"], what: Spot): Spot {
    if (typeof at !== "string") return [this.sx(at[0]), this.sy(at[1])];
    const hand = this.hands[at];
    return [hand.x + what[0] * hand.side, hand.y + what[1]];
  }
  private placeOf(thing: Kept, what: Spot): Spot {
    const [x, y] = this.heldAt(thing.at, what);
    return [x + thing.slip[0], y + thing.slip[1]];
  }
  /** It goes over into a hand, or out of it. */
  private give(thing: Kept, to: Kept["at"], what: Spot): void {
    const [x, y] = this.placeOf(thing, what);
    thing.at = to;
    const [a, b] = this.heldAt(to, what);
    thing.slip = [x - a, y - b];
  }
  private hear(noise: Noise, x: number, how: Heard = {}): void {
    this.said.push([noise, { side: clamp((x - this.cam) / (this.size.width * 0.6), -0.8, 0.8), ...how }]);
  }

  private take(kind: Ware, glaze: Paint): Step {
    const from: Spot = kind === "glass" ? [SPOTS.glasses[0], SPOTS.glasses[1] - 4] : kind === "plate" ? [574, 40] : SPOTS.cups;
    const flair = (kind === "cup" || kind === "glass") && hash(this.served, this.seed + 21) > 0.72;
    return {
      long: flair ? 2.1 : 1.1,
      look: from[0],
      run: (share, was) => {
        this.palms(1);
        const cut = flair ? 0.42 : 0.62;
        if (share < cut) this.aim("left", from[0] - 26, from[1] - 6, "wide", 0.2, 1.3);
        if (was < cut && share >= cut) {
          this.cup = { at: "left", slip: [0, 0], drink: emptyWare(kind, glaze), size: 1, tip: 0, air: 0, large: 1, tipped: 0, saucer: false };
          this.hear("cup", from[0], { loud: 0.5 });
        }
        if (share >= cut) this.aim("left", from[0] + (flair ? 70 : 10), from[1] + (flair ? 88 : 30), "hold", 0.1);
        if (flair && this.cup) {
          // Up, over, and caught again: that is for nobody but oneself.
          const up = clamp((share - 0.55) / 0.4);
          this.cup.air = up;
          if (was < 0.95 && share >= 0.95) this.hear("cup", from[0] + 70, { loud: 0.7 });
          if (up > 0 && up < 1) this.aim("left", from[0] + 70, from[1] + 92, "wide", 0.1);
        }
      },
    };
  }
  private put([x, y]: Spot, long = 0.8, look = x): Step {
    return {
      long,
      look,
      run: (share, was) => {
        this.palms(1);
        const { cup } = this;
        if (cup) Object.assign(cup, { air: 0, large: 1, tipped: 0 });
        if (share < 0.8) this.aim("left", x - 27, y - 12, "hold", 0.1, 1.4);
        else this.aim("left", x - 46, y + 4, "wide");
        if (was < 0.8 && share >= 0.8 && cup) {
          this.give(cup, [x, y], HELD.cup);
          this.hear("cup", x, { loud: 0.8 });
        }
      },
    };
  }

  /** The sieve is still in the machine: out with it, and what was in it is knocked out. */
  private empty(): Step {
    const [gx] = SPOTS.group;
    const [mx, my] = SPOTS.mat;
    return {
      long: 2.7,
      look: gx + 70,
      run: (share, was) => {
        this.palms(0, 1);
        const { sieve } = this;
        if (share < 0.36) {
          if (sieve.at !== "right") sieve.turn = -0.75 * ease(share, 0.2, 0.34);
          this.aim("right", gx - Math.sin(sieve.turn) * 20, -14 + Math.cos(sieve.turn) * 12, "fist", -0.1, 1.5);
        }
        if (was < 0.2 && share >= 0.2) this.hear("lock", gx, { loud: 0.7 });
        if (was < 0.36 && share >= 0.36) {
          this.give(sieve, "right", HELD.sieve);
          Object.assign(sieve, { mounted: false, turn: 0, grounds: 0.55 });
        }
        const down = Math.max(ease(share, 0.66, 0.7) - ease(share, 0.74, 0.8), ease(share, 0.84, 0.88) - ease(share, 0.92, 1));
        if (share >= 0.36) this.aim("right", mx - 12, my + 16 + down * 14, "fist", 0, share < 0.62 ? 1.5 : 2.6);
        for (const hit of [0.71, 0.89]) if (was < hit && share >= hit) {
          this.hear("tamp", mx);
          sieve.grounds = 0;
          for (let bit = 0; bit < 14; bit++) this.crumbs.push({ x: mx - 24 + hash(bit, this.served) * 26, y: my - 12, vx: (hash(bit, 3) - 0.5) * 60, vy: -20 - hash(bit, 4) * 40, left: 0.5 + hash(bit, 5) * 0.7, floor: my - 2 + hash(bit, 6) * 8, colour: COFFEE.beans, kind: "crumb" });
        }
      },
    };
  }

  /** The coffee is ground into the sieve. */
  private dose(): Step {
    const [mx, my] = SPOTS.mat;
    const [x, y] = SPOTS.mill;
    return {
      long: 4,
      look: x + 10,
      run: (share, was) => {
        this.palms(1);
        const { sieve } = this;
        const has = sieve.at === "right";
        if (share < 0.14 && !has) this.aim("right", mx + 2, my + 32, "fist", 0, 1.6);
        if (was < 0.14 && share >= 0.14) {
          if (!has) this.give(sieve, "right", HELD.sieve);
          Object.assign(sieve, { grounds: 0, mounted: false, turn: 0 });
        }
        if (share >= 0.14 && share < 0.86) this.aim("right", x, y + 26 + (share > 0.3 && share < 0.76 ? Math.sin(this.t * 40) * 0.5 : 0), "fist", 0, 1.5);
        this.aim("left", x - 34, y - 34, "easy", 0.35);
        if (was < 0.3 && share >= 0.3) this.hear("grind", x, { long: 1.9 });
        if (share > 0.32 && share < 0.78) {
          sieve.grounds = clamp((share - 0.32) / 0.42);
          for (let count = 0; count < 2; count++) this.crumbs.push({ x: x + (hash(this.crumbs.length, Math.floor(this.t * 90)) - 0.5) * 6, y: -18, vx: 0, vy: 40, left: 0.3, floor: y - 8, colour: COFFEE.beans, kind: "crumb" });
        }
        if (share >= 0.86) this.aim("right", mx, my + 32, "fist", 0, 1.5);
        if (was < 0.97 && share >= 0.97) this.give(sieve, SPOTS.mat, HELD.sieve);
      },
    };
  }
  private tamp(): Step {
    const [x, y] = SPOTS.mat;
    return {
      long: 2,
      look: x + 14,
      nod: 0.35,
      run: (share, was) => {
        this.aim("left", x - 3, y + 30, "fist", 0.05, 1.5);
        if (share < 0.2) this.aim("right", TAMPER[0] + 9, TAMPER[1] - 4, "fist", -0.2, 1.7);
        if (was < 0.2 && share >= 0.2) this.tools.right = "tamper";
        const press = Math.max(ease(share, 0.34, 0.42) - ease(share, 0.48, 0.56), ease(share, 0.62, 0.7) - ease(share, 0.76, 0.82));
        if (share >= 0.2 && share < 0.86) this.aim("right", x + 11, y - 20 + press * 12, "fist", -0.25, 1.8);
        for (const down of [0.42, 0.7]) if (was < down && share >= down) {
          this.hear("tamp", x);
          this.sieve.grounds = 0.55;
        }
        if (share >= 0.86) this.aim("right", TAMPER[0] + 9, TAMPER[1] - 4, "fist", -0.2, 1.7);
        if (was < 0.96 && share >= 0.96) delete this.tools.right;
      },
    };
  }
  private lock(): Step {
    const [x] = SPOTS.group;
    return {
      long: 1.9,
      look: x + 40,
      run: (share, was) => {
        this.palms(0, 1);
        const { sieve } = this;
        if (share < 0.16) this.aim("right", SPOTS.mat[0], SPOTS.mat[1] + 32, "fist", 0, 1.7);
        if (was < 0.16 && share >= 0.16) this.give(sieve, "right", HELD.sieve);
        if (share >= 0.16 && share < 0.58) this.aim("right", x + 14, 4, "fist", 0, 1.3);
        if (was < 0.58 && share >= 0.58) {
          this.give(sieve, [x, -34], HELD.sieve);
          Object.assign(sieve, { mounted: true, turn: -0.75 });
        }
        if (share >= 0.58) {
          sieve.turn = -0.75 * (1 - ease(share, 0.62, 0.84));
          this.aim("right", x - Math.sin(sieve.turn) * 20, -34 + Math.cos(sieve.turn) * 20 + 4, "fist", -0.1, 2);
        }
        if (was < 0.84 && share >= 0.84) this.hear("lock", x);
      },
    };
  }
  /** Lets it run; goes on by itself while the hands do something else. */
  private press(): Step {
    const [x] = SPOTS.group;
    return {
      long: 0.9,
      look: x + 40,
      run: (share, was) => {
        this.palms(0, 1);
        this.aim("right", x + 7, share > 0.45 && share < 0.62 ? -38 : -34, "point", -0.05, 1.5);
        if (was < 0.6 && share >= 0.6) {
          this.brewing = 4.6;
          this.hear("tick", x);
          this.hear("pump", x, { long: 4.4 });
        }
      },
    };
  }
  /** Until it has run through. */
  private wait(): Step {
    return {
      long: 1.2,
      look: SPOTS.group[0] + 60,
      run: (share) => {
        this.palms();
        // It taps the counter while it waits.
        const tap = Math.floor(this.t * 7) % 7;
        if (this.brewing > 0) {
          this.aims.right = { ...this.aims.right, grip: tap % 2 ? "flat" : "easy" };
          if (this.step && share > 0.7) this.step.share = 0.4;
        }
      },
    };
  }
  private froth(): Step {
    const [x, y] = SPOTS.wand;
    const [jx, jy] = SPOTS.jug;
    return {
      long: 5.4,
      look: x - 20,
      run: (share, was) => {
        const { jug: pot } = this;
        if (share < 0.1) this.aim("right", jx + 22, jy - 2, "fist", -0.3, 1.7);
        if (was < 0.1 && share >= 0.1) {
          this.give(pot, "right", HELD.jug);
          Object.assign(pot, { milk: MILK, full: 0.6, tilt: 0 });
        }
        if (share >= 0.1 && share < 0.9) this.aim("right", x + 23 + Math.sin(this.t * 3) * (this.spray ? 1.5 : 0), y + 18 - (this.spray ? Math.sin(this.t * 1.3) * 2 : 0), "fist", -0.3);
        this.aim("left", x - 8, share > 0.2 && share < 0.86 ? -52 : -40, share > 0.24 && share < 0.86 ? "pinch" : "easy", 0.45);
        if (was < 0.26 && share >= 0.26) this.hear("froth", x, { long: 3.1 });
        this.spray = share > 0.26 && share < 0.84 ? 1 : 0;
        if (this.spray) pot.tilt = -0.12;
        if (share >= 0.9) this.aim("right", 440, 66, "fist", -0.3);
      },
    };
  }
  /** Knocked on the counter, for the bubbles, and swung round. */
  private knock(): Step {
    const [x, y] = SPOTS.work;
    return {
      long: 1.5,
      look: x,
      run: (share, was) => {
        this.palms(0, 1);
        const down = Math.max(ease(share, 0.2, 0.3) - ease(share, 0.36, 0.46), ease(share, 0.48, 0.58) - ease(share, 0.62, 0.7));
        const round = share > 0.7 ? 1 : 0;
        this.jug.tilt = round * Math.sin(this.t * 14) * 0.14;
        this.aim("right", x + 48 + round * Math.cos(this.t * 14) * 5, y - 18 + down * 14 + round * Math.sin(this.t * 14) * 3, "fist", -0.3, 2.4);
        for (const hit of [0.3, 0.58]) if (was < hit && share >= hit) this.hear("knock", x + 30);
      },
    };
  }
  /** The left takes what is there and holds it under one's eyes. */
  private lift(from: Spot, large: number, tipped: number): Step {
    const [x, y] = SPOTS.work;
    return {
      long: 1.4,
      look: x - 20,
      run: (share, was) => {
        this.palms(1, this.jug.at === "right" ? 1 : 0);
        const { cup } = this;
        if (share < 0.36) this.aim("left", from[0] - 27, from[1] - 12, "hold", 0.1, 1.5);
        if (was < 0.36 && share >= 0.36 && cup) this.give(cup, "left", HELD.cup);
        if (share >= 0.36) {
          this.aim("left", x - 34, y - 4, "hold", 0.15);
          if (cup) Object.assign(cup, { large, tipped });
        }
        if (this.jug.at === "right") this.aim("right", x + 56, y - 24, "fist", -0.3);
      },
    };
  }
  /** The milk goes in, and leaves something on it. */
  private pour(): Step {
    const [x, y] = SPOTS.work;
    return {
      long: 6.4,
      look: x,
      nod: 1,
      run: (share, was) => {
        const { cup, jug: pot } = this;
        if (!cup) return;
        const { drink } = cup;
        const drawing = ease(share, 0.36, 0.84);
        const runs = share > 0.1 && share < 0.88;
        Object.assign(cup, { large: 1.75, tipped: 0.62 + drawing * 0.38 });
        pot.tilt = -0.95 * ease(share, 0.03, 0.12) * (1 - ease(share, 0.86, 0.93));
        this.flow = runs ? { from: "jug", colour: MILK } : undefined;
        // First a ring, then to and fro, and through the middle at the end.
        const wide = share < 0.36 ? 7 : drink.figure === "fern" ? 9 * (1 - drawing * 0.6) : 4;
        const quick = share < 0.36 ? 5 : 13;
        this.aim("left", x - 36, y - 2 - drawing * 3, "hold", 0.15);
        this.aim("right", x + 40 + Math.sin(this.t * quick) * wide * 0.55, y - 52 + (share < 0.36 ? -6 : 3) + Math.cos(this.t * quick) * (share < 0.36 ? 3 : 0), "fist", -0.4, 2);
        if (was < 0.1 && share >= 0.1) this.hear("pour", x, { long: 4.7, loud: 0.7 });
        if (runs) {
          drink.layers.length = 1;
          drink.layers[0] = { colour: mix(CREMA, LATTE, ease(share, 0.1, 0.5)), share: lerp(0.45, 1, ease(share, 0.1, 0.8)) };
          drink.drawn = drawing;
          pot.full = 0.6 * (1 - share);
        }
      },
    };
  }
  /** The jug goes back to where it stands. */
  private away(): Step {
    const [x, y] = SPOTS.jug;
    return {
      long: 0.8,
      look: this.cams[2],
      run: (share, was) => {
        this.jug.tilt = 0;
        this.aim("right", x + 22, y - 2, "fist", -0.3, 1.6);
        if (was < 0.8 && share >= 0.8) this.give(this.jug, SPOTS.jug, HELD.jug);
      },
    };
  }
  /** To whoever asked for it. */
  private serve(): Step {
    const [x, y] = SPOTS.pass;
    return {
      long: 1.9,
      look: this.cams[2],
      run: (share, was) => {
        this.palms(1);
        const { cup, first } = this;
        if (cup) Object.assign(cup, { large: 1, tipped: 0 });
        if (share < 0.2 && cup && cup.at !== "left") this.aim("left", (cup.at[0] as number) - 27, (cup.at[1] as number) - 12, "hold", 0.1, 1.8);
        if (was < 0.2 && share >= 0.2 && cup && cup.at !== "left") this.give(cup, "left", HELD.cup);
        if (share >= 0.2 && share < 0.62) this.aim("left", x - 27, y - 11, "hold", 0.1, 1.5);
        if (was < 0.62 && share >= 0.62 && cup) {
          this.give(cup, SPOTS.pass, HELD.cup);
          cup.saucer = true;
          this.hear("cup", x);
          if (first && first.state === "wait") {
            first.state = "take";
            first.since = 0;
            first.actor?.act("done");
            this.said.push(["thanks", { high: first.guest.voice, step: first.seed + 3, long: 0.6 }]);
            for (let heart = 0; heart < 3; heart++) this.crumbs.push({ x: x - 14 + heart * 14, y: -96 - hash(heart, this.served) * 12, vx: (heart - 1) * 5, vy: -13, left: 1.7 - heart * 0.2, floor: 999, colour: paint("#f0506a"), kind: "heart" });
          }
          this.served++;
          this.pay();
        }
        if (share >= 0.62) this.aim("left", x - 60, y + 44, share > 0.7 ? "good" : "wide", share > 0.7 ? 1.2 : 0);
      },
    };
  }
  private pay(): void {
    this.coins++;
    this.crumbs.push({ x: SPOTS.jar[0], y: -52, vx: 0, vy: 10, left: 0.55, floor: SPOTS.jar[1] - 6, colour: paint("#ffd34d"), kind: "coin" });
    this.hear("coin", SPOTS.jar[0]);
  }

  private ice(): Step {
    const [x, y] = SPOTS.ice;
    const [gx, gy] = SPOTS.work;
    return {
      long: 2.5,
      look: gx + 24,
      run: (share, was) => {
        this.palms(0, 1);
        if (was <= 0) this.tools.right = "scoop";
        const over = ease(share, 0.36, 0.56) - ease(share, 0.86, 1);
        this.aim("right", lerp(x + 20, gx + 22, over), lerp(y - 4 + (share > 0.14 && share < 0.3 ? 8 : 0), gy - 34, over), "fist", -0.3 - over * 0.3, 1.8);
        if (was < 0.2 && share >= 0.2) this.hear("ice", x, { loud: 0.8 });
        for (let cube = 0; cube < 4; cube++) {
          const at = 0.6 + cube * 0.055;
          if (was < at && share >= at) this.crumbs.push({ x: gx - 2 + (cube % 2) * 4, y: gy - 50, vx: 0, vy: 30, left: 0.32, floor: gy - 8 - cube * 4, colour: WHITE, kind: "cube" });
          if (was < at + 0.1 && share >= at + 0.1 && this.cup) {
            this.cup.drink.ice = cube + 1;
            if (cube % 2 === 0) this.hear("clink", gx, { loud: 0.6 });
          }
        }
        if (was < 1 && share >= 1) delete this.tools.right;
      },
    };
  }
  /** Out of the jug into what stands there. */
  private fill(colour: Paint, much: number): Step {
    const [x, y] = SPOTS.work;
    const [jx, jy] = SPOTS.jug;
    return {
      long: 3.2,
      look: x - 20,
      nod: 0.4,
      run: (share, was) => {
        this.palms(0, 1);
        const { jug: pot, cup } = this;
        if (share < 0.16) this.aim("right", jx + 22, jy - 2, "fist", -0.3, 1.8);
        if (was < 0.16 && share >= 0.16) {
          this.give(pot, "right", HELD.jug);
          Object.assign(pot, { milk: colour, full: 0.7 });
        }
        const runs = share > 0.4 && share < 0.82;
        pot.tilt = -0.95 * (ease(share, 0.32, 0.42) - ease(share, 0.8, 0.88));
        const top = cup ? rimOf(cup.drink.ware) : 15;
        if (share >= 0.16 && share < 0.88) this.aim("right", x + 44, y - top - 22, "fist", -0.4, 1.7);
        this.flow = runs ? { from: "jug", colour } : undefined;
        if (was < 0.4 && share >= 0.4) this.hear("pour", x, { long: 1.3 });
        if (runs && cup) cup.drink.layers[0] = { colour, share: much * clamp((share - 0.4) / 0.4) };
        if (share >= 0.88) this.aim("right", jx + 22, jy - 2, "fist", -0.3, 1.8);
        if (was < 1 && share >= 1) this.give(pot, SPOTS.jug, HELD.jug);
      },
    };
  }
  private boil(colour: Paint, much: number): Step {
    const [x, y] = SPOTS.work;
    const [kx, ky] = SPOTS.kettle;
    return {
      long: 4,
      look: x + 30,
      nod: 0.3,
      run: (share, was) => {
        this.palms(0, 1);
        const { cup, kettle: pot } = this;
        if (share < 0.16 || share > 0.86) this.aim("right", kx + 27, ky - 6, "fist", -0.2, 1.7);
        if (was < 0.16 && share >= 0.16) this.give(pot, "right", HELD.kettle);
        const runs = share > 0.42 && share < 0.78;
        pot.tilt = -0.5 * (ease(share, 0.34, 0.44) - ease(share, 0.76, 0.84));
        if (share >= 0.16 && share <= 0.86) this.aim("right", x + 68, y - 34, "fist", -0.3, 1.5);
        this.flow = runs ? { from: "kettle", colour: mix(paint("#d8f0fc"), WHITE, 0.3) } : undefined;
        if (was < 0.42 && share >= 0.42) this.hear("pour", x, { long: 1.4 });
        if (runs && cup) {
          cup.drink.layers[0] = { colour, share: much * clamp((share - 0.42) / 0.34) };
          this.hot = 3;
        }
        if (was < 1 && share >= 1) {
          this.give(pot, SPOTS.kettle, HELD.kettle);
          this.hear("knock", kx, { loud: 0.4 });
        }
      },
    };
  }
  private dunk(): Step {
    const [x, y] = SPOTS.work;
    return {
      long: 2.6,
      look: x + 10,
      nod: 0.3,
      run: (share, was) => {
        this.palms(0, 1);
        const { cup } = this;
        this.aim("right", x + 22, y - 26 + Math.sin(share * 22) * 5 * (share < 0.8 ? 1 : 0), "pinch", -0.4, 1.8);
        if (!cup) return;
        cup.drink.bag = share > 0.12;
        const [layer] = cup.drink.layers;
        if (layer) layer.colour = mix(paint("#e8d0a0"), TEA, ease(share, 0.15, 0.8));
        if (was < 0.9 && share >= 0.9) {
          cup.drink.lemon = true;
          this.hear("clink", x, { loud: 0.4 });
        }
      },
    };
  }
  private powder(): Step {
    const [x, y] = SPOTS.work;
    const [tx, ty] = SPOTS.tin;
    return {
      long: 1.9,
      look: x + 24,
      run: (share, was) => {
        this.palms(0, 1);
        if (was <= 0) this.tools.right = "spoon";
        const over = ease(share, 0.36, 0.6);
        this.aim("right", lerp(tx + 14, x + 14, over), lerp(ty - 40, y - 46, over), "pinch", -0.2 - over * 0.2, 1.8);
        if (was < 0.25 && share >= 0.25) this.hear("clink", tx, { loud: 0.5 });
        if (share > 0.62 && share < 0.86) this.crumbs.push({ x: x + (hash(this.crumbs.length, 7) - 0.5) * 8, y: y - 24, vx: 0, vy: 20, left: 0.35, floor: y - 8, colour: GREEN, kind: "crumb" });
        if (was < 0.8 && share >= 0.8) this.cup?.drink.layers.splice(0, 9, { colour: GREEN, share: 0.12 });
        if (was < 1 && share >= 1) delete this.tools.right;
      },
    };
  }
  private whisk(): Step {
    const [x, y] = SPOTS.work;
    return {
      long: 3.6,
      look: x,
      nod: 0.8,
      run: (share, was) => {
        const { cup } = this;
        if (was <= 0) this.tools.right = "whisk";
        this.aim("left", x - 34, y - 4, "hold", 0.15);
        const works = share > 0.16 && share < 0.88;
        this.aim("right", x + 13 + (works ? Math.sin(this.t * 34) * 12 : 0), y - 32 + (works ? Math.cos(this.t * 17) * 3 : -10), "pinch", -0.25, 3);
        if (was < 0.16 && share >= 0.16) this.hear("whisk", x, { long: 2.5 });
        if (cup && works) {
          Object.assign(cup, { large: 1.5, tipped: 0.6 });
          cup.drink.froth = clamp((share - 0.16) / 0.6);
          cup.drink.layers[0] = { colour: mix(paint("#5e8a3a"), paint("#94c05a"), ease(share, 0.2, 0.8)), share: 0.85 };
        }
        if (was < 1 && share >= 1) delete this.tools.right;
      },
    };
  }
  private whip(): Step {
    const [x, y] = SPOTS.work;
    const [sx, sy] = SPOTS.siphon;
    return {
      long: 2.8,
      look: x + 30,
      run: (share, was) => {
        this.palms(0, 1);
        const top = 19;
        const { cup } = this;
        const cream = cup?.drink.cream ?? 0;
        if (share < 0.18 || share > 0.84) this.aim("right", sx + 20, sy - 32, "fist", -0.2, 1.8);
        else this.aim("right", x + 20 + Math.cos(this.t * 9) * (share > 0.36 ? 6 * (1 - cream) : 0), y - top - 38 - cream * 18 + Math.sin(this.t * 9) * 2, "fist", -0.2, 1.9);
        if (was < 0.18 && share >= 0.18) this.tools.right = "siphon";
        if (was < 0.36 && share >= 0.36) this.hear("cream", x, { long: 1.1 });
        if (cup && share > 0.36 && share < 0.78) cup.drink.cream = clamp((share - 0.36) / 0.4);
        if (was < 1 && share >= 1) delete this.tools.right;
      },
    };
  }
  private dust(): Step {
    const [x, y] = SPOTS.work;
    const [sx, sy] = SPOTS.shaker;
    return {
      long: 2.2,
      look: x + 30,
      run: (share, was) => {
        this.palms(0, 1);
        const { cup } = this;
        if (share < 0.22 || share > 0.84) this.aim("right", sx + 10, sy - 14, "fist", -0.2, 1.9);
        else this.aim("right", x + 14 + Math.sin(this.t * 26) * 4, y - 76 + Math.cos(this.t * 26) * 2, "fist", -0.4, 2.2);
        if (was < 0.22 && share >= 0.22) this.tools.right = "shaker";
        for (const shake of [0.42, 0.54, 0.66]) if (was < shake && share >= shake) this.hear("shake", x);
        if (cup && share > 0.4 && share < 0.8) {
          cup.drink.dust = clamp((share - 0.4) / 0.36);
          this.crumbs.push({ x: x + (hash(this.crumbs.length, Math.floor(this.t * 60)) - 0.5) * 18, y: y - 58, vx: 0, vy: 14, left: 0.5, floor: y - 26, colour: COFFEE.beans, kind: "crumb" });
        }
        if (was < 1 && share >= 1) delete this.tools.right;
      },
    };
  }
  private straw(): Step {
    const [x, y] = SPOTS.work;
    return {
      long: 1.3,
      look: x,
      run: (share, was) => {
        this.palms(0, 1);
        this.aim("right", x + 16, y - 60 + ease(share, 0.3, 0.6) * 14, "pinch", -0.4, 1.8);
        if (was < 0.56 && share >= 0.56 && this.cup) {
          this.cup.drink.straw = true;
          this.hear("clink", x, { loud: 0.6 });
        }
      },
    };
  }
  /** The bell goes up, a piece comes out, and the bell goes down. */
  private slice(kind: number): Step {
    const [x, y] = SPOTS.dome;
    return {
      long: 3.8,
      look: x - 60,
      run: (share, was) => {
        this.dome = ease(share, 0.1, 0.24) - ease(share, 0.84, 0.96);
        this.aim("left", x - 14, y - 58 - this.dome * 26, "pinch", 0.35, 1.6);
        const over = ease(share, 0.5, 0.68);
        if (was < 0.2 && share >= 0.2) this.tools.right = "tongs";
        if (share > 0.2 && share < 0.84) this.aim("right", lerp(x + 16, 590, over), lerp(y - 46, 6, over) - Math.sin(over * Math.PI) * 14, "pinch", -0.2, 1.7);
        else this.palms(1);
        this.carries = share > 0.46 && share < 0.72 ? kind : undefined;
        if (was < 0.72 && share >= 0.72 && this.cup) {
          this.cup.drink.cake = kind;
          this.hear("cup", 574, { loud: 0.5 });
        }
        if (was < 0.84 && share >= 0.84) delete this.tools.right;
        if (was < 0.96 && share >= 0.96) this.hear("clink", x, { loud: 0.8 });
      },
    };
  }
  private carries: number | undefined;

  // What it does when nobody waits.
  private wipe(): Step {
    const y = Math.min(76, this.size.height - this.edge - 24);
    return {
      long: 4.2,
      look: this.cams[2] + 16,
      nod: 0.2,
      run: (share, was) => {
        this.palms(0, 1);
        if (was <= 0) this.tools.right = "cloth";
        const way = Math.sin(share * Math.PI);
        this.aim("right", this.cams[2] + 96 - share * 110 + Math.cos(this.t * 6.5) * 22 * way, y + Math.sin(this.t * 6.5) * 9 * way, "flat", -0.2, 2);
        for (const hit of [0.12, 0.36, 0.6, 0.82]) if (was < hit && share >= hit) this.hear("wipe", this.cams[2], { loud: 0.7 });
        if (was < 1 && share >= 1) delete this.tools.right;
      },
    };
  }
  private polish(): Step {
    return {
      long: 4.6,
      look: this.cams[2],
      run: (share, was) => {
        if (was <= 0) Object.assign(this.tools, { left: "glass", right: "cloth" });
        const up = ease(share, 0, 0.16);
        // Against the light: is it clean?
        const shown = ease(share, 0.72, 0.82);
        this.aim("left", this.cams[2] - 30, lerp(80, 40, up) - shown * 52, "hold", 0.2, 1.5);
        this.aim("right", this.cams[2] + 34 + shown * 40 + Math.sin(this.t * 13) * 3 * (1 - shown), 34 + shown * 40 + Math.cos(this.t * 13) * 5 * (1 - shown), "fist", -0.7, 2);
        if (was < 0.74 && share >= 0.74) this.said.push(["chime", { loud: 0.4, step: 4 }]);
        for (const hit of [0.2, 0.36, 0.52]) if (was < hit && share >= hit) this.hear("wipe", this.cams[2], { loud: 0.4 });
        if (was < 1 && share >= 1) this.tools = {};
      },
    };
  }
  private drum(): Step {
    return {
      long: 2.6,
      look: this.cams[2],
      run: (_, was) => {
        this.palms();
        const beat = Math.floor(this.t * 8);
        const { x, y } = this.aims.right;
        this.aim("right", x - 10, y - 8 + (beat % 4 === 0 ? 3 : 0), beat % 4 < 2 ? "flat" : "easy", 0, 2);
        if (Math.floor((was * 2.6) * 8) !== beat && beat % 4 !== 3) this.hear("tap", x, { loud: 0.35 });
      },
    };
  }
  private stroke(): Step {
    return {
      long: 5,
      look: 400,
      run: (share, was) => {
        this.palms(0, 1);
        const way = wrap(this.t * 0.9, 1);
        this.aim("right", 452 + lerp(-18, 24, way), -12 + (way > 0.85 ? -12 : 0), "flat", -0.5, 1.7);
        if (was < 0.1 && share >= 0.1) this.hear("purr", 440, { long: 4 });
        if (was < 0.4 && share >= 0.4) this.crumbs.push({ x: 440, y: -34, vx: 3, vy: -13, left: 1.7, floor: 999, colour: paint("#f0506a"), kind: "heart" });
      },
    };
  }

  /** All it takes for one of them. */
  private recipe(want: Want, seed: number): Step[] {
    const glaze = GLAZES[Math.floor(hash(seed, 31) * GLAZES.length)]!;
    const { work, group } = SPOTS;
    const shot = () => [...(this.sieve.mounted ? [this.empty()] : []), this.dose(), this.tamp(), this.lock()];
    switch (want) {
      case "espresso":
        return [...shot(), this.take("small", glaze), this.put(group), this.press(), this.wait(), this.serve()];
      case "latte": {
        const figure = FIGURES[kindAt(this.served, FIGURES.length, this.seed + 5)]!;
        const mark: Step = { long: 0.05, run: () => this.cup && (this.cup.drink.figure = figure) };
        return [...shot(), this.take("cup", glaze), this.put(group), mark, this.press(), this.froth(), this.knock(), this.lift(group, 1.75, 0.6), this.pour(), this.away(), this.serve()];
      }
      case "iced":
        return [...shot(), this.take("glass", WHITE), this.put(work), this.ice(), this.fill(MILK, 0.5), this.lift(work, 1, 0), this.put(group), this.press(), this.wait(), this.lift(group, 1, 0), this.put(work, 0.6), this.straw(), this.serve()];
      case "tea":
        return [this.take("tea", WHITE), this.put(work), this.boil(paint("#e8d0a0"), 0.85), this.dunk(), this.serve()];
      case "matcha":
        return [this.take("bowl", glaze), this.put(work), this.powder(), this.boil(paint("#6e9a44"), 0.85), this.lift(work, 1.5, 0.6), this.whisk(), this.serve()];
      case "cocoa":
        return [this.take("mug", glaze), this.put(work), this.fill(COCOA, 0.95), this.whip(), this.dust(), this.serve()];
      case "cake":
        return [this.take("plate", glaze), this.put([574, 44], 0.7), this.slice(seed % 5), this.serve()];
    }
  }

  private labour(dt: number): void {
    // It can't do anything while it isn't there.
    if (this.called || this.gone > 0.3 || this.inside < 0.7) return;
    const { first } = this;
    if (this.pause) {
      const { since, until, off } = this.pause;
      if (off !== undefined) {
        if (this.t - off > 0.6) this.pause = undefined;
      } else if ((first && first.d < 0.7 && this.t - since > 2.4) || this.t > until) {
        this.pause.off = this.t;
        this.said.push(["leap", { loud: 0.6 }]);
        this.rest = 0.7;
      }
      return;
    }
    if (!this.step && this.job.length) this.step = { of: this.job.shift()!, share: 0 };
    if (this.step) {
      const { of } = this.step;
      const was = this.step.share;
      const hurry = this.visitors.filter(({ state }) => state === "queue").length > 1 ? 1.3 : 1.08;
      this.step.share = Math.min(1, was + (dt * hurry) / of.long);
      this.look = clamp(of.look ?? this.look, this.cams[0], this.cams[1]);
      this.nod = of.nod ?? 0;
      of.run(this.step.share, was);
      if (this.step.share >= 1) this.step = undefined;
      return;
    }
    this.look = this.cams[2];
    this.nod = 0;
    this.palms();
    if (first?.state === "wait") {
      this.job = this.recipe(first.want, first.seed);
      this.idled = 0;
      this.rest = 1;
      return;
    }
    this.rest -= dt;
    if (this.cat && !this.cat.petted && this.t - this.cat.since > 4.5) {
      this.cat.petted = true;
      this.job = [this.stroke()];
      return;
    }
    if (this.rest > 0 || first) return;
    const pick = hash(Math.floor(this.t * 3), this.seed + 9);
    this.idled++;
    if (this.idled > 1 && pick > 0.35 && !this.cat && this.dark < 0.1) {
      this.pause = { since: this.t, until: this.t + 14 + pick * 16 };
      this.me.act(pick > 0.7 ? "stretch" : "hello");
      this.said.push(["leap", { loud: 0.6 }]);
      this.idled = 0;
    } else this.job = [pick < 0.4 ? this.wipe() : pick < 0.75 ? this.polish() : this.drum()];
    this.rest = 1.5 + pick * 3;
  }

  // ── Time ────────────────────────────────────────────────────────────────

  go(moment: Moment): void {
    const { dt, work, say } = moment;
    this.t += dt;
    this.at += dt / DAY;
    this.steps ??= work.steps;
    if (work.steps > this.steps) this.expected = Math.min(3, this.expected + work.steps - this.steps);
    this.steps = work.steps;
    if (work.edits > this.edits && this.t > dt * 1.5) this.pay();
    this.edits = work.edits;

    // Shut, and open again elsewhere.
    const { left } = this;
    const dark = left > 0 ? 1 - ease(left, ...NIGHT) : 1 - ease(-left, 0.6, 3.4);
    if (dark > 0.05 && this.dark <= 0.05 && left > 0) this.said.push(["switch", {}]);
    if (dark < 0.5 && this.dark >= 0.5) this.said.push(["switch", {}]);
    this.dark = dark;
    if (this.town !== this.index) {
      this.index = this.town;
      [this.parlour, this.bar] = this.open();
      this.visitors = this.visitors.filter(({ state }) => state === "order" || state === "wait" || state === "take");
      this.due = 3;
    }

    this.visit(dt);
    this.gone = clamp(this.gone + (this.called ? dt : -dt) * 3.4);
    this.labour(dt);
    this.gust *= Math.exp(-dt * 0.9);
    this.wave = Math.max(0, this.wave - dt);

    // One's head goes along with the hands.
    this.cam += (this.look + (noise(this.t / 5, this.seed) - 0.5) * 5 - this.cam) * (1 - Math.exp(-dt * 2.3));
    this.bow += (this.nod * this.inside - this.bow) * (1 - Math.exp(-dt * 2.6));
    for (const side of ["left", "right"] as const) {
      const { x, y, grip, turn, haste } = this.aims[side];
      const waves = side === "right" && this.wave > 0 && !this.pause;
      const hidden = this.pause !== undefined;
      this.hands[side].to(waves ? { x: this.sx(this.look + 70) + Math.sin(this.t * 13) * 9, y: this.sy(-6), grip: "wide", turn: Math.sin(this.t * 13) * 0.2, haste: 2 } : { x: this.sx(x), y: this.sy(y) + (hidden ? 170 : 0), grip, ...(turn === undefined ? {} : { turn }), ...(haste === undefined ? {} : { haste }) });
    }
    this.hands.go(dt);
    for (const thing of [this.sieve, this.jug, this.kettle, ...(this.cup ? [this.cup] : [])]) {
      const fade = Math.exp(-dt * 11);
      thing.slip = [thing.slip[0] * fade, thing.slip[1] * fade];
    }
    if (this.cup) {
      const near = 1 - Math.exp(-dt * 5);
      this.cup.size += (this.cup.large - this.cup.size) * near;
      this.cup.tip += (this.cup.tipped - this.cup.tip) * near;
    }

    if (this.brewing > 0) {
      this.brewing -= dt;
      const { cup } = this;
      if (cup && typeof cup.at !== "string") {
        const { drink } = cup;
        const share = clamp(1 - this.brewing / 4.6);
        if (drink.ware === "glass") drink.layers.splice(1, 9, { colour: LATTE, share: Math.min(0.14, share * 0.4) }, { colour: ESPRESSO, share: 0.3 * share });
        else drink.layers.splice(0, 9, { colour: mix(ESPRESSO, CREMA, ease(share, 0.3, 0.9)), share: (drink.ware === "small" ? 0.85 : 0.45) * share });
        this.hot = 4;
      }
    }
    this.hot = Math.max(0, this.hot - dt * 0.2);
    for (const crumb of this.crumbs) {
      crumb.left -= dt;
      if (crumb.kind !== "heart") crumb.vy += 420 * dt;
      crumb.x += crumb.vx * dt;
      crumb.y = Math.min(crumb.floor, crumb.y + crumb.vy * dt);
    }
    this.crumbs = this.crumbs.filter(({ left: more }) => more > 0).slice(-90);

    this.beast(dt);
    if (this.pause && this.pause.off === undefined && !this.called) this.me.go(moment, { side: this.sideOf({ x: this.me.x, d: 0 }) });
    for (const { actor, state, turn, x } of this.visitors) if (actor) {
      actor.x = x;
      if (state === "in" || state === "leave") actor.stroll(turn || -1);
      actor.go({ ...moment, say: () => undefined });
    }
    this.sounds(dt);
    for (const [noise, how] of this.said.splice(0)) say(noise, how);
  }

  /** The cat of the house: it comes when it likes. */
  private beast(dt: number): void {
    const { first } = this;
    if (!this.cat) {
      this.catDue -= dt;
      if (this.catDue < 0 && !first && !this.job.length && !this.step && !this.pause && this.dark < 0.1) this.cat = { since: this.t, x: 700, petted: false };
      return;
    }
    const age = this.t - this.cat.since;
    const leaves = this.cat.petted && age > 13;
    const to = leaves ? 760 : 440;
    const gap = to - this.cat.x;
    this.cat.x += Math.sign(gap) * Math.min(Math.abs(gap), 78 * dt);
    if (!leaves && age > 40) this.cat.petted = true;
    if (Math.abs(this.cat.x - 640) < 1 && !leaves) this.said.push(["cat", { loud: 0.5, side: 0.6 }]);
    if (leaves && this.cat.x > 755) {
      this.cat = undefined;
      this.catDue = 260 + hash(Math.floor(this.t), 3) * 240;
    }
  }

  /** What the others are heard doing. */
  private sounds(dt: number): void {
    this.nextLevel -= dt;
    if (this.nextLevel < 0) {
      this.nextLevel = 1.2;
      const there = this.visitors.filter(({ guest, actor }) => !actor && guest.odd !== "ghost").length;
      this.said.push(["murmur", { loud: clamp(there / 11) * (1 - this.dark) }], ["shower", { loud: this.parlour.wet(this.t) }]);
    }
    this.nextSmall -= dt;
    if (this.nextSmall > 0) return;
    const count = Math.floor(this.t * 7);
    this.nextSmall = 1.8 + hash(count, 2) * 5;
    const sitting = this.visitors.filter(({ state }) => state === "sit");
    const one = sitting[Math.floor(hash(count, 5) * sitting.length)];
    if (!one) return;
    const how = { loud: 0.28 + hash(count, 6) * 0.25, side: this.sideOf(one), high: one.guest.voice, step: one.seed };
    const noise: Noise = one.doing === "read" ? "page" : one.doing === "type" ? "key" : one.doing === "cup" ? (hash(count, 7) > 0.5 ? "sip" : "cup") : one.doing === "talk" ? (hash(count, 7) > 0.6 ? "laugh" : "clink") : "chair";
    this.said.push([noise, how]);
    const { view } = this.parlour.place;
    if (hash(count, 8) > 0.82) this.said.push([view === "harbour" ? "gull" : view === "garden" || view === "desert" ? "bird" : view === "station" ? "whistle" : "tram", { loud: 0.22, side: hash(count, 9) - 0.5 }]);
  }

  // ── The picture ─────────────────────────────────────────────────────────

  paint(field: Field, away: boolean): void {
    this.called = away;
    const { t, edge, parlour, visitors } = this;
    const cam = clamp(this.cam, this.cams[0], this.cams[1]);
    const hour = hourAt(this.at);
    parlour.paint(field, { t, day: this.at, cam, ajar: this.ajar, dark: this.dark, gust: this.gust });
    const wash = paint("#2a1638");
    const share = hour.night * 0.16;
    const { drop } = this;

    // From the back of the room to the counter.
    const tables = [...new Set(this.seats.map(({ table }) => table))];
    const row = visitors.filter(({ actor }) => !actor).sort((a, b) => b.d - a.d || a.seed - b.seed);
    let laid = false;
    const lay = () => {
      laid = true;
      for (const table of tables) this.table(field, table, cam, wash, share);
    };
    for (const visitor of row) {
      if (!laid && (visitor.d < TABLE || (visitor.d === TABLE && visitor.state !== "sit"))) lay();
      this.somebody(field, visitor, cam, wash, share);
    }
    if (!laid) lay();
    // A thought over the head of whoever is served.
    const { first } = this;
    if (first && !first.actor && (first.state === "wait" || first.state === "order") && first.since > (first.state === "order" ? 0.3 : 0)) this.thought(field, parlour.at(first.x, first.d, cam) - 43, footAt(edge, 0) - tallOf(first.guest) * 15 + 10, first, 1);

    this.counter(field, cam, wash, share * 0.8, away, drop);
    // With the lights out there is only what comes in from the street.
    field.veil(paint("#0e1030"), this.dark * 0.6);
  }

  private thought(field: Field, x: number, y: number, { want, seed, since, state }: Visitor, tail: -1 | 1): void {
    const pop = state === "order" ? ease(since, 0.3, 0.55) : 1;
    const [w, h] = [Math.round(19 * pop), Math.round(19 * pop)];
    if (w < 4) return;
    const cy = Math.round(y);
    field.oval(x, cy, w + 1, h + 1, DARK);
    field.shape([[x + tail * w * 0.5, cy + h * 0.5], [x + tail * (w + 10), cy + h * 0.9], [x + tail * w * 0.9, cy + 1]], DARK);
    field.oval(x, cy, w, h, WHITE);
    field.shape([[x + tail * w * 0.5, cy + h * 0.45], [x + tail * (w + 7), cy + h * 0.82], [x + tail * w * 0.85, cy + 2]], WHITE);
    if (pop < 1) return;
    const drink = idea(want, seed);
    const small = drink.ware === "bowl" || drink.ware === "plate" ? 0.75 : 0.88;
    ware(field, drink, x - (drink.ware === "cup" ? 2 : 0), cy + (rimOf(drink.ware) * small) / 2 + 3, { size: small, tip: drink.ware === "cup" ? 0.75 : 0.15, t: this.t });
  }

  private somebody(field: Field, visitor: Visitor, cam: number, wash: Paint, share: number): void {
    const { t, edge, parlour } = this;
    const { guest, d, state, since, turn, steps, holds, seat, doing, seed } = visitor;
    const x = parlour.at(visitor.x, d, cam);
    const size = sizeAt(d);
    if (x < -60 || x > field.width + 60) return;
    const blink = wrap(t + hash(seed, 3) * 5, 3.4 + hash(seed, 2) * 2) < 0.13;
    const light = { wash, share };
    if (state === "sit" && seat !== undefined) {
      const { side } = this.seats[seat]!;
      const partner = this.visitors.some((other) => other.seat !== undefined && other.seat !== seat && other.state === "sit" && this.seats[other.seat]?.table === this.seats[seat]!.table);
      // Nobody talks to nobody.
      const does = doing === "talk" && !partner ? "phone" : doing;
      const speaks = does === "talk" && Math.sin(t * 0.7 + seed) > 0.1 && Math.sin(t * 8.5 + seed) > -0.2;
      const glad = does === "talk" ? Math.sin(t * 0.7 + seed) < -0.5 : hash(Math.floor(t / 9), seed) > 0.8;
      this.chair(field, x, side, share, wash);
      return person(field, guest, x, footAt(edge, d) + 19, size, { ...light, sits: true, doing: does, turn: partner ? (-side as -1 | 1) : hash(Math.floor(t / 6), seed) > 0.75 ? (-side as -1 | 1) : 0, talks: speaks, glad, blink, look: does === "read" || does === "type" || does === "phone" || does === "knit" ? [0, -1] : [0, 0], t });
    }
    const goes = visitor.way.length > 0 && (state === "in" || state === "queue" || state === "leave" || state === "out");
    const leaves = state === "leave" || state === "out";
    const speaks = state === "order" && since < 1.6 && Math.sin(t * 17) > -0.3;
    const eyes: readonly [number, number] = state === "wait" ? [clamp((this.hands.right.x - x) / 90, -1, 1), hash(Math.floor(t / 2.6), seed) > 0.5 ? -1 : 0] : [0, 0];
    person(field, guest, x, footAt(edge, d), size, {
      ...light, turn, blink, t, look: eyes, talks: speaks || (state === "take" && since < 0.6), glad: state === "take" || (state === "wait" && hash(Math.floor(t / 4), seed) > 0.7),
      doing: state === "take" && since < 1.3 && hash(seed, 8) > 0.5 ? "wave" : state === "wait" && hash(Math.floor(t / 11), seed) > 0.72 ? "phone" : "stand",
      ...(goes ? { walk: steps } : {}), ...(holds === undefined ? {} : { holds }), ...(leaves && turn === 0 ? { back: true } : {}),
    });
  }

  private chair(field: Field, x: number, side: -1 | 1, share: number, wash: Paint): void {
    const wood = mix(this.parlour.place.frame[1], wash, share);
    const y = this.edge;
    const back = x + side * 14;
    field.rect(back - 2, y - 26, 4, 60, wood);
    field.rect(back - 2, y - 26, 1, 60, mix(wood, WHITE, 0.25));
    field.rect(Math.min(back, x - side * 6), y + 10, 22, 4, wood);
    field.rect(x - side * 8, y + 12, 3, 24, mix(wood, DARK, 0.3));
  }

  private table(field: Field, table: number, cam: number, wash: Paint, share: number): void {
    const { t, edge, parlour, seats, visitors } = this;
    const pair = seats.map((seat, index) => ({ ...seat, index })).filter((seat) => seat.table === table);
    const x = Math.round(parlour.at((pair[0]!.x + pair[1]!.x) / 2, TABLE, cam));
    if (x < -50 || x > field.width + 50) return;
    const tone = (colour: Paint) => mix(colour, wash, share);
    const { top: [body, light, shade], accent } = parlour.place;
    const y = edge - 13;
    for (const seat of pair) if (!visitors.some((visitor) => visitor.seat === seat.index && visitor.state === "sit")) this.chair(field, x + seat.side * 20, seat.side, share, wash);
    field.rect(x - 2, y + 3, 5, 44, tone(paint("#2c2830")));
    field.oval(x, y + 48, 13, 3, tone(paint("#2c2830")));
    field.oval(x, y + 2, 27, 5, tone(shade));
    field.oval(x, y, 27, 5, tone(body));
    field.oval(x - 2, y - 1, 24, 3.4, tone(mix(body, light, 0.4)));
    // Something in the middle of it.
    field.rect(x - 1, y - 6, 3, 5, tone(accent));
    if (hourAt(this.at).night > 0.4) {
      const flame = Math.sin(t * 9 + table) > 0 ? 1 : 0;
      field.rect(x, y - 9 - flame, 1, 3 + flame, paint("#ffd34d"));
      field.glow(x, y - 8, 15, paint("#ffb85a"), 0.4);
    } else {
      field.disc(x, y - 8, 1.6, tone(paints("#f07aa0", "#ffd34d", "#f0705a", "#ffffff")[table % 4]!));
      field.disc(x + 2, y - 10, 1.4, tone(paints("#ffd34d", "#f0705a", "#ffffff", "#f07aa0")[table % 4]!));
    }
    for (const { index, side } of pair) {
      const visitor = visitors.find((one) => one.seat === index && one.state === "sit");
      if (!visitor) continue;
      const cx = x + side * 14;
      if (visitor.doing === "type") {
        // Somebody works here too.
        field.shape([[cx - 8, y - 1], [cx + 8, y - 1], [cx + 9, y - 12], [cx - 9, y - 12]], tone(paint("#c3cad1")));
        field.disc(cx, y - 6, 1.6, tone(WHITE));
        field.glow(cx, y - 14, 13, paint("#a8d8ff"), 0.22);
      } else if (visitor.doing !== "cup") {
        field.rect(cx - 3, y - 5, 6, 5, tone(visitor.holds ?? WHITE));
        field.rect(cx - 3, y - 5, 6, 1, tone(COFFEE.crema));
        if (visitor.since < 40) steam(field, cx, y - 6, t + index, { count: 3, high: 11, wide: 2 });
      }
    }
  }

  /** The counter, all that is on it, and the hands over it. */
  private counter(field: Field, cam: number, wash: Paint, share: number, away: boolean, drop: number): void {
    const { t, size, bar, hands, tools, cup } = this;
    const lean = Math.round(this.bow * 20) - drop;
    if (drop > size.height * 0.85) return;
    const [left, right] = [hands.left, hands.right];
    // Called for, they are gone at once by half, and then by all.
    const out = away ? Math.max(0.42, this.gone) : this.gone;
    const under = drop + out * 170;
    const at = ([x, y]: Spot): Spot => [Math.round(size.width / 2 + x - cam), Math.round(this.edge + y - lean)];
    // What is in a hand goes with it, and what stands about with the counter.
    const place = (thing: Kept, what: Spot): Spot => {
      const [x, y] = this.placeOf(thing, what);
      return [Math.round(x), Math.round(y + (typeof thing.at === "string" ? under : drop))];
    };

    bar.paint(field, cam - size.width / 2, -lean, wash, share);
    this.lively(field, at, share, wash);
    if (this.cat) moggy(field, ...at([this.cat.x, 7]), t, this.cat.x > 441 ? (this.cat.petted && t - this.cat.since > 13 ? 1 : -1) : 0, this.step !== undefined && this.cat.petted);
    for (const visitor of this.visitors) if (visitor.actor) {
      const [x, y] = at([visitor.x, 24]);
      visitor.actor.paint(field, y, { x });
      if (visitor.state === "wait" || visitor.state === "order") this.thought(field, x - 36, y - 40, visitor, 1);
      if (visitor.state === "leave" && visitor.holds) field.rect(x + 14, y - 22, 9, 9, visitor.holds);
    }

    if (this.sieve.at !== "right") this.held(field, "sieve", place);
    if (tools.right !== "tamper") tool(field, "tamper", ...at(TAMPER), t, bar.accent);
    if (tools.right !== "siphon") tool(field, "bottle", ...at(SPOTS.siphon), t, bar.accent);
    if (this.kettle.at !== "right") this.held(field, "kettle", place);
    if (this.jug.at !== "right") this.held(field, "jug", place);
    const cupAt = cup ? place(cup, HELD.cup) : undefined;
    const drawCup = () => {
      if (!cup || !cupAt) return;
      const { drink, size: large, tip, saucer, air } = cup;
      const y = cupAt[1] - Math.sin(air * Math.PI) * 58 + (typeof cup.at === "string" ? (large - 1) * 14 : 0);
      ware(field, drink, cupAt[0], y, { size: large, tip: air > 0 && air < 1 ? 0.5 + Math.sin(air * 12) * 0.5 : tip, saucer, t });
      if (this.hot > 0 && fullOf(drink) > 0.3 && drink.ware !== "glass" && this.flow === undefined && !drink.cream) steam(field, cupAt[0], y - rimOf(drink.ware) * large - 2, t, { count: 5, high: 24, wide: 4 });
    };
    if (cup && cup.at !== "left") {
      if (this.brewing > 0 && typeof cup.at !== "string") {
        const [gx, gy] = at([SPOTS.group[0], -26]);
        const low = Math.min(cupAt![1], cupAt![1] - rimOf(cup.drink.ware) * (cup.drink.ware === "glass" ? fullOf(cup.drink) : 0.4));
        drawCup();
        for (const side of [-4, 4]) for (let y = gy; y < low; y++) field.put(gx + side * (1 - ((y - gy) / (low - gy)) * 0.5) + (Math.sin(t * 30 + y) > 0.6 ? 1 : 0), y, y % 7 === Math.floor(t * 30) % 7 ? CREMA : ESPRESSO);
      } else drawCup();
    }

    // The mascot, on its break.
    if (this.pause && !away) this.me.paint(field, this.meAt + drop, { x: this.sx(this.me.x) });

    // The left hand, and what it has.
    const grip = (hand: Hand, inIt?: () => void, fist = false) => {
      if (fist) inIt?.();
      hand.back(field, under);
      if (!fist) inIt?.();
      hand.front(field, under);
    };
    const inTool = (side: "left" | "right", hand: Hand) => {
      const kind = tools[side];
      if (!kind) return undefined;
      const [dx, dy] = TOOLS[kind];
      return () => tool(field, kind, Math.round(hand.x + dx * hand.side), Math.round(hand.y + dy + under), t, bar.accent);
    };
    const leftTool = inTool("left", left);
    grip(left, cup?.at === "left" ? drawCup : leftTool);

    // What runs into it, and out of what.
    let lip: Spot | undefined;
    const rightTool = inTool("right", right);
    const holds = () => {
      if (this.sieve.at === "right") this.held(field, "sieve", place);
      if (this.jug.at === "right") lip = this.held(field, "jug", place);
      if (this.kettle.at === "right") lip = this.held(field, "kettle", place);
      rightTool?.();
      const { flow } = this;
      if (!flow || !lip || !cup || !cupAt) return;
      const [fx, fy] = lip;
      const top = cupAt[1] - rimOf(cup.drink.ware) * cup.size * (1 - cup.tip * 0.3) + (typeof cup.at === "string" ? (cup.size - 1) * 14 : 0);
      const low = cup.drink.ware === "glass" ? lerp(cupAt[1] - 2, top, fullOf(cup.drink)) : top + 2;
      const tx = cupAt[0] + clamp(fx - cupAt[0], -9, 9) * 0.6;
      for (let y = Math.round(fy); y < low; y++) {
        const down = clamp((y - fy) / Math.max(1, low - fy));
        const x = lerp(fx - 2, tx, Math.sqrt(down));
        const wide = flow.from === "jug" ? 3 : 2;
        field.rect(x, y, wide, 1, flow.colour);
        if (flow.from === "jug") field.put(x + wide - 1, y, mix(flow.colour, DARK, 0.14));
      }
    };
    if (this.carries !== undefined) ware(field, { ...emptyWare("plate", WHITE), cake: this.carries }, right.x - 16, right.y + 30 + under, {});
    grip(right, holds, this.jug.at === "right" || this.kettle.at === "right" || this.sieve.at === "right" || (tools.right !== undefined && (BY_FIST.has(tools.right) || tools.right === "cloth")));
    this.falling(field, at);
  }

  private held(field: Field, kind: "sieve" | "jug" | "kettle", place: (thing: Kept, what: Spot) => Spot): Spot | undefined {
    const [x, y] = place(this[kind], HELD[kind]);
    if (kind === "sieve") {
      const { grounds, turn, mounted } = this.sieve;
      sieve(field, x, y, { grounds, turn, mounted });
      return undefined;
    }
    if (kind === "kettle") {
      const lip = kettle(field, x, y - 14, this.kettle.tilt, this.bar.accent);
      steam(field, lip[0], lip[1], this.t, { count: 3, high: 16, wide: 2 });
      return lip;
    }
    const { tilt, milk, full } = this.jug;
    if (this.spray) {
      steam(field, x - 3, y - 26, this.t * 2.4, { count: 16, high: 46, wide: 13 });
    }
    return jug(field, x, y - 14, tilt, full > 0.05 ? milk : 0);
  }

  /** What moves on the counter by itself: hands of dials, lamps, the jar, the till. */
  private lively(field: Field, at: (spot: Spot) => Spot, share: number, wash: Paint): void {
    const { t } = this;
    const tone = (colour: Paint) => mix(colour, wash, share);
    const runs = this.brewing > 0;
    for (const [dial, much] of [[SPOTS.spare[0] - 34, 0.32 + noise(t / 3, 4) * 0.06], [SPOTS.group[0] + 42, runs ? 0.72 + Math.sin(t * 21) * 0.02 : 0.2]] as const) {
      const [x, y] = at([dial, -71]);
      const angle = Math.PI * (0.8 + much * 1.4);
      field.line(x, y, x + Math.cos(angle) * 6, y + Math.sin(angle) * 6, paint("#c23c3c"));
      field.rect(x - 1, y - 1, 2, 2, DARK);
    }
    const [bx, by] = at([SPOTS.group[0] - 7, -64]);
    field.rect(bx + 9, by - 1, 5, 4, runs ? paint("#7cf08a") : tone(paint("#8a9a84")));
    if (runs) field.glow(bx + 11, by, 9, paint("#7cf08a"), 0.5);
    // The pipe for the steam.
    const [wx, wy] = at([SPOTS.wand[0], -47]);
    field.line(wx - 8, wy, wx, wy + 8, DARK, 4);
    field.line(wx, wy + 8, wx, wy + 40, DARK, 4);
    field.line(wx - 8, wy, wx, wy + 8, paint("#f0f4f8"), 2);
    field.line(wx, wy + 8, wx, wy + 40, paint("#bcc6d0"), 2);
    // What was given, coin by coin.
    const [jx, jy] = at(SPOTS.jar);
    for (let row = 0; row < 27; row++) for (let column = -10; column <= 10; column++) {
      const rim = Math.abs(column) === 10 || row === 0;
      field.tint(jx + column, jy - 27 + row, rim ? WHITE : paint("#d8eef6"), rim ? 0.8 : 0.24);
    }
    const coins = Math.min(46, 3 + ((this.coins + this.edits) % 60));
    for (let coin = 0; coin < coins; coin++) {
      const [cx, cy] = [jx - 7 + (coin % 5) * 3.2 + (Math.floor(coin / 5) % 2), jy - 2 - Math.floor(coin / 5) * 2.4];
      field.rect(cx, cy, 4, 2, tone(coin % 4 ? paint("#ffd34d") : paint("#c3cad1")));
      field.rect(cx, cy + 1, 4, 1, tone(coin % 4 ? paint("#c8962c") : paint("#8b96a4")));
    }
    field.rect(jx - 6, jy - 20, 13, 7, tone(paint("#fff8ec")));
    field.disc(jx - 1, jy - 17, 1.4, paint("#f0506a"));
    field.disc(jx + 1, jy - 17, 1.4, paint("#f0506a"));
    field.put(jx, jy - 15, paint("#f0506a"));
    // The till counts what the agent did: a cup for each of the last.
    const [tx, ty] = at(SPOTS.till);
    const done = this.steps ?? 0;
    for (let one = 0; one < 15; one++) {
      const [cx, cy] = [tx - 19 + (one % 5) * 8, ty - 37 + Math.floor(one / 5) * 8];
      const lit = done > 0 && one <= (done - 1) % 15;
      field.rect(cx, cy, 5, 4, lit ? paint("#7cf0b8") : paint("#3a4660"));
      field.put(cx + 5, cy + 1, lit ? paint("#7cf0b8") : paint("#3a4660"));
    }
    if (hourAt(this.at).night > 0.3) field.glow(tx, ty - 26, 30, paint("#7cd8f0"), 0.2);
    // The cakes, and the glass over them.
    const [dx, dy] = at([SPOTS.dome[0], SPOTS.dome[1] - 11]);
    for (const [index, side] of [-19, 0, 19].entries()) ware(field, { ...emptyWare("plate", paint("#fffaf0")), cake: (this.index * 2 + index + 5) % 5 }, dx + side, dy + 3, { size: 0.72 });
    const up = Math.round(this.dome * 30);
    for (let row = 0; row < 34; row++) {
      const half = 32 * Math.sqrt(1 - ((33 - row) / 34) ** 2);
      for (let column = -Math.floor(half); column <= half; column++) {
        const rim = Math.abs(column) > half - 1.5 || row === 0;
        field.tint(dx + column, dy - 32 + row - up, rim ? WHITE : paint("#d8eef6"), rim ? 0.7 : column < -half * 0.6 && column > -half * 0.76 ? 0.5 : 0.12);
      }
    }
    field.disc(dx, dy - 35 - up, 3, paint("#d8b040"));
    field.disc(dx - 1, dy - 36 - up, 1.2, WHITE);
    // The beans go down.
    const [mx, my] = at([SPOTS.mill[0], -54]);
    if (this.step && this.sieve.at === "right" && this.sieve.grounds > 0 && this.sieve.grounds < 1) for (let bean = 0; bean < 12; bean++) field.rect(mx - 8 + hash(bean, Math.floor(t * 20)) * 16, my - hash(bean + 20, Math.floor(t * 20)) * 24, 2, 1, paint("#a87048"));
  }

  private falling(field: Field, at: (spot: Spot) => Spot): void {
    for (const { x, y, kind, colour, left } of this.crumbs) {
      const [px, py] = at([x, y]);
      if (kind === "crumb") field.rect(px, py, 2, 1, colour);
      else if (kind === "cube") block(field, px - 3, py, 1);
      else if (kind === "coin") {
        const wide = Math.abs(Math.cos(this.t * 16)) * 4;
        field.oval(px, py, wide + 1, 4.4, paint("#a8781c"));
        field.oval(px, py, wide, 3.6, colour);
      } else if (left > 0.15) field.art([".RR.RR.", "RwRRRRR", "RRRRRRR", ".RRRRR.", "..RRR..", "...R..."], px - 3, py, { R: colour, w: WHITE });
    }
  }
}

/** Where the tamper stands. */
const TAMPER: Spot = [376, 42];
interface Aimed {
  readonly x: number;
  readonly y: number;
  readonly grip: GripId;
  readonly turn?: number;
  readonly haste?: number;
}

/** The cat that lives here. `way` is where it goes, and 0 when it sits. */
function moggy(field: Field, x: number, y: number, t: number, way: -1 | 0 | 1, pleased: boolean): void {
  const [fur, stripe, belly] = paints("#e09a4a", "#b86c2c", "#fff0d8") as [Paint, Paint, Paint];
  const tail = (from: number, dir: number) => {
    for (let step = 0; step < 18; step++) field.disc(from + dir * step * 0.9, y - 5 - step * 1.1 - Math.sin(t * 2.2 + step / 5) * step * 0.16, 1.8, step % 6 < 2 ? stripe : fur);
  };
  const head = (hx: number, hy: number) => {
    for (const ear of [-1, 1]) field.shape([[hx + ear * 9, hy - 3], [hx + ear * 8, hy - 13], [hx + ear * 1, hy - 7]], fur);
    field.oval(hx, hy, 10, 8.4, fur);
    for (const mark of [-3, 0, 3]) field.rect(hx + mark, hy - 8, 1, 4, stripe);
    field.oval(hx, hy + 3.4, 5, 3.4, belly);
    const shut = pleased || wrap(t, 4.1) < 0.14;
    for (const eye of [-1, 1]) {
      if (shut) field.line(hx + eye * 5 - 1, hy - 1, hx + eye * 5 + 1, hy - 1 + (pleased ? -1 : 0), DARK);
      else {
        field.rect(hx + eye * 5 - 1, hy - 2, 3, 3, paint("#a8d860"));
        field.rect(hx + eye * 5, hy - 2, 1, 3, DARK);
      }
    }
    field.rect(hx - 1, hy + 1, 2, 1, paint("#e0607a"));
    for (const side of [-1, 1]) for (const whisker of [2, 4]) field.line(hx + side * 6, hy + whisker, hx + side * 13, hy + whisker - 1, WHITE);
  };
  if (way) {
    tail(x - way * 15, -way);
    for (const [index, leg] of [-12, -7, 7, 12].entries()) field.rect(x + leg + Math.sin(t * 11 + index * 1.7) * 3, y - 8, 3, 8, index % 2 ? fur : stripe);
    field.oval(x, y - 13, 17, 7, fur);
    for (const mark of [-8, -2, 4]) field.rect(x + mark, y - 19, 2, 7, stripe);
    head(x + way * 17, y - 21);
    return;
  }
  tail(x + 11, 1);
  field.oval(x, y - 10, 12, 12, fur);
  field.oval(x, y - 7, 6, 8, belly);
  for (const mark of [-10, 8]) field.rect(x + mark, y - 13, 3, 1, stripe);
  for (const paw of [-5, 3]) field.rect(x + paw, y - 3, 4, 3, belly);
  head(x + (pleased ? Math.sin(t * 3) * 1.5 : 0), y - 27);
}

export const CAFE = {
  id: "cafe",
  name: "Behind the bar",
  about: "A café, seen from behind its counter: your own two gloves grind, press, froth and pour, for whoever comes in. Another town every day.",
  work: "Every step brings somebody in and lights a cup on the till, and every change puts a coin in the jar.",
  begin: (size: Size, glove: Glove, seed: number, day?: number): Show => new Barista(size, glove, seed, day),
} as const satisfies Scene;
