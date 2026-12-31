import type { Glove } from "../../mitt/gloves";
import { Actor } from "../actor";
import { clamp, ease, hash, lerp, mix, paint, paints, wrap, type Field, type Paint } from "../field";
import type { GripId } from "../hands";
import { hourAt } from "../light";
import type { Noise } from "../noises";
import { kindAt } from "../pieces";
import type { Moment, Scene, Show, Size } from "../scene";
import { kept, past, Worker, type Kept, type Side, type Spot, type Step } from "../worker";
import { Bench, BENCH, belt, FROM, lies, lucky, pane, TO } from "./bench";
import { cone, dish, dishOf, FISH, log, mat, nigiri, sheet, slab, topping, ware, wheel, type Dish, type Fish, type Meal, type Ware } from "./fare";
import { guestOf, person, type Doing, type Guest, type Odd } from "./guests";
import { Hall, HALLS } from "./hall";
import { moggy } from "./moggy";
import { steam } from "./roofs";

// Behind the counter of a sushi place: the belt goes round between oneself and
// those who sit there, and one's own two hands cut, press, roll and burn what
// is on it. On its break the glove takes a plate, and goes round as well.

const DAY = 460;
/** Shut for the night at this part of the day, and open again somewhere else. */
const SHUT = 0.93;
const NIGHT = [1.6, 5] as const;
const ODDS: ReadonlyArray<Odd> = ["cat", "robot", "alien", "astronaut", "knight", "ghost"];

/** How fast the belt goes, in cells a second, how far the plates on it are apart, and how large they look there. */
const PACE = 21;
const APART = 68;
const SMALL = 0.72;
const LARGE = 1.5;
/** Where plates stand on the belt, and before those who sit there. */
const RIDE = -11;
const LEDGE = -31;
const STOOLS = [106, 190, 274, 358, 442, 526, 610, 694] as const;

type Work = "nigiri" | "maki" | "gunkan" | "cone" | "tea" | "cat" | "hone";
const ORDERS: ReadonlyArray<Work> = ["nigiri", "maki", "nigiri", "gunkan", "tea", "nigiri", "cone"];

type ToolId = Ware | "mat";
/** Where each lies, and where it is in the hand. */
const HOMES: Readonly<Record<ToolId, Spot>> = { knife: BENCH.knife, brush: [BENCH.soy[0] + 6, BENCH.soy[1] + 14], torch: BENCH.torch, pot: BENCH.pot, spoon: [BENCH.roe[0] + 6, BENCH.roe[1] + 14], mat: BENCH.mat };
const HELD: Readonly<Record<ToolId, Spot>> = { knife: [-3, -7], brush: [-9, -20], torch: [-1, -8], pot: [-6, 8], spoon: [-9, -20], mat: [-14, -10] };
const GRIP: Readonly<Record<ToolId, GripId>> = { knife: "fist", brush: "pinch", torch: "fist", pot: "fist", spoon: "pinch", mat: "wide" };
const PLATE: Spot = [-36, 9];
const BALL: Spot = [-29, 6];

const WHITE = paint("#ffffff");
const DARK = paint("#1c1622");
const HEART = paint("#f0506a");
const GOLD = paint("#ffd34d");
const [CLOTH] = paints("#8fb8d8") as [Paint];

interface Diner {
  readonly guest: Guest;
  readonly seed: number;
  readonly stool: number;
  x: number;
  state: "in" | "sit" | "pay" | "out";
  since: number;
  steps: number;
  /** What it has before it, and how far that is still from there. */
  has: Dish | undefined;
  slip: [number, number, number];
  /** What it has eaten: the plates. */
  readonly stack: number[];
  readonly stays: number;
  /** What it asked for, and since when. */
  wants: Work | undefined;
  asked: number;
  next: number;
  bite: number;
  glad: number;
}

class Chef extends Worker<"coin" | "heart" | "rice" | "drop"> {
  doing: Work | "none" = "none";
  readonly tools: Readonly<Record<ToolId, Kept>> = { knife: kept(HOMES.knife), brush: kept(HOMES.brush), torch: kept(HOMES.torch), pot: kept(HOMES.pot), spoon: kept(HOMES.spoon), mat: kept(HOMES.mat) };

  private index: number;
  private hall: Hall;
  private bench: Bench;
  private dark = 0;

  // The belt, and those at it.
  private went = 0;
  private readonly slots = new Map<number, Dish>();
  private owed = 0;
  private diners: Diner[] = [];
  private came = 0;
  private due = 9;
  private steps: number | undefined;
  private edits = 0;
  private glad = 0;
  private paid = 0;

  // What is on the board, and in the hands.
  private plate: (Kept & { dish: Dish; size: number; to: number }) | undefined;
  private piece: (Kept & { fish: Fish; cut: number }) | undefined;
  private slices: { x: number; y: number; to: Spot; fish: Fish }[] = [];
  private ball: (Kept & { fish: Fish; loose: number; lay: number }) | undefined;
  private bit: (Kept & { kind: "slice" | "leaf" | "sticks" | "roll" | "gift"; fish: Fish }) | undefined;
  private roll: { fish: Fish; up: number; leaf: number; rice: number; fills: number; shape: "flat" | "log"; cuts: number; gone: number } | undefined;
  private horn: (Kept & { fish: Fish; round: number; rice: number; sticks: number }) | undefined;
  private flame = 0;
  private tilt = 0;
  private open = 0;

  private rest = 1.5;
  private count = 0;
  /** What it made since its last break. */
  private made = 0;
  private rides: { actor: Actor; x: number } | undefined;
  private cat: { since: number; x: number; fed: number } | undefined;
  private catDue: number;
  private arm: { stool: number; since: number; has: Dish | undefined } | undefined;
  private armDue: number;
  private nextSmall = 3;
  private nextLevel = 0;

  constructor(size: Size, glove: Glove, seed: number, day?: number) {
    const { width, height } = size;
    const edge = width > height ? Math.max(40, Math.min(Math.round(height * 0.59), height - 106)) : Math.round(height * 0.55);
    const [low, high] = [FROM + width / 2 + 2, TO - width / 2 - 2];
    const home = low < high ? clamp(400 + Math.max(0, width - 245) * 0.03, low, high) : (low + high) / 2;
    const on = (x: number) => clamp(x, home - width * 0.4, home + width * 0.4);
    super({
      size, glove, seed, edge,
      day: day ?? 0.12 + hash(seed, 1) * 0.3,
      cams: [Math.min(low, home), Math.max(high, home), home],
      from: on(400),
      errands: [
        { mood: "watch", for: 5, at: on(404), odds: 2 },
        { mood: "wiggle", for: 4, at: on(410), odds: 1.4 },
        { mood: "yoyo", for: 6, at: on(380), odds: 1.2 },
        { mood: "habit", for: 4, at: on(420), odds: 1.4 },
        { mood: "stretch", for: 3, odds: 1 },
        { mood: "perch", for: 5, at: on(390), odds: 0.7 },
        { mood: "nap", for: 9, at: on(404), odds: 0.8, when: () => hourAt(this.at).night > 0.5 },
      ],
    });
    this.index = this.town;
    [this.hall, this.bench] = this.opens();
    this.catDue = 90 + hash(seed, 8) * 160;
    this.armDue = 70 + hash(seed, 6) * 160;
    for (let slot = this.first; slot <= this.last; slot++) this.lay(slot);
    // Some were here before one came.
    for (let stool = 0; stool < STOOLS.length; stool++) if (hash(stool, seed + 40) < 0.62) {
      const one = this.enter(stool);
      Object.assign(one, { x: STOOLS[stool], state: "sit", since: hash(stool, 4) * 20 });
      for (let plate = 0; plate < hash(stool, seed + 41) * 4; plate++) one.stack.push(Math.floor(hash(stool, plate) * 7));
    }
  }

  // ── Where it is ─────────────────────────────────────────────────────────

  private get town(): number {
    return Math.floor(this.at + 1 - SHUT);
  }
  private opens(): [Hall, Bench] {
    const { size, edge, seed } = this;
    const hall = new Hall(size.width, size.height, edge, Math.ceil((this.cams[1] - this.cams[0]) * 0.3 + 14), seed, kindAt(this.town, HALLS.length, seed));
    return [hall, new Bench(size.height, edge, hall.look.wall, seed + this.town)];
  }
  /** Seconds until it shuts, or, below zero, since it opened. */
  private get left(): number {
    const part = wrap(this.at + 1 - SHUT, 1);
    return part > 0.5 ? (1 - part) * DAY : -part * DAY;
  }
  private sideOf(x: number): number {
    return clamp((x - this.cam) / (this.size.width * 0.6), -1, 1);
  }

  // ── The belt ────────────────────────────────────────────────────────────

  private slotAt(slot: number): number {
    return slot * APART - this.went;
  }
  private get first(): number {
    return Math.ceil((FROM - 60 + this.went) / APART);
  }
  private get last(): number {
    return Math.floor((TO + 60 + this.went) / APART);
  }
  private lay(slot: number): void {
    if (hash(slot, this.seed + 60) > 0.16) this.slots.set(slot, dishOf(slot + this.seed * 31));
  }
  private turn(dt: number): void {
    const { last } = this;
    this.went += PACE * dt;
    for (let slot = last + 1; slot <= this.last; slot++) this.lay(slot);
    for (const slot of this.slots.keys()) if (slot < this.first) this.slots.delete(slot);
    // What the agent did comes in as soon as nobody sees it being put there.
    if (this.owed <= 0) return;
    const from = Math.ceil((this.cam + this.size.width / 2 + 26 + this.went) / APART);
    for (let slot = from; slot <= this.last; slot++) if (!this.slots.get(slot)?.flag) {
      this.owed--;
      const sent = dishOf(slot + 7_000 + this.seed, true);
      return void this.slots.set(slot, sent);
    }
  }

  // ── Those who sit there ─────────────────────────────────────────────────

  private enter(stool: number): Diner {
    const number = this.came++;
    const seed = this.seed * 211 + number * 13 + 40_000;
    const odd = number > 1 && hash(number, this.seed + 14) < 0.2 ? ODDS[kindAt(number, ODDS.length, this.seed)]! : undefined;
    const one: Diner = {
      guest: guestOf(seed, odd), seed, stool, x: STOOLS[stool]! < 400 ? FROM - 70 : TO + 70, state: "in", since: 0, steps: 0, has: undefined, slip: [0, 0, SMALL], stack: [],
      stays: 2 + Math.floor(hash(seed, 5) * 4), wants: undefined, asked: 0, next: 3 + hash(seed, 6) * 9, bite: 0, glad: 0,
    };
    this.diners.push(one);
    return one;
  }
  /** It has a plate now: from there to where it sits, so large at first. */
  private hand(one: Diner, what: Dish, x: number, y: number, size: number): void {
    one.has = what;
    one.slip = [x - STOOLS[one.stool]!, y - LEDGE, size];
    one.bite = 0;
  }
  private dine(dt: number): void {
    for (const one of [...this.diners]) {
      one.since += dt;
      one.glad -= dt;
      const seat = STOOLS[one.stool]!;
      const fade = Math.exp(-dt * 7);
      one.slip = [one.slip[0] * fade, one.slip[1] * fade, SMALL + (one.slip[2] - SMALL) * fade];
      if (one.state === "in" || one.state === "out") {
        const to = one.state === "in" ? seat : one.x < 400 ? FROM - 80 : TO + 80;
        const gap = to - one.x;
        const step = Math.min(Math.abs(gap), 62 * dt);
        one.x += Math.sign(gap) * step;
        const before = Math.floor(one.steps);
        one.steps += step / 24;
        if (Math.floor(one.steps) !== before && one.guest.odd !== "ghost") this.said.push(["step", { loud: 0.3, side: this.sideOf(one.x) }]);
        if (step > 0) continue;
        if (one.state === "out") this.diners.splice(this.diners.indexOf(one), 1);
        else {
          one.state = "sit";
          one.since = 0;
          this.said.push(["chair", { loud: 0.5, side: this.sideOf(one.x) }]);
        }
      } else if (one.state === "pay") {
        // The plates go down the slot, one after the other, and are counted.
        if (one.since > 0.34 && one.stack.length) {
          one.since = 0;
          one.stack.pop();
          this.said.push(["clink", { loud: 0.45, side: this.sideOf(one.x), step: one.stack.length }]);
        } else if (one.since > 0.9) {
          one.state = "out";
          one.since = 0;
          this.said.push(["coin", { loud: 0.4, side: this.sideOf(one.x) }]);
        }
      } else if (one.has) {
        const tea = one.has.meal === "tea";
        const was = one.bite;
        one.bite += dt / (tea ? 3.6 : 2.5);
        if (Math.floor(one.bite) !== Math.floor(was)) {
          one.has.left -= tea ? 0.5 : 0.34;
          one.glad = 1.4;
          if (hash(one.seed, Math.floor(one.bite)) > 0.6) this.said.push(["sip", { loud: 0.22, side: this.sideOf(one.x) }]);
          if (one.has.left <= 0.02) {
            if (!tea) one.stack.push(one.has.plate);
            this.said.push(["clink", { loud: 0.3, side: this.sideOf(one.x), step: one.stack.length }]);
            one.has = undefined;
            one.next = 4 + hash(one.seed, one.stack.length) * 11;
          }
        }
      } else if (one.wants) one.asked += dt;
      else {
        one.next -= dt;
        const goes = one.stack.length >= one.stays || (this.left > 0 && this.left < 30 - hash(one.seed, 9) * 18);
        if (one.next < 0 && goes) {
          one.state = "pay";
          one.since = 0;
        } else if (one.next < 0) {
          // It would like something of its own, or what comes by.
          const asks = !this.diners.some(({ wants }) => wants) && Math.abs(seat - this.cams[2]) < Math.max(100, this.size.width * 0.42) && hash(one.seed, one.stack.length + 70) < 0.5;
          if (asks && !this.dark) {
            one.wants = ORDERS[kindAt(this.count + this.seed, ORDERS.length, this.seed + 3)]!;
            one.asked = 0;
            this.count++;
            this.said.push(["order", { high: one.guest.voice, long: 1.3, step: one.seed, side: this.sideOf(seat), loud: 0.8 }]);
          } else for (const [slot, what] of this.slots) if (Math.abs(this.slotAt(slot) - seat) < 4 && (what.flag || hash(slot, one.seed) > 0.45)) {
            this.slots.delete(slot);
            this.hand(one, { ...what }, seat, RIDE, SMALL);
            this.said.push(["cup", { loud: 0.4, side: this.sideOf(seat) }]);
            break;
          }
        }
      }
    }
    // Whoever comes in next.
    this.due -= dt;
    if (this.due > 0 || (this.left > 0 && this.left < 50)) return;
    this.due = 7 + hash(this.came, 4) * 15;
    const free = STOOLS.map((_, stool) => stool).filter((stool) => this.diners.every((one) => one.stool !== stool) && this.arm?.stool !== stool);
    if (free.length < 2) return;
    // Rather where one looks.
    free.sort((a, b) => Math.abs(STOOLS[a]! - 400) + hash(a, this.came) * 220 - Math.abs(STOOLS[b]! - 400) - hash(b, this.came) * 220);
    this.enter(free[0]!);
    this.said.push(["door", { loud: 0.4, side: STOOLS[free[0]!]! < 400 ? -0.7 : 0.7 }]);
  }

  /** From below, where nobody sits, something long takes a plate, and gives it back. */
  private reaches(dt: number): void {
    if (!this.arm) {
      this.armDue -= dt;
      if (this.armDue > 0 || this.dark) return;
      const stool = STOOLS.findIndex((x, index) => Math.abs(x - this.cams[2]) < Math.max(70, this.size.width * 0.4) && this.diners.every((one) => one.stool !== index));
      if (stool >= 0) this.arm = { stool, since: this.t, has: undefined };
      else this.armDue = 4;
      return;
    }
    const age = this.t - this.arm.since;
    const x = STOOLS[this.arm.stool]!;
    if (age > 1.6 && age < 12 && !this.arm.has) for (const [slot, what] of this.slots) if (Math.abs(this.slotAt(slot) - x) < 3 && !what.flag) {
      this.slots.delete(slot);
      this.arm = { ...this.arm, has: { ...what }, since: this.t - 12 };
      this.said.push(["cup", { loud: 0.4, side: this.sideOf(x) }]);
      break;
    }
    if (age > 14.6 && this.arm.has && this.arm.has.left > 0) {
      this.arm.has.left = 0;
      this.said.push(["squash", { loud: 0.25, side: this.sideOf(x) }]);
      for (const one of this.diners) if (one.state === "sit") one.glad = 2.4;
    }
    if (age > (this.arm.has ? 19 : 14)) {
      if (this.arm.has) this.said.push(["clink", { loud: 0.4, side: this.sideOf(x) }]);
      this.arm = undefined;
      this.armDue = 240 + hash(Math.floor(this.t), 5) * 300;
    }
  }

  // ── What the hands do ───────────────────────────────────────────────────

  /** Takes a tool from where it lies, does something with it, and puts it back there. */
  private using(kind: ToolId, long: number, look: number, run: (share: number, was: number) => void, nod = 0.15): Step {
    const way = 0.62 / long;
    const tool = this.tools[kind];
    const [hx, hy] = HOMES[kind];
    const [dx, dy] = HELD[kind];
    const part = (share: number) => clamp((share - way) / (1 - way * 2));
    return {
      long, look, nod,
      run: (share, was) => {
        this.apart();
        const busy = share >= way && share < 1 - way;
        if (!busy) this.aim("right", hx - dx, hy - dy, GRIP[kind], 0, 2);
        if (past(way, share, was)) {
          this.give(tool, "right", HELD[kind]);
          this.hear("cup", hx, { loud: 0.25 });
        }
        if (busy || past(1 - way, share, was)) run(part(share), was < way ? 0 : part(was));
        if (was < 1 && share >= 1) this.give(tool, HOMES[kind], HELD[kind]);
      },
    };
  }
  /** One of them comes out of the case, onto the board. */
  private fetch(fish: Fish): Step {
    const [x, y] = lies(fish);
    const [cx, cy] = BENCH.cut;
    return {
      long: 1.9,
      look: 470,
      run: (share, was) => {
        this.apart();
        this.open = ease(share, 0.05, 0.24) - ease(share, 0.55, 0.75);
        this.aim("left", lerp(500, 460, ease(share, 0, 0.3)), 18, "pinch", 0.3, 1.6);
        if (share < 0.42) this.aim("right", x + 26, y + 6, "hold", -0.1, 1.9);
        if (past(0.42, share, was)) {
          this.piece = { at: "right", slip: [0, 0], fish, cut: 0 };
          this.hear("pat", x, { loud: 0.5 });
        }
        if (share >= 0.42 && share < 0.9) this.aim("right", cx + 30, cy + 4, "hold", 0, 1.7);
        if (past(0.9, share, was)) {
          this.give(this.piece!, BENCH.cut, PLATE);
          this.hear("pat", cx, { loud: 0.7 });
        }
      },
    };
  }
  /** Drawn through it once from the heel to the tip, for every piece. */
  private slice(many: number): Step {
    const [cx, cy] = BENCH.cut;
    return this.using("knife", 1.5 + many * 0.95, 410, (share, was) => {
      const { piece } = this;
      if (!piece) return;
      const at = share * many;
      const one = Math.min(many - 1, Math.floor(at));
      const down = at - one;
      const right = cx + 29 - piece.cut * 46;
      this.aim("left", right - 58, cy + 8, "easy", 0.55, 1.8);
      const pull = ease(down, 0.25, 0.75);
      this.aim("right", right + 4 + (down > 0.75 ? 12 : 0), cy + lerp(8, 34, pull), "fist", 0.12, 2.6);
      for (let cut = 0; cut < many; cut++) {
        if (past((cut + 0.3) / many, share, was)) this.hear("slice", cx, { loud: 0.8 });
        if (past((cut + 0.72) / many, share, was)) {
          piece.cut += 0.17;
          this.slices.push({ x: right - 4, y: cy - 4, to: [BENCH.cuts[0] + (cut % 2) * 3, BENCH.cuts[1] + 6 - cut * 8], fish: piece.fish });
        }
      }
    }, 0.5);
  }
  /** What is left of it goes back onto the ice. */
  private away(): Step {
    const [cx, cy] = BENCH.cut;
    return {
      long: 1.2,
      look: 470,
      run: (share, was) => {
        this.apart();
        const [x, y] = this.piece ? lies(this.piece.fish) : BENCH.case;
        this.open = ease(share, 0.3, 0.55) - ease(share, 0.86, 1);
        if (share < 0.3) this.aim("right", cx + 30, cy + 4, "hold", 0, 2.2);
        else this.aim("right", x + 26, y + 6, "hold", -0.1, 1.9);
        if (past(0.3, share, was) && this.piece) this.give(this.piece, "right", PLATE);
        if (was < 1 && share >= 1) {
          this.piece = undefined;
          this.open = 0;
          this.hear("pat", x, { loud: 0.4 });
        }
      },
    };
  }
  /** A plate comes from the pile, or a cup from its shelf. */
  private bring(meal: Meal, fish: Fish, at: Spot = BENCH.plate): Step {
    const from: Spot = meal === "tea" ? [BENCH.cups[0] + 13, BENCH.cups[1]] : [BENCH.stack[0], BENCH.stack[1] - 34];
    return {
      long: 1.5,
      look: 330,
      run: (share, was) => {
        this.aside();
        if (share < 0.4) this.aim("left", from[0] + PLATE[0], from[1] + 8, "hold", 0, 2.2);
        if (past(0.4, share, was)) {
          this.plate = { at: "left", slip: [0, 0], size: SMALL, to: LARGE, dish: { meal, fish, plate: Math.floor(hash(this.count, this.seed + 5) * 7), left: 0 } };
          this.hear(meal === "tea" ? "cup" : "clink", from[0], { loud: 0.5 });
        }
        if (share >= 0.4 && share < 0.92) this.aim("left", at[0] + PLATE[0] - 4, at[1] - 8, "hold", 0, 1.8);
        if (past(0.92, share, was) && this.plate) {
          this.give(this.plate, at, PLATE);
          this.hear("cup", at[0], { loud: 0.7 });
        }
      },
    };
  }
  /** The left hand, or the right one, waits where it hides nothing. */
  private apart(): void {
    this.aim("left", Math.min(326, this.look - 66), this.low + Math.sin(this.t * 1.1) * 1.5, "easy");
  }
  private aside(): void {
    this.aim("right", 478, this.low, "easy");
  }
  /** Fingers wet, so that it doesn't stick to them, and then a handful of rice. */
  private grab(fish: Fish): Step {
    const [wx, wy] = BENCH.water;
    const [tx, ty] = BENCH.tub;
    return {
      long: 1.75,
      look: 326,
      run: (share, was) => {
        this.aside();
        if (share < 0.28) this.aim("left", wx - 4, wy + 14 + Math.sin(this.t * 24) * 2, "easy", 0, 2.4);
        else if (share < 0.66) this.aim("left", tx + 8, ty + 26, share < 0.52 ? "wide" : "fist", 0, 2.2);
        else this.aim("left", 352, 74, "hold", 0.12, 2);
        if (past(0.24, share, was)) {
          this.hear("ice", wx, { loud: 0.25 });
          for (let drop = 0; drop < 7; drop++) this.crumbs.push({ x: wx - 8 + hash(drop, this.count) * 16, y: wy - 3, vx: (hash(drop, 3) - 0.5) * 70, vy: -50 - hash(drop, 4) * 50, left: 0.45, floor: wy + 12, colour: paint("#bfe4f0"), kind: "drop" });
        }
        if (past(0.6, share, was)) {
          this.ball = { at: "left", slip: [0, 0], fish, loose: 1, lay: -1 };
          this.hear("pat", tx, { loud: 0.6 });
        }
      },
    };
  }
  /** The fish goes on, and two fingers make one of the two. `spot`: where it goes then. */
  private press(which: number, fast = false): Step {
    const [px, py] = BENCH.plate;
    const to: Spot = [px + (which ? 8.4 : -8.4) * LARGE, py + 1];
    return {
      long: fast ? 2.3 : 2.9,
      look: 398,
      nod: 0.45,
      run: (share, was) => {
        const { ball } = this;
        if (!ball) return;
        const hold: Spot = [356, 66];
        const [bx, by] = [hold[0] - BALL[0], hold[1] + BALL[1]];
        this.aim("left", hold[0], hold[1], "hold", 0.12, 1.6);
        const last = this.slices[this.slices.length - 1];
        if (share < 0.2 && last) this.aim("right", last.x + 13, last.y + 24, "pinch", -0.1, 2.4);
        if (past(0.2, share, was) && last) {
          this.slices.pop();
          this.bit = { at: "right", slip: [0, 0], kind: "slice", fish: last.fish };
          this.hear("pat", last.x, { loud: 0.3 });
        }
        if (share >= 0.2 && share < 0.4) this.aim("right", bx + 26, by + 12, "pinch", -0.3, 2.3);
        if (past(0.4, share, was)) {
          this.bit = undefined;
          ball.lay = 0.5;
        }
        const beats = [0.46, 0.57, 0.68];
        let push = 0;
        for (const beat of beats) {
          push = Math.max(push, ease(share, beat - 0.05, beat) - ease(share, beat, beat + 0.05));
          if (past(beat, share, was)) {
            ball.lay = 1;
            ball.loose = Math.max(0, ball.loose - 0.36);
            this.hear("pat", bx, { loud: 0.7 });
          }
        }
        if (share >= 0.4 && share < 0.78) this.aim("right", bx + 33, by + 20 - push * 8, "point", -0.5, 2.6);
        else this.aside();
        if (share >= 0.76) {
          this.aim("left", to[0] + BALL[0], to[1] - BALL[1], "hold", 0.1, 2.2);
          if (past(0.95, share, was)) {
            this.ball = undefined;
            if (this.plate) {
              this.plate.dish.left = which ? 1 : 0.5;
              this.plate.dish.glazed = 0;
            }
            this.hear("cup", px, { loud: 0.3 });
          }
        }
      },
    };
  }
  private glaze(): Step {
    const [x, y] = BENCH.plate;
    return this.using("brush", 2.6, 404, (share) => {
      const { plate } = this;
      const at = lerp(-24, 26, share);
      this.aim("right", x + at + 12, y + 24 + Math.sin(share * 18) * 3, "pinch", 0, 2.2);
      if (plate) plate.dish.glazed = clamp(share * 1.2);
    }, 0.4);
  }
  /** Fire. Those who sit there like that most of all. */
  private burn(): Step {
    const [x, y] = BENCH.plate;
    return this.using("torch", 4, 416, (share, was) => {
      const { plate } = this;
      const on = share > 0.1 && share < 0.9;
      this.flame = on ? 1 : 0;
      if (past(0.1, share, was)) this.hear("torch", x, { long: 2.2 });
      this.aim("left", x - 62, y + 2, "hold", 0, 1.2);
      this.aim("right", x + 40 + Math.sin(share * 14) * 15, y + 12 + Math.cos(share * 9) * 3, "fist", 0, 1.7);
      if (plate) {
        plate.dish.torched = clamp((share - 0.12) * 1.1);
        plate.dish.glazed = clamp((share - 0.4) * 2);
      }
      if (past(0.5, share, was)) for (const one of this.diners) if (one.state === "sit") one.glad = 3;
    }, 0.3);
  }
  /** Over the belt to whoever asked for it, or onto it for whoever likes. */
  private serve(to?: Diner): Step {
    const seat = to ? STOOLS[to.stool]! : 400;
    return {
      long: 1.7,
      look: to ? lerp(400, seat, 0.75) : 400,
      run: (share, was) => {
        const { plate } = this;
        if (!plate) return this.palms();
        const [x, y] = typeof plate.at === "string" ? [seat, LEDGE] : plate.at;
        if (share < 0.24) {
          this.aim("left", x + PLATE[0] - 4, y - 8, "hold", 0, 2.2);
          this.aim("right", x - PLATE[0] + 4, y - 6, "hold", 0, 2.2);
        }
        if (past(0.24, share, was)) this.give(plate, "left", PLATE);
        if (share >= 0.24) {
          plate.to = SMALL * 1.1;
          this.aside();
          this.aim("left", seat + PLATE[0] * 0.8, (to ? LEDGE : RIDE) + 2, "hold", 0.1, 1.5);
        }
        if (past(0.84, share, was)) {
          const [px, py] = this.placeOf(plate, PLATE);
          const [wx, wy] = [px - this.size.width / 2 + this.cam, py - this.edge + this.bow * 20];
          if (to && this.diners.includes(to)) {
            this.hand(to, plate.dish, wx, wy, plate.size);
            to.wants = undefined;
            to.glad = 3;
            this.said.push(["thanks", { high: to.guest.voice, step: to.seed, side: this.sideOf(seat) }]);
          } else {
            // Between two others there is always room.
            const slot = Math.round((wx + this.went) / APART - 0.5) + 0.5;
            this.slots.set(slot, plate.dish);
            this.landed = { slot, slip: [wx - this.slotAt(slot), wy - RIDE], size: plate.size };
          }
          this.plate = undefined;
          this.hear("cup", seat, { loud: 0.8 });
        }
      },
    };
  }
  private landed: { slot: number; slip: Spot; size: number } | undefined;

  // Rolls.

  /** The mat comes onto the board, and is rolled out. */
  private unroll(fish: Fish): Step {
    const [hx, hy] = HOMES.mat;
    return {
      long: 1.9,
      look: 440,
      run: (share, was) => {
        this.apart();
        if (share < 0.32) this.aim("right", hx + 14, hy + 10, "wide", 0, 2);
        else if (share < 0.66) this.aim("right", 414, 80, "wide", 0, 1.8);
        else this.aim("right", 452, lerp(84, 106, ease(share, 0.68, 0.9)), "flat", 0, 2);
        if (past(0.32, share, was)) this.give(this.tools.mat, "right", HELD.mat);
        if (past(0.66, share, was)) {
          this.give(this.tools.mat, [400, 70], HELD.mat);
          this.roll = { fish, up: 1, leaf: 0, rice: 0, fills: 0, shape: "flat", cuts: 0, gone: 0 };
          this.hear("wipe", 400, { loud: 0.5 });
        }
        if (this.roll) this.roll.up = 1 - ease(share, 0.68, 0.92);
      },
    };
  }
  private leaf(): Step {
    const [x, y] = BENCH.nori;
    return {
      long: 1.3,
      look: 380,
      run: (share, was) => {
        this.aside();
        if (share < 0.36) this.aim("left", x - 4, y + 20, "pinch", 0, 2.2);
        else this.aim("left", 390, 96, "pinch", 0.1, 2);
        if (past(0.36, share, was)) {
          this.bit = { at: "left", slip: [0, 0], kind: "leaf", fish: "tuna" };
          this.hear("page", x, { loud: 0.4 });
        }
        if (past(0.86, share, was)) {
          this.bit = undefined;
          if (this.roll) this.roll.leaf = 1;
          this.hear("pat", 400, { loud: 0.4 });
        }
      },
    };
  }
  /** Both hands go over it, until it is white to the edge. */
  private spread(): Step {
    return {
      long: 2.4,
      look: 392,
      nod: 0.35,
      run: (share, was) => {
        this.ball = undefined;
        const x = lerp(362, 442, share);
        this.aim("left", x - 34 + Math.sin(this.t * 13) * 5, 103 + Math.cos(this.t * 13) * 3, "easy", 0.24, 2.2);
        this.aim("right", x + 34 + Math.sin(this.t * 13 + 2) * 6, 101 + Math.cos(this.t * 13 + 2) * 3, "easy", -0.24, 2.2);
        if (this.roll) this.roll.rice = share;
        for (const hit of [0.1, 0.3, 0.5, 0.7, 0.9]) if (past(hit, share, was)) this.hear("pat", x, { loud: 0.45 });
      },
    };
  }
  private fill(): Step {
    const [x, y] = BENCH.sticks;
    return {
      long: 2.7,
      look: 430,
      nod: 0.15,
      run: (share, was) => {
        this.apart();
        const second = share >= 0.5;
        const part = second ? (share - 0.5) * 2 : share * 2;
        const from: Spot = second ? [x + 8, y + 18] : [BENCH.cuts[0] + 13, BENCH.cuts[1] + 26];
        if (part < 0.36) this.aim("right", from[0], from[1], "pinch", 0, 2.4);
        else this.aim("right", 428, 98 + (second ? 5 : 0), "pinch", -0.1, 2.2);
        const [taken, laid] = second ? [0.68, 0.92] : [0.18, 0.42];
        if (past(taken, share, was)) {
          if (!second) this.slices = [];
          this.bit = { at: "right", slip: [0, 0], kind: second ? "sticks" : "slice", fish: this.roll?.fish ?? "tuna" };
        }
        if (past(laid, share, was)) {
          this.bit = undefined;
          this.hear("pat", 400, { loud: 0.4 });
        }
        if (this.roll) this.roll.fills = (share > 0.42 ? 1 : 0) + (share > 0.92 ? 1 : 0);
      },
    };
  }
  /** Over, a little tighter, and over again. */
  private wind(): Step {
    return {
      long: 3.1,
      look: 400,
      nod: 0.4,
      run: (share, was) => {
        const up = ease(share, 0.08, 0.6);
        const squeeze = Math.max(...[0.68, 0.78, 0.88].map((beat) => ease(share, beat - 0.04, beat) - ease(share, beat, beat + 0.04)));
        const y = lerp(108, 84, up) - squeeze * 3;
        this.aim("left", 352, y, "easy", 0.16, 2);
        this.aim("right", 448, y, "easy", -0.16, 2);
        if (this.roll) this.roll.up = up;
        if (past(0.1, share, was)) this.hear("wipe", 400, { loud: 0.6 });
        for (const beat of [0.68, 0.78, 0.88]) if (past(beat, share, was)) this.hear("pat", 400, { loud: 0.8 });
      },
    };
  }
  private unwrap(): Step {
    const [hx, hy] = HOMES.mat;
    return {
      long: 1.5,
      look: 430,
      run: (share, was) => {
        this.apart();
        if (share < 0.2) this.aim("right", 440, 66, "wide", 0, 2);
        else this.aim("right", hx + 14, hy + 10, "wide", 0, 1.9);
        if (past(0.2, share, was)) {
          this.give(this.tools.mat, "right", HELD.mat);
          if (this.roll) this.roll.shape = "log";
          this.hear("wipe", 420, { loud: 0.5 });
        }
        if (was < 1 && share >= 1) this.give(this.tools.mat, HOMES.mat, HELD.mat);
      },
    };
  }
  /** Five times down, and there are six. */
  private chop(): Step {
    return this.using("knife", 4.2, 408, (share, was) => {
      const at = share * 5;
      const one = Math.min(4, Math.floor(at));
      const x = 400 + 28 - one * 14;
      const down = ease(at - one, 0.4, 0.62) - ease(at - one, 0.72, 0.95);
      this.aim("left", x - 46, 74, "easy", 0.5, 1.8);
      this.aim("right", x + 6, 92 + down * 10 - 6, "fist", 0.05, 2.8);
      for (let cut = 0; cut < 5; cut++) if (past((cut + 0.62) / 5, share, was)) {
        if (this.roll) this.roll.cuts = cut + 1;
        this.hear("chop", x, { loud: 0.8 });
      }
    }, 0.4);
  }
  /** Two at a time onto the plate. */
  private lift(): Step {
    return {
      long: 3,
      look: 404,
      nod: 0.3,
      run: (share, was) => {
        this.apart();
        const at = share * 3;
        const one = Math.min(2, Math.floor(at));
        const part = at - one;
        const from = 400 + 28 - one * 28;
        if (part < 0.42) this.aim("right", from + 14, 94, "pinch", 0, 2.6);
        else this.aim("right", 408 + one * 8, 114, "pinch", -0.1, 2.6);
        for (let pair = 0; pair < 3; pair++) {
          if (past((pair + 0.36) / 3, share, was)) {
            if (this.roll) this.roll.gone = (pair + 1) * 2;
            this.bit = { at: "right", slip: [0, 0], kind: "roll", fish: this.roll?.fish ?? "tuna" };
          }
          if (past((pair + 0.86) / 3, share, was)) {
            this.bit = undefined;
            if (this.plate) this.plate.dish.left = (pair + 1) / 3;
            this.hear("cup", 400, { loud: 0.35 });
          }
        }
        if (was < 1 && share >= 1) this.roll = undefined;
      },
    };
  }

  // Small ships.

  private place(which: number): Step {
    const [px, py] = BENCH.plate;
    return {
      long: 1.7,
      look: 396,
      nod: 0.3,
      run: (share, was) => {
        const { ball } = this;
        const [bx, by] = [385, 72];
                if (share < 0.6) {
          this.aim("left", 356, 66, "hold", 0.12, 1.8);
          const push = Math.max(...[0.24, 0.42].map((beat) => ease(share, beat - 0.08, beat) - ease(share, beat, beat + 0.08)));
          this.aim("right", bx + 33, by + 20 - push * 8, "point", -0.5, 2.6);
        } else {
          this.aim("left", px + (which ? 13 : -13) + BALL[0], py - 6, "hold", 0.1, 2.2);
          this.aside();
        }
        for (const beat of [0.24, 0.42]) if (past(beat, share, was) && ball) {
          ball.loose = Math.max(0, ball.loose - 0.5);
          this.hear("pat", bx, { loud: 0.7 });
        }
        if (past(0.92, share, was)) {
          this.ball = undefined;
          if (this.plate) Object.assign(this.plate.dish, { left: which ? 1 : 0.5, wall: 0, heap: 0 });
          this.hear("pat", px, { loud: 0.4 });
        }
      },
    };
  }
  private wrap(): Step {
    const [x, y] = BENCH.nori;
    const [px, py] = BENCH.plate;
    return {
      long: 2.4,
      look: 384,
      nod: 0.25,
      run: (share, was) => {
        this.aside();
        if (share < 0.24) this.aim("left", x - 4, y + 20, "pinch", 0, 2.4);
        else {
          const round = ease(share, 0.4, 0.86);
          this.aim("left", px - 38 + Math.sin(round * Math.PI) * 6, py + 8 - round * 10, "pinch", 0.3, 2);
          this.aim("right", px + 34 - round * 6, py + 10 - Math.sin(round * Math.PI) * 12, "pinch", -0.3, 2);
        }
        if (past(0.24, share, was)) {
          this.bit = { at: "left", slip: [0, 0], kind: "leaf", fish: "tuna" };
          this.hear("page", x, { loud: 0.4 });
        }
        if (past(0.44, share, was)) this.bit = undefined;
        if (this.plate) this.plate.dish.wall = ease(share, 0.42, 0.84);
        if (past(0.84, share, was)) this.hear("pat", px, { loud: 0.4 });
      },
    };
  }
  private heap(): Step {
    const [rx, ry] = BENCH.roe;
    const [px, py] = BENCH.plate;
    return this.using("spoon", 4.4, 396, (share, was) => {
      const at = share * 2;
      const one = Math.min(1, Math.floor(at));
      const part = at - one;
      const x = px + (one ? 13 : -13);
      if (part < 0.4) this.aim("right", rx + 17, ry + 38 + Math.sin(part * 16) * 2, "pinch", 0, 2.4);
      else this.aim("right", x + 17, py + 23 + ease(part, 0.66, 0.78) * 3, "pinch", ease(part, 0.64, 0.8) * -0.12, 2.3);
      this.spoons = part > 0.34 && part < 0.78;
      for (let scoop = 0; scoop < 2; scoop++) {
        if (past((scoop + 0.34) / 2, share, was)) this.hear("bowl", rx, { loud: 0.4 });
        if (past((scoop + 0.78) / 2, share, was) && this.plate) {
          this.plate.dish.heap = (scoop + 1) / 2;
          this.hear("pat", x, { loud: 0.35 });
        }
      }
    }, 0.25);
  }
  private spoons = false;

  /** For the hand: a leaf, rice, what is long, and round it goes. */
  private horns(fish: Fish): Step[] {
    const [nx, ny] = BENCH.nori;
    const [tx, ty] = BENCH.tub;
    const [sx, sy] = BENCH.sticks;
    const held: Spot = [-34, 14];
    const at: Spot = [360, 70];
    return [
      {
        long: 1.1,
        look: 370,
        run: (share, was) => {
          this.aside();
          if (share < 0.4) this.aim("left", nx - 6, ny + 20, "hold", 0, 2.4);
          else this.aim("left", at[0], at[1], "hold", 0.1, 2);
          if (past(0.4, share, was)) {
            this.horn = { at: "left", slip: [0, 0], fish, round: 0, rice: 0, sticks: 0 };
            this.hear("page", nx, { loud: 0.5 });
          }
        },
      },
      {
        long: 1.9,
        look: 346,
        run: (share, was) => {
          this.aim("left", at[0], at[1], "hold", 0.1);
          if (share < 0.46) this.aim("right", tx + 22, ty + 22, share < 0.36 ? "wide" : "fist", -0.4, 2.1);
          else this.aim("right", at[0] + 48, at[1] + 6, "fist", -0.4, 2.2);
          if (past(0.42, share, was)) {
            this.ball = { at: "right", slip: [0, 0], fish, loose: 1, lay: -1 };
            this.hear("pat", tx, { loud: 0.5 });
          }
          if (past(0.84, share, was)) this.ball = undefined;
          if (this.horn) this.horn.rice = ease(share, 0.84, 1);
          if (past(0.88, share, was)) this.hear("pat", at[0], { loud: 0.6 });
        },
      },
      {
        long: 2.4,
        look: 390,
        run: (share, was) => {
          this.aim("left", at[0], at[1], "hold", 0.1);
          const second = share >= 0.5;
          const part = second ? (share - 0.5) * 2 : share * 2;
          const from: Spot = second ? [sx + 8, sy + 18] : [BENCH.cuts[0] + 13, BENCH.cuts[1] + 26];
          if (part < 0.42) this.aim("right", from[0], from[1], "pinch", 0, 2.4);
          else this.aim("right", at[0] + 46, at[1] - 6, "pinch", -0.3, 2.3);
          if (past(second ? 0.71 : 0.21, share, was)) {
            if (!second) this.slices = [];
            this.bit = { at: "right", slip: [0, 0], kind: second ? "sticks" : "slice", fish };
          }
          if (past(second ? 0.94 : 0.44, share, was)) this.bit = undefined;
          if (this.horn) this.horn.sticks = share > 0.94 ? 3 : share > 0.44 ? 1 : 0;
        },
      },
      {
        long: 1.8,
        look: 392,
        nod: 0.3,
        run: (share, was) => {
          this.aim("left", at[0], at[1] - Math.sin(share * Math.PI) * 6, "hold", 0.1 + Math.sin(share * Math.PI) * 0.2);
          this.aim("right", at[0] + 60 - ease(share, 0.1, 0.8) * 26, at[1] + 14 - Math.sin(share * Math.PI) * 16, "easy", -0.5, 2);
          if (this.horn) this.horn.round = ease(share, 0.1, 0.8);
          if (past(0.3, share, was)) this.hear("page", at[0], { loud: 0.5 });
          if (past(0.8, share, was)) this.hear("pat", at[0], { loud: 0.6 });
        },
      },
      {
        // Over into the other hand, for the plate.
        long: 0.5,
        look: 392,
        run: (share, was) => {
          this.aim("left", at[0], at[1], "hold", 0.1);
          this.aim("right", at[0] + 66, at[1], "hold", 0, 2.4);
          if (was < 1 && share >= 1 && this.horn) this.give(this.horn, "right", held);
        },
      },
      this.bring("cone", fish, [386, 88]),
      {
        long: 1,
        look: 396,
        run: (share, was) => {
          this.apart();
          this.aim("right", 386 + 34, 76, "hold", 0, 2.2);
          if (past(0.8, share, was)) {
            this.horn = undefined;
            if (this.plate) this.plate.dish.left = 1;
            this.hear("cup", 386, { loud: 0.4 });
          }
        },
      },
    ];
  }

  private brew(): Step {
    const [x, y] = BENCH.plate;
    const step = this.using("pot", 4.4, 540, (share, was) => {
      const { plate } = this;
      const pours = ease(share, 0.3, 0.42) - ease(share, 0.8, 0.9);
      this.tilt = pours * 0.62;
      this.aim("right", x + 58, y - 34 - pours * 8, "fist", 0, 1.5);
      this.aim("left", x - 38, y, "hold", 0, 1.4);
      if (past(0.42, share, was)) this.hear("pour", x, { long: 1.5 });
      if (plate && share > 0.42) plate.dish.left = clamp((share - 0.42) / 0.38);
    });
    return { ...step, run: (share, was) => ((this.look = lerp(540, 402, ease(share, 0.16, 0.34) - ease(share, 0.84, 0.95))), step.run(share, was)) };
  }

  // When nobody asked for anything.

  private hone(): Step {
    const [x, y] = BENCH.stone;
    return this.using("knife", 6.4, 300, (share, was) => {
      const far = Math.sin(this.t * 7);
      const show = ease(share, 0.8, 0.88);
      this.look = lerp(270, 380, show);
      this.aim("left", x - 8 + far * 14, y - 8, "flat", 0.5, 2);
      this.aim("right", lerp(x + 26 + far * 14, 420, show), lerp(y + 10, 50, show), "fist", lerp(-0.7, -0.15, show), 2);
      if (Math.floor((this.t * 7) / Math.PI) !== Math.floor(((this.t - 1 / 30) * 7) / Math.PI) && share < 0.8) this.hear("scratch", x, { loud: 0.4 });
      // Is it sharp? One hears it.
      if (past(0.88, share, was)) this.said.push(["chime", { loud: 0.35, step: 4 }]);
    });
  }
  private wipe(): Step {
    return {
      long: 3.6,
      look: this.cams[2],
      nod: 0.2,
      run: (share, was) => {
        this.apart();
        this.cloth = share < 1;
        const way = Math.sin(share * Math.PI);
        this.aim("right", 442 - share * 84 + Math.cos(this.t * 6.5) * 18 * way, 76 + Math.sin(this.t * 6.5) * 9 * way, "flat", -0.2, 2);
        for (const hit of [0.12, 0.36, 0.6, 0.82]) if (past(hit, share, was)) this.hear("wipe", 400, { loud: 0.7 });
      },
    };
  }
  private cloth = false;

  /** For somebody who has walked the whole way along the counter for it. */
  private feed(): Step[] {
    const [x, y] = lies("shrimp");
    return [
      {
        long: 1.5,
        look: 480,
        run: (share, was) => {
          this.apart();
          this.open = ease(share, 0.1, 0.34) - ease(share, 0.8, 1);
          this.aim("right", x + 14, y + 14, "pinch", 0, 2);
          if (past(0.6, share, was)) this.bit = { at: "right", slip: [0, 0], kind: "gift", fish: "shrimp" };
        },
      },
      {
        long: 2.4,
        look: 430,
        run: (share, was) => {
          this.apart();
          this.open = 0;
          this.aim("right", 460, 8 - ease(share, 0.3, 0.5) * 6, "pinch", -0.4, 1.7);
          if (past(0.56, share, was)) {
            this.bit = undefined;
            if (this.cat) this.cat.fed = this.t;
            this.hear("purr", 430, { long: 4 });
          }
          if (past(0.7, share, was)) for (let one = 0; one < 3; one++) this.crumbs.push({ x: 424 + one * 9, y: -58 - one * 5, vx: (one - 1) * 4, vy: -13, left: 1.5 + one * 0.2, floor: 999, colour: HEART, kind: "heart" });
        },
      },
      {
        long: 3,
        look: 420,
        run: () => {
          this.apart();
          this.aim("right", 452 + Math.sin(this.t * 5) * 9, -22, "flat", -0.5, 1.6);
        },
      },
    ];
  }

  /** All it takes for one of them. */
  private plan(job: Work, to?: Diner): Step[] {
    const fish = FISH[kindAt(this.count + 3, FISH.length, this.seed + 6)]!;
    const [first, second] = [this.grab(fish), this.grab(fish)];
    switch (job) {
      case "nigiri": {
        const burnt = fish === "salmon" || fish === "mackerel" || fish === "eel";
        return [this.fetch(fish), this.slice(2), this.away(), this.bring("nigiri", fish), first, this.press(0), second, this.press(1, true), burnt ? this.burn() : this.glaze(), this.serve(to)];
      }
      case "maki":
        return [this.fetch(fish), this.slice(1), this.away(), this.unroll(fish), this.leaf(), first, this.spread(), this.fill(), this.wind(), this.unwrap(), this.chop(), this.bring("maki", fish, [400, 98]), this.lift(), this.serve(to)];
      case "gunkan":
        return [this.bring("gunkan", "tuna"), first, this.place(0), second, this.place(1), this.wrap(), this.heap(), this.serve(to)];
      case "cone":
        return [this.fetch(fish), this.slice(1), this.away(), ...this.horns(fish), this.serve(to)];
      case "tea":
        return [this.bring("tea", "tuna"), this.brew(), this.serve(to)];
      case "cat":
        return this.feed();
      case "hone":
        return [this.hone()];
    }
  }

  private labour(dt: number): void {
    if (this.off) return;
    const asks = this.diners.find(({ wants, asked }) => wants && asked > 1.4);
    if (this.pause) {
      this.breaks(asks !== undefined && this.t - this.pause.since > (this.rides ? 9 : 5));
      if (!this.pause) {
        this.rides = undefined;
        this.rest = 0.7;
      }
      return;
    }
    if (this.carryOn(dt, asks ? 1.15 : 1.05)) return;
    this.doing = "none";
    this.cloth = false;
    this.flame = this.tilt = this.open = 0;
    this.atRest();
    const start = (job: Work, to?: Diner) => {
      this.doing = job;
      this.job = this.plan(job, to);
      this.made++;
      this.rest = 1.1;
    };
    if (this.cat && !this.cat.fed && this.t - this.cat.since > 5) return start("cat");
    if (asks?.wants) return start(asks.wants, asks);
    this.rest -= dt;
    if (this.rest > 0) return;
    const pick = hash(Math.floor(this.t * 3), this.seed + 9);
    this.rest = 1.2 + pick * 2.4;
    if (this.made > 2 && pick > 0.2 && !this.dark && !this.cat) {
      this.takeBreak(17 + pick * 12, "hello");
      this.made = 0;
      if (pick > 0.4) this.ride();
    } else if (pick < 0.2) start("hone");
    else if (pick < 0.55) this.job = [this.wipe()];
    // Nobody asked for it, but somebody will like it.
    else start(ORDERS[kindAt(this.count++ + this.seed, ORDERS.length, this.seed + 3)]!);
  }
  /** Up onto the belt, on a plate of its own. */
  private ride(): void {
    const actor = new Actor(this.who, [{ mood: "watch", for: 4, odds: 2 }, { mood: "wiggle", for: 4 }, { mood: "stretch", for: 3 }, { mood: "habit", for: 4 }], { x: 0, seed: this.seed + Math.floor(this.t) });
    actor.act("hello");
    this.rides = { actor, x: this.cams[2] + 20 };
  }

  // ── Time ────────────────────────────────────────────────────────────────

  protected override get meAt(): number {
    return this.rides ? this.sy(RIDE - 4) + this.leap : super.meAt;
  }
  override get glove(): { readonly x: number; readonly y: number } {
    if (this.pause && this.rides) return { x: clamp(this.sx(this.rides.x), 0, this.size.width), y: this.meAt + this.drop };
    return super.glove;
  }
  override poke(): void {
    if (this.pause && this.rides) return this.rides.actor.act("five");
    super.poke();
  }

  go(moment: Moment): void {
    const { dt, work } = moment;
    this.t += dt;
    this.at += dt / DAY;
    this.steps ??= work.steps;
    if (work.steps > this.steps) this.owed = Math.min(6, this.owed + work.steps - this.steps);
    this.steps = work.steps;
    if (work.edits > this.edits && this.t > dt * 1.5) {
      this.glad = 1;
      this.paid++;
      this.crumbs.push({ x: BENCH.cat[0] - 3, y: -74, vx: 0, vy: 10, left: 0.6, floor: BENCH.cat[1] - 10, colour: GOLD, kind: "coin" });
      this.hear("coin", BENCH.cat[0]);
    }
    this.edits = work.edits;
    this.glad = Math.max(0, this.glad - dt * 0.4);

    // Shut, and open again elsewhere.
    const { left } = this;
    const dark = left > 0 ? 1 - ease(left, ...NIGHT) : 1 - ease(-left, 0.6, 3.4);
    if ((dark > 0.05 && this.dark <= 0.05 && left > 0) || (dark < 0.5 && this.dark >= 0.5)) this.said.push(["switch", {}]);
    this.dark = dark;
    if (this.town !== this.index) {
      this.index = this.town;
      [this.hall, this.bench] = this.opens();
      this.diners = this.diners.filter(({ wants }) => wants);
      this.due = 2;
    }

    this.turn(dt);
    this.dine(dt);
    this.reaches(dt);
    this.gone = clamp(this.gone + (this.called ? dt : -dt) * 3.4);
    this.labour(dt);
    this.wave = Math.max(0, this.wave - dt);
    this.follow(dt, [...Object.values(this.tools), ...[this.plate, this.piece, this.ball, this.bit, this.horn].filter((one) => one !== undefined)]);
    if (this.plate) this.plate.size += (this.plate.to - this.plate.size) * (1 - Math.exp(-dt * 6));
    if (this.landed) {
      const fade = Math.exp(-dt * 7);
      this.landed = { slot: this.landed.slot, slip: [this.landed.slip[0] * fade, this.landed.slip[1] * fade], size: SMALL + (this.landed.size - SMALL) * fade };
    }
    for (const one of this.slices) {
      const near = 1 - Math.exp(-dt * 8);
      one.x += (one.to[0] - one.x) * near;
      one.y += (one.to[1] - one.y) * near;
    }
    this.scatter(dt);
    this.beast(dt);

    if (this.pause && this.pause.off === undefined && !this.called) {
      if (this.rides) this.rides.actor.go(moment, { side: this.sideOf(this.rides.x) });
      else this.me.go(moment, { side: this.sideOf(this.me.x) });
    }
    if (this.rides) {
      // Out on the one side, round the kitchen, and in again on the other.
      this.rides.x -= PACE * dt;
      const half = this.size.width / 2 + 30;
      if (this.rides.x < this.cam - half) this.rides.x += half * 2;
    }
    this.sounds(dt);
    this.tell(moment);
  }

  private beast(dt: number): void {
    if (!this.cat) {
      this.catDue -= dt;
      if (this.catDue < 0 && this.dark < 0.1 && !this.pause) this.cat = { since: this.t, x: this.cams[2] + this.size.width / 2 + 50, fed: 0 };
      return;
    }
    const leaves = (this.cat.fed > 0 && this.t - this.cat.fed > 9) || this.t - this.cat.since > 70;
    const to = leaves ? this.cams[2] + this.size.width / 2 + 60 : 430;
    const gap = to - this.cat.x;
    const was = this.cat.x;
    this.cat.x += Math.sign(gap) * Math.min(Math.abs(gap), 74 * dt);
    if (!leaves && was > 520 && this.cat.x <= 520) this.said.push(["cat", { loud: 0.5, side: 0.3 }]);
    if (leaves && Math.abs(gap) < 1) {
      this.cat = undefined;
      this.catDue = 220 + hash(Math.floor(this.t), 3) * 240;
    }
  }

  private sounds(dt: number): void {
    const { view } = this.hall.look;
    this.nextLevel -= dt;
    if (this.nextLevel < 0) {
      this.nextLevel = 1.2;
      const there = this.diners.filter(({ guest, state }) => state === "sit" && guest.odd !== "ghost").length;
      this.said.push(["murmur", { loud: clamp(there / 9) * 0.8 * (1 - this.dark) }], ["shower", { loud: view === "alley" ? 0.5 : 0 }]);
    }
    this.nextSmall -= dt;
    if (this.nextSmall > 0) return;
    const count = Math.floor(this.t * 7);
    this.nextSmall = 1.8 + hash(count, 2) * 5;
    const sitting = this.diners.filter(({ state }) => state === "sit");
    const one = sitting[Math.floor(hash(count, 5) * sitting.length)];
    if (one) {
      const how = { loud: 0.26 + hash(count, 6) * 0.22, side: this.sideOf(one.x), high: one.guest.voice, step: one.seed };
      this.said.push([(["sip", "clink", "laugh", "cup"] as const)[Math.floor(hash(count, 7) * 4)]!, how]);
    }
    const outside: Readonly<Partial<Record<typeof view, Noise>>> = { garden: "bird", harbour: "gull", sea: "bubble", snow: "owl", alley: "tram", train: "whistle" };
    if (hash(count, 8) > 0.76) this.said.push([outside[view]!, { loud: 0.2, side: hash(count, 9) - 0.5 }]);
  }

  // ── The picture ─────────────────────────────────────────────────────────

  paint(field: Field, away: boolean): void {
    this.called = away;
    const { t, edge, size, hall, bench, hands, tools } = this;
    const cam = clamp(this.cam, this.cams[0], this.cams[1]);
    const night = hourAt(this.at).night;
    const [wash, share] = [paint("#2a1638"), night * 0.16];
    const { drop } = this;
    hall.paint(field, { t, side: (cam - this.cams[2]) * 0.3, day: this.at, much: 0.35 });

    const lean = Math.round(this.bow * 20) - drop;
    const at = ([x, y]: Spot): Spot => [Math.round(size.width / 2 + x - cam), Math.round(edge + y - lean)];
    const row = [...this.diners].sort((a, b) => Number(a.state === "sit" || a.state === "pay") - Number(b.state === "sit" || b.state === "pay") || a.seed - b.seed);
    for (const one of row) this.somebody(field, one, at, wash, share);

    const [, by] = at([0, 0]);
    const { wood } = hall.look;
    belt(field, by, cam - size.width / 2, this.went, wood[1], wood[2]);
    for (const one of row) this.before(field, one, at);
    if (this.arm) this.tentacle(field, this.arm, at);
    for (const [slot, what] of this.slots) {
      const fresh = this.landed?.slot === slot ? this.landed : undefined;
      const [x, y] = at([this.slotAt(slot) + (fresh?.slip[0] ?? 0), RIDE + (fresh?.slip[1] ?? 0)]);
      if (x > -40 && x < size.width + 40) dish(field, what, x, y, fresh?.size ?? SMALL, t);
    }
    if (this.cat) {
      const [x, y] = at([this.cat.x, 4]);
      const still = Math.abs(this.cat.x - 430) < 1;
      moggy(field, x, y, t, { way: still ? 0 : this.cat.fed ? 1 : -1, pleased: this.cat.fed > 0 && still, size: 1.3, coat: "cream" });
    }
    if (this.rides && this.pause && !away) {
      const [x, y] = [this.sx(this.rides.x), this.meAt + drop];
      dish(field, { meal: "nigiri", fish: "tuna", plate: 4, left: 0 }, Math.round(x), at([0, RIDE])[1], SMALL, t);
      this.rides.actor.paint(field, y, { x });
    }

    bench.paint(field, Math.round(cam - size.width / 2), -lean, wash, share);
    this.onBench(field, at);
    if (this.pause && !this.rides && !away) this.me.paint(field, this.meAt + drop, { x: this.sx(this.me.x) });

    const under = this.under(away);
    const place = (thing: Kept, what: Spot): Spot => {
      const [x, y] = this.placeOf(thing, what);
      return [Math.round(x), Math.round(y + (typeof thing.at === "string" ? under : drop))];
    };
    const draw = {
      plate: () => {
        if (!this.plate) return;
        const [x, y] = place(this.plate, PLATE);
        dish(field, this.plate.dish, x, y, this.plate.size, t);
        if (this.plate.dish.meal === "tea" && this.plate.dish.left > 0.4) steam(field, x, y - 15 * this.plate.size - 2, t, { count: 5, high: 24, wide: 4 });
      },
      piece: () => this.piece && slab(field, ...place(this.piece, PLATE), this.piece.fish, 1.2, this.piece.cut),
      ball: () => this.ball && nigiri(field, ...place(this.ball, BALL), this.ball.fish, 1.06, { loose: this.ball.loose, lay: this.ball.lay }),
      horn: () => this.horn && cone(field, ...place(this.horn, [-34, 14]), this.horn.fish, 1.05, this.horn),
      bit: () => {
        if (!this.bit) return;
        const [x, y] = place(this.bit, [-13, -26]);
        if (this.bit.kind === "leaf") field.shape([[x - 13, y - 8], [x + 13, y - 8], [x + 15, y + 10], [x - 15, y + 10]], paint("#24382e"));
        else if (this.bit.kind === "sticks") for (const row of [0, 3]) field.rect(x - 22, y + row, 40, 2, row ? paint("#5aa04a") : paint("#a4dc80"));
        else if (this.bit.kind === "roll") for (const dx of [-7, 6]) wheel(field, x + dx, y + 8, this.bit.fish);
        else topping(field, x, y, this.bit.fish, this.bit.kind === "gift" ? 0.7 : 1, { flat: true });
      },
    };
    const things = [
      ...([["plate", this.plate], ["piece", this.piece], ["ball", this.ball], ["horn", this.horn], ["bit", this.bit]] as const).map(([kind, thing]) => ({ thing, paint: draw[kind], fist: false })),
      ...(Object.entries(tools) as [ToolId, Kept][]).map(([kind, thing]) => ({ thing, paint: () => this.tool(field, kind, ...place(thing, HELD[kind])), fist: GRIP[kind] === "fist" })),
    ];
    for (const { thing, paint: show } of things) if (thing && typeof thing.at !== "string") show();

    // The left hand, and then the right one over it.
    for (const side of ["left", "right"] as const satisfies ReadonlyArray<Side>) {
      const has = things.filter(({ thing }) => thing?.at === side);
      if (side === "right" && this.cloth) {
        const { x, y } = hands.right;
        field.shape([[x - 20, y - 24 + under], [x + 22, y - 28 + under], [x + 28, y + 6 + under], [x - 24, y + 10 + under]], CLOTH);
        for (const line of [-0.4, 0.2]) field.line(x + line * 40, y - 25 + under, x + line * 44, y + 8 + under, WHITE);
      }
      this.grip(field, hands[side], under, has.length ? () => has.forEach((one) => one.paint()) : undefined, has.some(({ fist }) => fist));
    }
    if (this.tilt > 0.3 && tools.pot.at === "right" && this.plate) {
      const [lx, ly] = ware(field, "pot", -900, -900, t, this.tilt);
      const [px, py] = place(tools.pot, HELD.pot);
      const [cx, cy] = place(this.plate, PLATE);
      const [fx, fy] = [px + lx + 900, py + ly + 900];
      for (let y = Math.round(fy); y < cy - 20; y++) field.rect(lerp(fx, cx, Math.sqrt(clamp((y - fy) / Math.max(1, cy - 20 - fy)))), y, 2, 1, paint("#b8d06a"));
    }
    if (this.flame > 0 && this.plate) field.glow(...place(this.plate, PLATE), 60, paint("#ffb85a"), 0.35 + Math.sin(t * 31) * 0.08);
    this.falling(field, at);
    field.veil(paint("#0e1030"), this.dark * 0.62);
  }

  private tool(field: Field, kind: ToolId, x: number, y: number): void {
    if (kind === "mat") {
      if (this.roll?.shape !== "flat") return typeof this.tools.mat.at === "string" ? this.rolled(field, x, y) : undefined;
      if (typeof this.tools.mat.at === "string") return this.rolled(field, x, y);
      const { fish, up, leaf, rice, fills } = this.roll;
      mat(field, x, y + 24, up);
      if (leaf) sheet(field, x, y + 24, rice, fills, fish, up);
      if (leaf && up > 0.02) mat(field, x, y + 24, up);
      return;
    }
    ware(field, kind, x, y, this.t, kind === "torch" ? this.flame : kind === "pot" ? this.tilt : kind === "spoon" ? Number(this.spoons) : 0);
  }
  private rolled(field: Field, x: number, y: number): void {
    for (let row = 0; row < 11; row++) field.run(x - 44, x + 44, y - 10 + row, row % 3 === 0 ? paint("#a08a50") : row < 4 ? paint("#f0dca4") : paint("#d4bc7c"));
    for (const cord of [-27, 0, 27]) field.rect(x + cord, y - 10, 1, 11, WHITE);
  }

  /** What changes on the counter by itself. */
  private onBench(field: Field, at: (spot: Spot) => Spot): void {
    const { t } = this;
    // Where something is missing there is ice.
    if (this.piece) {
      const [x, y] = at(lies(this.piece.fish));
      field.rect(x - 16, y - 12, 33, 13, paint("#dceef6"));
      for (let one = 0; one < 9; one++) field.rect(x - 14 + hash(one, 3) * 26, y - 8 + hash(one, 4) * 7, 3, 2, one % 2 ? WHITE : paint("#a8c8d8"));
    }
    const [mx, my] = at(BENCH.mat);
    if (this.tools.mat.at !== HOMES.mat) for (let row = -10; row < 1; row++) field.run(mx - 44, mx + 44, my + row, paint("#e2c492"));
    pane(field, ...at(BENCH.case), this.open);
    const quick = this.glad > 0 ? 9 : 2.6;
    lucky(field, ...at(BENCH.cat), Math.sin(t * quick), this.glad);
    if (this.roll?.shape === "log") log(field, ...at([400, 76]), this.roll.fish, this.roll.cuts, this.roll.gone);
    for (const { x, y, fish } of this.slices) topping(field, ...at([x, y]), fish, 1, { flat: true });
    const [px, py] = at([BENCH.pot[0] - 50, BENCH.pot[1] - 12]);
    if (typeof this.tools.pot.at !== "string") steam(field, px, py, t, { count: 4, high: 20, wide: 3 });
  }

  private somebody(field: Field, one: Diner, at: (spot: Spot) => Spot, wash: Paint, share: number): void {
    const { t } = this;
    const { guest, seed, state, has, since } = one;
    const [x, y] = at([one.x, 0]);
    if (x < -50 || x > field.width + 50) return;
    const blink = wrap(t + hash(seed, 3) * 5, 3.4 + hash(seed, 2) * 2) < 0.13;
    if (state === "in" || state === "out") return person(field, guest, x, y + 12, 12, { turn: (state === "in") === (STOOLS[one.stool]! > one.x) ? 1 : -1, walk: one.steps, t, wash, share, blink });
    const up = ease(since, 0, 0.5);
    const part = wrap(one.bite, 1);
    const lift = has && has.meal !== "tea" ? ease(part, 0.3, 0.52) - ease(part, 0.62, 0.8) : 0;
    const drinks = has?.meal === "tea" ? ease(part, 0.3, 0.5) - ease(part, 0.76, 0.9) : 0;
    const idle = (["talk", "stand", "phone", "talk", "stand"] as const)[Math.floor(hash(seed, Math.floor(t / 7)) * 5)]!;
    const mate = this.diners.find((other) => other !== one && other.state === "sit" && Math.abs(other.stool - one.stool) === 1);
    const doing: Doing = has && has.meal !== "tea" ? "eat" : one.wants && one.asked < 1.6 ? "wave" : one.glad > 1.6 && !has ? "wave" : idle === "talk" && !mate ? "stand" : idle;
    const talks = (one.wants !== undefined && one.asked < 1.4 && Math.sin(t * 17) > -0.3) || (doing === "talk" && Math.sin(t * 0.7 + seed) > 0.1 && Math.sin(t * 8.5 + seed) > -0.2) || (has !== undefined && part > 0.62 && part < 0.95 && Math.sin(t * 15) > 0.3);
    const eyes: Spot = has ? [0, lift > 0.2 ? 0 : -1] : one.wants ? [clamp((this.hands.right.x - x) / 90, -1, 1), -1] : [wrap(t, 6) < 3 ? -0.7 : 0.7, -1];
    person(field, guest, x, y + lerp(12, 22, up), 13, {
      sits: true, doing, talks, blink, t, wash, share, look: eyes, lift, glad: one.glad > 0,
      turn: doing === "talk" && mate ? (mate.stool > one.stool ? 1 : -1) : 0,
      ...(has ? { holds: lift > 0.02 && part < 0.64 ? MOUTHFUL[has.fish] : WHITE } : {}),
    });
    if (drinks > 0 && has) dish(field, { ...has, left: 0.5 }, x + 4, y + LEDGE - drinks * 44, SMALL);
    if (one.wants && one.asked > 0.4) this.thought(field, x, y - 108, one.wants, ease(one.asked, 0.4, 0.65));
  }
  /** What it has before it. */
  private before(field: Field, one: Diner, at: (spot: Spot) => Spot): void {
    if (one.state === "in" || one.state === "out") return;
    const seat = STOOLS[one.stool]!;
    const [sx, sy] = at([seat + 27, LEDGE]);
    for (const [index, plate] of one.stack.entries()) dish(field, { meal: "nigiri", fish: "tuna", plate, left: 0 }, sx, sy - index * 3, 0.5);
    if (!one.has) return;
    const [dx, dy, large] = one.slip;
    const [x, y] = at([seat + dx - 3, LEDGE + dy]);
    const part = wrap(one.bite, 1);
    if (one.has.meal === "tea" && part > 0.3 && part < 0.9) return;
    dish(field, one.has, x, y, large, this.t);
  }
  private thought(field: Field, head: number, y: number, want: Work, pop: number): void {
    // It stands beside the head, where there is room for it.
    const side = head + 62 > field.width ? -1 : 1;
    const x = head + side * 38;
    const r = Math.round(18 * pop);
    if (r < 4) return;
    const cy = Math.max(22, y);
    for (const [grow, ink] of [[1, DARK], [0, WHITE]] as const) {
      field.oval(x, cy, r + 2 + grow, r + grow - 1, ink);
      field.shape([[x - side * r * 0.8, cy + r * 0.2], [x - side * r * 0.3, cy + r * 0.86], [x - side * (r + 7 + grow * 2), cy + r * 0.86 + grow]], ink);
    }
    if (pop < 1) return;
    dish(field, { meal: want as Meal, fish: "salmon", plate: 0, left: 1 }, x, cy + (want === "tea" ? 8 : 9), 0.68, this.t);
  }

  /** It has eight of them, and is only a little ashamed. */
  private tentacle(field: Field, { stool, since, has }: NonNullable<Chef["arm"]>, at: (spot: Spot) => Spot): void {
    const age = this.t - since;
    const [x, foot] = at([STOOLS[stool]!, -28]);
    const up = has ? (age < 13.6 ? 1 - ease(age, 12.4, 13.6) : ease(age, 15.6, 16.6) - ease(age, 18.2, 19)) : ease(age, 0, 1.2) - ease(age, 12.6, 13.8);
    if (up < 0.02) return;
    const [skin, lit, cup] = paints("#c8508a", "#f08ab8", "#ffd4e8") as [Paint, Paint, Paint];
    const tall = 62 * up;
    let tip: Spot = [x, foot];
    for (let step = 0; step <= 30; step++) {
      const along = step / 30;
      const curl = Math.max(0, along - 0.62) / 0.38;
      const px = x + Math.sin(along * 3.2 + this.t * 1.6) * 9 * along - curl * 15;
      const py = foot - Math.min(tall, along * 74 * up) + curl ** 2 * 26 * up;
      const r = lerp(8, 2.6, along);
      field.disc(px, py, r + 1, mix(skin, DARK, 0.4));
      field.disc(px, py, r, skin);
      field.disc(px - r * 0.3, py - r * 0.2, r * 0.5, lit);
      if (step % 4 === 2 && along < 0.94) field.oval(px + r * 0.5, py, r * 0.42, r * 0.36, cup);
      tip = [px, py];
    }
    // It isn't to be seen under where they sit.
    const { width } = field;
    for (let row = 0; row < 10; row++) for (let column = -12; column <= 12; column++) if (x + column >= 0 && x + column < width) field.put(x + column, foot + 1 + row, row < 2 ? paint("#262832") : paint("#3c3e4a"));
    if (has) dish(field, has, tip[0], tip[1] + 6, SMALL, this.t);
    if (has && age > 16.4 && age < 18.4) field.art([".RR.RR.", "RwRRRRR", "RRRRRRR", ".RRRRR.", "..RRR..", "...R..."], tip[0] - 3, tip[1] - 34, { R: HEART, w: WHITE });
  }

  private falling(field: Field, at: (spot: Spot) => Spot): void {
    for (const { x, y, kind, colour, left } of this.crumbs) {
      const [px, py] = at([x, y]);
      if (kind === "coin") {
        const wide = Math.abs(Math.cos(this.t * 16)) * 4;
        field.oval(px, py, wide + 1, 4.4, paint("#a8781c"));
        field.oval(px, py, wide, 3.6, colour);
      } else if (kind === "heart") {
        if (left > 0.15) field.art([".RR.RR.", "RwRRRRR", "RRRRRRR", ".RRRRR.", "..RRR..", "...R..."], px - 3, py, { R: colour, w: WHITE });
      } else field.rect(px, py, 2, kind === "drop" ? 2 : 1, colour);
    }
  }
}

/** What is between the sticks. */
const MOUTHFUL: Readonly<Record<Fish, Paint>> = Object.fromEntries(FISH.map((fish, index) => [fish, paints("#cc3444", "#f5813f", "#f8e4e0", "#a8bccc", "#f8cc4c", "#ffd4bc", "#8a4c20")[index]!])) as Record<Fish, Paint>;

export const SUSHI = {
  id: "sushi",
  name: "Once round the counter",
  about: "A sushi place from behind its counter: cut it, press it, roll it, set it on fire, and over the belt with it. Every day another view, one of them from under the sea. On its break the glove takes a plate and goes round as well.",
  work: "Every step sends a plate with a flag along the belt, and every file changed puts a coin before the lucky cat.",
  begin: (size: Size, glove: Glove, seed: number, day?: number): Show => new Chef(size, glove, seed, day),
} as const satisfies Scene;
