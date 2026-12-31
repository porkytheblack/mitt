import type { Glove } from "../../mitt/gloves";
import { clamp, ease, hash, lerp, paint, paints, wrap, type Field, type Paint } from "../field";
import type { GripId } from "../hands";
import { hourAt } from "../light";
import type { Noise } from "../noises";
import { kindAt } from "../pieces";
import type { Moment, Scene, Show, Size } from "../scene";
import { kept, past, Worker, type Kept, type Side, type Spot, type Step } from "../worker";
import { ball, chainOf, cover, dart, Desk, lamp, leaning, redpen, spine, spoutOf, teacup, teapot, type Volume } from "./desk";
import { moggy } from "./moggy";
import { heroOf, Page, PARTS, says, taleOf, type Tale } from "./popup";
import { steam } from "./roofs";
import { LOOKS, planOf, Study, type Plan } from "./study";
import { COATS, keyOf, leaf, leverOf, LINE, typer, wrapped } from "./typer";

// At the desk of somebody who writes: two hands on a typewriter, a fire, a
// window, and a book in which every sentence stands up as soon as it is there.
// On its break the glove climbs into it, to see how it goes on.

const DAY = 460;
const SHUT = 0.93;
const NIGHT = [1.6, 5] as const;
/** So many letters a second, where nothing holds it up. */
const FAST = 9.5;

type Work = "line" | "feed" | "bind" | "crumple" | "mark" | "tea" | "lamp" | "cat";
type ToolId = "pen" | "cup" | "pot";
const HELD: Readonly<Record<ToolId, Spot>> = { pen: [-13, -30], cup: [-31, 10], pot: [-26, 18] };
const SHEET: Spot = [-54, -12];
const WAD: Spot = [-27, -10];
const VOLUME: Spot = [-32, -6];

/** What is begun with, and seen to be wrong before it is done. */
const FALSE: ReadonlyArray<string> = ["IT WAS A DARK AND", "ONCE UPON A TIME", "DEAR SIR OR BEAR,", "CHAPTER ONE: TEA", "IN THE BEGINNING", "SUDDENLY, NOTHING", "SHE SAID. HE SAID", "THE GLOVE WOKE UP", "TO BUY: MILK, INK", "CALL ME. ANYTIME."];
/** What a cat writes. */
const MIAOW = "GHJKKKKL;;;'''MNNNBVFTRRRDSSSAAWEEEE";

const WHITE = paint("#ffffff");
const HEART = paint("#f0506a");
const [STAR, ROSE, SKY] = paints("#ffd34d", "#ff8a9c", "#8ad0f4") as [Paint, Paint, Paint];

class Writer extends Worker<"star" | "heart" | "ash"> {
  doing: Work | "none" = "none";
  readonly tools: Readonly<Record<ToolId, Kept>>;

  private readonly plan0: Plan;
  private index: number;
  private study: Study;
  private desk: Desk;
  private dark = 0;

  // The machine.
  private sheet: string[] | undefined;
  private along = 32;
  private up = 1;
  private roll = 0;
  private lever = 0;
  private key = "";
  private down = 0;

  // The story.
  private tale: Tale;
  private readonly page: Page;
  private next = 3;
  private shut = 0;
  private open = true;
  private cheer = 0;
  private pages = 3;
  private volumes: Volume[] = [];
  /** How far they still are from where they go on the shelf, and since when the last one is there. */
  private slid = 0;
  private put = -9;

  // What is in the hands, or in the air.
  private paper: (Kept & { written: boolean }) | undefined;
  private wad: (Kept & { size: number }) | undefined;
  private volume: (Kept & { of: Volume; size: number }) | undefined;
  private flies: { x: number; y: number; since: number; from: Spot; dart: boolean } | undefined;
  private tea = 0.7;
  private tilt = 0;
  private marks = 1;
  private on = 1;
  private pull = 0;
  private burnt = -9;

  private cat: { is: "sill" | "goes" | "keys" | "held" | "back"; since: number; from: Spot; pet: number; next: number } = { is: "sill", since: 0, from: [0, 0], pet: 0, next: 0 };
  private catDue: number;
  private caller: { since: number; odd: boolean } | undefined;
  private callDue: number;

  private steps: number | undefined;
  private edits = 0;
  private owed = 0;
  private rest = 1.2;
  private count = 0;
  private lines = 0;
  private others = 0;
  private nextSmall = 3;
  private nextLevel = 0;
  private second = 0;

  constructor(size: Size, glove: Glove, seed: number, day?: number) {
    const { width, height } = size;
    const edge = width > height ? Math.max(40, Math.min(Math.round(height * 0.59), height - 106)) : Math.round(height * 0.5);
    const plan = planOf(width, height, edge);
    const home = plan.high ? 400 : 402;
    const [bx] = plan.book;
    const swing = plan.high ? 14 : 34;
    super({
      size, glove, seed, edge,
      day: day ?? 0.12 + hash(seed, 1) * 0.3,
      cams: [home - swing, home + swing, home],
      from: bx + 12,
      errands: [
        { mood: "wiggle", for: 5, at: bx + 10, odds: 2 },
        { mood: "watch", for: 5, at: bx + 30, odds: 2 },
        { mood: "hello", for: 2, at: bx - 60, odds: 1 },
        { mood: "habit", for: 4, at: bx + 6, odds: 1.2 },
        { mood: "read", for: 7, at: bx + 46, odds: 1.4 },
        { mood: "yoyo", for: 6, at: bx - 12, odds: 1 },
        { mood: "nap", for: 9, at: bx + 40, odds: 0.8, when: () => hourAt(this.at).night > 0.5 },
      ],
    });
    this.plan0 = plan;
    this.tools = { pen: kept(this.penHome), cup: kept(plan.cup), pot: kept(plan.pot) };
    this.index = this.town;
    [this.study, this.desk] = this.opens();
    this.tale = taleOf(0, seed);
    this.page = new Page(this.tale);
    // It has been at it for a while.
    for (let part = 0; part < this.next; part++) this.page.pop(PARTS[part]!, -9);
    this.sheet = [...PARTS.slice(0, this.next).flatMap((part) => wrapped(says(this.tale, part, seed))), ""];
    this.on = Number(hourAt(this.at).night > 0.4);
    this.catDue = 70 + hash(seed, 8) * 90;
    this.callDue = 60 + hash(seed, 6) * 150;
  }

  // ── Where it is ─────────────────────────────────────────────────────────

  private get town(): number {
    return Math.floor(this.at + 1 - SHUT);
  }
  private opens(): [Study, Desk] {
    const { size: { width, height }, edge, seed, plan0, cams } = this;
    const kind = kindAt(this.town, LOOKS.length, seed);
    // Some were here before.
    this.volumes = Array.from({ length: 3 + Math.floor(hash(this.town, seed + 5) * 5) }, (_, one) => ({ number: one + this.town * 40, ink: Math.floor(hash(one + this.town * 9, seed + 7) * 7), thick: 5 + Math.floor(hash(one, seed + this.town) * 5) }));
    return [new Study(width, height, edge, plan0, cams[2], Math.ceil((cams[1] - cams[0]) * 0.25 + 12), seed, kind), new Desk(height, edge, plan0, LOOKS[kind]!.desk, seed + this.town)];
  }
  private get left(): number {
    const part = wrap(this.at + 1 - SHUT, 1);
    return part > 0.5 ? (1 - part) * DAY : -part * DAY;
  }
  /** Where something of the room is, as measured on the desk: it is further off, and goes along less. */
  private room([x, y]: Spot): Spot {
    return [x + (clamp(this.cam, this.cams[0], this.cams[1]) - this.cams[2]) * 0.5, y + this.bow * 20];
  }
  private get penHome(): Spot {
    const [x, y] = this.plan0.pile;
    return this.plan0.high ? [x - 30, y + 14] : [x + 36, y + 4];
  }
  private get ink(): number {
    return kindAt(this.tale.number, 7, this.seed + 2);
  }
  private get catHome(): Spot {
    return this.room(this.plan0.cat);
  }
  private get catKeys(): Spot {
    const [x, y] = this.plan0.type;
    return [x + 6, y - 26];
  }

  // ── What the hands do ───────────────────────────────────────────────────

  /** The tip of its first finger, or of two of them, there. */
  private touch(side: Side, x: number, y: number, haste = 1, grip: GripId = "point", turn = 0): void {
    const hand = this.hands[side];
    const size = this.hands.wide;
    const [sin, cos] = [Math.sin(hand.turn), Math.cos(hand.turn)];
    const [across, ahead] = grip === "pinch" ? [-1.15 * hand.side, 1.7] : [-0.8 * hand.side, 2.05];
    this.aim(side, x - (across * cos + ahead * sin) * size, y - (across * sin - ahead * cos) * size, grip, turn, haste);
  }
  /** Over the keys, ready for more. */
  private poised(left = true, right = true): void {
    const [x, y] = this.plan0.type;
    const breath = Math.sin(this.t * 1.1) * 1.4;
    if (left) this.aim("left", x - 50, y + 25 + breath, "easy", 0.16);
    if (right) this.aim("right", x + 50, y + 25 - breath, "easy", -0.16);
  }
  protected override atRest(): void {
    this.look = this.cams[2];
    this.nod = 0;
    this.poised();
  }

  /** One line of it, letter by letter: each on its key, with the finger that is nearest. */
  private write(line: string): Step {
    const [x, y] = this.plan0.type;
    const ends: number[] = [];
    let sum = 0.6;
    for (const [index, letter] of [...line].entries()) {
      // It is not a machine that types here.
      sum += (letter === " " ? 0.8 : 0.72 + hash(index * 7 + line.length, this.count) * 0.6) + (/[,.:]/.test(line[index - 1] ?? "") ? 1.6 : 0);
      ends.push(sum);
    }
    const total = sum + 0.5;
    return {
      long: total / FAST,
      look: lerp(x, this.cams[2], 0.45),
      nod: 0.14,
      run: (share, was) => {
        const at = share * total;
        const done = ends.filter((end) => end <= at).length;
        const sheet = (this.sheet ??= [""]);
        sheet[sheet.length - 1] = line.slice(0, done);
        const now = line[done] ?? "";
        const begun = done ? ends[done - 1]! : 0;
        const part = clamp((at - begun) / Math.max(0.2, (ends[done] ?? total) - begun));
        this.key = now && part > 0.62 ? now : (line[done - 1] ?? "");
        this.down = now && part > 0.62 ? ease(part, 0.62, 0.94) : 1 - clamp(part / 0.3);
        this.along += (32 - done * 4 - this.along) * 0.6;
        for (const [index, end] of ends.entries()) if (past(end / total, share, was)) {
          const blank = line[index] === " ";
          this.hear("type", x + 20, { loud: blank ? 0.4 : 0.62 + hash(index, this.count) * 0.24, kind: blank ? 5 : Math.floor(hash(index, 9) * 5) });
          if (index === LINE - 4) this.hear("ding", x - 60, { loud: 0.5 });
        }
        for (const side of ["left", "right"] as const) {
          // Each waits over its own next one, and comes down when that is due.
          let one = done;
          while (one < line.length && (line[one] === " " || (keyOf(line[one]!)[0] < 0) !== (side === "left"))) one++;
          const letter = line[one];
          if (!letter) {
            this.poised(side === "left", side === "right");
            continue;
          }
          const [kx, ky] = keyOf(letter);
          const due = one === done ? ease(part, 0.5, 0.9) : 0;
          this.touch(side, x + kx, y + ky + 1 - (1 - due) * (one === done ? 6 : 9), 3.4);
        }
      },
    };
  }
  /** Back to the left, and one further down. */
  private back(): Step {
    const [x, y] = this.plan0.type;
    let from = 0;
    return {
      long: 1.05,
      look: lerp(x, this.cams[2], 0.5),
      nod: 0.1,
      run: (share, was) => {
        if (was === 0) from = this.along;
        this.poised(false, true);
        this.key = "";
        const push = ease(share, 0.4, 0.74);
        this.lever = ease(share, 0.34, 0.44) - ease(share, 0.78, 0.92);
        this.along = lerp(from, 32, push);
        const [lx, ly] = leverOf(this.along);
        if (share < 0.8) this.touch("left", x + lx - 7 + this.lever * 10, y + ly - 6 + (share < 0.3 ? 4 : 0), 2.8, "point");
        else this.poised();
        if (past(0.4, share, was)) this.hear("zip", x - 40, { loud: 0.6 });
        if (past(0.44, share, was)) {
          this.sheet?.push("");
          this.roll = 1;
        }
        if (past(0.76, share, was)) this.hear("type", x + 60, { loud: 0.8, kind: 5 });
      },
    };
  }
  /** One looks at what one has done. */
  private admire(long: number, begin?: () => void): Step {
    const [bx] = this.plan0.book;
    return {
      long,
      look: bx,
      run: (share, was) => {
        if (was === 0) begin?.();
        this.poised(true, false);
        const [x, y] = this.plan0.type;
        if (hash(this.count, 6) > 0.66 && share > 0.2 && share < 0.8) this.aim("right", x + 74, y + 8, "good", 0.1);
        else this.poised(false, true);
      },
    };
  }
  private line(): Step[] {
    const part = PARTS[this.next]!;
    const lines = wrapped(says(this.tale, part, this.seed));
    return [
      ...lines.flatMap((line) => [this.write(line), this.back()]),
      this.admire(1.9, () => {
        this.next++;
        this.page.pop(part, this.t);
        this.hear("page", this.plan0.book[0], { loud: 0.9 });
        this.hear("chime", this.plan0.book[0], { loud: 0.3, step: this.next });
        this.burstOut(9, this.plan0.book);
      }),
    ];
  }
  private burstOut(many: number, [x, y]: Spot): void {
    for (let one = 0; one < many; one++) this.crumbs.push({ x: x - 60 + hash(one, this.count) * 120, y: y - 20 - hash(one, 4) * 40, vx: (hash(one, 5) - 0.5) * 120, vy: -60 - hash(one, 6) * 110, left: 1 + hash(one, 7) * 0.7, floor: y + 16, colour: [STAR, ROSE, SKY, WHITE][one % 4]!, kind: "star" });
  }

  /** A new sheet, round the roller. */
  private feed(): Step[] {
    const { blank: [bx, by], type: [x, y] } = this.plan0;
    return [
      {
        long: 1.9,
        look: lerp(this.cams[2], bx, 0.3),
        run: (share, was) => {
          this.poised(true, false);
          this.along += (32 - this.along) * 0.1;
          if (share < 0.36) this.aim("right", bx + 24, by - 12, "pinch", 0, 2);
          else this.aim("right", x + 32 - SHEET[0], y - 78, "pinch", -0.1, 1.7);
          if (past(0.36, share, was)) {
            this.paper = { at: "right", slip: [0, 0], written: false };
            this.hear("page", bx, { loud: 0.6 });
          }
          if (past(0.92, share, was)) {
            this.paper = undefined;
            this.sheet = [""];
            this.up = 0.24;
            this.hear("feed", x, { loud: 0.7 });
          }
        },
      },
      {
        long: 1.7,
        look: lerp(x, this.cams[2], 0.5),
        nod: 0.12,
        run: (share, was) => {
          this.poised(false, true);
          const turns = Math.sin(share * 26) * 5;
          if (share < 0.86) this.aim("left", x + this.along - 78 + 20, y - 46 + turns, "hold", 0.3, 2);
          else this.poised();
          if (this.sheet) this.up = lerp(0.24, 0.42, ease(share, 0.14, 0.8));
          for (const at of [0.2, 0.44, 0.68]) if (past(at, share, was)) this.hear("feed", x - 50, { loud: 0.5 });
        },
      },
    ];
  }
  /** Out with it. `then`: what becomes of it. */
  private rip(slow: boolean): Step {
    const { type: [x, y] } = this.plan0;
    return {
      long: slow ? 1.2 : 0.8,
      look: lerp(x, this.cams[2], 0.5),
      run: (share, was) => {
        this.poised(true, false);
        const top = y - 66 - 54 * this.up;
        const out = ease(share, 0.42, 0.8);
        this.touch("right", x + this.along + 22, top + 8 - out * 10, 2.4, "pinch");
        if (past(0.42, share, was)) this.hear("zip", x, { loud: 0.9 });
        if (past(0.8, share, was)) {
          this.sheet = undefined;
          this.paper = { at: "right", slip: [30, 0], written: true };
        } else if (this.sheet) this.up += out * 0.012;
      },
    };
  }
  /** Onto the others, with what is written on it up. */
  private lay(): Step {
    const { pile } = this.plan0;
    return {
      long: 1.3,
      look: lerp(this.cams[2], pile[0], 0.5),
      run: (share, was) => {
        this.poised(true, false);
        this.aim("right", pile[0] - SHEET[0], pile[1] - 8, "pinch", 0, 1.9);
        if (past(0.8, share, was)) {
          this.paper = undefined;
          this.pages++;
          this.marks = 0;
          this.hear("page", pile[0], { loud: 0.7 });
        }
      },
    };
  }

  /** No. */
  private crumple(): Step[] {
    const { type: [x, y], bin } = this.plan0;
    const away = hash(this.count, 21) < 0.36;
    const [hx, hy]: Spot = [x + 26, y - 14];
    const shape: Step = {
      long: 1.7,
      look: lerp(x, this.cams[2], 0.4),
      nod: 0.1,
      run: (share, was) => {
        if (was === 0) {
          this.paper = undefined;
          this.wad = { at: "right", slip: [0, 0], size: away ? 0 : 1.5 };
        }
        const press = Math.max(...[0.3, 0.52, 0.74].map((beat) => ease(share, beat - 0.08, beat) - ease(share, beat, beat + 0.1)));
        const gap = lerp(34, 23, press);
        this.aim("right", hx + gap, hy + 10, "hold", 0.1 + press * 0.3, 2.4);
        this.aim("left", hx - gap, hy + 12, "hold", -0.1 - press * 0.3, 2.4);
        for (const beat of [0.3, 0.52, 0.74]) if (past(beat, share, was)) {
          this.hear(away ? "page" : "crumple", x, { loud: 0.8 });
          if (this.wad && !away) this.wad.size -= 0.28;
        }
      },
    };
    const fling: Step = {
      long: 1.5,
      look: away ? this.cams[2] : lerp(this.cams[2], bin[0], 0.4),
      run: (share, was) => {
        this.poised(true, false);
        const swing = ease(share, 0, 0.26);
        if (share < 0.3) this.aim("right", hx + 46 + swing * 26, hy - 4 + swing * 6, "hold", 0.4, 2);
        else if (share < 0.5) this.aim("right", hx + (away ? 40 : -4), hy - 54, "wide", -0.4, 3.4);
        else this.poised(false, true);
        if (past(0.36, share, was) && this.wad) {
          const [px, py] = this.placeOf(this.wad, WAD);
          const from: Spot = [px - this.size.width / 2 + this.cam, py - this.edge + this.bow * 20];
          this.wad = undefined;
          this.flies = { x: from[0], y: from[1], since: this.t, from, dart: away };
          this.hear("throw", hx, { loud: 0.7 });
        }
      },
    };
    const wrong = FALSE[kindAt(this.count, FALSE.length, this.seed)]!;
    return [...(this.sheet ? [] : this.feed()), this.write(wrong), { long: 1.1, look: lerp(x, this.cams[2], 0.5), run: () => this.poised() }, this.rip(false), shape, fling, ...this.feed()];
  }

  /** There is always something. */
  private mark(): Step[] {
    const { pile: [px, py], type: [x] } = this.plan0;
    const home = this.penHome;
    const [dx, dy] = HELD.pen;
    const { pen } = this.tools;
    const long = 5.4;
    const way = 0.14;
    return [{
      long,
      look: lerp(this.cams[2], px, 0.6),
      nod: 0.2,
      run: (share, was) => {
        if (was === 0) this.marks = 0;
        this.aim("left", lerp(x + 60, px, 0.6) - 22, py + 26, "flat", 0.3, 1.2);
        const busy = share >= way && share < 1 - way;
        const part = clamp((share - way) / (1 - way * 2));
        if (!busy) this.aim("right", home[0] - dx, home[1] - dy, "pinch", 0, 2);
        else {
          // Along with the strokes, as leaf() draws them.
          const stroke = part * 5;
          const at = wrap(stroke, 1);
          const [ax, ay] = ([[-20, -27], [-20, -23], [10, -33], [-10, -16], [0, -8]] as const)[Math.min(4, Math.floor(stroke))]!;
          const [bx, by] = ([[8, -28], [14, -21], [20, -26], [0, -8], [17, -22]] as const)[Math.min(4, Math.floor(stroke))]!;
          this.aim("right", px + lerp(ax, bx, at) - dx, py + lerp(ay, by, at) - dy, "pinch", 0, 2.6);
          this.marks = part;
        }
        if (past(way, share, was)) {
          this.give(pen, "right", HELD.pen);
          this.hear("tap", home[0], { loud: 0.2 });
        }
        for (let stroke = 0; stroke < 5; stroke++) if (past(way + ((stroke + 0.1) / 5) * (1 - way * 2), share, was)) this.hear("scratch", px, { loud: 0.7 });
        if (past(1 - way, share, was)) this.marks = 1;
        if (was < 1 && share >= 1) {
          this.give(pen, home, HELD.pen);
          this.hear("tap", home[0], { loud: 0.3 });
        }
      },
    }];
  }

  private brew(): Step[] {
    const { cup, pot } = this.plan0;
    const steps: Step[] = [];
    const look = lerp(this.cams[2], cup[0], 0.6);
    if (this.tea < 0.35) steps.push({
      long: 4.2,
      look,
      run: (share, was) => {
        this.poised(false, true);
        const [dx, dy] = HELD.pot;
        const hold = this.tools.pot;
        // Its handle is on this side of it, and its spout on the other.
        const over: Spot = [cup[0] + 36, cup[1] - 26];
        const [gx, gy] = share < 0.2 || share > 0.84 ? pot : over;
        this.aim("left", gx - dx, gy - dy, "fist", 0, 2);
        if (past(0.17, share, was)) {
          this.give(hold, "left", HELD.pot);
          this.hear("cup", pot[0], { loud: 0.4 });
        }
        this.tilt = ease(share, 0.36, 0.44) - ease(share, 0.72, 0.8);
        if (past(0.42, share, was)) this.hear("pour", cup[0], { long: 1.3, loud: 0.8 });
        if (share > 0.42 && share < 0.74) this.tea = Math.max(this.tea, (share - 0.42) / 0.32);
        if (was < 1 && share >= 1) {
          this.give(hold, pot, HELD.pot);
          this.hear("cup", pot[0], { loud: 0.6 });
          this.tilt = 0;
        }
      },
    });
    steps.push({
      long: 4.4,
      look,
      run: (share, was) => {
        this.poised(false, true);
        const [dx, dy] = HELD.cup;
        const hold = this.tools.cup;
        const near = ease(share, 0.24, 0.42) - ease(share, 0.72, 0.86);
        const rest: Spot = [cup[0] + dx, cup[1] - dy];
        // Up to where one's mouth must be.
        const low = this.size.height - this.edge;
        this.aim("left", lerp(rest[0], this.look - 66, near), lerp(rest[1], low - 20 + Math.sin(share * 12) * 3, near), "hold", near * 0.3, 1.9);
        if (past(0.18, share, was)) {
          this.give(hold, "left", HELD.cup);
          this.hear("clink", cup[0], { loud: 0.4 });
        }
        if (past(0.5, share, was)) this.hear("sip", this.look, { loud: 0.8 });
        if (share > 0.5 && share < 0.66) this.tea = Math.max(0.1, this.tea - (share - was) * 2.4);
        if (was < 1 && share >= 1) {
          this.give(hold, cup, HELD.cup);
          this.hear("cup", cup[0], { loud: 0.6 });
        }
      },
    });
    return steps;
  }

  private chain(): Step[] {
    const { lamp: at, high } = this.plan0;
    return [{
      long: 1.9,
      look: lerp(this.cams[2], at[0], 0.4),
      run: (share, was) => {
        this.poised(true, false);
        const [cx, cy] = chainOf(high ? this.room(at) : at, high);
        this.pull = ease(share, 0.42, 0.52) - ease(share, 0.56, 0.66);
        if (share < 0.7) this.touch("right", cx, cy + this.pull * 6, 2, "pinch");
        else this.poised(false, true);
        if (past(0.52, share, was)) {
          this.on = 1 - this.on;
          this.hear("switch", at[0]);
        }
      },
    }];
  }

  /** The end of it, and the beginning of the next one. */
  private bind(): Step[] {
    const { book: [bx, by], shelf } = this.plan0;
    const cheer: Step = this.admire(2.6, () => {
      this.cheer = 3;
      this.hear("glad", bx);
      this.burstOut(30, this.plan0.book);
    });
    const close: Step = {
      long: 2,
      look: bx,
      run: (share, was) => {
        this.poised(true, false);
        if (past(0.1, share, was)) {
          this.page.fold(this.t);
          this.hear("page", bx, { loud: 0.8 });
        }
        this.shut = ease(share, 0.46, 0.86);
        const way = this.shut * Math.PI;
        this.touch("right", bx + Math.cos(way) * 96, by + 10 - Math.sin(way) * 58, 2.2, "pinch");
        if (past(0.84, share, was)) this.hear("knock", bx, { loud: 0.5 });
      },
    };
    const [fx, tx, sy] = shelf;
    const shelve: Step = {
      long: 2.4,
      look: lerp(this.cams[2], bx, 0.6),
      run: (share, was) => {
        this.poised(true, false);
        const room = this.volumes.reduce((sum, { thick }) => sum + thick, 0);
        const spot = this.room([fx + room + 4, sy - 12]);
        if (share < 0.2) this.aim("right", bx - 28, by + 26, "hold", 0, 2);
        else this.aim("right", spot[0] - VOLUME[0], spot[1] - VOLUME[1], "hold", 0, 1.4);
        if (past(0.2, share, was)) {
          this.open = false;
          this.volume = { at: "right", slip: [-20, 0], of: { number: this.tale.number + 900, ink: this.ink, thick: 5 + Math.min(6, Math.floor(this.pages / 3)) }, size: 1 };
          this.hear("page", bx, { loud: 0.5 });
        }
        if (this.volume) this.volume.size = lerp(1, 0.42, ease(share, 0.36, 0.76));
        if (past(0.8, share, was) && this.volume) {
          this.volumes.push(this.volume.of);
          this.volume = undefined;
          this.put = this.t;
          this.pages = 0;
          this.hear("knock", spot[0], { loud: 0.4 });
          // What doesn't fit any more goes to somebody who hasn't read it.
          let over = room + 12 - (tx - fx);
          while (over > 0) {
            const { thick } = this.volumes.shift()!;
            over -= thick;
            this.slid += thick;
          }
        }
      },
    };
    const begin: Step = {
      long: 2.4,
      look: bx,
      run: (share, was) => {
        this.poised(false, true);
        const low = this.size.height - this.edge;
        if (share < 0.42) this.aim("left", bx - 78, lerp(low + 20, by + 22, ease(share, 0.12, 0.4)), "hold", 0.2, 2);
        else if (share < 0.84) {
          const way = this.shut * Math.PI;
          this.touch("left", bx + Math.cos(way) * 92, by + 12 - Math.sin(way) * 58, 2.4, "pinch");
        } else this.poised();
        if (past(0.4, share, was)) {
          this.tale = taleOf(this.tale.number + 1, this.seed);
          this.page.turn(this.tale);
          this.next = 0;
          this.open = true;
          this.shut = 1;
          this.hear("knock", bx, { loud: 0.35 });
        }
        if (share > 0.4) this.shut = 1 - ease(share, 0.48, 0.82);
        if (past(0.56, share, was)) this.hear("page", bx, { loud: 0.8 });
        if (was < 1 && share >= 1) this.shut = 0;
      },
    };
    return [cheer, ...(this.sheet ? [this.rip(true), this.lay()] : []), close, shelve, begin];
  }

  /** It meant well. It is stroked for it, and carried back. */
  private shoo(): Step[] {
    const [kx, ky] = this.catKeys;
    const look = lerp(this.plan0.type[0], this.cams[2], 0.4);
    return [
      { long: 1.5, look, run: () => {
        this.aim("left", kx - 76, ky + 30, "wide", -0.3, 2);
        this.aim("right", kx + 76, ky + 28, "wide", 0.3, 2);
      } },
      {
        long: 4,
        look,
        nod: 0.1,
        run: (share, was) => {
          this.aim("left", kx - 72, ky + 50, "easy", 0.2, 1.2);
          this.aim("right", kx + 26 + Math.sin(this.t * 4.4) * 8, ky - 22 + Math.cos(this.t * 4.4) * 3, "flat", -0.6, 1.8);
          this.cat.pet = share > 0.12 ? 1 : 0;
          if (past(0.12, share, was)) this.hear("purr", kx, { long: 3.4 });
          for (const at of [0.3, 0.55, 0.8]) if (past(at, share, was)) this.crumbs.push({ x: kx - 6 + at * 14, y: ky - 58, vx: (at - 0.5) * 8, vy: -14, left: 1.5, floor: 999, colour: HEART, kind: "heart" });
        },
      },
      {
        long: 2,
        look,
        run: (share, was) => {
          const [hx, hy] = this.catHome;
          const go = ease(share, 0.24, 0.82);
          const [cx, cy] = [lerp(kx, hx, go), lerp(ky, hy, go) - Math.sin(go * Math.PI) * 26];
          if (past(0.22, share, was)) {
            this.cat.is = "held";
            this.hear("cat", kx, { loud: 0.5 });
          }
          if (this.cat.is === "held") this.cat.from = [cx, cy];
          if (share < 0.86) {
            this.aim("left", cx - 27, cy + 4, "hold", 0.2, 2.6);
            this.aim("right", cx + 27, cy + 4, "hold", -0.2, 2.6);
          } else this.poised();
          if (past(0.84, share, was)) {
            this.cat = { ...this.cat, is: "sill", since: this.t, pet: 0 };
            this.catDue = 130 + hash(this.count, 3) * 160;
          }
        },
      },
      ...(this.sheet?.at(-1) ? [this.back()] : []),
    ];
  }

  private plan(job: Work): Step[] {
    switch (job) {
      case "line":
        return [...(this.sheet ? [] : this.feed()), ...this.line()];
      case "feed":
        return [...(this.sheet ? [this.rip(true), this.lay()] : []), ...this.feed()];
      case "bind":
        return this.bind();
      case "crumple":
        return this.crumple();
      case "mark":
        return this.mark();
      case "tea":
        return this.brew();
      case "lamp":
        return this.chain();
      case "cat":
        return this.shoo();
    }
  }

  private labour(dt: number): void {
    if (this.off) return;
    if (this.pause) {
      this.breaks((this.owed > 0 || this.cat.is === "keys") && this.t - this.pause.since > 6);
      if (!this.pause) this.rest = 0.6;
      return;
    }
    if (this.carryOn(dt, this.owed > 1 ? 1.3 : 1.05)) return;
    this.doing = "none";
    this.key = "";
    this.atRest();
    const start = (job: Work) => {
      this.doing = job;
      this.count++;
      this.job = this.plan(job);
      this.rest = 0.7 + hash(this.count, 11) * 1.1;
    };
    if (this.cat.is === "keys" && this.t - this.cat.since > 2.6) return start("cat");
    if (this.cat.is !== "sill") return;
    this.rest -= dt;
    if (this.rest > 0) return;
    const { night } = hourAt(this.at);
    if (!this.dark && Number(night > 0.4) !== this.on) return start("lamp");
    if (!this.sheet) return start("feed");
    if (this.page.full) return start("bind");
    // A page is full as well, at some time.
    if (this.sheet.length > 13) return start("feed");
    const pick = hash(this.count, this.seed + 9);
    if (this.lines < 2 + Math.floor(pick * 2)) {
      this.lines++;
      this.owed = Math.max(0, this.owed - 1);
      return start("line");
    }
    // Nobody only writes.
    this.lines = 0;
    if (++this.others % 4 === 3 && !this.dark) {
      this.count++;
      this.takeBreak(15 + pick * 12, "hello");
      return;
    }
    const other = (["tea", "crumple", "mark"] as const)[kindAt(this.others, 3, this.seed + 4)]!;
    start(other === "mark" && !this.pages ? "crumple" : other);
  }

  // ── Time ────────────────────────────────────────────────────────────────

  /** On its break it is in the book, among all the others. */
  protected override get meAt(): number {
    return this.sy(this.plan0.book[1] + 15) + this.leap;
  }

  go(moment: Moment): void {
    const { dt, work } = moment;
    this.t += dt;
    this.at += dt / DAY;
    this.steps ??= work.steps;
    if (work.steps > this.steps) this.owed = Math.min(3, this.owed + work.steps - this.steps);
    this.steps = work.steps;
    if (work.edits > this.edits && this.t > dt * 1.5) {
      this.cheer = Math.max(this.cheer, 2.4);
      this.pages++;
      if (this.open && !this.shut) this.burstOut(16, this.plan0.book);
      this.hear("page", this.plan0.pile[0], { loud: 0.5 });
      this.hear("ding", this.plan0.book[0], { loud: 0.35 });
    }
    this.edits = work.edits;
    this.cheer = Math.max(0, this.cheer - dt);
    if (this.pause && this.pause.off === undefined) this.cheer = Math.max(this.cheer, 0.4);

    // Another day, another place to do it.
    const { left } = this;
    const dark = left > 0 ? 1 - ease(left, ...NIGHT) : 1 - ease(-left, 0.6, 3.4);
    if ((dark > 0.05 && this.dark <= 0.05 && left > 0) || (dark < 0.5 && this.dark >= 0.5)) this.said.push(["switch", {}]);
    this.dark = dark;
    if (this.town !== this.index) {
      this.index = this.town;
      [this.study, this.desk] = this.opens();
      this.caller = undefined;
    }

    this.gone = clamp(this.gone + (this.called ? dt : -dt) * 3.4);
    this.labour(dt);
    this.wave = Math.max(0, this.wave - dt);
    this.follow(dt, [...Object.values(this.tools), ...[this.paper, this.wad, this.volume].filter((one) => one !== undefined)]);
    if (this.sheet && this.up >= 0.4) this.up += (Math.min(1.12, 0.36 + this.sheet.length * 0.13) - this.up) * (1 - Math.exp(-dt * 5));
    this.roll *= Math.exp(-dt * 14);
    this.slid *= Math.exp(-dt * 3);
    this.scatter(dt);
    this.flight(dt);
    this.beast(dt);
    this.calls(dt);

    if (this.pause && this.pause.off === undefined && !this.called) this.me.go(moment, { side: clamp((this.me.x - this.cam) / (this.size.width * 0.6), -1, 1) });
    this.sounds(dt);
    this.tell(moment);
  }

  /** What was thrown: straight into the fire, or round the room first. */
  private flight(dt: number): void {
    const { flies } = this;
    if (!flies) return;
    const age = this.t - flies.since;
    if (flies.dart) {
      if (age > 6.4) {
        this.flies = undefined;
        return;
      }
      const [bx, by] = this.plan0.book;
      const way = age * 1.7 - 2;
      const ring: Spot = [bx - 30 + Math.cos(way) * 120, by - 62 + Math.sin(way) * 34 - age * 5];
      const near = 1 - Math.exp(-dt * 3.4);
      flies.x += (ring[0] - flies.x) * near;
      flies.y += (ring[1] - flies.y) * near;
      if (Math.floor(age * 0.7) !== Math.floor((age - dt) * 0.7)) this.hear("whoosh", flies.x, { loud: 0.14 });
      return;
    }
    const share = clamp(age / 0.75);
    const [tx, ty] = this.room(this.plan0.bin);
    flies.x = lerp(flies.from[0], tx, share);
    flies.y = lerp(flies.from[1], ty, share) - Math.sin(share * Math.PI) * 58;
    if (share < 1) return;
    this.flies = undefined;
    this.burnt = this.t;
    this.said.push(["fire", { loud: 1 }]);
    this.hear("torch", tx, { loud: 0.3, long: 0.7 });
    for (let one = 0; one < 14; one++) this.crumbs.push({ x: tx - 12 + hash(one, this.count) * 24, y: ty - 14, vx: (hash(one, 5) - 0.5) * 50, vy: -90 - hash(one, 6) * 80, left: 0.7 + hash(one, 7) * 0.5, floor: ty + 4, colour: STAR, kind: "ash" });
  }

  private beast(dt: number): void {
    const { cat } = this;
    if (cat.is === "sill") {
      this.catDue -= dt;
      if (this.catDue < 0 && !this.step && !this.job.length && !this.pause && this.sheet && this.dark < 0.1 && !this.off) {
        this.cat = { ...cat, is: "goes", since: this.t, from: this.catHome };
        this.hear("cat", this.plan0.cat[0], { loud: 0.6 });
      }
    } else if (cat.is === "goes" && this.t - cat.since > 0.8) {
      this.cat = { ...cat, is: "keys", since: this.t, next: 0 };
      this.hear("type", this.plan0.type[0], { loud: 1, kind: 4 });
    } else if (cat.is === "keys" && this.sheet && !cat.pet && !this.called) {
      // It has something to say as well.
      cat.next -= dt;
      if (cat.next > 0) return;
      cat.next = 0.1 + hash(Math.floor(this.t * 9), 2) * 0.26;
      const letter = MIAOW[Math.floor(hash(Math.floor(this.t * 11), this.count) * MIAOW.length)]!;
      const last = this.sheet[this.sheet.length - 1]!;
      if (last.length < LINE) {
        this.sheet[this.sheet.length - 1] = last + letter;
        this.along = 32 - (last.length + 1) * 4;
        this.hear("type", this.plan0.type[0], { loud: 0.6, kind: Math.floor(hash(last.length, 9) * 5) });
        if (last.length === 9 && this.open && !this.shut) {
          this.page.fish(this.t);
          this.hear("page", this.plan0.book[0], { loud: 0.8 });
          this.hear("bubble", this.plan0.book[0], { loud: 0.5 });
        }
      }
      this.key = letter;
      this.down = 1;
    }
  }
  private calls(dt: number): void {
    if (this.caller) {
      const was = this.caller.since;
      this.caller.since += dt;
      const { x, half } = this.plan0.window;
      for (const at of [3.3, 3.5, 3.7, 6.5, 6.7, 6.9]) if (was < at && this.caller.since >= at) this.hear("tock", x + half * 0.5, { loud: 0.6, kind: 1 });
      if (was < 8 && this.caller.since >= 8) this.hear(this.caller.odd ? "owl" : "cat", x + half * 0.5, { loud: this.caller.odd ? 0.5 : 0 });
      if (was < 4.4 && this.caller.since >= 4.4 && !this.step && !this.pause) this.wave = 1.4;
      if (this.caller.since > 12) this.caller = undefined;
      return;
    }
    this.callDue -= dt;
    if (this.callDue > 0) return;
    this.callDue = 150 + hash(Math.floor(this.t), 9) * 200;
    this.caller = { since: 0, odd: hourAt(this.at).night > 0.5 ? hash(Math.floor(this.t), 4) > 0.3 : false };
  }

  private sounds(dt: number): void {
    const { view } = this.study.look;
    this.nextLevel -= dt;
    if (this.nextLevel < 0) {
      this.nextLevel = 1.4;
      this.said.push(["fire", { loud: this.plan0.fire ? 0.7 : 0.45 }], ["shower", { loud: this.study.wet(this.t) * 0.55 }]);
    }
    // A clock is only heard when nothing else is.
    this.second -= dt;
    if (this.second < 0) {
      this.second += 1;
      if (!this.step && !this.called) this.hear("tock", this.plan0.clock[0], { loud: 0.13, kind: Math.floor(this.t) % 2 });
    }
    this.nextSmall -= dt;
    if (this.nextSmall > 0) return;
    const count = Math.floor(this.t * 7);
    this.nextSmall = 5 + hash(count, 2) * 9;
    const outside: Readonly<Record<typeof view, Noise>> = { garret: "bird", light: "gull", cabin: "owl", garden: "bird", canal: "bell", clouds: "whale" };
    const { night } = hourAt(this.at);
    this.said.push([night > 0.6 && outside[view] === "bird" ? "owl" : outside[view]!, { loud: 0.16 + hash(count, 6) * 0.1, side: -0.2 + hash(count, 9) * 0.3, step: Math.floor(hash(count, 3) * 5) }]);
  }

  // ── The picture ─────────────────────────────────────────────────────────

  paint(field: Field, away: boolean): void {
    this.called = away;
    const { t, edge, size, study, desk, hands, tools, plan0: plan } = this;
    const cam = clamp(this.cam, this.cams[0], this.cams[1]);
    const { night } = hourAt(this.at);
    const { drop } = this;
    const side = (cam - this.cams[2]) * 0.5;
    study.paint(field, t, this.at, side, { fire: 1, burst: t - this.burnt, party: 0.3, bare: drop > 0, ...(this.caller ? { caller: this.caller } : {}) });

    const lean = Math.round(this.bow * 20) - drop;
    const at = ([x, y]: Spot): Spot => [Math.round(size.width / 2 + x - cam), Math.round(edge + y - lean)];
    const back = ([x, y]: Spot): Spot => [Math.round(size.width / 2 + x - this.cams[2] - side), Math.round(edge + y)];
    this.shelved(field, back);
    if (this.cat.is === "sill") this.moggy(field, back(plan.cat));
    if (plan.high) lamp(field, ...back(plan.lamp), this.on, this.pull, true);

    desk.paint(field, Math.round(cam - size.width / 2), edge - lean, paint("#1a1238"), night * 0.36 * (1 - this.on * 0.45));
    if (!plan.high) lamp(field, ...at(plan.lamp), this.on, this.pull, false);
    const under = this.under(away);
    const place = (thing: Kept, what: Spot): Spot => {
      const [x, y] = this.placeOf(thing, what);
      return [Math.round(x), Math.round(y + (typeof thing.at === "string" ? under : drop))];
    };

    if (this.open) this.page.paint(field, ...at(plan.book), t, { cheer: this.cheer > 0 ? 1 : 0, night: night * (1 - this.on * 0.6), shut: this.shut, ink: this.ink });
    if (this.pause && !away) this.me.paint(field, this.meAt + drop, { x: this.sx(this.me.x) });
    // The pages that are done, and one under the pen.
    const [px, py] = at(plan.pile);
    const pile = Math.min(12, this.pages);
    for (let one = 0; one < pile - 1; one++) field.shape([[px - 25 + (one % 3), py - 35 - one], [px + 21 + (one % 2), py - 35 - one], [px + 27 + (one % 2), py - one], [px - 29 + (one % 3), py - one]], one % 2 ? paint("#d0c4ac") : paint("#fdf8ec"));
    if (pile) leaf(field, px, py - pile + 1, 1, this.marks);

    const things = [
      { thing: tools.pen, side: HELD.pen, paint: (x: number, y: number) => redpen(field, x, y), fist: false },
      { thing: tools.pot, side: HELD.pot, paint: (x: number, y: number) => teapot(field, x, y, this.tilt), fist: true },
      { thing: tools.cup, side: HELD.cup, paint: (x: number, y: number) => {
        const held = typeof tools.cup.at === "string";
        teacup(field, x, y - (held ? 0 : 1), this.tea, held ? 1.24 : 1);
        if (this.tea > 0.3) steam(field, x, y - 17, t, { count: 5, high: 26, wide: 4 });
      }, fist: false },
      { thing: this.paper, side: SHEET, paint: (x: number, y: number) => {
        field.rect(x - 38, y - 26, 76, 60, paint("#d8ccb4"));
        field.rect(x - 39, y - 27, 76, 60, paint("#fdf8ec"));
        if (this.paper!.written) for (let line = 0; line < 6; line++) field.run(x - 32, x + 26 - (line % 3) * 9, y - 20 + line * 8, paint("#a8a8c0"));
      }, fist: false },
      { thing: this.wad, side: WAD, paint: (x: number, y: number) => (this.wad!.size > 0 ? ball(field, x, y, this.wad!.size, this.wad!.size * 4) : dart(field, x, y, -1, -0.3, 0)), fist: false },
      { thing: this.volume, side: VOLUME, paint: (x: number, y: number) => cover(field, this.volume!.of, x, y, this.volume!.size, heroOf(this.tale)), fist: false },
    ];
    for (const { thing, side: what, paint: show } of things) if (thing && typeof thing.at !== "string") show(...place(thing, what));

    const coat = COATS[kindAt(this.index, COATS.length, this.seed + 1)]!;
    typer(field, ...at(plan.type), coat, { lines: this.sheet, along: this.along, up: this.up, key: this.key, down: this.down, lever: this.lever, roll: this.roll });
    if (this.cat.is !== "sill" && this.cat.is !== "held") {
      const go = this.cat.is === "goes" ? clamp((t - this.cat.since) / 0.8) : 1;
      const [cx, cy] = [lerp(this.cat.from[0], this.catKeys[0], go), lerp(this.cat.from[1], this.catKeys[1], go) - Math.sin(go * Math.PI) * 44];
      this.moggy(field, at([cx, cy]));
    }

    for (const hand of ["left", "right"] as const satisfies ReadonlyArray<Side>) {
      const has = things.filter(({ thing }) => thing?.at === hand);
      if (hand === "left" && this.cat.is === "held") this.moggy(field, at(this.cat.from));
      this.grip(field, hands[hand], under, has.length ? () => has.forEach(({ thing, side: what, paint: show }) => show(...place(thing!, what))) : undefined, has.some(({ fist }) => fist));
    }
    if (this.tilt > 0.5) {
      const [sx, sy] = spoutOf(...place(tools.pot, HELD.pot), this.tilt);
      const [cx, cy] = at(plan.cup);
      for (let y = Math.round(sy); y < cy - 13; y++) field.rect(lerp(sx, cx, Math.sqrt(clamp((y - sy) / Math.max(1, cy - 13 - sy)))), y, 2, 1, paint("#c87c34"));
    }
    this.falling(field, at);
    field.veil(paint("#0e1030"), this.dark * 0.66);
  }

  private moggy(field: Field, [x, y]: Spot): void {
    const { cat, t } = this;
    const home = cat.is === "sill";
    // It sleeps for most of it, and looks out for the rest.
    const wakes = home && noise01(t / 23, this.seed) > 0.62;
    moggy(field, x, y, t, { size: home ? 1.15 : 1.75, coat: (["ginger", "smoke", "soot", "cream"] as const)[wrap(this.seed + this.index, 4)]!, asleep: home && !wakes, pleased: cat.pet > 0 || cat.is === "held", look: cat.is === "keys" ? [Math.sin(t * 2) > 0 ? 1 : -1, 1] : [1, 0], ...(cat.is === "keys" && !cat.pet ? { paw: Math.sin(t * 9) * 0.5 } : {}) });
  }

  private shelved(field: Field, back: (spot: Spot) => Spot): void {
    const [from, , y] = this.plan0.shelf;
    let x = from + 2 + this.slid;
    for (const [index, one] of this.volumes.entries()) {
      const last = index === this.volumes.length - 1;
      spine(field, one, ...back([x, y]), last ? 3 + leaning(this.t - this.put) : 0);
      x += one.thick;
    }
  }

  private falling(field: Field, at: (spot: Spot) => Spot): void {
    for (const { x, y, kind, colour, left } of this.crumbs) {
      const [px, py] = at([x, y]);
      if (kind === "heart") {
        if (left > 0.15) field.art([".RR.RR.", "RwRRRRR", "RRRRRRR", ".RRRRR.", "..RRR..", "...R..."], px - 3, py, { R: colour, w: WHITE });
      } else if (kind === "ash") field.rect(px, py, left > 0.4 ? 2 : 1, left > 0.4 ? 2 : 1, colour);
      else {
        // Cut out of paper as well: they turn as they fall.
        const wide = Math.abs(Math.cos(this.t * 9 + x)) * 3 + 1;
        field.rect(px - wide / 2, py, Math.round(wide), 3, colour);
      }
    }
    const { flies } = this;
    if (!flies) return;
    const [x, y] = at([flies.x, flies.y]);
    const age = this.t - flies.since;
    if (!flies.dart) return ball(field, x, y, 0.62 * (1 - clamp(age / 0.75) * 0.4), age * 9);
    const way = age * 1.7 - 2;
    dart(field, x, y, -Math.sin(way) * 120, Math.cos(way) * 34 - 5, Math.cos(way));
  }
}

const noise01 = (at: number, seed: number): number => hash(Math.floor(at), seed);

export const WRITER = {
  id: "writer",
  name: "Chapter by chapter",
  about: "A desk, a typewriter and a fire, and every sentence stands up out of the book as soon as it is written. Every day in another room, with something else outside. On its break the glove climbs into its own story.",
  work: "Every step types the next sentence, and every file changed adds a page and has everybody in the story cheer.",
  begin: (size: Size, glove: Glove, seed: number, day?: number): Show => new Writer(size, glove, seed, day),
} as const satisfies Scene;
