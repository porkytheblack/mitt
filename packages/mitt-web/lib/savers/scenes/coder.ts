import type { Glove } from "../../mitt/gloves";
import { clamp, ease, Field, hash, lerp, mix, paint, paints, wrap, type Paint } from "../field";
import type { GripId } from "../hands";
import { hourAt } from "../light";
import type { Noise } from "../noises";
import { kindAt } from "../pieces";
import type { Moment, Scene, Show, Size } from "../scene";
import { kept, past, Worker, type Kept, type Side, type Spot, type Step } from "../worker";
import { DEEP } from "./deep";
import { Den, LOOKS, planOf, type Plan } from "./den";
import { ball } from "./desk";
import { bug, CAPS, crate, drone, Halo, jar, keyboard, keyOf, mouse, mug, parcel, rubber, screen, sticky, Table, thought, type Pressed } from "./gear";
import { moggy } from "./moggy";
import { RAIN } from "./rain";
import { BODIES, COATS, mishap, Robot, SLIPS, slipped, type Pose, type Skill, type Slip } from "./robots";
import { steam } from "./roofs";
import { asked, editor, INTO, LETTER, miaow, opening, pointer, projectOf, results, ROW, rowsIn, written, type Asked, type Knot, type Line, type Project, type Test } from "./source";
import { TOWER } from "./tower";
import { TRAIN } from "./train";
import { WORLDS } from "./worlds";

// At the desk of somebody who writes programs: two hands on the keys, two
// screens, and a robot that can do whatever has just been written. What is
// wrong with a program crawls out of the screen, and has to be caught.

const DAY = 460;
const SHUT = 0.93;
const NIGHT = [1.6, 5] as const;
/** So many letters a second, where nothing holds it up. */
const FAST = 15;
const TALL = 54;

type Work = "code" | "bug" | "merge" | "coffee" | "duck" | "note" | "cat" | "free" | "ship" | "kit";
type ToolId = "mug" | "duck" | "jar" | "mouse";
const HELD: Readonly<Record<ToolId, Spot>> = { mug: [-31, 14], duck: [-30, 12], jar: [-30, 16], mouse: [0, -8] };
const CARD: Spot = [-17, -32];
const WAD: Spot = [-27, -10];

const WHITE = paint("#ffffff");
const HEART = paint("#f0506a");
const [RED, GREEN, GOLD, BLUE, PINK] = paints("#ff4a5c", "#4cf08c", "#ffd34d", "#5aa8f0", "#ff6ac0") as [Paint, Paint, Paint, Paint, Paint];
const TINTS = [GOLD, PINK, BLUE, GREEN] as const;
/** What the screens show when nobody looks at them: somewhere else, with the same glove in it. */
const ELSEWHERE: ReadonlyArray<Scene> = [DEEP, TRAIN, WORLDS, RAIN, TOWER];

class Coder extends Worker<"bit" | "heart" | "letter"> {
  doing: Work | "none" = "none";
  readonly tools: Readonly<Record<ToolId, Kept>>;

  private readonly stands: Plan;
  private index: number;
  private den: Den;
  private table: Table;
  private readonly halo: Halo;
  private dark = 0;

  // What is on the screens.
  private readonly large: Field;
  private readonly small: Field;
  private project: Project;
  private lines: Line[] = [];
  private next = 2;
  private tests: Test[];
  private typed = 99;
  private scroll = 0;
  private wrong = -1;
  private eaten = new Set<number>();
  private pressed: Pressed[] = [];
  private knots: Knot[] = [];
  private commits = 13;
  private asks: { number: number; read: number; near: boolean; done: number } | undefined;
  /** Where the pointer is on the small one, 0 to 1 each way. */
  private points: [number, number] = [0.6, 0.7];
  private away: { readonly show: Show; readonly since: number } | undefined;
  /** What light there is behind them, and for how long still. */
  private flash: { ink: Paint; left: number } = { ink: GREEN, left: 0 };

  // Who it is all for.
  private readonly robot = new Robot();
  private built = 3;
  private awake = true;
  private since = 0;
  private shows: { readonly skill: Skill; readonly since: number } | undefined;
  private slip: { readonly kind: Slip; readonly since: number } | undefined;
  private bored = 6;
  private leaps = 0;
  private box: { x: number; y: number; shut: number; bow: number } | undefined;
  private lifts = 0;

  // What is in the hands, or got out of them.
  private card: (Kept & { which: number }) | undefined;
  private wad: (Kept & { size: number }) | undefined;
  private flies: { from: Spot; since: number } | undefined;
  private notes: { which: number; since: number; place: number }[] = [];
  private insect: { where: "screen" | "out" | "desk" | "hand"; x: number; y: number; way: number; kind: number; size: number; runs: boolean } | undefined;
  private caught: number[];
  private freed: { kinds: number[]; since: number } | undefined;
  private lid = 0;
  private full = 0.9;
  private squeezed = 0;
  private hops = 0;
  private clicks = 0;
  private asksDuck = 0;

  private cat: { is: "box" | "goes" | "sits" | "back"; since: number; pet: number } = { is: "box", since: 0, pet: 0 };
  private catDue: number;

  private steps: number | undefined;
  private edits = 0;
  private owed = 0;
  private rest = 1.2;
  private count = 0;
  private row = 0;
  private others = 0;
  private cheer = 0;
  private nextSmall = 3;
  private nextLevel = 0;

  constructor(size: Size, glove: Glove, seed: number, day?: number) {
    const { width, height } = size;
    const edge = width > height ? Math.max(40, Math.min(Math.round(height * 0.59), height - 106)) : Math.round(height * 0.5);
    const plan = planOf(width, height, edge);
    const home = plan.high ? 400 : 398;
    const swing = plan.high ? 12 : 32;
    const [bx] = plan.bot;
    super({
      size, glove, seed, edge,
      day: day ?? 0.5 + hash(seed, 1) * 0.36,
      cams: [home - swing, home + swing, home],
      from: bx - 46,
      errands: [
        { mood: "wiggle", for: 5, at: bx - 46, odds: 2.4 },
        { mood: "yoyo", for: 6, at: bx - 56, odds: 1.2 },
        { mood: "watch", for: 4, at: bx - 78, odds: 1.4 },
        { mood: "hello", for: 2, at: bx - 40, odds: 1.4 },
        { mood: "habit", for: 4, at: bx - 52, odds: 1.2 },
        { mood: "five", for: 2, at: bx - 34, odds: 1 },
        { mood: "nap", for: 8, at: bx - 70, odds: 0.6, when: () => hourAt(this.at).night > 0.5 },
      ],
    });
    this.stands = plan;
    this.tools = { mug: kept(plan.mug), duck: kept(plan.duck), jar: kept(plan.jar), mouse: kept(plan.mouse) };
    this.halo = new Halo([plan.main, plan.small]);
    this.large = new Field(plan.main.wide, plan.main.high);
    this.small = new Field(plan.small.wide, plan.small.high);
    this.index = this.town;
    [this.den, this.table] = this.opens();
    this.project = projectOf(0, seed);
    // It has been at it for a while.
    this.tests = this.project.skills.map((_, index) => (index < this.next ? "green" : "none"));
    this.lines = [...opening(this.project, seed), ...this.project.skills.slice(0, this.next).flatMap((skill) => written(skill, this.project.tongue))];
    this.knots = Array.from({ length: 14 }, (_, index) => this.knot(index, -9));
    this.caught = [1, 3].slice(0, 1 + (Math.floor(seed) % 2));
    this.notes = [0, 1].map((place) => ({ which: place * 5 + Math.floor(hash(seed, 3) * 12), since: -9, place }));
    this.catDue = 50 + hash(seed, 8) * 70;
    this.scroll = this.down;
  }

  // ── Where it is ─────────────────────────────────────────────────────────

  private get town(): number {
    return Math.floor(this.at + 1 - SHUT);
  }
  private opens(): [Den, Table] {
    const { size: { width, height }, edge, seed, stands, cams } = this;
    const kind = kindAt(this.town, LOOKS.length, seed);
    this.full = 0.95;
    return [new Den(width, height, edge, stands, cams[2], Math.ceil((cams[1] - cams[0]) * 0.25 + 12), seed, kind), new Table(height, edge, stands, LOOKS[kind]!, seed + this.town)];
  }
  private get left(): number {
    const part = wrap(this.at + 1 - SHUT, 1);
    return part > 0.5 ? (1 - part) * DAY : -part * DAY;
  }
  /** So far down one has to be to see what is being written. */
  private get down(): number {
    return Math.max(0, this.lines.length - rowsIn(this.stands.main.high) + 1);
  }
  /** Where a letter on the large screen is, on the desk's own measure. */
  private letterAt(row: number, column: number): Spot {
    const { x, foot, wide, high } = this.stands.main;
    return [x - wide / 2 + INTO.x + column * LETTER + 2, foot - 4 - high + INTO.y + (row - this.scroll) * ROW + 2];
  }
  private noteAt(place: number): Spot {
    const { small, main, high } = this.stands;
    // Where nobody's head is before them.
    return high ? [400 - this.size.width * 0.4 + place * 22, main.foot - main.high - 50 + (place % 2) * 3] : [small.x + [-46, -24, 38, 60, -70][place]!, small.foot - 1 + (place % 2) * 2 + (place > 3 ? 6 : 0)];
  }
  private knot(index: number, since: number, back = false): Knot {
    // Somebody always works on something else at the same time.
    const part = index % 7;
    return { lane: back ? 0 : part < 2 || part === 6 ? 0 : 1 + (Math.floor(index / 7) % 2), back: back || (part === 6 && index > 6), since };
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
    const [x, y] = this.stands.keys;
    const breath = Math.sin(this.t * 1.1) * 1.4;
    if (left) this.aim("left", x - 48, y + 31 + breath, "easy", 0.16);
    if (right) this.aim("right", x + 48, y + 31 - breath, "easy", -0.16);
  }
  protected override atRest(): void {
    this.look = this.cams[2];
    this.nod = 0;
    this.poised();
  }
  private strike(letter: string, loud = 0.6): void {
    this.pressed = [...this.pressed.slice(-5), { letter, since: this.t }];
    this.hear("keys", this.stands.keys[0] + keyOf(letter)[0], { loud, kind: letter === " " || letter === "\n" ? 5 : Math.floor(hash(this.t * 60, 9) * 5) });
  }
  /** Each hand goes to the key that is due next on its side. */
  private fingers(text: string, done: number, part: number): void {
    const [x, y] = this.stands.keys;
    for (const side of ["left", "right"] as const) {
      let one = done;
      while (one < text.length && one < done + 8 && (text[one] === " " || (keyOf(text[one]!)[0] < 0) !== (side === "left"))) one++;
      const letter = text[one];
      if (!letter || one >= done + 8) {
        this.poised(side === "left", side === "right");
        continue;
      }
      const [kx, ky] = keyOf(letter);
      const due = one === done ? ease(part, 0.3, 0.9) : 0;
      this.touch(side, x + kx * 0.8 + (side === "left" ? -6 : 6), y + ky * 0.7 + 3 - (1 - due) * 5, 3.6);
    }
  }
  /** One line. What stands before it, the editor does by itself. */
  private write(line: Line): Step {
    const { text } = line;
    const pad = text.length - text.trimStart().length;
    const total = Math.max(3, text.length - pad + 2.4);
    const [x] = this.stands.keys;
    return {
      long: total / FAST,
      look: lerp(x, this.cams[2], 0.5),
      nod: 0.1,
      run: (share, was) => {
        if (was === 0) {
          this.lines = [...this.lines, line].slice(-90);
          this.typed = pad;
        }
        const at = share * total;
        const done = Math.min(text.length, pad + Math.floor(at));
        if (done > this.typed || (was === 0 && !text)) this.strike(text[done - 1] ?? "\n", 0.34 + hash(done, this.count) * 0.22);
        this.typed = done;
        this.fingers(text, done, at % 1);
        if (share >= 1) this.typed = 99;
      },
    };
  }
  /** Off it goes: does it, or doesn't it? */
  private send(fine: boolean): Step {
    const { keys: [x, y], small } = this.stands;
    const [ex, ey] = keyOf("\n");
    return {
      long: 1.7,
      look: lerp(this.cams[2], small.x, 0.4),
      run: (share, was) => {
        this.poised(true, false);
        const push = ease(share, 0.12, 0.2) - ease(share, 0.28, 0.4);
        if (share < 0.42) this.touch("right", x + ex, y + ey - 10 + push * 12, 3);
        else this.poised(false, true);
        if (past(0.2, share, was)) {
          this.strike("\n", 0.9);
          this.tests[this.next] = "runs";
        }
        if (past(0.96, share, was)) {
          this.tests[this.next] = fine ? "green" : "red";
          this.flash = { ink: fine ? GREEN : RED, left: fine ? 2 : 3.4 };
          if (fine) this.hear("ping", small.x, { loud: 0.6 });
          else for (const step of [3, 0]) this.hear("blip", small.x, { loud: 0.6, kind: step });
        }
      },
    };
  }
  /** And there it is: what was written can be done. */
  private applaud(skill: Skill): Step {
    const [bx] = this.stands.bot;
    const thumb = hash(this.count, 6) > 0.5;
    return {
      long: skill.long + 0.2,
      look: lerp(this.cams[2], bx, 0.62),
      run: (share, was) => {
        if (was === 0) {
          this.perform(skill);
          this.next++;
        }
        const [x, y] = this.stands.keys;
        this.poised(true, !thumb || share < 0.3 || share > 0.78);
        if (thumb && share >= 0.3 && share <= 0.78) this.aim("right", x + 70, y + 14, "good", 0.1);
        if (past(0.9, share, was)) this.bits(this.stands.bot, 8);
      },
    };
  }
  private perform(skill: Skill): void {
    this.shows = { skill, since: this.t };
    this.slip = undefined;
    this.bored = skill.long + 7 + hash(this.t, 5) * 9;
    const [x] = this.stands.bot;
    this.hear("blip", x, { loud: 0.4, kind: Math.floor(hash(this.t, 3) * 8) });
  }
  /** What a trick sounds like, while it is done. */
  private trick(dt: number): void {
    const { shows } = this;
    if (!shows) return;
    const { skill, since } = shows;
    const [now, was] = [(this.t - since) / skill.long, (this.t - dt - since) / skill.long];
    const [x] = this.stands.bot;
    if (now >= 1) {
      this.shows = undefined;
      return;
    }
    const each = (times: ReadonlyArray<number>, noise: Noise, loud: number, step = 0) => times.forEach((at, index) => {
      if (was < at && now >= at) this.hear(noise, x, { loud, step: step + index, kind: index % 2 });
    });
    const beats = (many: number, from = 0.1, to = 0.9) => Array.from({ length: many }, (_, index) => lerp(from, to, index / Math.max(1, many - 1)));
    switch (skill.id) {
      case "blink":
        return each([0.1, 0.3, 0.6], "blip", 0.3, 4);
      case "wave":
        return each([0.2], "hello", 0.4);
      case "roll":
        each([0.08, 0.5], "motor", 0.2);
        return each([0.3], "horn", 0.16);
      case "jump":
        each([0.06, 0.4, 0.73], "leap", 0.4);
        return each([0.28, 0.61, 0.95], "land", 0.4);
      case "dance":
      case "sing":
        return each(beats(skill.id === "sing" ? 7 : 9), "chime", 0.34, skill.id === "sing" ? 0 : 2);
      case "draw":
        return each([0.15, 0.4, 0.62], "scratch", 0.5);
      case "shine":
        return each([0.12, 0.5], "neon", 0.4);
      case "bubbles":
        return each(beats(8), "bubble", 0.4, 1);
      case "stack":
        return each([0.18, 0.35, 0.52, 0.69, 0.86], "tap", 0.6);
      case "spin":
        return each([0.05], "spin", 0.6);
      case "kick":
        each([0.28], "throw", 0.5);
        return each([0.76], "glad", 0.5);
      case "juggle":
        return each(beats(10), "tap", 0.3);
      case "fly":
        return each([0.06], "plane", 0.3);
      case "garden":
        each([0.14, 0.34], "drop", 0.4);
        return each([0.72], "sprout", 0.5);
      case "magic":
        return each([0.5, 0.58], "chime", 0.5, 4);
    }
  }
  private bits([x, y]: Spot, many: number, high = 40): void {
    for (let one = 0; one < many; one++) this.crumbs.push({ x: x - 30 + hash(one, this.count) * 60, y: y - high - hash(one, 4) * 20, vx: (hash(one, 5) - 0.5) * 130, vy: -70 - hash(one, 6) * 120, left: 1 + hash(one, 7) * 0.7, floor: y + 14, colour: TINTS[one % 4]!, kind: "bit" });
  }

  private code(): Step[] {
    const skill = this.project.skills[this.next]!;
    // The first one always goes well; and who could go on, if all did?
    const fine = this.next === 0 || hash(this.count, this.seed + 31) > 0.4;
    const lines = written(skill, this.project.tongue).map((line) => this.write(line));
    return [...lines, this.send(fine), ...(fine ? [this.applaud(skill)] : [this.oops()])];
  }
  /** It isn't what was meant. */
  private oops(): Step {
    const [bx] = this.stands.bot;
    return {
      long: 3,
      look: lerp(this.cams[2], bx, 0.62),
      run: (share, was) => {
        if (was === 0) {
          this.slip = { kind: SLIPS[kindAt(this.count, SLIPS.length, this.seed + 6)]!, since: this.t };
          this.shows = undefined;
          this.hear("squash", bx, { loud: 0.4 });
          // Three lines up there is something that hasn't been typed by anybody.
          const deep = written(this.project.skills[this.next]!, this.project.tongue).length;
          this.wrong = this.lines.length - deep + 2;
        }
        const [x, y] = this.stands.keys;
        if (share > 0.14 && share < 0.8) {
          for (const [side, to] of [["left", -1], ["right", 1]] as const) this.aim(side, x + to * 66, y + 8 + Math.sin(this.t * 4) * 1.5, "wide", to * 0.3);
        } else this.poised();
        if (past(0.5, share, was)) this.hear("buzz", bx, { loud: 0.3 });
      },
    };
  }

  /** There it is. It is in no hurry, as long as there is something to eat. */
  private hunt(): Step[] {
    const { main, keys: [kx], jar: [jx, jy] } = this.stands;
    const kind = Math.floor(hash(this.count, 41) * 5);
    const text = this.lines[this.wrong]?.text ?? "";
    const pad = text.length - text.trimStart().length;
    const long = Math.max(4, text.length - pad);
    const bites = Math.min(7, long - 1);
    const land: Spot = [main.x - 52, 26];
    const flee: Spot = [Math.min(main.x + 92, main.x + main.wide * 0.42), 26];
    const skill = this.project.skills[this.next]!;
    const top = this.stands.high ? 32 : 40;
    let from: Spot = [0, 0];
    return [
      {
        long: 2.3,
        look: lerp(this.cams[2], main.x, 0.5),
        run: (share) => {
          this.poised();
          const at = pad + long - 1 - ease(share, 0.1, 0.94) * bites;
          const [x, y] = this.letterAt(this.wrong, at);
          this.insect = { where: "screen", x: x - 5, y, way: -1, kind, size: 0.9 * ease(share, 0, 0.12) + 0.05, runs: true };
          const row = this.wrong * 100;
          for (let bite = 0; bite < bites; bite++) {
            const column = Math.round(pad + long - 1 - bite);
            if (column < at || this.eaten.has(row + column)) continue;
            this.eaten.add(row + column);
            this.hear("scratch", main.x, { loud: 0.4, kind: bite % 3 });
            this.crumbs.push({ x: x + 4, y: y + 4, vx: (hash(bite, 3) - 0.5) * 40, vy: 10, left: 1.3, floor: 8, colour: this.project.look.text, kind: "letter" });
          }
        },
      },
      {
        long: 0.9,
        look: main.x - 20,
        run: (share, was) => {
          this.poised();
          if (was === 0) from = [this.insect!.x, this.insect!.y];
          const go = ease(share, 0.1, 0.9);
          this.insect = { ...this.insect!, where: go < 1 ? "out" : "desk", x: lerp(from[0], land[0], go), y: lerp(from[1], land[1], go) - Math.sin(go * Math.PI) * 24, size: lerp(0.95, 1.7, go), way: land[0] > from[0] ? 1 : -1 };
          if (past(0.1, share, was)) this.hear("leap", main.x, { loud: 0.4 });
          if (past(0.9, share, was)) this.hear("pat", land[0], { loud: 0.4 });
        },
      },
      {
        long: 1.5,
        look: main.x - 20,
        nod: 0.1,
        run: (share, was) => {
          this.poised(false, true);
          const slap = ease(share, 0.52, 0.6);
          if (share < 0.86) this.aim("left", land[0] - 4, land[1] - 26 + slap * 32, "flat", 0.1, share < 0.5 ? 1.6 : 6);
          else this.poised();
          const away = ease(share, 0.56, 0.84);
          this.insect = { ...this.insect!, x: lerp(land[0], flee[0], away) + (share < 0.5 ? Math.sin(this.t * 3) * 4 : 0), y: land[1] - Math.sin(away * Math.PI) * 13, way: 1, runs: share < 0.5 ? Math.sin(this.t * 3) > 0.4 : true };
          if (past(0.6, share, was)) {
            this.hear("thud", land[0], { loud: 0.9 });
            this.hops = 1;
            this.hear("cup", this.stands.mug[0], { loud: 0.5 });
          }
        },
      },
      {
        long: 2.1,
        look: lerp(this.cams[2], flee[0], 0.6),
        nod: 0.1,
        run: (share, was) => {
          this.poised(true, false);
          // Slowly, now. It hasn't seen anything.
          const near = ease(share, 0.12, 0.68);
          const grab = ease(share, 0.72, 0.8);
          this.aim("right", flee[0] + 26 - near * 12 + Math.sin(this.t * 9) * (1 - grab) * 0.8, flee[1] + 40 - near * 24 + grab * 2 - Math.sin(near * Math.PI) * 14, grab > 0 ? "fist" : "wide", -0.1, grab > 0 ? 5 : 1.2);
          this.insect = { ...this.insect!, runs: wrap(share * 5, 1) < 0.3 && share < 0.6, x: flee[0] + Math.sin(share * 9) * 5, y: flee[1], way: share < 0.4 ? 1 : -1 };
          if (past(0.8, share, was)) {
            this.insect.where = "hand";
            this.hear("pat", flee[0], { loud: 0.8 });
          }
        },
      },
      {
        long: 2.1,
        look: jx,
        run: (share, was) => {
          this.poised(true, false);
          if (share < 0.72) this.touch("right", jx - 5, jy - top - 12 + ease(share, 0.44, 0.5) * 5, 2.2, "pinch", 0.75);
          else this.poised(false, true);
          this.lid = ease(share, 0.22, 0.34) - ease(share, 0.76, 0.86);
          if (past(0.24, share, was)) this.hear("latch", jx, { loud: 0.4 });
          if (past(0.5, share, was)) this.insect = { ...this.insect!, where: "out", x: jx - 5, y: jy - top - 6, size: 1.1, way: 1 };
          if (share > 0.5 && this.insect) this.insect = { ...this.insect, y: lerp(jy - top - 6, jy - 8, ease(share, 0.5, 0.64)), size: lerp(1.3, 0.62, ease(share, 0.5, 0.64)) };
          if (past(0.64, share, was)) {
            this.insect = undefined;
            this.caught.push(kind);
            this.hear("bubble", jx, { loud: 0.5, step: this.caught.length });
          }
          if (past(0.86, share, was)) this.hear("latch", jx, { loud: 0.5, kind: 1 });
        },
      },
      {
        // What it had is put back, letter by letter.
        long: 1.1,
        look: lerp(kx, this.cams[2], 0.5),
        nod: 0.1,
        run: (share, was) => {
          const gone = [...this.eaten].sort((a, b) => a - b);
          this.fingers(text, Math.floor(share * 6), wrap(share * 6, 1));
          if (gone.length && past(1 - gone.length / (bites + 1), share, was)) {
            const [first] = gone;
            this.eaten.delete(first!);
            this.strike(text[first! % 100] ?? "A", 0.5);
          }
          if (share >= 1) {
            this.eaten.clear();
            this.wrong = -1;
          }
        },
      },
      this.send(true),
      this.applaud(skill),
    ];
  }

  /** Somebody else has written something too, and asks what one thinks. */
  private merge(): Step[] {
    const { mouse: home, small } = this.stands;
    const { tools } = this;
    const look = lerp(this.cams[2], small.x, 0.55);
    /** The pointer goes with the hand; and the hand goes less far. */
    const move = () => {
      const [px, py] = this.points;
      this.aim("right", home[0] - HELD.mouse[0] + (px - 0.5) * 26, home[1] - HELD.mouse[1] + (py - 0.6) * 18, "flat", 0, 5);
    };
    const to = (x: number, y: number, much = 0.1) => {
      this.points = [lerp(this.points[0], x, much), lerp(this.points[1], y, much)];
    };
    return [
      {
        long: 1.1,
        look,
        run: (share, was) => {
          this.poised(true, false);
          if (was === 0) {
            this.asks = { number: this.count * 7 + Math.floor(this.seed), read: 0, near: false, done: -1 };
            this.hear("ping", small.x, { loud: 0.5 });
            this.points = [0.62, 0.62];
          }
          move();
          if (past(0.7, share, was)) this.give(tools.mouse, "right", HELD.mouse);
        },
      },
      {
        long: 3.4,
        look,
        run: (share, was) => {
          this.poised(true, false);
          to(0.62 + Math.sin(share * 9) * 0.16, 0.4 + Math.sin(share * 14) * 0.12);
          // It is read. All of it. Really.
          for (const at of [0.12, 0.34, 0.52, 0.74]) if (past(at, share, was)) this.hear("click", home[0], { loud: 0.24, kind: 1 });
          this.asks!.read = [0.12, 0.34, 0.52, 0.74].reduce((sum, at) => sum + ease(share, at, at + 0.12) * 0.25, 0);
          move();
        },
      },
      {
        long: 1.4,
        look,
        run: (share, was) => {
          this.poised(true, false);
          to(0.5, 0.94, 0.14);
          move();
          this.asks!.near = share > 0.4;
          this.clicks = ease(share, 0.6, 0.64) - ease(share, 0.7, 0.76);
          if (past(0.64, share, was)) {
            this.hear("click", home[0], { loud: 0.8 });
            this.asks!.done = 0;
            this.hear("chime", small.x, { loud: 0.5, step: 3 });
          }
        },
      },
      {
        long: 1.6,
        look,
        run: (share, was) => {
          this.poised(true, false);
          to(0.6, 0.7, 0.06);
          if (share < 0.6) move();
          else if (tools.mouse.at === "right") this.give(tools.mouse, home, HELD.mouse);
          if (share >= 0.7) this.poised(false, true);
          if (past(0.62, share, was)) this.commit(true);
          if (share >= 1) this.asks = undefined;
        },
      },
    ];
  }
  private commit(back = false): void {
    this.knots = [...this.knots, this.knot(++this.commits, this.t, back)].slice(-40);
  }

  private coffee(): Step[] {
    const { mug: [x, y] } = this.stands;
    const { mug: it } = this.tools;
    const empty = this.full < 0.3;
    const reach: Spot = [x - HELD.mug[0] * -1, y - HELD.mug[1]];
    return [
      { long: 0.9, look: lerp(this.cams[2], x, 0.3), run: (share, was) => {
        this.poised(false, true);
        this.aim("left", reach[0], reach[1], "hold", 0.1, 1.6);
        if (past(0.86, share, was)) {
          this.give(it, "left", HELD.mug);
          this.hear("cup", x, { loud: 0.4 });
        }
      } },
      { long: empty ? 2.8 : 2.4, look: this.cams[2], run: (share, was) => {
        this.poised(false, true);
        // It has to be fetched, now and then, from wherever it comes from.
        if (empty) this.aim("left", this.cams[2] - 60, this.low + 150 * (ease(share, 0, 0.3) - ease(share, 0.7, 1)) - 10, "hold", 0.1, 1.6);
        else this.aim("left", this.cams[2] - 44, this.low - 30 + ease(share, 0.3, 0.5) * 26 - ease(share, 0.7, 0.9) * 20, "hold", 0.24, 1.6);
        if (empty) {
          if (past(0.4, share, was)) this.said.push(["pour", { loud: 0.5, long: 1 }]);
          if (past(0.6, share, was)) this.full = 1;
        } else if (past(0.5, share, was)) {
          this.said.push(["sip", {}]);
          this.full = Math.max(0, this.full - 0.24);
        }
      } },
      { long: 1, look: lerp(this.cams[2], x, 0.3), run: (share, was) => {
        this.poised(false, true);
        if (share < 0.8) this.aim("left", reach[0], reach[1], "hold", 0.1, 1.6);
        if (past(0.7, share, was)) {
          this.give(it, [x, y], HELD.mug);
          this.hear("cup", x, { loud: 0.6 });
        }
        if (share >= 0.8) this.poised();
      } },
    ];
  }

  /** One tells it everything from the beginning, and before one is through one knows. */
  private consult(): Step[] {
    const { duck: [x, y], main, keys: [, ky] } = this.stands;
    const { duck: it } = this.tools;
    const mid: Spot = [main.x - (this.stands.high ? 40 : 58), ky - 40];
    return [
      { long: 0.8, look: lerp(this.cams[2], x, 0.3), run: (share, was) => {
        this.poised(false, true);
        this.aim("left", x + HELD.duck[0], y - HELD.duck[1], "hold", 0.1, 1.8);
        if (past(0.9, share, was)) this.give(it, "left", HELD.duck);
      } },
      { long: 5, look: lerp(this.cams[2], mid[0], 0.4), run: (share, was) => {
        this.poised(false, true);
        this.aim("left", mid[0] + HELD.duck[0], mid[1] - HELD.duck[1] + Math.sin(this.t * 2) * 1.5, "hold", 0.1, 1.6);
        this.asksDuck = share;
        for (const at of [0.2, 0.3, 0.62]) if (past(at, share, was)) {
          this.squeezed = 1;
          this.hear("squeak", mid[0], { loud: 0.7, kind: at > 0.5 ? 2 : at > 0.25 ? 1 : 0 });
        }
        if (past(0.56, share, was)) this.hear("chime", mid[0], { loud: 0.5, step: 4 });
        if (share >= 1) this.asksDuck = 0;
      } },
      { long: 1, look: lerp(this.cams[2], x, 0.3), run: (share, was) => {
        this.poised(false, true);
        if (share < 0.84) this.aim("left", x + HELD.duck[0], y - HELD.duck[1], "hold", 0.1, 1.8);
        else this.poised();
        if (past(0.8, share, was)) this.give(it, [x, y], HELD.duck);
      } },
    ];
  }

  private jot(): Step[] {
    const { pad: [x, y] } = this.stands;
    if (this.notes.length < 5) {
      const free = [0, 1, 2, 3, 4].find((place) => !this.notes.some((note) => note.place === place))!;
      const which = this.count * 5 + Math.floor(this.seed);
      const [tx, ty] = this.noteAt(free);
      return [
        { long: 2.2, look: lerp(this.cams[2], x, 0.5), nod: 0.2, run: (share, was) => {
          this.poised(true, false);
          this.touch("right", x - 2 + Math.sin(share * 40) * 5, y - 14 + share * 9 + Math.cos(share * 57) * 1.5, 3, "pinch");
          for (const at of [0.2, 0.44, 0.68]) if (past(at, share, was)) this.hear("scratch", x, { loud: 0.4, kind: Math.floor(at * 5) % 3 });
          if (past(0.94, share, was)) {
            this.card = { at: "right", slip: [0, 0], which };
            this.hear("page", x, { loud: 0.4 });
          }
        } },
        { long: 1.3, look: lerp(this.cams[2], tx, 0.5), run: (share, was) => {
          this.poised(true, false);
          if (share < 0.84) this.aim("right", tx - CARD[0], ty - CARD[1], "pinch", 0, 2);
          else this.poised();
          if (past(0.78, share, was)) {
            this.card = undefined;
            this.notes = [...this.notes, { which, since: this.t, place: free }];
            this.hear("pat", tx, { loud: 0.5 });
          }
        } },
      ];
    }
    // One of them is done. It is the best there is about them.
    const [old] = this.notes;
    const [tx, ty] = this.noteAt(old!.place);
    return [
      { long: 1, look: lerp(this.cams[2], tx, 0.5), run: (share, was) => {
        this.poised(true, false);
        this.aim("right", tx - CARD[0], ty - CARD[1], "pinch", 0, 2);
        if (past(0.86, share, was)) {
          this.notes = this.notes.filter((note) => note !== old);
          this.card = { at: "right", slip: [0, 0], which: old!.which };
          this.hear("page", tx, { loud: 0.6 });
        }
      } },
      { long: 1.6, look: this.cams[2], run: (share, was) => {
        this.poised(share > 0.8, false);
        const [kx, ky] = this.stands.keys;
        this.aim("right", kx + 34, ky - 24, share > 0.3 ? "fist" : "pinch", -0.2, 2);
        if (share < 0.8) this.aim("left", kx - 14, ky - 14, share > 0.3 ? "fist" : "wide", 0.2, 2);
        if (past(0.3, share, was)) {
          this.card = undefined;
          this.wad = { at: "right", slip: [0, 0], size: 0.5 };
          this.hear("crumple", kx, { loud: 0.6 });
        }
        if (past(0.6, share, was)) this.hear("crumple", kx, { loud: 0.5, kind: 1 });
        if (this.wad) this.wad.size = lerp(0.62, 0.42, ease(share, 0.3, 0.8));
      } },
      { long: 1, look: lerp(this.cams[2], this.cams[1], 0.5), run: (share, was) => {
        this.poised(true, false);
        const [kx, ky] = this.stands.keys;
        this.aim("right", kx + 60 + ease(share, 0.3, 0.44) * 24, ky - 20 - ease(share, 0.3, 0.44) * 26, share > 0.42 ? "wide" : "fist", ease(share, 0.3, 0.5) * 0.4, 3);
        if (past(0.42, share, was) && this.wad) {
          const [wx, wy] = this.placeOf(this.wad, WAD);
          this.flies = { from: [wx - this.sx(0), wy - this.sy(0)], since: this.t };
          this.wad = undefined;
          this.hear("throw", kx, { loud: 0.5 });
        }
      } },
    ];
  }

  private pet(): Step[] {
    const [x, y] = this.catSits;
    return [
      { long: 3.6, look: x, run: (share, was) => {
        this.poised(true, false);
        const stroke = share > 0.16 ? Math.sin(this.t * 5) : 0;
        this.aim("right", x + 42 + stroke * 4, y - 16 + stroke * 6, "flat", -0.75, 2);
        this.cat.pet = share > 0.16 ? 1 : 0;
        if (past(0.16, share, was)) this.hear("purr", x, { long: 3 });
        for (const at of [0.3, 0.52, 0.74]) if (past(at, share, was)) this.crumbs.push({ x: x - 8 + at * 16, y: y - 48, vx: (at - 0.5) * 9, vy: -14, left: 1.5, floor: 999, colour: HEART, kind: "heart" });
      } },
      { long: 1.2, look: lerp(this.cams[2], x, 0.5), run: (share, was) => {
        if (was === 0) {
          this.cat = { is: "back", since: this.t, pet: 0 };
          this.lines = [...this.lines, { text: "", pieces: [] }];
          this.catDue = 110 + hash(this.count, 3) * 150;
          this.hear("cat", x, { loud: 0.4 });
        }
        // One shows it the way.
        this.poised(true, share > 0.6);
        if (share <= 0.6) this.aim("right", x - 6 - share * 30, y + 6, "flat", -0.7, 2);
      } },
    ];
  }

  /** Nobody is kept here for longer than it takes. */
  private release(): Step[] {
    const { jar: [x, y], nook, high } = this.stands;
    /** At the lid, wherever that is, and with the arm out of the way. */
    const holds = () => this.touch("right", x - 8 + this.lid * 8, y - (high ? 28 : 36) - this.lid * 13, 3, "pinch", 0.75);
    return [
      { long: 1.1, look: x, run: (share, was) => {
        this.poised(true, false);
        holds();
        this.lid = ease(share, 0.62, 0.9);
        if (past(0.62, share, was)) this.hear("latch", x, { loud: 0.6 });
      } },
      { long: 4.6, look: lerp(x, nook.x, 0.75), run: (share, was) => {
        this.poised(true, false);
        const [kx, ky] = this.stands.keys;
        if (share < 0.5) holds();
        else this.aim("right", kx + 78 + Math.sin(this.t * 12) * 6, ky - 20, "wide", Math.sin(this.t * 12) * 0.2, 2);
        if (was === 0) {
          this.freed = { kinds: this.caught, since: this.t };
          this.caught = [];
          this.hear("buzz", x, { loud: 0.4 });
        }
        for (const [index, at] of [0.2, 0.32, 0.44, 0.56, 0.7].entries()) if (past(at, share, was)) this.hear("chime", lerp(x, nook.x, share), { loud: 0.3, step: index + 1 });
      } },
      { long: 1, look: x, run: (share, was) => {
        this.poised(true, false);
        if (share < 0.8) holds();
        else this.poised();
        this.lid = 1 - ease(share, 0.4, 0.66);
        if (past(0.66, share, was)) this.hear("latch", x, { loud: 0.5, kind: 1 });
      } },
    ];
  }

  /** It can do all it was meant to. Now it is somebody else's turn to be pleased with it. */
  private ship(): Step[] {
    const { bot: [x, y] } = this.stands;
    const look = lerp(this.cams[2], x, 0.8);
    const beside = (far: number, up: number, haste: number) => {
      const { x: bx, y: by } = this.box!;
      this.aim("left", bx - far, by - up, "hold", 0.3, haste);
      this.aim("right", bx + far, by - up, "hold", -0.3, haste);
    };
    return [
      { long: 1.7, look, run: (share, was) => {
        // From under the desk, where they all come from.
        if (was === 0) {
          this.shows = undefined;
          this.box = { x: x - 66, y: y + 190, shut: 0, bow: 0 };
        }
        const come = ease(share, 0, 0.7);
        this.box = { ...this.box!, x: x - 66 + 4 * come, y: y + 190 - come * 178 };
        beside(56, 8, 5);
        if (past(0.7, share, was)) this.hear("thud", x, { loud: 0.5 });
      } },
      { long: 1.6, look, run: (share, was) => {
        this.poised();
        // It knows what this is about.
        this.leaps = share;
        if (past(0.34, share, was)) this.hear("leap", x, { loud: 0.6 });
        if (past(0.74, share, was)) {
          this.hear("land", x, { loud: 0.6 });
          this.awake = false;
        }
      } },
      { long: 1.8, look, run: (share, was) => {
        const [bx, by] = [this.box!.x, this.box!.y];
        const pull = ease(share, 0.5, 0.86);
        beside(share < 0.46 ? 58 - ease(share, 0.1, 0.4) * 8 : 48 + pull * 12, share < 0.46 ? 22 : 34 + pull * 5, 3);
        this.box = { ...this.box!, shut: ease(share, 0.12, 0.42), bow: ease(share, 0.48, 0.9) };
        if (past(0.42, share, was)) this.hear("crumple", x, { loud: 0.5 });
        if (past(0.9, share, was)) {
          this.hear("chime", x, { loud: 0.6, step: 5 });
          this.bits([bx, by], 14, 44);
        }
      } },
      { long: 4.4, look, run: (share, was) => {
        this.poised(true, share < 0.5);
        const [kx, ky] = this.stands.keys;
        if (share >= 0.5) this.aim("right", kx + 74 + Math.sin(this.t * 12) * 6, ky - 16, "wide", Math.sin(this.t * 12) * 0.2, 2);
        this.lifts = share;
        if (was === 0) this.hear("plane", x, { loud: 0.4 });
        if (past(0.36, share, was)) this.hear("latch", x, { loud: 0.6 });
        if (past(0.5, share, was)) {
          this.cheer = 2.4;
          this.commit(true);
          this.hear("glad", x, { loud: 0.6 });
        }
        if (share < 1) return;
        this.lifts = 0;
        this.leaps = 0;
        this.box = undefined;
        this.built = 0;
        this.project = projectOf(this.project.number + 1, this.seed);
        this.tests = this.project.skills.map(() => "none");
        this.next = 0;
        this.lines = opening(this.project, this.seed);
        this.scroll = 0;
      } },
    ];
  }
  /** Three parts, and a cable. */
  private assemble(): Step[] {
    const { bot: [x, y] } = this.stands;
    const look = lerp(this.cams[2], x, 0.8);
    return [
      { long: 1.6, look, run: (share, was) => {
        const come = ease(share, 0, 0.7);
        if (was === 0) this.box = { x, y: y + 190, shut: 1, bow: 0 };
        this.box = { ...this.box!, y: y + 190 - come * 186, shut: 1 - ease(share, 0.76, 0.96) };
        this.aim("left", x - 58, this.box.y - 6, "hold", 0.3, 5);
        this.aim("right", x + 58, this.box.y - 6, "hold", -0.3, 5);
        if (past(0.7, share, was)) this.hear("thud", x, { loud: 0.5 });
        if (past(0.8, share, was)) this.hear("crumple", x, { loud: 0.5 });
      } },
      { long: 3.8, look, nod: 0.1, run: (share, was) => {
        // The box is put away, and what was in it put together.
        const off = ease(share, 0.04, 0.2);
        this.box = share < 0.2 ? { ...this.box!, y: y + 4 + off * 190, shut: 0 } : undefined;
        const busy = Math.sin(this.t * 13) * 1.6;
        this.aim("left", x - 60, share < 0.2 ? y - 2 + off * 150 : y + 10 - this.built * 7, "hold", 0.3, share < 0.2 ? 4 : 2);
        this.aim("right", x + 58 + busy, y + 12 - this.built * 9 + Math.cos(this.t * 13) * 1.6, "pinch", -0.5, 3);
        [0.24, 0.5, 0.76].forEach((at, index) => {
          if (!past(at, share, was)) return;
          this.built = index + 1;
          this.since = this.t;
          this.hear("clank", x, { loud: 0.6, step: index });
          for (let one = 0; one < 7; one++) this.crumbs.push({ x: x + (hash(one, index) - 0.5) * 30, y: y - 8 - index * 14, vx: (hash(one, 5) - 0.5) * 150, vy: -40 - hash(one, 6) * 60, left: 0.5, floor: y + 6, colour: one % 2 ? GOLD : WHITE, kind: "bit" });
        });
      } },
      { long: 1.6, look, run: (share, was) => {
        this.poised(true, false);
        if (share < 0.7) this.touch("right", x - 24, y - 2 + (share < 0.44 ? 8 : 0), 2.4, "pinch");
        else this.poised();
        if (past(0.46, share, was)) {
          this.awake = true;
          this.since = this.t;
          this.hear("plug", x, { loud: 0.8 });
          for (const kind of [1, 4, 6]) this.hear("blip", x, { loud: 0.4, kind });
        }
      } },
      { long: 2, look, run: (share, was) => {
        this.poised(true, false);
        const [kx, ky] = this.stands.keys;
        this.aim("right", kx + 78 + Math.sin(this.t * 12) * 6, ky - 14, "wide", Math.sin(this.t * 12) * 0.2, 2);
        if (past(0.1, share, was)) this.hear("hello", x, { loud: 0.5 });
      } },
    ];
  }

  private plan(job: Work): Step[] {
    switch (job) {
      case "code":
        return this.code();
      case "bug":
        return this.hunt();
      case "merge":
        return this.merge();
      case "coffee":
        return this.coffee();
      case "duck":
        return this.consult();
      case "note":
        return this.jot();
      case "cat":
        return this.pet();
      case "free":
        return this.release();
      case "ship":
        return this.ship();
      case "kit":
        return this.assemble();
    }
  }

  private labour(dt: number): void {
    if (this.off) return;
    if (this.pause) {
      this.breaks((this.owed > 0 || this.cat.is === "sits") && this.t - this.pause.since > 12);
      if (!this.pause) this.rest = 0.6;
      return;
    }
    if (this.carryOn(dt, this.owed > 1 ? 1.3 : 1.05)) return;
    this.doing = "none";
    this.atRest();
    const start = (job: Work) => {
      this.doing = job;
      this.count++;
      this.job = this.plan(job);
      this.rest = 0.6 + hash(this.count, 11) * 0.9;
    };
    if (this.cat.is === "sits" && this.t - this.cat.since > 2.6) return start("cat");
    if (this.cat.is === "goes" || this.cat.is === "sits") return;
    this.rest -= dt;
    if (this.rest > 0) return;
    if (!this.built) return start("kit");
    if (this.tests[this.next] === "red") return start("bug");
    if (this.next >= this.tests.length) return this.shows ? undefined : start("ship");
    const pick = hash(this.count, this.seed + 9);
    if (this.row < (this.owed > 0 ? 2 : 1 + Math.floor(pick * 2))) {
      this.row++;
      this.owed = Math.max(0, this.owed - 1);
      return start("code");
    }
    // Nobody only types.
    this.row = 0;
    if (this.caught.length > 4) return start("free");
    if (++this.others % 3 === 1 && !this.dark) {
      this.count++;
      this.takeBreak(15 + pick * 12, "hello");
      return;
    }
    start((["coffee", "merge", "duck", "note"] as const)[kindAt(this.others, 4, this.seed + 4)]!);
  }

  // ── Time ────────────────────────────────────────────────────────────────

  /** What stands on this one is as high as it is itself: so down it goes for longer. */
  protected override get drop(): number {
    return Math.round(super.drop * 1.5);
  }
  /** On its break it stands beside the robot, and shows it how. */
  protected override get meAt(): number {
    return this.sy(this.stands.bot[1] + 5) + this.leap;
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
      this.commit();
      this.flash = { ink: GOLD, left: 1.4 };
      this.bits(this.stands.bot, 14);
      this.hear("ping", this.stands.small.x, { loud: 0.4 });
      this.hear("chime", this.stands.small.x, { loud: 0.3, step: this.knots.length % 6 });
    }
    this.edits = work.edits;
    this.cheer = Math.max(0, this.cheer - dt);
    this.flash.left = Math.max(0, this.flash.left - dt);

    // Another day, another place with a plug.
    const { left } = this;
    const dark = left > 0 ? 1 - ease(left, ...NIGHT) : 1 - ease(-left, 0.6, 3.4);
    if ((dark > 0.05 && this.dark <= 0.05 && left > 0) || (dark < 0.5 && this.dark >= 0.5)) this.said.push(["switch", {}]);
    this.dark = dark;
    if (this.town !== this.index) {
      this.index = this.town;
      [this.den, this.table] = this.opens();
    }

    this.gone = clamp(this.gone + (this.called ? dt : -dt) * 3.4);
    this.labour(dt);
    this.wave = Math.max(0, this.wave - dt);
    this.follow(dt, [...Object.values(this.tools), ...[this.card, this.wad].filter((one) => one !== undefined)]);
    this.scroll += (this.down - this.scroll) * (1 - Math.exp(-dt * 9));
    this.squeezed *= Math.exp(-dt * 8);
    this.hops = Math.max(0, this.hops - dt * 2.4);
    if (this.asks && this.asks.done >= 0) this.asks.done += dt;
    this.scatter(dt);
    this.trick(dt);
    this.play(dt);
    this.beast(dt);
    this.elsewhere(moment);
    if (this.flies && this.t - this.flies.since > 1) this.flies = undefined;
    if (this.freed && this.t - this.freed.since > 7) this.freed = undefined;

    if (this.pause && this.pause.off === undefined && !this.called) this.me.go(moment, { side: clamp((this.me.x - this.cam) / (this.size.width * 0.6), -1, 1) });
    this.sounds(dt);
    this.tell(moment);
  }

  /** What it can do already it likes to do again, when nobody asks it for anything. */
  private play(dt: number): void {
    if (this.shows || this.slip || !this.awake || this.built < 3 || this.box) return;
    this.bored -= dt * (this.pause ? 2 : 1);
    if (this.bored > 0) return;
    const known = this.project.skills.filter((_, index) => this.tests[index] === "green");
    if (!known.length) {
      this.bored = 4;
      return;
    }
    this.perform(known[Math.floor(hash(this.t * 3, this.seed) * known.length)]!);
  }

  /** Nobody looks at the screens: then they go somewhere else, too. */
  private elsewhere(moment: Moment): void {
    if (!this.pause || this.pause.off !== undefined || this.t - this.pause.since < 3.4) {
      this.away = undefined;
      return;
    }
    const { wide, high } = this.stands.main;
    this.away ??= { show: ELSEWHERE[kindAt(this.count, ELSEWHERE.length, this.seed + 8)]!.begin({ width: wide, height: high }, this.who, this.seed + this.count, 0.2 + hash(this.count, 5) * 0.6), since: this.t };
    this.away.show.go({ ...moment, say: () => undefined });
  }

  private get catHome(): Spot {
    return this.stands.cat;
  }
  private get catSits(): Spot {
    const { main } = this.stands;
    return [main.x + (this.stands.high ? 20 : 34), 31];
  }
  private beast(dt: number): void {
    const { cat } = this;
    if (cat.is === "box") {
      this.catDue -= dt;
      if (this.catDue < 0 && !this.step && !this.job.length && !this.pause && this.dark < 0.1 && !this.off && this.built && this.tests[this.next] !== "red") {
        this.cat = { is: "goes", since: this.t, pet: 0 };
        this.hear("cat", this.catHome[0], { loud: 0.6 });
      }
    } else if (cat.is === "goes" && this.t - cat.since > 2.8) {
      this.cat = { is: "sits", since: this.t, pet: 0 };
      // It says what it thinks of all this.
      this.lines = [...this.lines, miaow(this.project.tongue, 9 + Math.floor(hash(this.t, 4) * 14))];
      this.typed = 99;
      for (const letter of "JK;") this.strike(letter, 0.7);
    } else if (cat.is === "back" && this.t - cat.since > 2.6) this.cat = { is: "box", since: this.t, pet: 0 };
  }

  private sounds(dt: number): void {
    const { view } = this.den.look;
    this.nextLevel -= dt;
    if (this.nextLevel < 0) {
      this.nextLevel = 1.4;
      this.said.push(["shower", { loud: this.den.wet(this.t) * 0.5 }]);
    }
    this.nextSmall -= dt;
    if (this.nextSmall > 0) return;
    const count = Math.floor(this.t * 7);
    this.nextSmall = 4 + hash(count, 2) * 8;
    const { night } = hourAt(this.at);
    const outside: Readonly<Record<typeof view, ReadonlyArray<Noise>>> = { flat: ["tram", "horn", "neon"], loft: ["keys", "chair", "keys"], garage: night > 0.5 ? ["owl"] : ["bird", "bell", "bird"], van: night > 0.5 ? ["owl", "comet"] : ["gull", "whistle"], cellar: ["step", "drop", "step"] };
    const row = outside[view];
    this.said.push([row[count % row.length]!, { loud: 0.14 + hash(count, 6) * 0.12, side: -0.7 + hash(count, 9) * 0.6, step: Math.floor(hash(count, 3) * 5), kind: count % 5 }]);
  }

  // ── The picture ─────────────────────────────────────────────────────────

  /** How the robot is, when it does nothing in particular. */
  private get bearing(): Partial<Pose> {
    const { t } = this;
    if (!this.awake) return { eyes: "shut", left: 0.1, right: 0.1 };
    if (this.slip) return slipped(this.slip.kind, clamp((t - this.slip.since) / 3), t);
    if (this.shows) return this.shows.skill.pose(clamp((t - this.shows.since) / this.shows.skill.long), t - this.shows.since);
    if (t - this.since < 2.6 && this.since > 0) return { eyes: t - this.since < 0.7 ? "wide" : "glad", right: 1.7 + Math.sin(t * 11) * 0.24 };
    if (this.cheer > 0) return { eyes: "star", left: 1.8 + Math.sin(t * 13) * 0.2, right: 1.8 - Math.sin(t * 13) * 0.2, up: Math.abs(Math.sin(t * 9)) * 9 };
    if (this.cat.is === "sits" || this.cat.is === "goes") return { eyes: "heart", look: [-1, 0] };
    if (this.insect) return { eyes: "wide", look: [-1, 1], left: 1.1, right: 1.1 };
    // It looks at what is being done, and now and then at whoever does it.
    const busy = this.doing !== "none";
    return { look: [busy || wrap(t, 9) < 5 ? -1 : 0, busy ? 1 : 0], lean: Math.sin(t * 1.1) * 0.03, left: 0.35 + Math.sin(t * 1.3) * 0.05, right: 0.35 - Math.sin(t * 1.3) * 0.05 };
  }

  paint(field: Field, away: boolean): void {
    this.called = away;
    const { t, edge, size, den, table, hands, tools, stands: plan } = this;
    const cam = clamp(this.cam, this.cams[0], this.cams[1]);
    const { night } = hourAt(this.at);
    const { drop } = this;
    const side = (cam - this.cams[2]) * 0.5;
    den.paint(field, t, this.at, side, { glad: this.cheer > 0 ? 1 : 0, lamp: 1, bare: drop > 0 });

    const lean = Math.round(this.bow * 20) - drop;
    const dx = size.width / 2 - cam;
    const at = ([x, y]: Spot): Spot => [Math.round(x + dx), Math.round(edge + y - lean)];
    if (drop < 40) {
      const { strip } = den.look;
      const hot = clamp(this.flash.left * 2);
      const pulse = 0.75 + 0.25 * Math.sin(t * 9);
      this.halo.paint(field, dx, edge - lean, hot ? [mix(strip[0], this.flash.ink, hot), mix(strip[1], this.flash.ink, hot)] : strip, 0.34 + night * 0.4 + hot * 0.2 * pulse, t);
    }
    table.paint(field, Math.round(cam - size.width / 2), edge - lean, paint("#141030"), night * 0.3);

    // The cat has a box, where there is room for one.
    if (!plan.high) crate(field, ...at([plan.cat[0], 2]), false);
    if (this.cat.is === "box") this.moggy(field, at(plan.cat));
    if (!plan.high) crate(field, ...at([plan.cat[0], 2]), true);

    this.screens();
    const { main, small } = plan;
    screen(field, ...at([small.x, small.foot]), small, this.small, edge + 3 - lean, true);
    screen(field, ...at([main.x, main.foot]), main, this.large, edge + 5 - lean, false);
    if (plan.high && this.cat.is === "box") this.moggy(field, at(plan.cat));
    for (const { which, since, place } of this.notes) sticky(field, ...at(this.noteAt(place)), which, clamp((t - since) * 2) * (2 + Math.sin(t * 1.4 + place)));
    if (this.insect && this.insect.where !== "hand" && this.insect.where !== "desk") this.crawls(field, at);

    const under = this.under(away);
    const place = (thing: Kept, what: Spot): Spot => {
      const [x, y] = this.placeOf(thing, what);
      return [Math.round(x), Math.round(y + (typeof thing.at === "string" ? under : drop))];
    };
    this.stage(field, at, away);

    const jumps = Math.sin(clamp(this.hops) * Math.PI);
    const things = [
      { thing: tools.duck, side: HELD.duck, paint: (x: number, y: number) => {
        const held = typeof tools.duck.at === "string";
        rubber(field, x, y - jumps * 11, held ? 1.2 : 1, this.squeezed, held ? 1 : 0);
      }, fist: false },
      { thing: tools.jar, side: HELD.jar, paint: (x: number, y: number) => jar(field, x, y - jumps * 4, this.caught, t, night, this.lid, plan.high ? 0.8 : 1), fist: false },
      { thing: tools.mug, side: HELD.mug, paint: (x: number, y: number) => {
        const held = typeof tools.mug.at === "string";
        mug(field, x, y - jumps * 7, this.full, this.index, held ? 1.2 : plan.high ? 0.9 : 1);
        if (this.full > 0.4) steam(field, x, y - 28, t, { count: 5, high: 26, wide: 4 });
      }, fist: false },
      { thing: this.card, side: CARD, paint: (x: number, y: number) => sticky(field, x, y, this.card!.which, 0), fist: false },
      { thing: this.wad, side: WAD, paint: (x: number, y: number) => ball(field, x, y, this.wad!.size, this.wad!.size * 4), fist: false },
      { thing: tools.mouse, side: HELD.mouse, paint: (x: number, y: number) => mouse(field, x, y, this.clicks * 2, den.look.strip[0]), fist: true },
    ];
    if (this.cat.is !== "box") this.walks(field, at);
    for (const { thing, side: what, paint: show } of things) if (thing && typeof thing.at !== "string" && thing !== tools.mouse) show(...place(thing, what));
    keyboard(field, ...at(plan.keys), CAPS[kindAt(this.index, CAPS.length, this.seed + 1)]!, this.pressed, t);
    if (typeof tools.mouse.at !== "string") things[5]!.paint(...place(tools.mouse, HELD.mouse));
    if (this.insect?.where === "desk") this.crawls(field, at);
    this.sends(field, at);

    for (const hand of ["left", "right"] as const satisfies ReadonlyArray<Side>) {
      const has = things.filter(({ thing }) => thing?.at === hand);
      this.grip(field, hands[hand], under, has.length ? () => has.forEach(({ thing, side: what, paint: show }) => show(...place(thing!, what))) : undefined, has.some(({ fist }) => fist));
    }
    if (this.asksDuck > 0) {
      const [x, y] = place(tools.duck, HELD.duck);
      thought(field, x + 26, y - 66, this.asksDuck);
    }
    this.flying(field, at, night);
    field.veil(paint("#0a0c20"), this.dark * 0.66);
  }

  private screens(): void {
    const { t, large, small } = this;
    if (this.away) this.away.show.paint(large, false);
    else editor(large, { lines: this.lines, typed: this.typed, wrong: this.wrong, eaten: this.eaten, scroll: this.scroll }, this.project, t, this.doing === "code");
    if (this.asks) {
      asked(small, this.asks satisfies Asked, t);
      pointer(small, this.points[0] * small.width, this.points[1] * small.height - 2);
    } else results(small, this.project, this.tests, this.knots, t, this.knots.length ? t - this.knots[this.knots.length - 1]!.since : 9);
  }

  /** The robot, whoever keeps it company, and what it goes off in. */
  private stage(field: Field, at: (spot: Spot) => Spot, away: boolean): void {
    const { t, stands: { bot }, box, lifts, project } = this;
    const [x, y] = at(bot);
    const body = BODIES[kindAt(project.number, BODIES.length, this.seed + 25)]!;
    const coat = COATS[kindAt(project.number, COATS.length, this.seed + 26)]!;
    const up = lifts ? ease(lifts, 0.4, 1) ** 2 * 330 : 0;
    const sway = lifts > 0.4 ? Math.sin(t * 2.6) * 5 : 0;
    const from = box ? at([box.x, box.y]) : undefined;
    if (box && from) parcel(field, from[0] + sway, from[1] - up, box.shut, box.bow, false);
    const { shows } = this;
    const share = shows ? clamp((t - shows.since) / shows.skill.long) : 0;
    const inside = this.leaps > 0.74;
    if (this.built && !(inside && box && box.shut > 0.9)) {
      if (shows) shows.skill.behind?.(field, x, y, share, t - shows.since, TALL);
      const pose = this.bearing;
      if (this.leaps > 0 && from) {
        // Into the box, by itself, and with a somersault it was never taught.
        const go = ease(this.leaps, 0.34, 0.74);
        const jump = Math.sin(go * Math.PI) * 58;
        this.robot.paint(field, lerp(x, from[0], go), lerp(y, from[1] - 4, go) - jump, t, body, coat, { eyes: "star", left: 1.6 - (inside ? 1.4 : 0), right: 1.6 - (inside ? 1.4 : 0) + Math.sin(t * 12) * 0.2, up: inside ? 4 : 0, turn: inside ? 1 : Math.cos(go * Math.PI * 2) }, this.built);
      } else this.robot.paint(field, x, y - (this.built < 3 || t - this.since < 0.3 ? Math.max(0, 0.3 - t + this.since) * 24 : 0), t, body, coat, pose, this.built);
      if (shows) shows.skill.before?.(field, x, y, share, t - shows.since, TALL);
      if (this.slip) mishap(field, this.slip.kind, x, y, t, TALL, coat);
    }
    if (box && from) parcel(field, from[0] + sway, from[1] - up, box.shut, box.bow, true);
    if (this.pause && !away) this.me.paint(field, this.meAt + this.drop, { x: this.sx(this.me.x) });
  }

  /** Up it goes, before everything there is. */
  private sends(field: Field, at: (spot: Spot) => Spot): void {
    const { t, box, lifts } = this;
    if (!box || !lifts) return;
    const [x, y] = at([box.x, box.y]);
    const up = ease(lifts, 0.4, 1) ** 2 * 330;
    const sway = lifts > 0.4 ? Math.sin(t * 2.6) * 5 : 0;
    const come = 1 - ease(lifts, 0, 0.34);
    if (up > 1) for (const front of [false, true]) parcel(field, x + sway, y - up, box.shut, box.bow, front);
    drone(field, x + sway * 1.4 + come * 60, y - 56 - up - come * 170 + Math.sin(t * 5) * 1.5, t);
  }

  private crawls(field: Field, at: (spot: Spot) => Spot): void {
    const { insect, t } = this;
    if (!insect) return;
    const [x, y] = at([insect.x, insect.y]);
    if (insect.where === "desk") for (let column = -9; column <= 9; column++) field.tint(x + column, y + 7, paint("#1a1826"), 0.3);
    bug(field, x, y, t, { kind: insect.kind, size: insect.size, way: insect.way, runs: insect.runs, wings: insect.where === "out" });
  }

  private moggy(field: Field, [x, y]: Spot): void {
    const { t } = this;
    // It sleeps for most of it, and looks out for the rest.
    const wakes = hash(Math.floor(t / 23), this.seed) > 0.5;
    moggy(field, x, y, t, { size: 1.15, coat: this.fur, asleep: !wakes, look: [1, 0] });
  }
  private get fur(): "ginger" | "smoke" | "soot" | "cream" {
    return (["soot", "ginger", "cream", "smoke"] as const)[wrap(Math.floor(this.seed), 4)]!;
  }
  /** Along before the screens, where it is in the way most. */
  private walks(field: Field, at: (spot: Spot) => Spot): void {
    const { cat, t } = this;
    const age = t - cat.since;
    const [[hx, hy], [sx, sy]] = [this.catHome, this.catSits];
    if (cat.is === "sits") {
      moggy(field, ...at([sx, sy]), t, { size: 1.6, coat: this.fur, pleased: cat.pet > 0, look: [Math.sin(t * 2) > 0 ? 1 : -1, -1], ...(cat.pet ? {} : { paw: Math.sin(t * 7) * 0.5 }) });
      return;
    }
    const back = cat.is === "back";
    const go = back ? 1 - ease(age, 0.2, 2.6) : ease(age, 0.2, 2.8);
    const over = clamp(go * 5);
    const x = lerp(hx, sx, go);
    const y = lerp(hy, sy, over) - Math.sin(over * Math.PI) * 18;
    moggy(field, ...at([x, y]), t, { size: lerp(1.15, 1.6, over), coat: this.fur, way: back ? -1 : 1 });
  }

  private flying(field: Field, at: (spot: Spot) => Spot, night: number): void {
    const { t } = this;
    for (const { x, y, kind, colour, left } of this.crumbs) {
      const [px, py] = at([x, y]);
      if (kind === "heart") {
        if (left > 0.15) field.art([".RR.RR.", "RwRRRRR", "RRRRRRR", ".RRRRR.", "..RRR..", "...R..."], px - 3, py, { R: colour, w: WHITE });
      } else if (kind === "letter") field.art([["##.", "#.#", "##."], [".##", "#..", ".##"], ["###", ".#.", ".#."]][Math.abs(Math.round(x * 3)) % 3]!, px, py, { "#": colour });
      else {
        const wide = Math.abs(Math.cos(t * 9 + x)) * 3 + 1;
        field.rect(px - wide / 2, py, Math.round(wide), 3, colour);
      }
    }
    if (this.freed) {
      const { kinds, since } = this.freed;
      const [from, to] = [at([this.stands.jar[0], this.stands.jar[1] - 40]), at([this.stands.nook.x, this.stands.nook.top + 40])];
      kinds.forEach((kind, index) => {
        const share = clamp((t - since - index * 0.34) / 4.4);
        if (share <= 0 || share >= 1) return;
        const way = t * 3 + index * 2;
        const [x, y] = [lerp(from[0], to[0], ease(share)) + Math.sin(way) * 12, lerp(from[1], to[1], ease(share)) - Math.sin(share * Math.PI) * 40 + Math.cos(way * 1.3) * 9];
        field.glow(x, y, 17, TINTS[index % 4]!, 0.4 + night * 0.4);
        bug(field, x, y, t, { kind, size: lerp(1.2, 0.5, share), way: -1, wings: true });
      });
    }
    if (!this.flies) return;
    const { from: [fx, fy], since } = this.flies;
    const age = t - since;
    const [x, y] = at([fx + age * 330, fy - age * 210 + age * age * 330]);
    ball(field, x, y, 0.42, age * 9);
  }
}

export const CODER = {
  id: "coder",
  name: "Works on my machine",
  about: "Two screens, a duck to talk to, and a robot that can do whatever has just been written. When something is wrong with it, that crawls out of the screen and has to be caught. Every day somewhere else with a plug; and when it can do everything, it is sent off.",
  work: "Every step teaches the robot something new and turns a test green, and every file changed is another knot in the graph.",
  begin: (size: Size, glove: Glove, seed: number, day?: number): Show => new Coder(size, glove, seed, day),
} as const satisfies Scene;
