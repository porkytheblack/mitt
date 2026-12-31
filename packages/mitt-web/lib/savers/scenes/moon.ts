import type { Glove } from "../../mitt/gloves";
import { clamp, dither, ease, Field, hash, lerp, mix, noise, paint, paints, wrap, type Paint } from "../field";
import type { Hand } from "../hands";
import { hourAt } from "../light";
import { kindAt, Pieces } from "../pieces";
import type { Moment, Scene, Show, Size } from "../scene";
import { kept, past, Worker, type Kept, type Spot, type Step } from "../worker";
import { bubble, helmet } from "./helmet";
import { BOULDERS, folk, GROUNDS, LAMPS, rover, type Folk, type Ground } from "./moonstuff";
import { after, Plain, type Place } from "./plain";
import { gear, NIGHT } from "./station";
import { Drawn, thing, type Thing } from "./things";

// Over the Moon on foot, a bound at a time. Every so often there is something
// that has to be looked into: a stone to be cracked, a flag to be put up, a
// ball that nobody could leave lying there. Between them there is a land that
// goes on, with whatever is said to be on the Moon, and it all is.

const DAY = 430;
/** So many metres of one kind of country. */
const LONG = 120;
/** How high one's eyes are, and how far over the edge the ground is that one works at. */
const EYES = 1.7;
const FOOT = 115;
const EVERY = 9;
const SIGHT = 100;

const WHITE = paint("#ffffff");
const DARK = paint("#15141f");
const [DUST, DUST_LIT, STEEL, STEEL_LIT, STEEL_DIM, ORANGE] = paints("#a8a4a4", "#d8d4cc", "#9aa3b4", "#d4dbe6", "#646c7e", "#f08a3c") as [Paint, Paint, Paint, Paint, Paint, Paint];
const GEMS = [paints("#a8f4ff", "#4ab8e0", "#2a6ab0"), paints("#f0b8ff", "#b06ae0", "#6a34a0"), paints("#b8ffd8", "#4ac89a", "#24806a"), paints("#ffe08a", "#f0a83c", "#b06c1c"), paints("#ffc4d8", "#f07ab8", "#a83c80")] as ReadonlyArray<ReadonlyArray<Paint>>;

type Job = "rock" | "flag" | "golf" | "photo" | "box" | "rabbit" | "ride";
const JOBS: ReadonlyArray<Job> = ["rock", "rabbit", "golf", "ride", "flag", "box", "photo"];
const SAYS: Readonly<Record<Job | "none", string>> = { rock: "SAMPLE", flag: "PUT UP FLAG", golf: "FORE!", photo: "SMILE!", box: "LISTEN", rabbit: "SOMEBODY!", ride: "TAKE THE CAR", none: "KEEP HOPPING" };

type Tool = "hammer" | "club" | "pole" | "camera";
const TOOLS: ReadonlyArray<Tool> = ["hammer", "club", "pole", "camera"];
const HELD: Readonly<Record<Tool, Spot>> = { hammer: [0, -16], club: [0, 6], pole: [0, 0], camera: [-22, -2] };
/** On one's back, out of sight. */
const BACK: Spot = [96, 330];

/** The rock with what is in it, in three kinds. */
type Sort = "gem" | "shell" | "egg";
const SORTS: ReadonlyArray<Sort> = ["gem", "shell", "gem", "egg"];

const stone = thing(1.5, 1.4, (a) => {
  a.shape("#565460", [-0.62, 0], [0.62, 0], [0.6, 0.4], [0.36, 0.84], [0, 1], [-0.46, 0.8], [-0.6, 0.36]);
  a.shape("#b4b0ae", [-0.62, 0], [-0.26, 0], [-0.2, 0.52], [0, 1], [-0.46, 0.8], [-0.6, 0.36]);
  a.shape("#d8d4cc", [-0.46, 0.8], [-0.2, 0.6], [0.24, 0.8], [0, 1]);
  a.shape("#86828a", [-0.26, 0], [0.26, 0], [0.24, 0.8], [-0.2, 0.6]);
  for (let dent = 0; dent < 9; dent++) a.oval(-0.44 + a.any(dent) * 0.84, 0.1 + a.any(dent + 9) * 0.55, 0.04, 0.03, dent % 2 ? "#6a6874" : "#a4a0a4");
});
const egg = thing(1.4, 1, (a) => {
  a.oval(0, 0.08, 0.44, 0.1, "#565460");
  a.oval(0, 0.46, 0.38, 0.46, "#8fd0c0");
  a.oval(-0.05, 0.5, 0.31, 0.38, "#c4f0e0");
  for (let spot = 0; spot < 9; spot++) a.oval(-0.24 + a.any(spot) * 0.44, 0.2 + a.any(spot + 9) * 0.5, 0.05, 0.05, spot % 2 ? "#f0a86a" : "#6ab0a8");
});
const chest = thing(1.1, 1.5, (a) => {
  for (const x of [-0.5, 0.5]) a.line(x * 0.9, 0.2, x * 1.2, 0, "#5a6072", 0.06);
  a.box(-0.6, 0.14, 0.6, 0.8, "#dfe3ec");
  a.box(-0.6, 0.72, 0.6, 0.8, "#ffffff");
  a.box(0.48, 0.14, 0.6, 0.72, "#a4aabc");
  a.box(-0.5, 0.24, 0.42, 0.66, "#2a3044");
});
const tee = thing(0.24, 1, (a) => {
  a.box(-0.12, 0, 0.12, 0.5, "#f08a3c");
  a.box(-0.24, 0.4, 0.24, 0.56, "#ffc48a");
});

interface Site {
  readonly kind: Job;
  readonly at: number;
  readonly number: number;
  readonly sort: Sort;
  /** How far it is: cracks in the stone, how far the flag is out, buttons pressed. */
  much: number;
  /** Whatever it is, it is over. */
  done: boolean;
  /** When the ball was hit, or the ground shook. */
  hit?: number;
}
interface Stands {
  readonly at: number;
  readonly side: number;
  readonly seed: number;
  readonly thing?: Thing;
  readonly folk?: Folk;
}
interface Far {
  readonly kind: "ship" | "whale" | "leaper" | "comet";
  readonly since: number;
  readonly seed: number;
}
const FARS: ReadonlyArray<Far["kind"]> = ["leaper", "ship", "comet", "whale"];
const STAYS: Readonly<Record<Far["kind"], number>> = { ship: 17, whale: 46, leaper: 24, comet: 21 };

class Stroll extends Worker<"dust" | "bit" | "spark"> {
  private readonly plain: Plain;
  private readonly drawn = new Drawn();
  private readonly stands: Pieces<ReadonlyArray<Stands>>;
  private readonly far: { until: number; one: Far | undefined; count: number };
  protected override readonly sway = 13;
  protected override readonly quick = 1.9;
  protected override readonly fall = 74;
  protected override readonly hidden = 230;

  private seconds = 0;
  private steps: number | undefined;
  private edits: number | undefined;
  private readonly wide: boolean;
  /** How far off the ground is that one works at. */
  private readonly reach: number;

  /** How far one has come, how fast one is, and where in a bound. */
  private s: number;
  private speed = 0;
  private bound = 0.9;
  private pitch = 0;
  private sinks = 0;
  private shakes = 0;

  private number: number;
  private site: Site;
  private doing: Job | "none" = "none";
  private ride = 0;
  private rides = false;
  private readonly tools: Record<Tool, Kept> = { hammer: kept(BACK), club: kept(BACK), pole: kept(BACK), camera: kept(BACK) };
  private swing = 0;
  /** What came out of the stone, or was given to one. */
  private find: (Kept & { readonly what: Sort | "bun"; readonly ink: number; turn: number; size: number }) | undefined;
  private stuck: { since: number; wiped?: number } | undefined;
  private flash = 0;
  private lamps: { readonly at: number; readonly side: number; readonly seed: number; readonly since: number }[] = [];
  private fresh = 0;

  private breath = 0;
  private breathes = 0;
  private fog = 0;
  private effort = 0;
  private nextTalk = 6;
  private talks = 0;

  constructor(size: Size, glove: Glove, seed: number, day?: number) {
    const { width, height } = size;
    const wide = width > height;
    super({
      size, glove, seed, edge: Math.round(height * (wide ? 0.42 : 0.43)), suit: true,
      day: day ?? hash(seed, 1) * 0.4,
      cams: [-70, 70, 0],
      from: -24,
      errands: [
        { mood: "watch", for: 5, at: 40, odds: 2 },
        { mood: "swat", for: 5, at: -20, odds: 1 },
        { mood: "yoyo", for: 6, at: 10, odds: 1.4 },
        { mood: "flag", for: 6, at: 30, odds: 2 },
        { mood: "habit", for: 4, at: -40, odds: 1.4 },
        { mood: "stretch", for: 3, odds: 1 },
        { mood: "perch", for: 6, at: -30, odds: 1 },
      ],
    });
    this.wide = wide;
    const focal = wide ? width * 0.6 : width * 0.92;
    this.reach = (focal * EYES) / FOOT;
    this.plain = new Plain(width, height, focal, seed);
    this.s = 200 + Math.floor(hash(seed, 3) * 9_000);
    this.number = Math.floor(hash(seed, 4) * 70);
    this.site = this.next(9);
    this.far = { until: 14 + hash(seed, 5) * 12, one: undefined, count: Math.floor(hash(seed, 6) * 4) };
    this.stands = new Pieces((index) => this.put(index), 24);
  }

  // ── What there is ───────────────────────────────────────────────────────

  private landAt(at: number): Ground {
    return GROUNDS[kindAt(Math.floor(at / LONG), GROUNDS.length, this.seed)]!;
  }
  private put(index: number): ReadonlyArray<Stands> {
    const any = (which: number) => hash(index * 3 + which, this.seed + 20);
    const at = (which: number) => (index + any(which)) * EVERY;
    const ground = this.landAt((index + 0.5) * EVERY);
    const side = (which: number, near: number, far: number) => (any(which) > 0.5 ? 1 : -1) * lerp(near, far, any(which + 1));
    const pick = <T>(of: ReadonlyArray<T>, salt: number): T => of[kindAt(index, of.length, this.seed + salt)]!;
    const all: Stands[] = [];
    const large = pick(ground.large, 1);
    if (index % 2 === 0) all.push({ at: at(1), side: side(2, 5 + (large.tall * large.wide) / 2, 24), seed: index, thing: large });
    all.push({ at: at(4), side: side(5, 3.2, 10), seed: index + 1, thing: pick(ground.small, 2) });
    if (any(7) > 0.4) all.push({ at: at(8), side: side(9, 2.7, 7), seed: index + 2, folk: pick(ground.folk, 3) });
    if (any(11) > 0.3) all.push({ at: at(12), side: side(13, 3, 30), seed: index + 3, thing: BOULDERS[Math.floor(any(15) * BOULDERS.length)]! });
    return all.sort((a, b) => b.at - a.at);
  }
  private next(off: number): Site {
    this.number++;
    const kind = JOBS[kindAt(this.number, JOBS.length, this.seed)]!;
    return { kind, at: this.s + this.reach + off, number: this.number, sort: SORTS[Math.floor(this.number / JOBS.length) % SORTS.length]!, much: 0, done: false };
  }

  // ── Where one is ────────────────────────────────────────────────────────

  private get air(): number {
    return this.bound < 0.8 ? (this.bound / 0.8) * (1 - this.bound / 0.8) * 4 : 0;
  }
  /** Off to somewhere else one goes with a bound, too. */
  private get high(): number {
    const bumps = (noise(this.s * 0.55, 3) - 0.4) * 0.26 + Math.max(0, Math.sin(this.s / 9.5)) ** 6 * 0.7;
    return EYES + this.air * 0.52 - this.sinks * 0.12 + this.ride * (bumps * clamp(this.speed / 5) - 0.12) + (1 - this.inside) * 2.6;
  }
  protected override sy(y: number): number {
    const shake = this.shakes > 0 ? Math.sin(this.t * 47) * 2.4 * Math.min(1, this.shakes) : 0;
    return super.sy(y) + this.pitch + shake;
  }
  protected override get low(): number {
    return Math.min(158, this.size.height - this.edge - 20);
  }
  protected override get stand(): number {
    return FOOT;
  }
  /** They swing along, as slowly as all else here. */
  protected override palms(left = 0, right = 0): void {
    const goes = clamp(this.speed / 1.4) * (1 - this.ride);
    const way = Math.sin((this.hops + this.bound) * Math.PI) * goes;
    const out = this.wide ? 118 : 66;
    if (!left) this.aim("left", this.look - out + way * 16, this.low + 6 - this.air * 22 * goes + way * 16, "easy", way * 0.22, 0.8);
    if (!right) this.aim("right", this.look + out + way * 16, this.low + 6 - this.air * 22 * goes - way * 16, "easy", way * 0.22, 0.8);
  }
  private hops = 0;
  private get night(): number {
    return hourAt(this.at).night;
  }

  // ── What is to be done ──────────────────────────────────────────────────

  private take(kind: Tool): Step {
    return {
      long: 1.3,
      run: (share, was) => {
        this.palms(0, 1);
        const down = share < 0.5;
        this.aim("right", 78 - (down ? 0 : 20), down ? this.low + 70 : this.low - 40, down ? "easy" : "fist", 0, 1.5);
        if (past(0.44, share, was)) {
          this.tools[kind].at = "right";
          this.tools[kind].slip = [0, 0];
          this.hear("latch", 60, { loud: 0.5 });
        }
      },
    };
  }
  private back(kind: Tool): Step {
    return {
      long: 1.1,
      run: (share, was) => {
        this.palms(0, 1);
        this.aim("right", 82, share < 0.7 ? this.low + 90 : this.low, share < 0.7 ? "fist" : "easy", 0, 1.6);
        if (past(0.64, share, was)) {
          Object.assign(this.tools[kind], { at: BACK, slip: [0, 0] });
          this.hear("latch", 60, { loud: 0.4 });
        }
      },
    };
  }
  private chips(x: number, y: number, many: number, inks: ReadonlyArray<Paint>): void {
    for (let chip = 0; chip < many; chip++) {
      const luck = hash(chip, Math.floor(this.t * 20));
      this.crumbs.push({ x: x + (luck - 0.5) * 10, y, vx: (hash(chip, 3 + Math.floor(this.t)) - 0.4) * 84, vy: -26 - luck * 58, left: 2.2 + luck, floor: FOOT + 4 + luck * 22, colour: inks[chip % inks.length]!, kind: chip % 3 ? "dust" : "bit" });
    }
  }
  private blow(count: number): Step {
    return {
      long: 1.15, nod: 0.2,
      run: (share, was) => {
        this.palms(0, 1);
        // Up slowly, and down with all there is.
        const up = share < 0.56 ? ease(share, 0, 0.5) : 1 - ease(share, 0.56, 0.68);
        this.aim("right", 26 + up * 34, 92 - up * 72, "fist", -0.5 + up * 0.9, 2.4);
        if (past(0.68, share, was)) {
          const { site } = this;
          site.much = count / 4;
          this.hear("thud", 10, { kind: 0, loud: 0.8 });
          this.hear("knock", 10, { loud: 0.7 });
          this.chips(8, 62, count === 4 ? 26 : 9, count === 4 && site.sort !== "egg" ? [...GEMS[site.number % GEMS.length]!, DUST_LIT] : [DUST, DUST_LIT]);
          this.pitch += 1.6;
          if (count === 4 && site.sort !== "egg") this.find = { ...kept([2, 58]), what: site.sort, ink: site.number % GEMS.length, turn: 0, size: 0.7 };
          if (count === 4) site.done = true;
        }
      },
    };
  }
  /** It drifts up out of the stone, and into one's other hand. */
  private fetch(): Step {
    return {
      long: 2.2,
      run: (share, was) => {
        this.palms(1, 0);
        const { find } = this;
        if (!find) return;
        if (typeof find.at !== "string") {
          find.at = [lerp(2, -26, ease(share, 0, 0.7)), lerp(58, 14, ease(share, 0, 0.7))];
          find.size = lerp(0.7, 1.1, share);
        }
        find.turn += Math.max(0, share - was) * 5;
        this.aim("left", -40, share < 0.66 ? 60 : 30, share < 0.7 ? "wide" : "hold", 0.1, 1.2);
        if (past(0.72, share, was)) this.give(find, "left", HOLD);
      },
    };
  }
  private admire(): Step {
    return {
      long: 3,
      run: (share, was) => {
        this.palms(1, 1);
        const { find } = this;
        this.aim("left", -24, 26 + Math.sin(share * 7) * 4, "hold", 0, 1);
        this.aim("right", 46, share < 0.7 ? 34 : 70, share < 0.7 ? "point" : "easy", -0.5, 1.2);
        if (find) find.turn += Math.max(0, share - was) * 6.3;
        if (past(0.4, share, was)) {
          this.said.push(["radio", { step: this.number, high: 1.2, long: 1.4 }]);
          this.talks = this.t + 1.6;
        }
      },
    };
  }
  private stow(): Step {
    return {
      long: 1.5, nod: 0.3,
      run: (share, was) => {
        this.palms(1, 0);
        this.aim("left", this.look - 14, this.low - 6, share < 0.7 ? "hold" : "wide", 0.2, 1.4);
        if (past(0.7, share, was)) {
          this.find = undefined;
          this.fresh = 1;
          this.hear("latch", 0, { loud: 0.7 });
        }
      },
    };
  }
  private hail(long = 2): Step {
    return {
      long,
      run: (share, was) => {
        this.palms(0, 1);
        this.aim("right", 66 + Math.sin(share * long * 11) * 8, 24, "wide", Math.sin(share * long * 11) * 0.2, 2);
        if (past(0.2, share, was)) this.said.push(["hello", { loud: 0.5 }]);
      },
    };
  }
  private plant(count: number): Step {
    return {
      long: 1.1, nod: 0.15,
      run: (share, was) => {
        this.palms(0, 1);
        const up = share < 0.5 ? ease(share, 0, 0.45) : 1 - ease(share, 0.5, 0.64);
        this.aim("right", 8, 54 - count * 6 - up * 16 + (3 - count) * 4, "fist", 0, 2.2);
        if (past(0.62, share, was)) {
          this.site.much = count / 3;
          this.hear("thud", 6, { kind: 1, loud: 0.8 });
          this.chips(4, FOOT, 7, [DUST, DUST_LIT]);
          if (count === 3) Object.assign(this.tools.pole, { at: BACK, slip: [0, 0] });
        }
      },
    };
  }
  /** The cloth comes off its pole by hand: there is no wind to do it. */
  private unfurl(): Step {
    return {
      long: 2.4,
      run: (share) => {
        this.palms(1, 1);
        const out = ease(share, 0.24, 0.9);
        this.aim("left", 0, 0, "pinch", 0.2, 1.4);
        this.aim("right", 16 + out * 66, -34, "pinch", -0.2, 1.5);
        if (share > 0.24) this.site.much = 1 + out;
      },
    };
  }
  private salute(): Step {
    return {
      long: 2.6,
      run: (share, was) => {
        this.palms(0, 1);
        this.aim("right", 88, share > 0.14 && share < 0.84 ? -40 : 40, "flat", -0.7, 1.4);
        if (past(0.3, share, was)) {
          this.said.push(["radio", { step: this.number + 3, high: 0.85, long: 2 }]);
          this.talks = this.t + 2.2;
          this.site.done = true;
        }
      },
    };
  }
  private stroke(): Step {
    return {
      long: 3.4, nod: 0.25,
      run: (share, was) => {
        this.palms(1, 1);
        // A look at where it is to go, twice back and forth, and then.
        const back = share < 0.44 ? Math.sin(share * 21) * 0.14 : share < 0.7 ? ease(share, 0.44, 0.66) : 1 - ease(share, 0.7, 0.78) * 1.9;
        this.swing = back;
        this.aim("right", 14 + back * 30, 56 - Math.abs(back) * 26, "fist", back * 0.5, 2.6);
        this.aim("left", 0 + back * 30, 66 - Math.abs(back) * 26, "fist", back * 0.5 - 0.2, 2.6);
        if (past(0.745, share, was)) {
          this.site.hit = this.t;
          this.site.much = 1;
          this.hear("knock", 0, { loud: 1 });
          this.chips(0, FOOT, 14, [DUST, DUST_LIT, WHITE]);
        }
        if (share >= 1) this.swing = 0;
      },
    };
  }
  /** It goes up, and up, and it is still going up. */
  private gaze(long: number, says: number): Step {
    return {
      long, nod: -0.5,
      run: (share, was) => {
        this.palms(0, 1);
        this.aim("right", 78, 6, "flat", -0.8, 1.2);
        if (past(says, share, was)) {
          this.said.push(["radio", { step: this.number + 7, high: 1.25, long: 1.8 }]);
          this.talks = this.t + 2;
          this.site.done = true;
        }
      },
    };
  }
  private shoot(): Step {
    return {
      long: 4.2, look: 18,
      run: (share, was) => {
        const [x, y] = [30, 26];
        this.aim("right", x + 22, y + 14, "hold", 0.15, 1.2);
        this.aim("left", x - 28, y + 14, "hold", -0.1, 1.2);
        this.site.much = share;
        for (const at of [0.42, 0.72]) if (past(at, share, was)) {
          this.flash = 1;
          this.hear("click", x, { loud: 1 });
        }
        if (past(0.86, share, was)) this.site.done = true;
      },
    };
  }
  private press(button: number): Step {
    return {
      long: 1.05, nod: 0.3,
      run: (share, was) => {
        this.palms(0, 1);
        const push = share > 0.5 && share < 0.74;
        this.aim("right", -20 + button * 16, 104 - (push ? 0 : 9), "point", -0.1, 1.9);
        if (past(0.54, share, was)) {
          this.site.much = button / 3;
          this.hear("blip", 0, { kind: button });
        }
      },
    };
  }
  private listen(): Step {
    return {
      long: 5.4,
      run: (share, was) => {
        this.palms();
        this.site.much = 1 + ease(share, 0, 0.24);
        if (past(0.4, share, was)) {
          this.site.hit = this.t;
          this.shakes = 2;
          this.said.push(["thud", { kind: 2, loud: 1.3 }]);
          for (let stone = 0; stone < 34; stone++) this.crumbs.push({ x: (hash(stone, 1) - 0.5) * this.size.width, y: 60 + hash(stone, 2) * 90, vx: (hash(stone, 3) - 0.5) * 12, vy: -30 - hash(stone, 4) * 34, left: 3, floor: 60 + hash(stone, 2) * 90, colour: stone % 2 ? DUST : DUST_LIT, kind: stone % 3 ? "dust" : "bit" });
        }
        if (past(0.86, share, was)) this.site.done = true;
      },
    };
  }
  /** What one is given one takes, even if one has a glass before one's mouth. */
  private taste(): Step[] {
    return [
      {
        long: 2.6,
        run: (share, was) => {
          this.palms(0, 1);
          this.site.much = share;
          if (past(0.5, share, was)) {
            this.find = { ...kept([2, 78]), what: "bun", ink: 0, turn: 0, size: 0.8 };
            this.said.push(["giggle", { loud: 0.5, high: 1.4 }]);
          }
          if (share > 0.55) this.aim("right", 22, 98, share < 0.86 ? "wide" : "pinch", 0, 1.4);
          if (past(0.9, share, was) && this.find) this.give(this.find, "right", HOLD);
        },
      },
      {
        long: 1.9,
        run: (share, was) => {
          this.palms(0, 1);
          this.aim("right", this.look + 26, share < 0.5 ? 40 : 6, "pinch", 0, 1.5);
          if (this.find) this.find.size = lerp(0.8, 1.7, ease(share, 0.3, 0.9));
          if (past(0.92, share, was)) {
            this.find = undefined;
            this.stuck = { since: this.t };
            this.hear("squash", 0, { loud: 0.6 });
            this.pitch += 2;
          }
        },
      },
      { long: 2.6, run: (share, was) => (this.palms(), past(0.4, share, was) ? this.said.push(["radio", { step: this.number, high: 1.3, long: 1.6 }]) : 0) },
      {
        long: 1.8,
        run: (share, was) => {
          this.palms(0, 1);
          this.aim("right", this.look + 30 - ease(share, 0.3, 0.8) * 62, 0, "flat", -0.3, 2);
          if (this.stuck) this.stuck.wiped = ease(share, 0.36, 0.78);
          if (past(0.34, share, was)) this.hear("wipe", 0);
          if (share >= 1) this.stuck = undefined;
        },
      },
      this.hail(1.8),
    ];
  }
  private mount(on: boolean): Step {
    return {
      long: 1.8,
      run: (share, was) => {
        this.palms();
        this.ride = on ? ease(share, 0.2, 0.9) : 1 - ease(share, 0.1, 0.8);
        if (past(0.5, share, was)) {
          this.hear("latch", 0);
          this.hear("thud", 0, { kind: 1, loud: 0.6 });
        }
        if (on && past(0.6, share, was)) this.site.done = true;
      },
    };
  }
  private drive(): Step {
    const stick = this.size.height - this.edge - (this.wide ? 58 : 118);
    return {
      long: 19,
      run: (share, was) => {
        this.rides = share < 0.9;
        const lean = Math.sin(this.s / 21) * 9;
        this.aim("right", 10 + lean, stick + 8, "fist", lean * 0.03, 1.8);
        const waves = share > 0.5 && share < 0.6;
        if (waves) this.aim("left", -92 + Math.sin(this.t * 11) * 9, 20, "wide", Math.sin(this.t * 11) * 0.2, 2);
        else this.aim("left", this.wide ? -84 : -62, stick + 10, "fist", 0.1, 1.5);
        if (past(0.52, share, was)) this.said.push(["hello", { loud: 0.5 }]);
        for (const at of [0.03, 0.2, 0.37, 0.54, 0.71]) if (past(at, share, was)) this.said.push(["motor", { loud: 0.45 }]);
      },
    };
  }

  private plan(job: Job): Step[] {
    switch (job) {
      case "rock":
        return [this.take("hammer"), ...[1, 2, 3, 4].map((count) => this.blow(count)), ...(this.site.sort === "egg" ? [this.back("hammer"), this.hail(3.4)] : [this.fetch(), this.back("hammer"), this.admire(), this.stow()])];
      case "flag":
        return [this.take("pole"), ...[1, 2, 3].map((count) => this.plant(count)), this.unfurl(), this.salute()];
      case "golf":
        return [this.take("club"), this.stroke(), this.gaze(4.6, 0.5), this.back("club")];
      case "photo":
        return [this.take("camera"), this.shoot(), this.back("camera"), this.hail(1.4)];
      case "box":
        return [this.press(1), this.press(2), this.press(3), this.listen()];
      case "rabbit":
        return this.taste();
      case "ride":
        return [this.mount(true), this.drive(), this.mount(false)];
    }
  }

  /** All that was begun is let be. */
  private leave(): void {
    this.step = undefined;
    this.job = [];
    for (const tool of TOOLS) Object.assign(this.tools[tool], { at: BACK, slip: [0, 0] });
    [this.find, this.stuck, this.rides, this.swing, this.doing] = [undefined, undefined, false, 0, "none"];
    this.site = this.next(22);
  }
  private waits = 0;
  private labour(dt: number): void {
    const { site } = this;
    const left = site.at - this.reach - this.s;
    let to = 0;
    this.waits = this.called ? this.waits + dt : 0;
    if (this.waits > 9) {
      // Whoever called takes their time: then one walks on for a while, with one's hands behind one's back.
      if (this.step || this.job.length || left < 6) this.leave();
      to = 1.75;
    } else if (!this.off && !this.breaks(false)) {
      if (this.step || this.job.length) {
        this.carryOn(dt, 1.02);
        if (this.rides) to = 6.4;
        if (!this.step && !this.job.length) {
          this.doing = "none";
          this.rides = false;
          this.site = this.next(11 + hash(this.number, 7) * 10);
          if (this.number % 5 === 0) this.takeBreak(12 + hash(this.number, 6) * 8);
        }
      } else if (left <= 0.02 && this.bound >= 0.8) {
        this.doing = site.kind;
        this.job = this.plan(site.kind);
      } else {
        this.atRest();
        to = Math.min(1.75, Math.max(0.12, left * 0.9));
      }
    } else if (this.pause) this.palms();
    if (!this.step && !this.job.length) this.ride = Math.max(0, this.ride - dt);
    this.speed += (to - this.speed) * Math.min(1, dt * (to > this.speed ? 1.6 : 3.4));
    if (to === 0 && this.speed < 0.04) this.speed = 0;
    const by = this.speed * dt;
    this.s += this.ride > 0.4 || this.step ? by : Math.min(by, Math.max(0, left));
  }

  // ── Time ────────────────────────────────────────────────────────────────

  go(moment: Moment): void {
    const { dt, work } = moment;
    this.t += dt;
    this.at += dt / DAY;
    this.seconds = work.seconds;
    if (this.steps !== undefined) for (let step = this.steps; step < Math.min(work.steps, this.steps + 6); step++) {
      const last = this.lamps.at(-1);
      this.lamps.push({ at: Math.max(this.s + this.reach + 3, last ? last.at + 2.6 : 0), side: (step % 2 ? 1 : -1) * 1.75, seed: step, since: this.t });
      this.said.push(["blip", { kind: 5, loud: 0.5, side: step % 2 ? 0.4 : -0.4 }]);
    }
    this.steps = work.steps;
    if (this.edits !== undefined && work.edits > this.edits) {
      this.fresh = 1;
      this.said.push(["blip", { kind: 7, loud: 0.6 }]);
    }
    this.edits = work.edits;
    this.gone = clamp(this.gone + (this.called ? dt : -dt) * 3.4);
    this.wave = Math.max(0, this.wave - dt);
    this.labour(dt);
    this.hop(dt);
    this.follow(dt, [...Object.values(this.tools), ...(this.find ? [this.find] : [])]);
    this.scatter(dt);
    this.lamps = this.lamps.filter(({ at }) => at > this.s + 0.5);
    this.fresh = Math.max(0, this.fresh - dt * 0.8);
    this.flash = Math.max(0, this.flash - dt * 3.4);
    this.shakes = Math.max(0, this.shakes - dt);
    this.breathe(dt);
    this.others();
    if (this.pause && this.pause.off === undefined && !this.called) this.me.go(moment);
    this.tell(moment);
  }

  private hop(dt: number): void {
    const was = this.bound;
    // Once off the ground, one is off it for as long as that takes.
    if (this.ride < 0.3 && (this.speed > 0.35 || was < 0.8)) this.bound += dt * 0.66;
    if (was < 0.8 && this.bound >= 0.8) {
      this.sinks = 1;
      this.pitch += 2.6;
      this.said.push(["crunch", { loud: 0.7, side: this.hops % 2 ? 0.25 : -0.25 }]);
      const floor = Math.min(this.size.height - this.edge - 6, 175);
      for (let bit = 0; bit < 12; bit++) {
        const luck = hash(bit, this.hops);
        this.crumbs.push({ x: (this.hops % 2 ? 26 : -26) + (luck - 0.5) * 60, y: floor, vx: (luck - 0.5) * 100, vy: -20 - hash(bit, this.hops + 1) * 36, left: 1.3 + luck * 0.6, floor, colour: bit % 2 ? DUST : DUST_LIT, kind: "dust" });
      }
    }
    if (this.bound >= 1) {
      this.bound = this.speed > 0.35 && this.ride < 0.3 ? this.bound - 1 : 0.99;
      if (this.bound < 0.8) this.hops++;
    }
    this.sinks = Math.max(0, this.sinks - dt * 3.4);
    this.pitch += (-this.air * 5 - this.pitch) * Math.min(1, dt * 5);
    // Four wheels throw more of it.
    if (this.ride > 0.8 && this.speed > 2) for (const side of [-1, 1]) {
      const luck = hash(Math.floor(this.t * 40), side + 2);
      const y = this.size.height - this.edge - (this.wide ? 18 : 60);
      this.crumbs.push({ x: side * (this.size.width * 0.36 + luck * 20), y, vx: side * (20 + luck * 70), vy: -30 - luck * 60, left: 1 + luck, floor: y + 40, colour: luck > 0.5 ? DUST : DUST_LIT, kind: "dust" });
    }
  }

  private breathe(dt: number): void {
    this.effort += ((this.step && !this.rides ? 0.5 : this.speed > 0.5 && this.ride < 0.5 ? 1 : 0.1) - this.effort) * Math.min(1, dt * 0.3);
    this.breath += dt * (0.24 + this.effort * 0.12);
    const half = Math.floor(this.breath * 2);
    if (half !== this.breathes) {
      this.breathes = half;
      if (this.inside > 0.8) this.said.push(["breath", { kind: half % 2, loud: 0.8 + this.effort * 0.4 }]);
    }
    const out = half % 2 === 1;
    this.fog += ((out ? 0.75 : 0.12) - this.fog) * Math.min(1, dt * (out ? 1.6 : 0.8));
  }
  private others(): void {
    if (this.t > this.nextTalk) {
      this.nextTalk = this.t + 12 + hash(Math.floor(this.t), 31) * 18;
      if (this.talks < this.t) {
        this.said.push(["radio", { step: Math.floor(this.t), high: 0.85 + hash(Math.floor(this.t), 32) * 0.45, long: 2.6 }]);
        this.talks = this.t + 2.8;
      }
    }
    const { far } = this;
    if (far.one) {
      if (this.t - far.one.since < STAYS[far.one.kind]) return;
      far.one = undefined;
      far.until = this.t + 14 + hash(far.count, 33) * 22;
    } else if (this.t > far.until) far.one = { kind: FARS[kindAt(far.count, FARS.length, this.seed + 30)]!, since: this.t, seed: this.seed + ++far.count };
  }

  // ── The picture ─────────────────────────────────────────────────────────

  paint(field: Field, away: boolean): void {
    this.called = away;
    const { t, s, night, plain } = this;
    this.drawn.tick();
    const part = wrap(s / LONG, 1);
    const [land, next] = [this.landAt(s), this.landAt(s + LONG)];
    plain.look({ s, high: this.high, mid: this.sx(0), row: this.sy(0) });
    plain.paint(field, t, night, land, next, ease(part, 0.86, 1));
    this.distant(field, night);
    this.about(field, night, land);
    for (const { x, y, kind, colour } of this.crumbs) field.rect(this.sx(x), this.sy(y), kind === "bit" ? 2 : 1, kind === "bit" ? 2 : 1, colour);
    if (this.pause && !away) {
      const { x, y } = this.glove;
      this.me.paint(field, this.meAt + this.drop, { x: this.sx(this.me.x) });
      bubble(field, x, y - 15);
    }
    if (this.drop < this.size.height * 0.85) this.handed(field, away, night);
    if (this.flash > 0) field.veil(WHITE, this.flash * 0.7);
    const minutes = Math.floor(this.seconds / 60);
    helmet(field, {
      t, on: this.inside, fog: this.fog, air: 0.35 + 0.65 * wrap(1 - t / 700, 1), heart: 1 + this.effort * 0.7, talks: t < this.talks,
      left: this.pause ? "TEA BREAK" : this.doing === "none" ? (this.site.at - s < 12 && this.site.kind !== "ride" ? "WHAT IS THAT?" : SAYS.none) : SAYS[this.doing],
      right: `T+${String(Math.floor(minutes / 60) % 100).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`,
    });
  }

  /** What stands about, from the farthest to the nearest, and what one goes to among it. */
  private about(field: Field, night: number, land: Ground): void {
    const { s, t, plain, drawn, site } = this;
    const share = night * 0.62;
    const shade = after(mix(land.ramp[0], land.ramp[1], 0.4), night);
    const shadow = (spot: Place, high: number, broad: number) => {
      if (night > 0.6 || high < 3) return;
      const [x, y, long] = [spot.x, spot.y, Math.min(high * 0.9, 130)];
      field.shape([[x - broad / 2, y - 1], [x + broad / 2, y - 1], [x + broad * 0.4 + long, y + long * 0.2], [x - broad * 0.3 + long * 0.9, y + long * 0.24]], shade);
    };
    const all: Stands[] = [];
    for (let index = Math.floor((s + SIGHT) / EVERY); index >= Math.floor(s / EVERY); index--) for (const one of this.stands.at(index)) if (one.at > s + 1.3 && one.at < s + SIGHT) all.push(one);
    const put = (one: { at: number }, draw: () => void) => queue.push([one.at, draw]);
    const queue: [number, () => void][] = [];
    for (const one of all) put(one, () => {
      const spot = plain.place(one.at, one.side);
      if (!spot) return;
      // What comes close goes by one in dots, not all at once.
      const much = clamp((one.at - s - 1.3) / 0.9);
      if (one.thing) {
        const high = one.thing.tall * spot.scale;
        shadow(spot, high, high * one.thing.wide * 0.8);
        drawn.plant(field, one.thing, spot.x, spot.y, high, one.seed, { wash: NIGHT, share, night, much, flip: one.side > 0 });
      } else if (one.folk && spot.scale > 1.6 && spot.x > -60 && spot.x < field.width + 60) {
        shadow(spot, spot.scale * 1.2, spot.scale * 0.6);
        folk(field, one.folk, spot.x, spot.y, { t, seed: one.seed, scale: spot.scale, wash: NIGHT, share, near: clamp(1.4 - (one.at - s) / 18) });
      }
    });
    for (const lamp of this.lamps) put(lamp, () => {
      const spot = plain.place(lamp.at, lamp.side);
      if (!spot) return;
      const pops = ease(t - lamp.since, 0, 0.5) * (1 + Math.sin(clamp((t - lamp.since) / 0.9) * Math.PI) * 0.25);
      const kind = LAMPS[lamp.seed % LAMPS.length]!;
      const high = kind.tall * spot.scale * pops;
      shadow(spot, high, high * 0.1);
      drawn.plant(field, kind, spot.x, spot.y, high, 0, { wash: NIGHT, share: share * 0.5, night: 0.35 + night * 0.65, much: clamp((lamp.at - s - 0.8) / 0.8) });
    });
    if (site.at > s + 1 && site.at < s + SIGHT) put(site, () => this.show(field, site, night, share, shadow));
    for (const [, draw] of queue.sort((a, b) => b[0] - a[0])) draw();
  }

  /** What one works at, near or still far. */
  private show(field: Field, site: Site, night: number, share: number, shadow: (spot: Place, high: number, broad: number) => void): void {
    const { t, plain, drawn } = this;
    const spot = plain.place(site.at, 0);
    if (!spot) return;
    const { x, y, scale } = spot;
    // As large as it is when one stands before it.
    const k = scale / ((this.reach > 0 ? plain.focal : 1) / this.reach);
    const tone = (colour: Paint) => (share > 0 ? mix(colour, NIGHT, share) : colour);
    const at = (dx: number, dy: number): Spot => [x + dx * k, y + (dy - FOOT) * k];
    const seen = { wash: NIGHT, share, night, much: clamp((site.at - this.s - 1) / 0.8) };
    const stands = (what: Thing) => {
      shadow(spot, what.tall * scale, what.tall * what.wide * scale * 0.8);
      drawn.plant(field, what, x, y, what.tall * scale, site.number, seen);
    };
    switch (site.kind) {
      case "rock": {
        const inks = GEMS[site.number % GEMS.length]!;
        if (site.sort === "egg") {
          if (!site.done) {
            // It rocks a little, all by itself.
            const rocks = Math.max(0, Math.sin(t * 2.4)) * Math.sin(t * 23) * 1.6 * k;
            shadow(spot, 1.4 * scale, scale);
            drawn.plant(field, egg, x + rocks, y, 1.4 * scale, 1, seen);
          } else {
            for (const side of [-1, 1]) field.oval(x + side * 30 * k, y - 6 * k, 17 * k, 9 * k, tone(paint("#c4f0e0")));
            folk(field, "peeper", x, y - 4 * k, { t: t + 1, seed: site.number, scale: scale * 0.9, wash: NIGHT, share, near: 0.5 });
          }
        } else {
          stands(stone);
          // What is in it shows a little.
          const [gx, gy] = at(6, 62);
          if (site.done) {
            field.oval(gx, gy, 21 * k, 17 * k, tone(DARK));
            for (let gem = 0; gem < 9; gem++) field.shape([[gx + (gem - 4.6) * 4.4 * k, gy + 13 * k], [gx + (gem - 3.6) * 4.4 * k, gy + 13 * k], [gx + (gem - 4.1) * 4.4 * k, gy + (2 - (gem % 3) * 5) * k]], inks[gem % 3]!);
          } else for (const [dx, dy] of [[-9, 6], [1, -3], [9, 4]] as const) field.disc(gx + dx * k, gy + dy * k, 2.2 * k, inks[0]!);
          if (night > 0.2 || site.done) field.glow(gx, gy, 34 * k, inks[1]!, 0.5);
        }
        const cracks = site.done ? 0 : Math.round(site.much * 4);
        for (let crack = 0; crack < cracks; crack++) {
          let [cx, cy] = at(8, 58);
          for (let step = 0; step < 5; step++) {
            const way = crack * 1.9 + 0.6 + (hash(crack, step) - 0.5) * 1.3;
            const [nx, ny] = [cx + Math.cos(way) * 8 * k, cy + Math.sin(way) * 8 * k];
            field.line(cx, cy, nx, ny, DARK, k > 0.7 ? 2 : 1);
            [cx, cy] = [nx, ny];
          }
        }
        return;
      }
      case "flag": {
        if (site.much === 0) {
          for (const [stoneAt, r] of [[-12, 4], [0, 5], [11, 4]] as const) field.oval(...at(stoneAt, FOOT), r * k, r * 0.6 * k, tone(paint("#86828a")));
          return;
        }
        const down = (1 - Math.min(1, site.much)) * 22;
        const top = -66 - down;
        if (typeof this.tools.pole.at === "string") return;
        shadow(spot, 2.6 * scale, 4 * k);
        for (const [dx, colour] of [[0, STEEL_LIT], [1, STEEL], [2, STEEL_DIM]] as const) field.rect(x + dx * k, y + (top - FOOT) * k, Math.max(1, k), (FOOT - top) * k, tone(colour));
        const out = Math.max(0, site.much - 1);
        if (site.much < 1) return;
        const wide = 8 + out * 84;
        const [ink, lit, dim] = FLAGS[site.number % FLAGS.length]!;
        for (let column = 0; column < wide * k; column++) {
          const across = column / k;
          const fold = Math.sin(across / 7 + site.number) * 2 * (1.4 - out) + Math.sin(across / 15) * 1.6;
          const colour = Math.sin(across / 7 + site.number) > 0.55 ? lit : Math.sin(across / 7 + site.number) < -0.6 ? dim : ink;
          field.rect(x + 3 * k + column, y + (top - FOOT + 2 + fold * 0.3) * k, 1, (52 + fold) * k, tone(colour));
        }
        field.rect(x, y + (top - FOOT) * k, (wide + 3) * k, Math.max(1, 2 * k), tone(STEEL_LIT));
        if (out > 0.6) this.crest(field, x + 47 * k, y + (top - FOOT + 28) * k, k * 1.1, tone);
        return;
      }
      case "golf": {
        // A flag, a long way on, says where the hole is.
        drawn.plant(field, tee, x, y, 0.24 * scale, 0, seen);
        const pin = plain.place(site.at + 46, 5);
        if (pin) {
          field.oval(pin.x, pin.y, 4, 1, DARK);
          field.rect(pin.x, pin.y - 20, 1, 20, tone(WHITE));
          field.shape([[pin.x + 1, pin.y - 20], [pin.x + 9, pin.y - 17], [pin.x + 1, pin.y - 14]], tone(paint("#e0483c")));
        }
        if (site.hit === undefined) {
          field.disc(...at(0, FOOT - 19), 5 * k, tone(paint("#c4c8d4")));
          field.disc(...at(-1, FOOT - 20), 3.8 * k, tone(WHITE));
          return;
        }
        const since = t - site.hit;
        const home = plain.place(site.at + 46, 5) ?? spot;
        const fly = 6.4;
        if (since > fly) return;
        const share2 = since / fly;
        const near = 1 / (1 + share2 * 16);
        const [bx, by] = [lerp(home.x, x, near ** 0.9), lerp(home.y, y - 16, near) - Math.sin(share2 * Math.PI) * this.size.height * 0.3];
        for (let trail = 1; trail < 16; trail++) {
          const before = Math.max(0, share2 - trail * 0.008);
          const then = 1 / (1 + before * 16);
          field.tint(lerp(home.x, x, then ** 0.9), lerp(home.y, y - 16, then) - Math.sin(before * Math.PI) * this.size.height * 0.3, WHITE, 0.6 - trail * 0.036);
        }
        field.disc(bx, by, Math.max(1, 5 * near + 0.6), WHITE);
        if (Math.sin(t * 9) > 0.6) field.glow(bx, by, 8, WHITE, 0.7);
        return;
      }
      case "box": {
        stands(chest);
        const [px, py] = at(-34, 72);
        // A line for what the ground says.
        for (let column = 0; column < 60 * k; column++) {
          const ago = (60 - column / k) * 0.05;
          const then = t - ago;
          const quake = site.hit !== undefined && then > site.hit && then < site.hit + 2.2 ? 1 : 0.06;
          field.rect(px + column, py + (12 + (site.much >= 1 ? Math.sin(then * 31) * Math.sin(then * 7) * 9 * quake : 0)) * k, 1, Math.max(1, k), quake > 0.5 ? paint("#ff7a5a") : paint("#6cf09a"));
        }
        for (let button = 0; button < 3; button++) {
          const on = site.much * 3 > button + 0.5;
          field.disc(...at(-24 + button * 16, 94), 4.4 * k, on ? BUTTONS[button]! : tone(paint("#5a6072")));
          if (on) field.glow(...at(-24 + button * 16, 94), 11 * k, BUTTONS[button]!, 0.6);
        }
        // Its ear comes up when all three are lit.
        const up = Math.max(0, site.much - 1);
        if (up > 0) {
          const [ex, ey] = at(30, 56 - up * 32);
          field.line(...at(30, 56), ex, ey, tone(STEEL), Math.max(1, 2 * k));
          const turn = Math.sin(t * 0.9) * 5 * k;
          field.oval(ex + turn * 0.4, ey - 5 * k, 17 * k * up, 10 * k * up, tone(STEEL_DIM));
          field.oval(ex, ey - 6 * k, 15 * k * up, 8 * k * up, tone(WHITE));
          field.line(ex, ey - 6 * k, ex + turn, ey - 18 * k, tone(STEEL_DIM));
          field.disc(ex + turn, ey - 18 * k, 2 * k, paint("#ff5a4a"));
        }
        return;
      }
      case "rabbit": {
        // It comes from behind its stone, with something on a tray.
        const come = this.doing === "rabbit" || site.done ? 1 : ease(26 - (site.at - this.s), 0, 14);
        const rx = x + (1 - come) * 70 * k;
        shadow({ x: rx, y, scale }, scale * 1.1, scale * 0.5);
        folk(field, "rabbit", rx, y, { t, seed: site.number * 3 + 1, scale: scale * 1.05, wash: NIGHT, share, near: 1 });
        if (this.doing === "rabbit" && !this.stuck && !(this.find && typeof this.find.at === "string")) {
          const [bx, by] = at(4, 84);
          field.rect(bx - 15 * k, by + 5 * k, 32 * k, 3 * k, tone(paint("#b98a54")));
          if (!this.find) field.oval(bx, by, 9 * k, 6 * k, WHITE);
        }
        return;
      }
      case "ride":
        if (!site.done) stands(rover);
        return;
      case "photo": {
        // Nobody asked it to be in the picture.
        const much = this.doing === "photo" ? clamp(Math.sin(clamp((site.much - 0.3) / 0.62) * Math.PI) * 1.5) : 0;
        if (much > 0.02) folk(field, "peeper", ...at(66, FOOT + 14), { t: Math.PI / 2 - site.number, seed: site.number, scale: scale * 1.1 * much, wash: NIGHT, share, near: 0.5 });
        else field.oval(...at(66, FOOT + 14), 30 * k, 7 * k, tone(paint("#3a3844")));
        return;
      }
    }
  }
  /** The house of the mitts, on every flag. */
  private crest(field: Field, x: number, y: number, k: number, tone: (colour: Paint) => Paint): void {
    const ink = tone(WHITE);
    field.oval(x, y + 2 * k, 9 * k, 10 * k, ink);
    for (let finger = 0; finger < 4; finger++) field.line(x + (finger * 5 - 7.5) * k, y - 2 * k, x + (finger * 6 - 9) * k, y - 15 * k + Math.abs(finger - 1.5) * 2 * k, ink, Math.max(1, Math.round(4 * k)));
    field.line(x - 7 * k, y + 5 * k, x - 15 * k, y - 1 * k, ink, Math.max(1, Math.round(4 * k)));
    for (const side of [-1, 1]) field.rect(x + side * 3.4 * k - k, y + k, 2 * k, 3 * k, DARK);
  }

  /** Over the hills, or among the stars. */
  private distant(field: Field, night: number): void {
    const { one } = this.far;
    if (!one) return;
    const { width, height } = this.size;
    const since = this.t - one.since;
    const part = since / STAYS[one.kind];
    const row = this.sy(0);
    const way = hash(one.seed, 3) > 0.5 ? 1 : -1;
    const x = way > 0 ? lerp(-50, width + 50, part) : lerp(width + 50, -50, part);
    if (one.kind === "ship") {
      const [sx, up] = [width * (0.3 + hash(one.seed, 4) * 0.3), ease(part) ** 1.6 * (row + 60)];
      const y = row - 6 - up;
      for (let puff = 0; puff < 60; puff++) {
        const down = puff * 3.2;
        if (y + down > row) break;
        const spread = 1 + puff * 0.16;
        field.disc(sx + Math.sin(puff * 2.1 + this.t * 3) * spread * 0.5, y + 14 + down, spread, puff < 5 ? paint("#ffd76a") : puff < 11 ? ORANGE : mix(paint("#c8c8d4"), NIGHT, night * 0.5));
      }
      field.glow(sx, y + 16, 26, paint("#ffc46a"), 0.7);
      field.shape([[sx - 5, y + 12], [sx + 5, y + 12], [sx + 4, y - 6], [sx, y - 15], [sx - 4, y - 6]], WHITE);
      field.rect(sx + 2, y - 6, 3, 18, paint("#b4bece"));
      for (const side of [-1, 1]) field.shape([[sx + side * 4, y + 3], [sx + side * 10, y + 14], [sx + side * 4, y + 12]], paint("#e0483c"));
      field.disc(sx, y - 3, 2, paint("#4a90c4"));
    } else if (one.kind === "leaper") {
      // Somebody who has got the hang of it.
      const hop = wrap(since / 2.6, 1);
      const y = row + 8 - Math.sin(hop * Math.PI) * height * 0.17;
      folk(field, "crew", x, y, { t: this.t, seed: one.seed * 2 + (way > 0 ? 1 : 0), scale: 15, wash: NIGHT, share: night * 0.5, near: 1 });
      if (hop < 0.12 || hop > 0.9) for (let bit = 0; bit < 7; bit++) field.tint(x + (bit - 3) * 4, row + 9 - Math.abs(3 - bit) * 0.6, DUST_LIT, 0.8);
    } else if (one.kind === "comet") {
      const [cx, cy] = [x, height * 0.1 + part * height * 0.07];
      for (let step = 0; step < 90; step++) for (let lane = -2; lane <= 2; lane++) if (dither(Math.floor(cx) + step, lane + 9) > step / 92) field.tint(cx - way * step, cy - step * 0.18 + lane * (1 + step / 26), step < 30 ? paint("#d8f4ff") : paint("#6aa8f0"), (1 - step / 90) * 0.7);
      field.disc(cx, cy, 2.6, WHITE);
      field.glow(cx, cy, 14, paint("#a8e0ff"), 0.8);
    } else {
      // Made of nothing but stars, and it sings.
      const [wx, wy] = [x, height * 0.15 + Math.sin(this.t * 0.4) * 5];
      const spots: ReadonlyArray<Spot> = [[38, 2], [30, -8], [14, -12], [-6, -10], [-24, -3], [-40, 0], [-50, -10 + Math.sin(this.t * 1.4) * 4], [-52, 5 + Math.sin(this.t * 1.4) * 4], [-40, 1], [-20, 7], [2, 11], [20, 10], [38, 2]];
      const seen = Math.sin(clamp(part) * Math.PI) ** 0.5;
      for (const [index, [px, py]] of spots.entries()) {
        const to = spots[(index + 1) % spots.length]!;
        const steps = Math.ceil(Math.hypot(to[0] - px, to[1] - py) / 2);
        for (let step = 0; step < steps; step++) field.tint(wx + way * lerp(px, to[0], step / steps), wy + lerp(py, to[1], step / steps), paint("#8ab0f0"), 0.5 * seen);
        field.disc(wx + way * px, wy + py, 1.2, WHITE);
      }
      field.put(wx + way * 27, wy - 2, WHITE);
      for (let drop = 0; drop < 6; drop++) field.tint(wx + way * (22 - drop), wy - 14 - Math.abs(Math.sin(this.t * 1.1 + drop)) * 12, WHITE, 0.6 * seen);
      if (Math.floor(since * 2) % 24 === 6 && wrap(since * 2, 1) < 0.05) this.said.push(["whale", { loud: 0.4 }]);
    }
  }

  /** The hands and what is in them, the tray at one's chest, and the car. */
  private handed(field: Field, away: boolean, night: number): void {
    const { t, tools, hands, find, drop } = this;
    const under = this.under(away);
    const { left, right } = hands;
    if (this.ride > 0.01) this.dash(field, night, drop + (1 - this.ride) * 170);
    this.tray(field, drop + this.ride * 60);

    const drawFind = () => {
      if (!find) return;
      const [x, y] = this.placeOf(find, HOLD);
      this.trove(field, find.what, x, y + (typeof find.at === "string" ? under : 0), find.size, find.turn, find.ink);
    };
    if (find && typeof find.at !== "string") drawFind();
    const inIt = (which: "left" | "right") => () => {
      for (const kind of TOOLS) if (tools[kind].at === which) {
        const [x, y] = this.placeOf(tools[kind], HELD[kind]);
        this.tool(field, kind, x, y + under);
      }
      if (find?.at === which) drawFind();
    };
    this.grip(field, left, under, inIt("left"));
    this.grip(field, right, under, inIt("right"), tools.camera.at !== "right" && find?.at !== "right");
    // It stuck to the glass, and is on its way down.
    if (this.stuck && this.inside > 0.9) {
      const since = t - this.stuck.since;
      const wiped = this.stuck.wiped ?? 0;
      const [x, y] = [this.size.width / 2 + 12 - wiped * 150, this.sy(-8) + Math.min(26, since * 5)];
      for (let edge = 0; edge < 11; edge++) field.oval(x + Math.cos(edge * 0.571) * 33, y + Math.sin(edge * 0.571) * 26, 11 + (edge % 3) * 3, 9 + (edge % 2) * 3, paint("#ddd3ca"));
      field.oval(x, y, 38, 31, WHITE);
      field.oval(x + 8, y + 9, 24, 15, paint("#f0e8e0"));
      field.oval(x - 12, y - 11, 13, 8, paint("#fffaf6"));
      for (let drip = 0; drip < 5; drip++) {
        const long = 12 + Math.min(22, since * (3 + (drip % 3) * 3));
        field.rect(x - 24 + drip * 11, y + 20, 6, long, paint("#f0e8e0"));
        field.disc(x - 21 + drip * 11, y + 20 + long, 3.4, WHITE);
      }
    }
  }
  private tool(field: Field, kind: Tool, x: number, y: number): void {
    const { turn } = this.hands.right as Hand & { readonly turn?: number };
    if (kind === "camera") return gear(field, "camera", x, y, this.t, this.flash > 0.5);
    if (kind === "pole") {
      const [top, foot] = [y - 104, y + 70];
      for (const [dx, colour] of [[0, STEEL_LIT], [1, STEEL], [2, STEEL_DIM]] as const) field.rect(x + dx, top, 1, foot - top, colour);
      const [ink, lit] = FLAGS[this.site.number % FLAGS.length]!;
      field.rect(x + 3, top + 2, 6, 50, ink);
      field.rect(x + 3, top + 2, 2, 50, lit);
      field.rect(x + 3, top + 24, 7, 3, WHITE);
      return;
    }
    if (kind === "club") {
      // Out of a sample shovel and an iron: it isn't in the list of what was to be brought.
      const lean = this.swing * 1.5 + 0.2;
      const [cx, cy] = [x - Math.sin(lean) * -64, y + Math.cos(lean) * 64];
      field.line(x - (cx - x) * 0.16, y - (cy - y) * 0.16, cx, cy, STEEL_DIM, 3);
      field.line(x - (cx - x) * 0.16 - 1, y - (cy - y) * 0.16, cx - 1, cy, STEEL_LIT);
      field.line(cx, cy, cx - Math.cos(lean) * 12, cy - Math.sin(lean) * 12, paint("#5a6072"), 6);
      field.line(cx, cy - 1, cx - Math.cos(lean) * 11, cy - 1 - Math.sin(lean) * 11, STEEL_LIT, 2);
      return;
    }
    const lean = (turn ?? 0) * 0.8 - 0.25;
    const [hx, hy] = [x + Math.sin(lean) * 34, y - Math.cos(lean) * 34];
    field.line(x - Math.sin(lean) * 26, y + Math.cos(lean) * 26, hx, hy, paint("#8a6038"), 6);
    field.line(x - Math.sin(lean) * 26 - 1, y + Math.cos(lean) * 26, hx - 1, hy, paint("#c8925a"), 2);
    const [ax, ay] = [Math.cos(lean), Math.sin(lean)];
    field.line(hx - ax * 14, hy - ay * 14, hx + ax * 13, hy + ay * 13, STEEL_DIM, 13);
    field.line(hx - ax * 14, hy - ay * 14 - 2, hx + ax * 13, hy + ay * 13 - 2, STEEL, 8);
    field.line(hx - ax * 14, hy - ay * 14 - 5, hx + ax * 13, hy + ay * 13 - 5, STEEL_LIT, 2);
  }
  private trove(field: Field, what: Sort | "bun", x: number, y: number, size: number, turn: number, which: number): void {
    const at = (dx: number, dy: number): Spot => [x + (dx * Math.cos(turn) - dy * Math.sin(turn)) * size, y + (dx * Math.sin(turn) + dy * Math.cos(turn)) * size];
    if (what === "bun") {
      field.oval(x, y, 11 * size, 8 * size, paint("#e4dcd4"));
      field.oval(x - size, y - size, 10 * size, 7 * size, WHITE);
      field.oval(x - 4 * size, y - 3 * size, 4 * size, 2 * size, paint("#fff4f0"));
      return;
    }
    if (what === "shell") {
      // It has been waiting for a very long time to be found.
      for (let step = 0; step < 90; step++) {
        const way = step * 0.19 + turn;
        const far = (2 + step * 0.15) * size;
        const r = Math.max(1, step * 0.045 * size);
        field.disc(x + Math.cos(way) * far, y + Math.sin(way) * far, r, step % 6 === 0 ? paint("#8a6038") : step % 6 < 3 ? paint("#d8b078") : paint("#c0925a"));
      }
      field.disc(x, y, 2 * size, paint("#f4d8a0"));
      return;
    }
    const [light, body, shade] = GEMS[which]! as [Paint, Paint, Paint];
    field.glow(x, y, 34 * size, body, 0.6);
    for (const [lean, long] of [[-0.6, 13], [0.6, 14], [0, 20]] as const) {
      const [tx, ty] = [Math.sin(lean) * long, -Math.cos(lean) * long];
      field.shape([at(-6 + lean * 5, 9), at(6 + lean * 5, 9), at(tx + 5, ty + 6), at(tx, ty), at(tx - 5, ty + 6)], body);
      field.shape([at(-6 + lean * 5, 9), at(-2 + lean * 5, 9), at(tx - 1, ty + 5), at(tx, ty), at(tx - 5, ty + 6)], light);
      field.shape([at(3 + lean * 5, 9), at(6 + lean * 5, 9), at(tx + 5, ty + 6), at(tx + 2, ty + 5)], shade);
    }
    if (Math.sin(this.t * 7) > 0.7) for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0], [0, 2], [0, -2]] as const) field.put(x - 6 * size + dx, y - 8 * size + dy, WHITE);
  }
  /** One for every file that was changed: they all go home with one. */
  private tray(field: Field, drop: number): void {
    const { width, height } = this.size;
    const many = this.wide ? 11 : 9;
    const [x, y] = [Math.round(width / 2 - many * 5.5 + (this.look - this.cam) * 0.1), Math.round(height - 19 + drop + Math.max(0, this.pitch))];
    if (y > height) return;
    field.block(x - 5, y, many * 11 + 9, 30, paint("#c4cad8"), WHITE, paint("#83869b"));
    const edits = this.edits ?? 0;
    for (let slot = 0; slot < many; slot++) {
      field.rect(x + slot * 11, y + 3, 9, 12, paint("#23283a"));
      const first = edits > many ? edits - many : 0;
      if (first + slot >= edits) continue;
      const [light, body, shade] = GEMS[(first + slot) % GEMS.length]! as [Paint, Paint, Paint];
      const newest = first + slot === edits - 1;
      const up = newest ? Math.round(Math.sin(this.fresh * Math.PI) * 9) : 0;
      field.shape([[x + slot * 11 + 2, y + 15 - up], [x + slot * 11 + 8, y + 15 - up], [x + slot * 11 + 8, y + 8 - up], [x + slot * 11 + 5, y + 4 - up], [x + slot * 11 + 2, y + 8 - up]], body);
      field.rect(x + slot * 11 + 2, y + 8 - up, 2, 7, light);
      field.rect(x + slot * 11 + 7, y + 9 - up, 1, 6, shade);
      if (newest && this.fresh > 0) field.glow(x + slot * 11 + 5, y + 8 - up, 20, body, this.fresh);
    }
  }
  /** What there is in front of one in the car. */
  private dash(field: Field, night: number, drop: number): void {
    const { width, height } = this.size;
    const { t, s, wide } = this;
    const mid = Math.round(this.sx(0));
    const tone = (hex: string) => mix(paint(hex), NIGHT, night * 0.35);
    const y = Math.round(height - (wide ? 40 : 98) + drop + (noise(s * 0.9, 8) - 0.5) * 3 * clamp(this.speed / 4));
    // The wheels, of wire.
    for (const side of [-1, 1]) {
      const x = mid + side * width * (wide ? 0.4 : 0.46);
      field.oval(x, y + 4, 33, 44, tone("#5a6072"));
      field.oval(x, y + 4, 27, 38, tone("#8b93a6"));
      for (let spoke = 0; spoke < 14; spoke++) {
        const way = wrap(s * 0.9 + spoke / 14, 1);
        const row = y - 38 + way * 84;
        const half = Math.sqrt(Math.max(0, 1 - ((row - y - 4) / 42) ** 2)) * 28;
        field.line(x - half, row - 4, x + half, row + 4, tone("#5a6072"));
        field.line(x - half, row + 4, x + half, row - 4, tone("#c4cad8"));
      }
      field.shape([[x - 42, y - 16], [x + 42, y - 16], [x + 34, y - 44], [x - 34, y - 44]], tone("#f08a3c"));
      field.shape([[x - 42, y - 16], [x + 42, y - 16], [x + 41, y - 21], [x - 41, y - 21]], tone("#b85c1c"));
      field.shape([[x - 34, y - 44], [x + 34, y - 44], [x + 35, y - 40], [x - 35, y - 40]], tone("#ffc08a"));
      // And what they light.
      const lx = mid + side * (wide ? 92 : 52);
      field.block(lx - 9, y - 11, 19, 15, tone("#5a6072"), tone("#8b93a6"), DARK);
      field.oval(lx, y - 4, 6, 5, paint("#fff6d0"));
      if (night > 0.2) field.glow(lx, y - 60, 70, paint("#fff0c0"), night * 0.4, 0.5);
    }
    field.block(mid - (wide ? 112 : 72), y, wide ? 224 : 144, 120, tone("#c4cad8"), tone("#ffffff"), tone("#83869b"));
    field.rect(mid - (wide ? 112 : 72), y + 6, wide ? 224 : 144, 2, tone("#f08a3c"));
    // How fast, and where to.
    const [gx, gy] = [mid + (wide ? 66 : 48), y + 24];
    field.disc(gx, gy, 13, DARK);
    field.disc(gx, gy, 11.5, paint("#f4f6fa"));
    for (let mark = 0; mark < 9; mark++) field.put(gx + Math.cos(2.4 + mark * 0.56) * 9, gy + Math.sin(2.4 + mark * 0.56) * 9, DARK);
    const fast = 2.4 + (this.speed / 7) * 4.4 + Math.sin(t * 31) * 0.06;
    field.line(gx, gy, gx + Math.cos(fast) * 9, gy + Math.sin(fast) * 9, paint("#e0483c"), 2);
    field.block(mid + (wide ? 18 : 6), y + 12, 27, 23, DARK, paint("#3a3f4e"), DARK);
    for (let dot = 0; dot < 9; dot++) field.put(mid + (wide ? 21 : 9) + ((dot * 7 + Math.floor(s / 2)) % 21), y + 15 + ((dot * 5) % 17), paint("#6cf09a"));
    field.disc(mid + (wide ? 31 : 19), y + 25, 1.6, Math.sin(t * 6) > 0 ? paint("#ff5a4a") : WHITE);
    // The pennant, and the stick one steers it by.
    const [px, bend] = [mid - (wide ? 104 : 66), Math.sin(t * 5) * clamp(this.speed / 4) * 3 - this.speed * 0.8];
    field.line(px, y, px + bend, y - 70, tone("#c4cad8"));
    field.shape([[px + bend, y - 70], [px + bend - 21 + Math.sin(t * 9) * 2, y - 64], [px + bend * 0.9, y - 58]], tone("#e0483c"));
    const lean = Math.sin(s / 21) * 9;
    field.line(mid, y + 20, mid + lean, y - 14, tone("#5a6072"), 7);
    field.line(mid - 2, y + 20, mid + lean - 2, y - 14, tone("#8b93a6"), 2);
    field.line(mid + lean - 17, y - 15, mid + lean + 19, y - 15, tone("#3a3f4e"), 8);
    field.block(mid - (wide ? 98 : 74), y - 12, 30, 7, tone("#3a3f4e"), tone("#5a6072"), DARK);
  }
}
/** Where something in a hand is, from the middle of its palm. */
const HOLD: Spot = [-6, -26];
const FLAGS = [paints("#3a62c8", "#6a92f0", "#2a4898"), paints("#e0483c", "#ff7a6a", "#a83028"), paints("#2f9a70", "#5fcaa0", "#1f6a4c"), paints("#f0a83c", "#ffd07a", "#b8761c"), paints("#8a5ad0", "#b48af4", "#5f3a98")] as unknown as ReadonlyArray<readonly [Paint, Paint, Paint]>;
const BUTTONS = paints("#ffcf3a", "#6cf09a", "#6ac8ff");

export const MOON = {
  id: "moon",
  name: "One small hop",
  about: "A walk on the Moon in long, slow bounds: stones to crack, a flag to put up, a ball to hit, a car to drive, and the rabbits, the cheese and all that ever went missing on Earth.",
  work: "Every step puts a lamp by the way, and every change a crystal in the tray.",
  begin: (size: Size, glove: Glove, seed: number, day?: number): Show => new Stroll(size, glove, seed, day),
} as const satisfies Scene;
