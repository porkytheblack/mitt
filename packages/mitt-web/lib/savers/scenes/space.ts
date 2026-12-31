import type { Glove } from "../../mitt/gloves";
import { clamp, ease, Field, hash, lerp, mix, noise, paint, paints, wrap, type Paint } from "../field";
import type { Hand } from "../hands";
import { kindAt } from "../pieces";
import type { Moment, Scene, Show, Size } from "../scene";
import { kept, past, Worker, type Kept, type Spot, type Step } from "../worker";
import { guestOf, person } from "./guests";
import { helmet } from "./helmet";
import { Dark, Orbit } from "./orbit";
import { BAD, BOLTS, BOX, bulb, card, gear, GOOD, NIGHT, PLACE, PORTS, Station, stray, STRAYS, type Gear, type Stray } from "./station";

// Out for a walk: one floats at the side of a station with a list of what is
// broken, and the Earth goes by under all of it. A day is over in a few
// minutes here. Nothing falls down, so whatever is let go of has to be caught.

const DAY = 260;
const WHITE = paint("#ffffff");
const DARK = paint("#15141f");
const [STEEL, STEEL_LIT, STEEL_DIM, SILVER, GOLD] = paints("#9aa3b4", "#d4dbe6", "#646c7e", "#c3cad6", "#e0a23a") as [Paint, Paint, Paint, Paint, Paint];
const DUST = paint("#a08a6a");

type Job = "board" | "leak" | "wing" | "cables" | "bulb" | "photo" | "stray";
const JOBS: ReadonlyArray<Job> = ["board", "stray", "wing", "cables", "leak", "photo", "bulb"];
const SAYS: Readonly<Record<Job | "none", string>> = { board: "SWAP BOARD", leak: "FIX LEAK", wing: "CLEAN WING", cables: "CABLES", bulb: "NEW BULB", photo: "SMILE!", stray: "WHAT IS THAT?", none: "ENJOY THE VIEW" };

/** Where the tools are in a hand, from the middle of its palm. */
const HELD: Readonly<Record<Gear, Spot>> = { drill: [0, -14], wrench: [0, -12], tape: [-14, -12], cloth: [-3, -12], camera: [-22, -2] };
const HOME: Readonly<Record<Gear, Spot>> = { drill: PLACE.drill, wrench: PLACE.wrench, tape: PLACE.tape, cloth: PLACE.cloth, camera: PLACE.camera };
const GEAR: ReadonlyArray<Gear> = ["wrench", "tape", "cloth", "drill", "camera"];
const LOAD: Spot = [-10, -26];

/** Something loose: a board, a bulb, or what came by. */
interface Load extends Kept {
  what: "board" | "bulb" | Stray;
  worn: boolean;
  turn: number;
  spin: number;
  /** Where it goes, let go of, and how fast. */
  drift?: [x: number, y: number];
  since: number;
}
/** What is to be seen far off. */
interface Far {
  readonly kind: "satellite" | "saucer" | "meteor" | "cow" | "walker";
  readonly since: number;
  readonly seed: number;
}
const FARS: ReadonlyArray<Far["kind"]> = ["satellite", "meteor", "walker", "saucer", "meteor", "cow"];
const STAYS: Readonly<Record<Far["kind"], number>> = { satellite: 34, saucer: 15, meteor: 1.6, cow: 40, walker: 38 };

/** The wing one can reach: so many cells of dust. */
const CELLS = { wide: 16, high: 9 } as const;

class Walk extends Worker<"ice" | "bit" | "heart"> {
  private readonly orbit: Orbit;
  private readonly sky: Dark;
  private readonly station: Station;
  private readonly far: { until: number; one: Far | undefined; count: number };
  protected override readonly sway = 15;
  protected override readonly quick = 1.7;
  protected override readonly fall = 0;

  private seconds = 0;
  private steps: number | undefined;
  private edits = 0;
  private unfolds = 1;
  private number: number;
  private doing: Job | "none" = "none";
  private rest = 2;
  private since = 0;

  private readonly tools: Record<Gear, Kept> = { drill: kept(HOME.drill), wrench: kept(HOME.wrench), tape: kept(HOME.tape), cloth: kept(HOME.cloth), camera: kept(HOME.camera) };
  private drills = false;
  private readonly bolts = [0, 0, 0, 0];
  private lid = 0;
  private readonly boards: { worn: boolean; out: number }[] = [{ worn: false, out: 0 }, { worn: false, out: 0 }, { worn: false, out: 0 }];
  private slot = 0;
  private wheel = 0;
  private leaks = 0;
  private patch = 0;
  private readonly dust = new Float32Array(CELLS.wide * CELLS.high);
  private gleam = 0;
  private readonly plugs = [0, 4];
  private cable: { which: number; side: "left" | "right" } | undefined;
  private runs = 0;
  private lamp = { there: true, worn: false, on: 1 };
  private readonly loads: Load[] = [];
  private flash = 0;
  private snap = false;
  private readonly photos: { readonly picture: Field; readonly tilt: number }[] = [];

  private breath = 0;
  private breathes = 0;
  private fog = 0;
  private effort = 0;
  private nextTalk = 5;
  private talks = 0;
  private waves = 0;

  constructor(size: Size, glove: Glove, seed: number, day?: number) {
    const { width, height } = size;
    const wide = width > height;
    const edge = Math.round(height * (wide ? 0.55 : 0.58));
    const [low, high] = [width / 2 - 20, 800 - width / 2];
    const home = low < high ? clamp(392, low, high) : (low + high) / 2;
    super({
      size, glove, seed, edge, suit: true,
      day: day ?? hash(seed, 1) * 0.4,
      cams: [Math.min(low, home), Math.max(high, home), home],
      from: home - 30,
      errands: [
        { mood: "watch", for: 5, at: home - 40, odds: 2 },
        { mood: "wiggle", for: 4, at: home + 20, odds: 1 },
        { mood: "yoyo", for: 6, at: home - 10, odds: 1.6 },
        { mood: "habit", for: 4, at: home + 30, odds: 1.4 },
        { mood: "flag", for: 5, at: home, odds: 1 },
        { mood: "perch", for: 6, at: home - 50, odds: 1 },
        { mood: "read", for: 6, at: home + 40, odds: 0.8 },
        { mood: "stretch", for: 3, odds: 1 },
      ],
    });
    this.sky = new Dark(width, Math.round(height * 0.4), seed);
    this.orbit = new Orbit(width, height, seed, Math.round(height * (wide ? 0.2 : 0.17)), wide ? width * 1.28 : width * 2);
    this.station = new Station(height, edge, seed);
    this.number = Math.floor(hash(seed, 21) * 70);
    this.far = { until: 9 + hash(seed, 22) * 12, one: undefined, count: 0 };
    for (let cell = 0; cell < this.dust.length; cell++) this.dust[cell] = 0.35 + hash(cell, seed) * 0.4;
  }

  // ── Where it is ─────────────────────────────────────────────────────────

  /** It never keeps still out here. */
  private get lift(): number {
    return (Math.sin(this.t * 0.46) * 3.4 + (noise(this.t / 7, this.seed + 3) - 0.5) * 7) * this.inside;
  }
  protected override sy(y: number): number {
    return super.sy(y) + this.lift;
  }
  protected override get low(): number {
    return Math.min(92, this.size.height - this.edge - 18);
  }
  protected override get stand(): number {
    return Math.min(56, this.size.height - this.edge - 44);
  }
  /** One holds on to the rail with the left, and the right is free. */
  protected override palms(left = 0, right = 0): void {
    if (!left) this.aim("left", this.look - 70, this.low + 4, "fist", 0.05);
    if (!right) this.aim("right", this.look + 70, this.low - 6 + Math.sin(this.t * 0.9) * 4, "easy", Math.sin(this.t * 0.6) * 0.08);
  }
  private get night(): number {
    return Orbit.dark(this.at);
  }

  // ── What is to be done ──────────────────────────────────────────────────

  private take(kind: Gear, haste = 1.5): Step {
    const [x, y] = HOME[kind];
    const [dx, dy] = HELD[kind];
    return {
      long: 1, look: lerp(x, this.look, 0.4),
      run: (share, was) => {
        this.palms(0, 1);
        this.aim("right", x - dx, y - dy, kind === "drill" || kind === "wrench" ? "fist" : "pinch", 0, haste);
        if (past(0.72, share, was)) {
          this.give(this.tools[kind], "right", HELD[kind]);
          this.hear("latch", x, { loud: 0.5 });
        }
      },
    };
  }
  private back(kind: Gear): Step {
    const [x, y] = HOME[kind];
    const [dx, dy] = HELD[kind];
    return {
      long: 1, look: lerp(x, this.cams[2], 0.5),
      run: (share, was) => {
        this.palms(0, 1);
        this.aim("right", x - dx, y - dy, kind === "drill" || kind === "wrench" ? "fist" : "pinch", 0, 1.5);
        if (past(0.86, share, was)) {
          this.give(this.tools[kind], HOME[kind], HELD[kind]);
          this.hear("latch", x, { loud: 0.4 });
        }
      },
    };
  }
  private bolt(index: number, out: boolean): Step {
    const [bx, by] = PLACE.box;
    const [dx, dy] = BOLTS[index]!;
    return {
      long: 1.55, look: bx,
      run: (share, was) => {
        this.palms(0, 1);
        const turns = share > 0.4 && share < 0.88;
        this.aim("right", bx + dx, by + dy + 52 - (turns ? 2 : 0), "fist", 0, 1.9);
        if (past(0.38, share, was)) this.hear("drill", bx + dx, { loud: 0.8, long: 1.2 });
        this.drills = turns;
        if (turns) this.bolts[index] = out ? clamp((share - 0.4) / 0.48) : 1 - clamp((share - 0.4) / 0.48);
        if (share >= 1) this.drills = false;
      },
    };
  }
  /** Up with it, or shut. */
  private swing(open: boolean): Step {
    const [bx, by] = PLACE.box;
    return {
      long: 1.5, look: bx,
      run: (share, was) => {
        this.palms(0, 1);
        const part = ease(share, 0.32, 0.86);
        this.lid = open ? part : 1 - part;
        const y = lerp(by + BOX.high, by - BOX.high - 26, this.lid);
        this.aim("right", bx + 12, y + 8, "pinch", 0, 1.7);
        if (past(open ? 0.34 : 0.84, share, was)) this.hear("latch", bx);
        if (open && past(0.5, share, was) && this.boards[this.slot]!.worn) this.said.push(["radio", { step: this.number, high: 1.05, long: 1.2, loud: 0.8 }]);
      },
    };
  }
  private slotAt(slot: number): Spot {
    return [PLACE.box[0] - 34 + slot * 34, PLACE.box[1]];
  }
  /** The burnt one comes out, and is let go of: the arm will see to it. */
  private pull(): Step {
    const slot = this.number % 3;
    return {
      long: 2.6, look: PLACE.box[0], nod: 0.5,
      run: (share, was) => {
        this.palms(0, 1);
        const [x, y] = this.slotAt(slot);
        const board = this.boards[slot]!;
        if (share < 0.3) this.aim("right", x + 10, y - 2, "pinch", 0, 1.6);
        if (past(0.3, share, was)) {
          this.loads.push({ ...kept([x, y]), what: "board", worn: true, turn: 0, spin: 0, since: this.t });
          this.give(this.loads.at(-1)!, "right", LOAD);
          board.out = 1;
          this.hear("plug", x);
        }
        if (share >= 0.3) this.aim("right", lerp(x + 10, x + 46, ease(share, 0.3, 0.7)), lerp(y - 2, -8, ease(share, 0.3, 0.7)), share < 0.84 ? "pinch" : "wide", 0.1, 1.3);
        if (past(0.84, share, was)) this.letGo(14, -26, 0.5);
      },
    };
  }
  private letGo(vx: number, vy: number, spin: number): void {
    const load = this.loads.find(({ at }) => at === "right" || at === "left");
    if (!load) return;
    const [x, y] = this.placeOf(load, LOAD);
    load.at = [x - this.size.width / 2 + this.cam, y - this.sy(0)];
    load.slip = [0, 0];
    load.drift = [vx, vy];
    load.spin = spin;
    load.since = this.t;
  }
  /** Something new, out of the bag. */
  private fetch(what: Load["what"]): Step {
    const [x, y] = PLACE.spare;
    return {
      long: 1.2, look: lerp(x, this.look, 0.3),
      run: (share, was) => {
        this.palms(0, 1);
        this.aim("right", x + 10, y + 22, "pinch", 0, 1.6);
        if (past(0.72, share, was)) {
          this.loads.push({ ...kept(PLACE.spare), what, worn: false, turn: 0, spin: 0, since: this.t });
          this.give(this.loads.at(-1)!, "right", LOAD);
          this.hear("switch", x, { loud: 0.6 });
        }
      },
    };
  }
  private push(): Step {
    const slot = this.number % 3;
    return {
      long: 2.2, look: PLACE.box[0], nod: 0.5,
      run: (share, was) => {
        this.palms(0, 1);
        const [x, y] = this.slotAt(slot);
        const board = this.boards[slot]!;
        this.aim("right", x + 10, y + 26 - (share > 0.5 ? 0 : 14 * (1 - ease(share, 0.36, 0.5))), share < 0.6 ? "pinch" : "flat", 0, 1.5);
        if (past(0.54, share, was)) {
          this.loads.pop();
          Object.assign(board, { worn: false, out: 0 });
          this.hear("plug", x);
        }
        if (past(0.72, share, was)) this.hear("blip", x, { kind: 4 });
      },
    };
  }
  private good(): Step {
    return {
      long: 1.5, look: this.cams[2],
      run: (share, was) => {
        this.palms(0, 1);
        this.aim("right", this.look + 52, 34, share > 0.2 ? "good" : "easy", -0.2, 1.2);
        if (past(0.3, share, was)) {
          this.waves = 4;
          this.said.push(["radio", { step: this.number + 5, high: 1.2, long: 1.3, loud: 0.8 }]);
          this.talks = this.t + 1.5;
        }
      },
    };
  }

  /** The wheel on the pipe: shut, or open again. */
  private valve(shut: boolean): Step {
    const [x, y] = PLACE.valve;
    return {
      long: 2.6, look: x + 50,
      run: (share, was) => {
        this.palms(0, 1);
        const turn = ease(share, 0.24, 0.92) * Math.PI * 2.2 * (shut ? 1 : -1);
        if (share > 0.2) this.wheel += (shut ? 1 : -1) * Math.max(0, share - was) * 7.4;
        // It takes hold again and again.
        const part = wrap(turn, 1.4) / 1.4 - 0.5;
        this.aim("right", x + Math.sin(part * 1.6) * 17, y + 13 - Math.cos(part * 1.6) * 12, share < 0.16 ? "wide" : "fist", part * 0.8, 1.9);
        for (const at of [0.3, 0.5, 0.7]) if (past(at, share, was)) this.hear("lock", x, { loud: 0.6 });
        if (shut) this.leaks = Math.min(this.leaks, 1 - ease(share, 0.3, 0.95));
      },
    };
  }
  private mend(): Step {
    const [x, y] = PLACE.leak;
    return {
      long: 3.8, look: x + 20, nod: 0.4,
      run: (share, was) => {
        this.palms(1, 1);
        const round = share * 15;
        this.aim("left", x - 30, y + 14, "pinch", 0.3);
        this.aim("right", x + 14 + Math.cos(round) * 8, y + 12 + Math.sin(round) * 13, "pinch", -0.2, 2.4);
        this.patch = clamp((share - 0.08) / 0.8);
        for (const at of [0.1, 0.36, 0.62]) if (past(at, share, was)) this.hear("tape", x);
      },
    };
  }
  private pat(x: number, y: number): Step {
    return {
      long: 0.9, look: x,
      run: (share, was) => {
        this.palms(0, 1);
        const down = Math.abs(Math.sin(share * Math.PI * 2));
        this.aim("right", x + 4, y + 16 - (1 - down) * 10, "flat", 0, 2.4);
        for (const at of [0.25, 0.75]) if (past(at, share, was)) this.hear("thud", x, { loud: 0.35, kind: 1 });
      },
    };
  }
  private wipe(): Step {
    const [x, y] = PLACE.array;
    return {
      long: 6, look: x - 20,
      run: (share, was) => {
        this.palms(0, 1);
        const lane = Math.min(3, Math.floor(share * 4));
        const part = share * 4 - lane;
        const over = lane % 2 ? 1 - part : part;
        const [cx, cy] = [x - 58 + ease(over) * 112, y - 30 + lane * 19];
        this.aim("right", cx + 3, cy + 14, "flat", 0, 2.1);
        for (let row = 0; row < CELLS.high; row++) for (let column = 0; column < CELLS.wide; column++) {
          const [px, py] = [x - 62 + (column + 0.5) * 7.75, y - 40 + (row + 0.5) * 9];
          if (Math.abs(px - cx) < 13 && Math.abs(py - cy) < 12 && this.dust[row * CELLS.wide + column]! > 0) {
            this.dust[row * CELLS.wide + column] = 0;
            if (hash(row, column) > 0.4) this.crumbs.push({ x: px, y: py, vx: (hash(row, 3) - 0.3) * 40, vy: -14 - hash(column, 3) * 30, left: 1.6 + hash(column, row), floor: 999, colour: DUST, kind: "bit" });
          }
        }
        for (const at of [0.06, 0.31, 0.56, 0.81]) if (past(at, share, was)) this.hear("wipe", cx);
        if (past(0.97, share, was)) {
          this.dust.fill(0);
          this.gleam = 1;
          this.hear("blip", x, { kind: 7 });
        }
      },
    };
  }
  /** Out of the one socket, and into another. */
  private replug(which: number, to: number): Step {
    const [px, py] = PLACE.ports;
    return {
      long: 3, look: px - 16,
      run: (share, was) => {
        this.palms(0, 1);
        const from = this.plugs[which]!;
        const [ax, ay] = PORTS[share < 0.62 ? from : to]!;
        const hold = share < 0.3 ? 0 : 1;
        const over = ease(share, 0.36, 0.66);
        if (hold) this.aim("right", lerp(px + ax, px + PORTS[to]![0], over) + 4, lerp(py + ay, py + PORTS[to]![1], over) + 18 - Math.sin(over * Math.PI) * 26, "pinch", 0, 1.7);
        else this.aim("right", px + ax + 4, py + ay + 18, "pinch", 0, 1.7);
        if (past(0.3, share, was)) {
          this.cable = { which, side: "right" };
          this.hear("plug", px, { loud: 0.7 });
        }
        if (past(0.8, share, was)) {
          this.plugs[which] = to;
          this.cable = undefined;
          this.runs = 5;
          this.hear("plug", px);
          this.hear("blip", px, { kind: 3 });
        }
      },
    };
  }
  /** Round and round: out of its socket, or into it. */
  private screw(into: boolean): Step {
    const [x, y] = PLACE.bulb;
    return {
      long: 2.7, look: x - 26,
      run: (share, was) => {
        this.palms(0, 1);
        const busy = into ? share > 0.24 : share < 0.76;
        this.aim("right", x + 10 + (busy ? Math.sin(this.t * 9) * 3 : 24 * ease(share, 0.76, 1)), y + 22 - (busy ? 0 : ease(share, 0.76, 1) * 14), share > 0.92 && !into ? "wide" : "pinch", busy ? Math.sin(this.t * 9) * 0.3 : 0, 1.7);
        for (const at of [0.3, 0.44, 0.58]) if (past(at, share, was)) this.hear("lock", x, { loud: 0.35 });
        if (!into && past(0.76, share, was)) {
          this.lamp.there = false;
          this.loads.push({ ...kept(PLACE.bulb), what: "bulb", worn: true, turn: 0, spin: 0, since: this.t });
          this.give(this.loads.at(-1)!, "right", LOAD);
        }
        if (!into && past(0.95, share, was)) this.letGo(16, -20, 1.2);
        if (into && past(0.24, share, was)) {
          this.loads.pop();
          this.lamp = { there: true, worn: false, on: 0 };
        }
        if (into && past(0.8, share, was)) {
          this.lamp.on = 1;
          this.hear("switch", x);
        }
      },
    };
  }
  /** Say cheese, Africa. */
  private shoot(): Step {
    return {
      long: 3.4, look: this.cams[2] - 20,
      run: (share, was) => {
        const [x, y] = [this.look + 24, -34];
        this.aim("right", x + 22, y + 14, "hold", 0.15, 1.2);
        this.aim("left", x - 28, y + 14, "hold", -0.1, 1.2);
        for (const at of [0.5, 0.74]) if (past(at, share, was)) {
          this.flash = 1;
          this.hear("click", x, { loud: 1 });
          if (at > 0.6) this.snap = true;
        }
      },
    };
  }
  private stick(): Step {
    return {
      long: 1.7, look: 566,
      run: (share, was) => {
        this.palms(0, 1);
        this.aim("right", 602, 58, share < 0.7 ? "pinch" : "flat", 0, 1.5);
        if (past(0.7, share, was)) this.hear("thud", 596, { loud: 0.3, kind: 1 });
      },
    };
  }
  /** It came by, and one has to know. */
  private grab(load: Load): Step[] {
    const at = (): Spot => (typeof load.at === "string" ? [this.look, 0] : load.at);
    return [
      {
        long: 1.8, look: clamp(at()[0], this.cams[0], this.cams[1]),
        run: (share, was) => {
          this.palms(0, 1);
          const [x, y] = at();
          if (share < 0.8) this.aim("right", x + 12, y + 26, share < 0.6 ? "wide" : "hold", 0, 1.5 + share);
          if (past(0.8, share, was)) {
            delete load.drift;
            this.give(load, "right", LOAD);
            this.hear("thud", x, { loud: 0.25, kind: 1 });
          }
        },
      },
      {
        long: 4.4, look: this.cams[2] + 10,
        run: (share, was) => {
          this.palms(0, 1);
          // Held under one's eyes, and turned about.
          this.aim("right", this.look + 22 + Math.sin(share * 9) * 5, 34, "hold", 0, 1.1);
          load.turn += Math.max(0, share - was) * 6.6;
          this.aim("left", this.look - 26 + (share > 0.4 && share < 0.7 ? Math.sin(this.t * 12) * 3 : 0), share > 0.34 && share < 0.76 ? 26 : 60, share > 0.34 && share < 0.76 ? "point" : "easy", 0.5, 1.5);
          if (past(0.42, share, was)) this.hear(load.what === "duck" ? "squeak" : "knock", this.look, { loud: 0.5 });
          if (past(0.55, share, was)) {
            this.said.push(["radio", { step: this.number + 9, high: 0.9, long: 1.6 }]);
            this.talks = this.t + 1.9;
          }
        },
      },
      {
        long: 1.4, look: this.cams[2] + 30,
        run: (share, was) => {
          this.palms(0, 1);
          this.aim("right", this.look + 26 + ease(share, 0.3, 0.6) * 34, 30 - ease(share, 0.3, 0.6) * 44, share < 0.5 ? "hold" : "wide", 0.2, 2);
          if (past(0.5, share, was)) this.letGo(34, -22, 2.4);
        },
      },
    ];
  }

  private plan(job: Job): Step[] {
    const around = [0, 1, 2, 3];
    switch (job) {
      case "board":
        this.slot = this.number % 3;
        this.boards[this.slot]!.worn = true;
        return [this.take("drill"), ...around.map((bolt) => this.bolt(bolt, true)), this.back("drill"), this.swing(true), this.pull(), this.fetch("board"), this.push(), this.swing(false), this.take("drill"), ...around.map((bolt) => this.bolt(bolt, false)), this.back("drill"), this.good()];
      case "leak":
        this.leaks = 1;
        this.patch = 0;
        this.hear("alarm", PLACE.leak[0], { loud: 0.5 });
        return [this.gasp(PLACE.leak), this.valve(true), this.take("tape"), this.mend(), this.back("tape"), this.pat(...PLACE.leak), this.valve(false), this.good()];
      case "wing":
        return [this.take("cloth"), this.wipe(), this.back("cloth"), this.good()];
      case "cables": {
        const free = around.concat(4, 5).filter((port) => !this.plugs.includes(port));
        const [one, two] = [free[this.number % free.length]!, free[(this.number + 1) % free.length]!];
        return [this.replug(0, one), this.replug(1, two), this.pat(PLACE.ports[0], PLACE.ports[1] + 34)];
      }
      case "bulb":
        this.lamp.worn = true;
        return [this.gasp(PLACE.bulb), this.screw(false), this.fetch("bulb"), this.screw(true), this.good()];
      case "photo":
        return [this.take("camera"), this.shoot(), this.back("camera"), this.stick()];
      case "stray": {
        const what = STRAYS[kindAt(Math.floor(this.number / JOBS.length), STRAYS.length, this.seed + 8)]!;
        const load: Load = { at: [this.cams[2] - this.size.width * 0.5 - 24, -46], slip: [0, 0], what, worn: false, turn: 0, spin: 0.7, drift: [this.size.width * 0.13, 3], since: this.t };
        this.loads.push(load);
        return [this.watch(3.1), ...this.grab(load)];
      }
    }
  }
  /** Something is wrong over there. */
  private gasp([x, y]: Spot): Step {
    return {
      long: 1.3, look: x + 30,
      run: () => {
        this.effort = 1;
        this.palms(0, 1);
        this.aim("right", x + 34, y + 34, "point", -0.4, 1.2);
      },
    };
  }
  private watch(long: number): Step {
    return { long, look: this.cams[2] - 14, run: () => this.palms() };
  }

  private labour(dt: number): void {
    if (this.off) return;
    if (this.breaks(false)) {
      this.doing = "none";
      return;
    }
    if (this.carryOn(dt, 1.05)) return;
    this.atRest();
    this.doing = "none";
    this.rest -= dt;
    if (this.rest > 0) return;
    this.rest = 1.6 + hash(this.number, 5) * 2.6;
    this.number++;
    if (this.number % 6 === 0) return this.takeBreak(13 + hash(this.number, 6) * 9);
    this.doing = JOBS[kindAt(this.number, JOBS.length, this.seed)]!;
    this.job = this.plan(this.doing);
    this.since = this.t;
  }

  // ── Time ────────────────────────────────────────────────────────────────

  go(moment: Moment): void {
    const { dt, work } = moment;
    this.t += dt;
    this.at += dt / DAY;
    this.seconds = work.seconds;
    if (this.steps !== undefined && work.steps > this.steps) this.said.push(["blip", { kind: 0, loud: 0.5, side: 0.3 }]);
    this.steps = work.steps;
    if (work.edits > this.edits && this.t > dt * 1.5) {
      this.unfolds = 0;
      this.said.push(["latch", { loud: 0.4, side: -0.5 }]);
    }
    this.edits = work.edits;
    this.unfolds = Math.min(1, this.unfolds + dt * 0.4);
    this.orbit.go(dt);
    this.gone = clamp(this.gone + (this.called ? dt : -dt) * 3.4);
    this.wave = Math.max(0, this.wave - dt);
    this.labour(dt);
    this.follow(dt, [...Object.values(this.tools), ...this.loads]);
    this.loose(dt);
    this.breathe(dt);
    this.others(dt);
    if (this.pause && this.pause.off === undefined && !this.called) this.me.go(moment);
    this.tell(moment);
  }

  /** What isn't held goes where it was sent. */
  private loose(dt: number): void {
    for (const load of this.loads) {
      load.turn += load.spin * dt;
      if (!load.drift || typeof load.at === "string") continue;
      load.at = [load.at[0] + load.drift[0] * dt, load.at[1] + load.drift[1] * dt];
    }
    for (let index = this.loads.length - 1; index >= 0; index--) if (this.loads[index]!.drift && this.t - this.loads[index]!.since > 16) this.loads.splice(index, 1);
    if (this.leaks > 0.02) for (let bit = 0; bit < 2; bit++) {
      const luck = hash(Math.floor(this.t * 60), bit + 3);
      this.crumbs.push({ x: PLACE.leak[0] + (luck - 0.5) * 4, y: PLACE.leak[1] - 4, vx: 16 + (hash(Math.floor(this.t * 60), bit) - 0.5) * 50, vy: (-50 - luck * 70) * (0.4 + this.leaks * 0.6), left: 0.7 + luck * 1.1, floor: 999, colour: luck > 0.5 ? WHITE : paint("#a8dcff"), kind: "ice" });
    }
    this.scatter(dt);
    this.gleam = Math.max(0, this.gleam - dt * 0.7);
    this.runs = Math.max(0, this.runs - dt);
    this.flash = Math.max(0, this.flash - dt * 3.4);
    if (this.lamp.worn) this.lamp.on = Math.sin(this.t * 31) * Math.sin(this.t * 13) > 0.3 ? 0.5 : 0;
    // It gets dusty again.
    if (hash(Math.floor(this.t * 8), 9) > 0.7) {
      const cell = Math.floor(hash(Math.floor(this.t * 8), 10) * this.dust.length);
      this.dust[cell] = Math.min(0.85, this.dust[cell]! + 0.24);
    }
  }

  private breathe(dt: number): void {
    // Harder, while there is something to do.
    this.effort += ((this.step ? 0.6 : 0) - this.effort) * Math.min(1, dt * 0.4);
    this.breath += dt * (0.23 + this.effort * 0.1);
    const half = Math.floor(this.breath * 2);
    if (half !== this.breathes) {
      this.breathes = half;
      if (this.inside > 0.8) this.said.push(["breath", { kind: half % 2, loud: 0.85 + this.effort * 0.4 }]);
    }
    const out = half % 2 === 1;
    this.fog += ((out ? 0.75 : 0.12) - this.fog) * Math.min(1, dt * (out ? 1.6 : 0.8));
  }

  /** Those who talk to one, and what goes by. */
  private others(dt: number): void {
    this.waves = Math.max(0, this.waves - dt);
    this.nextTalk -= dt;
    if (this.nextTalk < 0) {
      this.nextTalk = 11 + hash(Math.floor(this.t), 31) * 17;
      if (this.talks < this.t) {
        this.said.push(["radio", { step: Math.floor(this.t), high: 0.85 + hash(Math.floor(this.t), 32) * 0.45, long: 2.6 }]);
        this.talks = this.t + 2.8;
      }
    }
    const { far } = this;
    if (far.one) {
      if (this.t - far.one.since < STAYS[far.one.kind]) return;
      far.one = undefined;
      far.until = this.t + 12 + hash(far.count, 33) * 20;
    } else if (this.t > far.until) far.one = { kind: FARS[kindAt(far.count, FARS.length, this.seed + 30)]!, since: this.t, seed: this.seed + ++far.count };
  }

  // ── The picture ─────────────────────────────────────────────────────────

  paint(field: Field, away: boolean): void {
    this.called = away;
    const { t, size, edge, night, station } = this;
    const { width, height } = size;
    const cam = clamp(this.cam, this.cams[0], this.cams[1]);
    const side = (cam - this.cams[2]) * 0.16;
    const lean = Math.round(this.bow * 20 - this.lift - this.drop);
    this.sky.paint(field, t, side, Math.ceil(Math.max(this.orbit.edge(0, side), this.orbit.edge(width, side))) + 4);
    this.sun(field, side);
    this.orbit.paint(field, t, this.at, side, edge - lean + 2);
    this.distant(field);
    if (this.snap) {
      this.snap = false;
      const [cx, cy] = [Math.round(width / 2 - 20), Math.max(20, edge - 86)];
      const picture = new Field(26, 20);
      for (let y = 0; y < 20; y++) for (let x = 0; x < 26; x++) picture.put(x, y, field.at(clamp(cx + (x - 13) * 4, 0, width - 1), clamp(cy + (y - 10) * 4, 0, height - 1)) || DARK);
      this.photos.unshift({ picture, tilt: hash(this.number, 41) - 0.5 });
      if (this.photos.length > 3) this.photos.pop();
    }
    const share = night * 0.5;
    const board = this.loads.find(({ what, drift }) => what !== "bulb" && drift && drift[1] < 0 && !(STRAYS as ReadonlyArray<string>).includes(what));
    const reach = board && typeof board.at !== "string" && t - board.since > 1.2 ? ([this.sx(board.at[0]), this.sy(board.at[1])] as const) : undefined;
    station.behind(field, { t, cam, wash: NIGHT, share, night, steps: this.steps ?? 0, edits: this.edits, unfolds: ease(this.unfolds), waves: this.waves > 0 || (this.pause !== undefined && wrap(t, 11) < 3), ...(reach ? { reach } : {}) });

    const { drop } = this;
    if (drop < height * 0.85) {
      station.hull(field, cam - width / 2, lean, NIGHT, share);
      this.bench(field, cam, lean, share);
      if (night > 0.05) field.glow(width / 2 + (this.hands.right.x - width / 2) * 0.5, edge + 52 - lean, width * 0.42, paint("#fff0c8"), night * 0.3, 0.6);
      this.handed(field, away);
    }
    if (this.flash > 0) field.veil(WHITE, this.flash * 0.7);
    const minutes = Math.floor(this.seconds / 60);
    helmet(field, {
      t, on: this.inside, fog: this.fog, air: 0.35 + 0.65 * wrap(1 - t / 700, 1), heart: 1 + this.effort * 0.7, talks: t < this.talks,
      left: this.leaks > 0.5 ? (wrap(t, 0.8) < 0.4 ? "LEAK!" : "") : SAYS[this.doing],
      right: `T+${String(Math.floor(minutes / 60) % 100).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`,
    });
  }

  private sun(field: Field, side: number): void {
    const { width } = this.size;
    const at = wrap(this.at + 0.04, 1);
    // It comes up over the edge, very quickly, and is out of sight soon.
    if (at < 0.24 || at > 0.62) {
      const up = at < 0.24 ? at / 0.24 : 1;
      const x = width * 0.8 - side - up * width * 0.1;
      const y = lerp(this.orbit.edge(x, side) + 8, -40, up);
      if (at < 0.24) {
        field.glow(x, y, 74, paint("#fff2c0"), 0.9);
        field.disc(x, y, 9, WHITE);
        for (let ray = 0; ray < 8; ray++) for (let step = 12; step < 40; step++) field.tint(x + Math.cos(ray * 0.785 + 0.2) * step, y + Math.sin(ray * 0.785 + 0.2) * step, WHITE, 0.6 * (1 - step / 40));
      }
    }
    // And the moon, on the other side.
    const mx = width * (0.36 + 0.3 * wrap(this.at + 0.35, 1)) - side * 0.6;
    const my = this.size.height * 0.13;
    field.disc(mx, my, 7, paint("#d8dae4"));
    for (const [dx, dy, r] of [[-2, -2, 1.6], [2, 1, 2.1], [-1, 4, 1.1]] as const) field.disc(mx + dx, my + dy, r, paint("#a8acbc"));
    for (let row = -7; row <= 7; row++) for (let column = 1; column <= 8; column++) if (row * row + column * column < 58 && (column + 5) ** 2 + row * row > 88) field.put(mx + column, my + row, paint("#14141f"));
  }

  /** Who else is about up here. */
  private distant(field: Field): void {
    const { one } = this.far;
    if (!one) return;
    const { width } = this.size;
    const since = this.t - one.since;
    const part = since / STAYS[one.kind];
    const top = this.orbit.edge(width / 2, 0);
    const way = hash(one.seed, 3) > 0.5 ? 1 : -1;
    const x = way > 0 ? lerp(-40, width + 40, part) : lerp(width + 40, -40, part);
    if (one.kind === "satellite") {
      const y = top - 18 + part * 40;
      for (const wing of [-1, 1]) {
        field.rect(x + (wing < 0 ? -17 : 5), y - 2, 12, 6, paint("#3a4aa8"));
        for (let cell = 0; cell < 3; cell++) field.rect(x + (wing < 0 ? -17 : 5) + cell * 4 + 3, y - 2, 1, 6, SILVER);
      }
      field.block(x - 4, y - 5, 9, 11, GOLD, paint("#ffdf8a"), paint("#a86c1e"));
      field.line(x, y + 6, x, y + 11, SILVER);
      if (wrap(this.t, 1.1) < 0.16) field.glow(x, y - 6, 9, BAD, 1);
    } else if (one.kind === "meteor") {
      const [sx, sy] = [width * (0.2 + hash(one.seed, 4) * 0.5), top + 6 + hash(one.seed, 5) * 14];
      const far = part * 130;
      for (let step = 0; step < 44; step++) if (far - step > 0) field.tint(sx + (far - step) * way, sy + (far - step) * 0.34, step < 4 ? WHITE : step < 16 ? paint("#ffe08a") : paint("#ff8a4a"), (1 - step / 44) * (1 - part * 0.6));
    } else if (one.kind === "saucer") {
      // It comes, it looks, and it was never there.
      const come = ease(since, 0, 3);
      const go = ease(since, 11.6, 12.4);
      const sx = lerp(way > 0 ? -40 : width + 40, width * (0.5 + way * 0.12), come) + way * go * width;
      const sy = top + 14 - come * 6 + Math.sin(this.t * 1.7) * 3 - go * 90;
      const looks = since > 4 && since < 11;
      if (looks) for (let row = 0; row < 34; row++) for (let column = -6 - row * 0.4; column <= 6 + row * 0.4; column++) if ((row + Math.floor(this.t * 14)) % 5 < 3) field.tint(sx + column, sy + 7 + row, paint("#a0ffd0"), 0.3 * (1 - row / 40));
      field.oval(sx, sy - 5, 9, 8, paint("#8fe8ff"));
      field.oval(sx - 3, sy - 8, 3, 2, WHITE);
      const eye = Math.sin(this.t * 1.1) * 2;
      field.disc(sx + eye, sy - 5, 3.4, paint("#7ac85a"));
      for (const one2 of [-1, 1]) field.put(sx + eye + one2 * 1.4, sy - 6, DARK);
      field.oval(sx, sy + 1, 20, 5, SILVER);
      field.oval(sx, sy - 1, 18, 3, WHITE);
      for (let lamp = -2; lamp <= 2; lamp++) field.disc(sx + lamp * 7, sy + 2, 1.3, Math.floor(this.t * 6 + lamp) % 3 ? BAD : paint("#ffe070"));
    } else if (one.kind === "cow") {
      // She jumped over something, once.
      const y = top + 4 - Math.sin(part * Math.PI) * 26;
      const [ink, pink] = [paint("#2a2830"), paint("#f0a0a8")];
      const sway = Math.sin(this.t * 1.2) * 2;
      field.oval(x, y, 14, 8, WHITE);
      field.oval(x - 4, y - 2, 5, 4, ink);
      field.oval(x + 7, y + 2, 4, 3, ink);
      for (const [index, leg] of [-10, -6, 6, 10].entries()) field.line(x + leg, y + 5, x + leg + Math.sin(this.t * 2 + index) * 4, y + 13, index % 2 ? WHITE : SILVER, 2);
      field.line(x - way * 13, y - 2, x - way * 19, y - 8 + sway, WHITE);
      field.disc(x - way * 19, y - 9 + sway, 1.6, ink);
      field.disc(x + way * 16, y - 7, 7.6, paint("#a8d0f0"));
      field.oval(x + way * 16, y - 7, 5, 5, WHITE);
      field.oval(x + way * 18, y - 5, 3.4, 2.6, pink);
      field.put(x + way * 17, y - 9, ink);
      field.put(x + way * 14, y - 9, ink);
      field.line(x + way * 12, y - 12, x + way * 10, y - 15, SILVER);
      field.disc(x + way * 14, y - 11, 1.2, WHITE);
    } else {
      const y = top + 52 - Math.sin(part * 5) * 14;
      const puff = wrap(this.t, 3.4) < 0.7;
      person(field, guestOf(one.seed * 3, "astronaut"), x, y, 4, { t: this.t, turn: way as -1 | 1, doing: part > 0.36 && part < 0.6 ? "wave" : "stand", wash: NIGHT, share: this.night * 0.4 });
      field.block(x - way * 9 - 3, y - 34, 7, 16, SILVER, WHITE, STEEL_DIM);
      if (puff) for (let bit = 0; bit < 7; bit++) field.disc(x - way * (13 + bit * 3), y - 17 + hash(bit, Math.floor(this.t * 12)) * 6, 1 + bit * 0.4, paint("#dfe8f8"));
    }
  }

  /** What there is on the hull that moves or changes. */
  private bench(field: Field, cam: number, lean: number, share: number): void {
    const { t, edge } = this;
    const at = ([x, y]: Spot): Spot => [Math.round(this.size.width / 2 + x - cam), Math.round(edge + y - lean)];
    const tone = (colour: Paint) => (share > 0 ? mix(colour, NIGHT, share) : colour);

    // The box, with what is in it, its lid and its bolts.
    const [bx, by] = at(PLACE.box);
    for (const [slot, { worn, out }] of this.boards.entries()) {
      if (out) continue;
      const x = bx - 34 + slot * 34;
      card(field, x, by, worn, t, tone);
      if (worn && this.lid > 0.4) for (let puff = 0; puff < 5; puff++) field.tint(x + Math.sin(t * 2 + puff) * 5, by - 24 - wrap(t * 14 + puff * 7, 34), paint("#8a8a92"), 0.5);
    }
    const { wide, high } = BOX;
    if (this.lid < 1) {
      const foot = lerp(by + high, by - high - 25, this.lid);
      const bulge = Math.sin(this.lid * Math.PI) * 7;
      const outside = foot > by - high;
      field.shape([[bx - wide, by - high], [bx + wide, by - high], [bx + wide + bulge, foot], [bx - wide - bulge, foot]], tone(outside ? paint("#e8e9f0") : paint("#c89a3a")));
      if (outside && foot - by > -10) {
        const flat = (foot - by + high) / (high * 2);
        field.rect(bx - wide, by - high, wide * 2, 1, tone(WHITE));
        field.rect(bx - wide - bulge, foot - 2, (wide + bulge) * 2, 2, tone(paint("#83869b")));
        const ly = (down: number) => by - high + down * flat;
        field.shape([[bx, ly(9)], [bx + 13, ly(32)], [bx - 13, ly(32)]], tone(paint("#ffcf3a")));
        field.shape([[bx - 4, ly(29)], [bx + 1, ly(14)], [bx, ly(21)], [bx + 4, ly(20)], [bx - 1, ly(30)]], tone(DARK));
        for (let line = 0; line < 3; line++) field.rect(bx - 18 + line * 4, ly(40 + line * 5), 36 - line * 8, 1, tone(paint("#83869b")));
        const trouble = this.boards.some(({ worn }) => worn);
        field.disc(bx + 36, ly(12), 3, trouble ? (wrap(t, 0.7) < 0.35 ? BAD : paint("#7a2a24")) : GOOD);
        if (trouble && wrap(t, 0.7) < 0.35) field.glow(bx + 36, ly(12), 14, BAD, 0.7);
      }
    } else {
      field.shape([[bx - wide - 3, by - high - 25], [bx + wide + 3, by - high - 25], [bx + wide, by - high], [bx - wide, by - high]], tone(paint("#d8aa4a")));
      field.rect(bx - wide - 3, by - high - 26, wide * 2 + 6, 2, tone(WHITE));
      for (let fold = 0; fold < 9; fold++) field.line(bx - wide + fold * 12, by - high - 22, bx - wide + 6 + fold * 12, by - high - 4, tone(paint("#a86c1e")));
    }
    for (const [index, [dx, dy]] of BOLTS.entries()) {
      const out = this.bolts[index]!;
      const [hx, hy] = [bx + dx, by + dy];
      if (this.lid < 0.1) {
        field.disc(hx, hy, 4.4, tone(STEEL_DIM));
        field.disc(hx, hy, 2.6, tone(DARK));
      }
      // Undone, they hover on a string.
      const [ox, oy] = [bx + (dx < 0 ? -1 : 1) * (wide + 11 + (index % 2) * 7), by + dy - 9 + Math.sin(t * 1.4 + index * 1.7) * 3];
      const x = lerp(hx, ox, ease(out, 0.4, 1));
      const y = lerp(hy, oy, ease(out, 0.4, 1)) - Math.sin(out * Math.PI) * 5;
      if (out > 0.5) field.line(bx + (dx < 0 ? -1 : 1) * (wide + 2), by + dy, x, y, tone(paint("#f08a3c")));
      field.disc(x, y, 4.2, tone(STEEL_DIM));
      field.disc(x - 0.6, y - 0.6, 3.2, tone(STEEL_LIT));
      const turn = out * 15;
      field.line(x - Math.cos(turn) * 2, y - Math.sin(turn) * 2, x + Math.cos(turn) * 2, y + Math.sin(turn) * 2, tone(DARK));
    }

    // The wheel, and the pipe where it lets something out.
    const [vx, vy] = at(PLACE.valve);
    field.ring(vx, vy, 17, tone(paint("#8a2a24")), 5);
    field.ring(vx, vy, 16, tone(paint("#e0483c")), 3);
    for (let spoke = 0; spoke < 4; spoke++) field.line(vx, vy, vx + Math.cos(this.wheel + spoke * 1.571) * 14, vy + Math.sin(this.wheel + spoke * 1.571) * 14, tone(paint("#c83c32")), 3);
    field.disc(vx, vy, 4, tone(STEEL_LIT));
    const [lx, ly] = at(PLACE.leak);
    if (this.patch < 1) {
      field.line(lx - 3, ly - 9, lx + 1, ly - 5, DARK);
      field.line(lx + 1, ly - 5, lx - 1, ly - 1, DARK);
    }
    if (this.patch > 0) {
      const rounds = Math.ceil(this.patch * 5);
      for (let one = 0; one < rounds; one++) field.shape([[lx - 12 + one * 4, ly - 11], [lx - 5 + one * 4, ly - 11], [lx - 3 + one * 4, ly + 3], [lx - 10 + one * 4, ly + 3]], tone(one % 2 ? SILVER : paint("#a4acba")));
    }

    // The wing one can reach, with the dust on it.
    const [ax, ay] = at(PLACE.array);
    field.block(ax - 66, ay - 44, 132, 88, tone(STEEL), tone(STEEL_LIT), tone(STEEL_DIM));
    for (let row = 0; row < CELLS.high; row++) for (let column = 0; column < CELLS.wide; column++) {
      const [x, y] = [Math.round(ax - 62 + column * 7.75), ay - 40 + row * 9];
      const shine = this.gleam > 0 && Math.abs(column + row * 0.8 - (1 - this.gleam) * 26) < 1.8;
      const sky = (column * 2 + row * 3) % 11;
      field.rect(x, y, 7, 8, tone(shine ? WHITE : sky === 0 ? paint("#5a70d8") : paint("#33409a")));
      field.rect(x, y, 7, 1, tone(paint("#6a7ce0")));
      const dust = this.dust[row * CELLS.wide + column]!;
      if (dust > 0) for (let dy = 0; dy < 8; dy++) for (let dx = 0; dx < 7; dx++) if (hash(column * 7 + dx, row * 8 + dy) < dust) field.put(x + dx, y + dy, tone(DUST));
    }

    // The sockets, and what goes from one to another.
    const [px, py] = at(PLACE.ports);
    for (const [index, [dx, dy]] of PORTS.entries()) if (this.plugs.includes(index)) field.disc(px + dx, py + dy, 5, tone(STEEL));
    for (let lamp = 0; lamp < 6; lamp++) field.rect(px - 18 + lamp * 7, py - 24, 3, 2, this.runs > 0 ? (Math.floor(t * 9 + lamp) % 3 ? GOOD : WHITE) : lamp < 2 ? GOOD : tone(paint("#2a3044")));

    // The lamp on its post.
    const [ux, uy] = at(PLACE.bulb);
    field.rect(ux - 2, uy + 5, 5, 30, tone(STEEL));
    field.rect(ux - 2, uy + 5, 1, 30, tone(STEEL_LIT));
    field.block(ux - 6, uy + 4, 13, 6, tone(STEEL_DIM), tone(STEEL_LIT), tone(DARK));
    if (this.lamp.there) bulb(field, ux, uy, this.lamp.on * (0.35 + this.night * 0.65), this.lamp.worn && this.lamp.on === 0);

    // Where the new ones are, and pictures of home.
    const [sx, sy] = at(PLACE.spare);
    field.shape([[sx - 15, sy - 8], [sx + 15, sy - 8], [sx + 18, sy + 22], [sx - 18, sy + 22]], tone(paint("#4a6a9a")));
    field.shape([[sx - 15, sy - 8], [sx - 9, sy - 8], [sx - 11, sy + 22], [sx - 18, sy + 22]], tone(paint("#6a8aba")));
    field.rect(sx - 16, sy - 10, 32, 4, tone(paint("#33507a")));
    field.rect(sx - 8, sy + 2, 17, 10, tone(paint("#f0ead8")));
    field.disc(sx, sy + 7, 3, tone(BAD));
    const [fx, fy] = at([597, 44]);
    for (let index = this.photos.length - 1; index >= 0; index--) {
      const { picture, tilt } = this.photos[index]!;
      const [x, y] = [fx - 15 + tilt * 16 - index * 5, fy - 14 + tilt * 8 + index * 6];
      field.rect(x + 1, y + 1, 30, 28, tone(paint("#8a8c9c")));
      field.rect(x, y, 30, 28, tone(WHITE));
      field.stamp(picture, x + 2, y + 2, { wash: NIGHT, share });
      field.rect(x + 10, y - 3, 11, 6, tone(paint("#ffe08a")));
    }
  }

  /** The hands, what is in them, and what floats about. */
  private handed(field: Field, away: boolean): void {
    const { t, tools, hands, drop, loads } = this;
    const under = this.under(away);
    const { left, right } = hands;
    const place = (thing: Kept, what: Spot): Spot => {
      const [x, y] = this.placeOf(thing, what);
      return [Math.round(x), Math.round(y + (typeof thing.at === "string" ? under : drop))];
    };
    for (const kind of GEAR) if (typeof tools[kind].at !== "string") gear(field, kind, ...place(tools[kind], HELD[kind]), t);

    const drawLoad = (load: Load) => {
      const [x, y] = place(load, LOAD);
      if (load.what === "board") card(field, x, y, load.worn, t);
      else if (load.what === "bulb") bulb(field, x, y, load.worn ? 0 : 0.1, load.worn);
      else stray(field, load.what, x, y, load.turn, 1.15);
    };
    for (const load of loads) if (typeof load.at !== "string") drawLoad(load);

    // The cords, wherever their ends are.
    const inks = [paint("#e0483c"), paint("#f8d040")];
    const [px, py] = [this.sx(PLACE.ports[0]), this.sy(PLACE.ports[1]) + drop];
    const cords = () => {
      for (const which of [0, 1]) {
        const pulled = this.cable?.which === which;
        const [ex, ey] = pulled ? [right.x - 8, right.y - 22 + under] : [px + PORTS[this.plugs[which]!]![0], py + PORTS[this.plugs[which]!]![1]];
        const [ox, oy] = [px + (which ? 56 : -52), py + 40];
        let [wx, wy] = [ox, oy];
        for (let step = 1; step <= 18; step++) {
          const share = step / 18;
          const x = lerp(lerp(ox, ox, share), lerp(ox, ex, share), share);
          const y = lerp(oy, ey, share) + Math.sin(share * Math.PI) * (17 + Math.sin(t * 1.1 + which) * 3);
          field.line(wx, wy, x, y, mix(inks[which]!, DARK, 0.4), 4);
          field.line(wx, wy - 1, x, y - 1, inks[which]!, 2);
          [wx, wy] = [x, y];
        }
        field.block(ex - 4, ey - 5, 9, 11, STEEL, WHITE, STEEL_DIM);
        field.rect(ex - 3, ey + 1, 7, 2, inks[which]!);
      }
    };
    cords();
    for (const { x, y, kind, colour, left: more } of this.crumbs) {
      const [cx, cy] = [this.sx(x), this.sy(y) + drop];
      if (kind === "ice") field.rect(cx, cy, more > 0.8 ? 2 : 1, more > 0.8 ? 2 : 1, colour);
      else field.put(cx, cy, colour);
    }

    if (this.pause && !away) {
      // Out here it has a line, and a bubble of its own.
      const { x, y } = this.glove;
      const [hx, hy] = [this.sx(this.me.x) + 60, this.sy(101) + drop];
      let [wx, wy] = [hx, hy];
      for (let step = 1; step <= 14; step++) {
        const share = step / 14;
        const [nx, ny] = [lerp(hx, x + 5, share), lerp(hy, y - 6, share) + Math.sin(share * Math.PI) * (12 + Math.sin(t) * 3)];
        field.line(wx, wy, nx, ny, step % 2 ? WHITE : paint("#ff8a4a"), 2);
        [wx, wy] = [nx, ny];
      }
      this.me.paint(field, this.meAt + drop, { x: this.sx(this.me.x) });
      const middle = y - 15;
      field.ring(x, middle, 23, paint("#5f94c8"), 1);
      for (let row = -21; row <= 21; row++) for (let column = -21; column <= 21; column++) {
        const far = Math.hypot(row, column);
        if (far > 18 && far < 22.5) field.tint(x + column, middle + row, paint("#bfe8ff"), row < 0 ? 0.16 : 0.3);
      }
      field.line(x - 16, middle - 9, x - 9, middle - 16, WHITE, 2);
      field.put(x + 15, middle + 12, WHITE);
    }

    const inIt = (hand: Hand, which: "left" | "right") => () => {
      for (const kind of GEAR) if (tools[kind].at === which) gear(field, kind, ...place(tools[kind], HELD[kind]), t, kind === "drill" ? this.drills : kind === "camera" ? this.flash > 0.5 : false);
      for (const load of loads) if (load.at === which) drawLoad(load);
      if (this.cable && which === "right") {
        const [x, y] = [hand.x - 8, hand.y - 22 + under];
        field.block(x - 4, y - 5, 9, 11, STEEL, WHITE, STEEL_DIM);
      }
    };
    this.grip(field, left, under, inIt(left, "left"));
    this.grip(field, right, under, inIt(right, "right"), tools.drill.at === "right" || tools.wrench.at === "right" || tools.cloth.at === "right");
  }
}

export const SPACE = {
  id: "space",
  name: "Out for a walk",
  about: "A spacewalk, seen from inside the helmet: your own two gloves mend whatever broke on the station, while the whole Earth goes by below.",
  work: "Every step lights a lamp along the beam, and every change unfolds another piece of a wing.",
  begin: (size: Size, glove: Glove, seed: number, day?: number): Show => new Walk(size, glove, seed, day),
} as const satisfies Scene;
