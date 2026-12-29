import { Actor } from "../actor";
import { clamp, dice, dither, ease, Field, hash, mix, paint, paints, picture, rough, wrap, type Paint } from "../field";
import { letters } from "../letters";
import { cloud, hourAt, stars, stopsOf, sunAndMoon } from "../light";
import { kindAt, Pieces } from "../pieces";
import type { Moment, Scene, Show, Size } from "../scene";
import type { Glove } from "../../mitt/gloves";
import type { Noise } from "../noises";

// The works. A machine for marbles that goes on from hall to hall, and nobody
// has seen the end of it: every step that is done lets one go, and it rolls,
// hops and rings its way down into a jar. All of it is measured in beats, so
// that it plays along with the music. The glove looks after one hall for a
// while, and walks on to the next, where the machine is another one.

type Part = "bars" | "loop" | "bells" | "drums" | "waves" | "wheel" | "harp" | "frogs" | "train";
const PARTS: ReadonlyArray<Part> = ["bars", "wheel", "bells", "loop", "drums", "waves", "harp", "frogs", "train"];

const BRASS = paints("#e0a848", "#ffdc8a", "#a06a2a", "#5e3a1c") as [Paint, Paint, Paint, Paint];
const INK = paint("#2a1c28");
const MARBLES = paints("#ff5f6f", "#4fc0f0", "#ffd34d", "#7ae08a", "#c08aff", "#ff9a4c", "#ffffff");
const BARS = paints("#ff5f6f", "#ff9a4c", "#ffd34d", "#7ae08a", "#4fc0f0", "#7a8af0", "#c08aff");

/** So many places a beat. */
const FINE = 24;
/** One row takes this many beats, and the lift this many. */
const ROW = 4;
const LIFT = 4;

interface Ring {
  /** In beats from its start. */
  readonly at: number;
  readonly noise: Noise;
  readonly step: number;
  readonly loud: number;
  readonly x: number;
  /** Which thing it is that is struck. */
  readonly row: number;
  readonly thing: number;
}
interface Way {
  readonly xs: Float32Array;
  readonly ys: Float32Array;
  readonly rings: ReadonlyArray<Ring>;
  readonly beats: number;
}
interface Marble {
  readonly from: number;
  readonly colour: Paint;
  next: number;
}
interface Row {
  readonly part: Part;
  readonly y: number;
  readonly side: 1 | -1;
}

/** How each hall was done up, by somebody with a taste of their own. */
const LOOKS: ReadonlyArray<{ readonly wall: "brick" | "tiles" | "paper" | "plates"; readonly inks: readonly [Paint, Paint, Paint]; readonly wood: readonly [Paint, Paint, Paint]; readonly floor: readonly [Paint, Paint]; readonly rug: Paint; readonly shade: Paint }> = [
  { wall: "brick", inks: ["#5a3f58", "#6d4e68", "#4a3249"], wood: ["#8a5638", "#b07a4e", "#5e3828"], floor: ["#a8714a", "#7d4f34"], rug: "#8a3a4a", shade: "#3f7a6a" },
  { wall: "tiles", inks: ["#3f7078", "#5a9298", "#2f565e"], wood: ["#6a4a58", "#97707c", "#483040"], floor: ["#8a8078", "#6a625e"], rug: "#c98a3c", shade: "#c9604a" },
  { wall: "paper", inks: ["#4a6048", "#617a58", "#3a4c3a"], wood: ["#7a4a30", "#a86e46", "#523020"], floor: ["#9a6a48", "#744a32"], rug: "#3f5a8a", shade: "#b0803a" },
  { wall: "plates", inks: ["#46527a", "#6272a0", "#343e60"], wood: ["#5a6078", "#868eaa", "#3e4358"], floor: ["#77707e", "#575260"], rug: "#7a3f7a", shade: "#d8604a" },
  { wall: "brick", inks: ["#8a4f42", "#a86a56", "#6e3c34"], wood: ["#5f6a4a", "#8a9868", "#434c36"], floor: ["#b08860", "#866244"], rug: "#2f6a6a", shade: "#4a6aa0" },
  { wall: "paper", inks: ["#6a4a72", "#87628e", "#54385c"], wood: ["#94603e", "#bd8656", "#69402c"], floor: ["#8a6a58", "#674c40"], rug: "#a84a5a", shade: "#3f8a8a" },
].map(({ wall, inks, wood, floor, rug, shade }) => ({ wall: wall as "brick", inks: paints(...inks) as [Paint, Paint, Paint], wood: paints(...wood) as [Paint, Paint, Paint], floor: paints(...floor) as [Paint, Paint], rug: paint(rug), shade: paint(shade) }));
/** What stands in the middle of one, and what its window is like and looks out on. */
const HEARTS = 4;
const PANES = 4;
const VIEWS = 4;

class Hall {
  private t = 0;
  private day = 0;
  private beat = 0;
  private queue = 0;
  private nextOwn = 1;
  private lastDrop = -9;
  private marbles: Marble[] = [];
  private readonly rows: Row[] = [];
  private readonly way: Way;
  private wall: Field;
  /** When each thing was last struck, in beats. */
  private readonly struck = new Map<number, number>();
  private jar: Paint[] = [];
  private jars = 0;
  private readonly look: (typeof LOOKS)[number];
  private readonly heart: number;
  private readonly pane: number;
  private readonly outside: number;
  private readonly corner: number;
  /** It was built the other way round. */
  readonly turned: boolean;
  private readonly left: number;
  private readonly right: number;
  private readonly floor: number;
  private readonly rowTall = 37;
  private readonly full: number;
  private readonly seed: number;

  constructor(
    private readonly size: Size,
    seed: number,
    /** Which of the halls it is. */
    private readonly number: number,
  ) {
    this.seed = seed * 13 + number;
    this.look = LOOKS[kindAt(number, LOOKS.length, seed)]!;
    this.heart = kindAt(number, HEARTS, seed + 1);
    this.pane = kindAt(number, PANES, seed + 2);
    this.outside = kindAt(number, VIEWS, seed + 3);
    this.corner = kindAt(number, 3, seed + 6);
    this.turned = hash(number, seed + 7) > 0.5;
    const { width, height } = size;
    const wide = Math.min(width - 44, 330);
    this.left = Math.round((width - wide) / 2 + 8);
    this.right = this.left + wide - 16;
    this.floor = height - 15;
    const top = 26;
    const count = Math.max(2, Math.floor((this.floor - 50 - top - 6) / this.rowTall));
    for (let row = 0; row < count; row++) this.rows.push({ part: PARTS[kindAt(number * count + row, PARTS.length, seed + 4)]!, y: top + 12 + row * this.rowTall, side: row % 2 ? -1 : 1 });
    this.full = 63;
    this.way = this.lay();
    this.wall = this.room();
  }

  /** Between which columns there is room to walk. */
  get reach(): readonly [number, number] {
    const [from, to] = [Math.max(26, this.left - 10), Math.min(this.size.width - 26, this.right)];
    return this.turned ? [this.size.width - to, this.size.width - from] : [from, to];
  }
  get busy(): boolean {
    return this.marbles.length > 0;
  }

  /** The end of a row where the marble gets on, and the one where it gets off. */
  private ends({ side }: Row): [from: number, to: number] {
    const [low, high] = [this.left + 16, this.right - 12];
    return side > 0 ? [low, high] : [high, low];
  }

  /** The whole way down, worked out once: where a marble is, so many parts of a beat after it was let go. */
  private lay(): Way {
    const beats = LIFT + this.rows.length * ROW + 1;
    const [xs, ys] = [new Float32Array(beats * FINE + 1), new Float32Array(beats * FINE + 1)];
    const rings: Ring[] = [];
    const set = (beat: number, x: number, y: number) => {
      const index = Math.round(beat * FINE);
      xs[index] = x;
      ys[index] = y;
    };
    const first = this.rows[0]!;
    for (let part = 0; part <= LIFT * FINE; part++) {
      const share = part / (LIFT * FINE);
      const over = ease(share, 0.9, 1);
      set(part / FINE, this.left + over * 14, this.floor - 8 - (this.floor - 8 - first.y + 4) * Math.min(1, share / 0.92));
    }
    this.rows.forEach((row, index) => {
      const [from, to] = this.ends(row);
      const start = LIFT + index * ROW;
      const ring = (at: number, noise: Noise, step: number, loud: number, thing: number) => rings.push({ at: start + at, noise, step, loud, x: from + (to - from) * (at / 3.5), row: index, thing });
      for (let part = 0; part < ROW * FINE; part++) {
        const beat = part / FINE;
        if (beat >= 3.5) {
          // Off the end, and down on the next.
          const share = (beat - 3.5) / 0.5;
          const next = this.rows[index + 1];
          const [x, y] = next ? [this.ends(next)[0], next.y] : [this.jarAt.x, this.jarAt.y - 24];
          set(start + beat, to + (x - to) * share + row.side * Math.sin(share * Math.PI) * 5, row.y + 8 + (y - row.y - 8) * share * share);
          continue;
        }
        const share = beat / 3.5;
        let x = from + (to - from) * share;
        let y = row.y + share * 8;
        if (row.part === "bars") y -= Math.abs(Math.sin(beat * Math.PI * 2)) * 8;
        else if (row.part === "drums" || row.part === "frogs") y -= Math.abs(Math.sin((beat - 0.5) * Math.PI)) * (beat < 0.5 ? 0 : row.part === "frogs" ? 21 : 17);
        else if (row.part === "train") {
          const along = ease(beat, 0.4, 3.2);
          x = from + (to - from) * along;
          y = row.y + along * 8 - 7 * ease(beat, 0, 0.35) * (1 - ease(beat, 3.25, 3.5));
        }
        else if (row.part === "waves") y += Math.sin(share * Math.PI * 6) * 4 * Math.sin(share * Math.PI);
        else if (row.part === "loop") {
          // Along, round, along, round, along.
          const [one, two] = [from + (to - from) * 0.3, from + (to - from) * 0.7];
          const round = beat >= 0.75 && beat < 1.5 ? [one, (beat - 0.75) / 0.75] : beat >= 2 && beat < 2.75 ? [two, (beat - 2) / 0.75] : undefined;
          if (round) {
            const angle = round[1]! * Math.PI * 2;
            x = round[0]! + Math.sin(angle) * 11 * row.side;
            y = row.y + ((round[0]! - from) / (to - from)) * 8 - 11 + Math.cos(angle) * 11;
          } else {
            x = beat < 0.75 ? from + (one - from) * (beat / 0.75) : beat < 2 ? one + (two - one) * ((beat - 1.5) / 0.5) : two + (to - two) * ((beat - 2.75) / 0.75);
            y = row.y + ((x - from) / (to - from)) * 8;
          }
        } else if (row.part === "wheel" && beat >= 1 && beat < 2.5) {
          // It sits in a cup of the wheel for half a turn, over the top.
          const angle = Math.PI * ((beat - 1) / 1.5);
          const middle = (from + to) / 2;
          x = middle - Math.cos(angle) * 13 * row.side;
          y = row.y + 4 - Math.sin(angle) * 13;
        } else if (row.part === "wheel") {
          const middle = (from + to) / 2;
          x = beat < 1 ? from + (middle - 13 * row.side - from) * beat : middle + 13 * row.side + (to - middle - 13 * row.side) * (beat - 2.5);
          y = row.y + (beat < 1 ? beat * 4 : 4 + (beat - 2.5) * 4);
        }
        set(start + beat, x, y);
      }
      ring(0, "joint", 0, 0.25, 0);
      if (row.part === "bars") for (let bar = 0; bar < 6; bar++) ring(0.5 + bar * 0.5, "marble", [0, 2, 1, 3, 2, 4][(bar + index) % 6]!, 0.75, bar + 1);
      else if (row.part === "bells") for (let bell = 0; bell < 3; bell++) ring(1 + bell * 0.75, "bell", 2 + bell, 0.55, bell + 1);
      else if (row.part === "drums") for (let drum = 0; drum < 3; drum++) ring(0.5 + drum, "drop", drum, 0.6, drum + 1);
      else if (row.part === "wheel") for (let cup = 0; cup < 3; cup++) ring(1 + cup * 0.5, "clank", cup, 0.3, 1);
      else if (row.part === "harp") for (let string = 0; string < 8; string++) ring(0.75 + string * 0.25, "chime", [0, 2, 4, 1, 3, 5, 4, 6][(string + index) % 8]!, 0.34, string + 1);
      else if (row.part === "frogs") for (let frog = 0; frog < 3; frog++) ring(0.5 + frog, "bubble", frog * 2, 0.5, frog + 1);
      else if (row.part === "train") {
        ring(0.5, "steam", 0, 0.3, 1);
        for (let joint = 0; joint < 4; joint++) ring(1 + joint * 0.5, "joint", 0, 0.3, 2);
        ring(3.25, "bell", 5, 0.3, 3);
      } else if (row.part === "waves") for (let wing = 0; wing < 3; wing++) ring(1 + wing * 0.75, "marble", [4, 2, 5][wing]!, 0.55, wing + 1);
      else {
        ring(0.75, "spin", 0, 0.3, 1);
        ring(1.75, "bell", 4, 0.45, 3);
        ring(2, "spin", 0, 0.3, 2);
      }
    });
    for (let part = 0; part <= FINE; part++) set(beats - 1 + part / FINE, this.jarAt.x, this.jarAt.y - 24 + (part / FINE) * 18);
    rings.push({ at: beats - 0.5, noise: "chime", step: 5, loud: 0.5, x: this.jarAt.x, row: 99, thing: 0 });
    rings.sort((a, b) => a.at - b.at);
    return { xs, ys, rings, beats };
  }

  private get jarAt(): { x: number; y: number } {
    const last = this.rows[this.rows.length - 1]!;
    const x = this.ends(last)[1];
    return { x: last.side > 0 ? x + 6 : Math.max(this.left + 16, x - 2), y: this.floor };
  }

  /** Lets one go, as soon as it may. */
  ask(count: number): void {
    this.queue = Math.min(24, this.queue + count);
  }

  /** `here`: it is the one that is looked after. `off`: how far beside the screen it begins. */
  go({ t, dt, beat, say }: Moment, day: number, here: boolean, off: number): void {
    this.t = t;
    this.day = day;
    this.beat = beat;
    this.nextOwn -= dt;
    if (this.nextOwn < 0 && here) {
      this.nextOwn = 3 + hash(this.seed, Math.floor(t)) * 7;
      if (!this.queue && this.marbles.length < 5) this.queue++;
    }
    // One at a time, and only on a whole beat; two that follow each other are not to be on the same note.
    const whole = Math.floor(beat);
    if (this.queue && whole >= this.lastDrop + (this.queue > 6 ? 1 : 2)) {
      this.lastDrop = whole;
      this.queue--;
      this.marbles.push({ from: whole, colour: MARBLES[Math.floor(hash(whole, this.seed) * MARBLES.length)]!, next: 0 });
    }
    for (const marble of this.marbles) {
      for (let ring = this.way.rings[marble.next]; ring && ring.at <= beat - marble.from; ring = this.way.rings[++marble.next]) {
        this.struck.set(ring.row * 10 + ring.thing, beat);
        const side = (((this.turned ? this.size.width - ring.x : ring.x) + off) / this.size.width - 0.5) * 1.3;
        if (Math.abs(side) < 1) say(ring.noise, { step: ring.step, loud: ring.loud, side });
      }
      if (beat - marble.from >= this.way.beats) {
        this.jar.push(marble.colour);
        if (this.jar.length >= this.full) {
          this.jar = [];
          this.jars++;
          this.wall = this.room();
          if (here) say("glad");
        }
      }
    }
    this.marbles = this.marbles.filter(({ from }) => beat - from < this.way.beats);
  }

  /** The wall, with all that hangs on it and does not move. */
  private room(): Field {
    const { width, height } = this.size;
    const { floor, look } = this;
    return picture(width, height, (field) => {
      const random = dice(this.seed + 5);
      const [wall, light, shade] = look.inks;
      const WOOD = look.wood;
      field.rect(0, 0, width, height, wall);
      if (look.wall === "tiles") for (let y = 0; y < floor; y += 12) for (let x = 0; x < width; x += 12) {
        field.rect(x, y, 12, 1, shade);
        field.rect(x, y, 1, 12, shade);
        const kind = (x / 12 + y / 12) % 4;
        if (kind === 0) {
          field.shape([[x + 6, y + 2], [x + 11, y + 6], [x + 6, y + 11], [x + 2, y + 6]], light);
          field.rect(x + 5, y + 5, 3, 3, mix(wall, paint("#ffd98a"), 0.6));
        } else if (random() > 0.86) field.rect(x + 1, y + 1, 11, 11, mix(wall, light, 0.5));
      }
      if (look.wall === "paper") for (let x = 0; x < width; x += 18) {
        field.rect(x, 0, 9, floor, mix(wall, light, 0.35));
        for (let y = x % 36 ? 6 : 17; y < floor; y += 22) {
          field.disc(x + 4, y, 2, light);
          for (const [dx, dy] of [[-3, 0], [3, 0], [0, -3], [0, 3]] as const) field.put(x + 4 + dx, y + dy, mix(light, paint("#ffd98a"), 0.4));
          field.rect(x + 4, y + 5, 1, 6, light);
        }
      }
      if (look.wall === "plates") for (let y = 0; y < floor; y += 34) for (let x = (y % 68 ? -23 : 0); x < width; x += 46) {
        field.block(x, y, 46, 34, random() > 0.7 ? mix(wall, shade, 0.3) : wall, light, shade);
        for (const [dx, dy] of [[4, 4], [41, 4], [4, 29], [41, 29], [22, 4], [22, 29]] as const) field.rect(x + dx, y + dy, 2, 2, light);
      }
      if (look.wall === "brick") for (let y = 0; y < floor; y += 7) {
        for (let x = 0; x < width; x++) field.put(x, y, shade);
        for (let x = (y % 14 ? 0 : 8) - 2; x < width; x += 16) {
          field.rect(x, y, 1, 7, shade);
          if (random() > 0.84) field.rect(x + 1, y + 1, 15, 6, random() > 0.5 ? light : mix(wall, paint("#7a4a4a"), 0.4));
        }
      }
      // Panelling below, and boards to stand on.
      field.rect(0, floor - 47, width, 47, WOOD[0]);
      field.rect(0, floor - 49, width, 3, WOOD[1]);
      for (let x = 6; x < width; x += 24) {
        field.rect(x, floor - 42, 18, 34, WOOD[2]);
        field.rect(x + 1, floor - 41, 16, 32, mix(WOOD[0], WOOD[2], 0.4));
      }
      field.rect(0, floor - 4, width, 4, WOOD[2]);
      field.rect(0, floor, width, height, look.floor[0]);
      for (let y = floor; y < height; y += 5) {
        field.rect(0, y, width, 1, look.floor[1]);
        for (let x = (y * 13) % 41; x < width; x += 47) field.rect(x, y, 1, 5, look.floor[1]);
      }
      field.rect(width * 0.24, floor + 4, width * 0.52, height, look.rug);
      field.rect(width * 0.24, floor + 4, width * 0.52, 1, paint("#e8b06a"));
      // Pipes, along the ceiling and down.
      for (const [y, colour] of [[5, BRASS[2]], [11, paint("#7a8a94")]] as const) {
        field.rect(0, y, width, 4, colour);
        field.rect(0, y, width, 1, mix(colour, paint("#ffffff"), 0.4));
        for (let x = 24; x < width; x += 58) field.rect(x, y - 1, 5, 6, mix(colour, INK, 0.3));
      }
      // The pipes of the organ, on both sides of the window.
      const middle = (this.left + this.right) / 2;
      const reach = Math.min(58, width * 0.27) + 12;
      if (this.heart === 0) for (const side of [-1, 1]) for (let pipe = 0; pipe < 9; pipe++) {
        const x = Math.round(middle + side * (reach + pipe * 9)) - 3;
        if (x < this.left + 18 || x > this.right - 12) continue;
        const tall = 96 - pipe * 7;
        const brass = (colour: Paint) => mix(colour, wall, 0.4);
        field.rect(x, floor - 52 - tall, 7, tall, brass(BRASS[2]));
        field.rect(x + 1, floor - 52 - tall, 2, tall, brass(BRASS[0]));
        field.rect(x + 6, floor - 52 - tall, 1, tall, brass(BRASS[3]));
        field.oval(x + 3, floor - 52 - tall, 3, 1, brass(INK));
        field.rect(x + 1, floor - 68, 5, 4, brass(INK));
        field.rect(x + 1, floor - 64, 5, 1, brass(BRASS[1]));
      }
      field.rect(this.left + 12, floor - 54, this.right - this.left - 14, 5, WOOD[2]);
      field.rect(this.left + 12, floor - 55, this.right - this.left - 14, 1, WOOD[1]);
      const boiler = Math.round(middle - 34);
      if (this.heart === 0) {
        // The boiler that drives it all, with its dials.
        field.rect(boiler + 4, floor - 5, 60, 5, INK);
        for (let row = 0; row < 26; row++) {
          const round = row < 4 ? 4 - row : row > 21 ? row - 21 : 0;
          field.run(boiler + round, boiler + 68 - round, floor - 31 + row, row < 6 ? paint("#7a9a94") : row < 17 ? paint("#4f7470") : paint("#365350"));
        }
        for (const band of [10, 33, 57]) field.rect(boiler + band, floor - 31, 2, 26, BRASS[2]);
        for (let rivet = 0; rivet < 11; rivet++) field.put(boiler + 4 + rivet * 6, floor - 26, paint("#a9c9c2"));
        field.rect(boiler + 50, floor - 57, 7, 27, paint("#365350"));
        field.rect(boiler + 48, floor - 58, 11, 3, BRASS[0]);
        field.oval(boiler + 22, floor - 16, 8, 7, BRASS[2]);
        field.oval(boiler + 22, floor - 16, 6.4, 5.4, INK);
        for (const dial of [40, 50]) {
          field.disc(boiler + dial, floor - 17, 4, BRASS[0]);
          field.disc(boiler + dial, floor - 17, 3, paint("#fff6dc"));
        }
      } else if (this.heart === 1) {
        // A tank, with those in it who like to watch.
        field.rect(boiler - 16, floor - 8, 100, 8, WOOD[2]);
        field.rect(boiler - 14, floor - 46, 96, 39, BRASS[2]);
        field.rect(boiler - 14, floor - 46, 96, 2, BRASS[0]);
      } else if (this.heart === 2) {
        // Where the marbles come from: an oven, and whoever blows them.
        for (let row = 0; row < 46; row++) {
          const half = row < 20 ? 7 + row * 1.2 : 31;
          field.run(boiler + 34 - half, boiler + 34 + half, floor - 50 + row, row % 6 === 0 ? paint("#6a3428") : paint("#a8583c"));
          for (let brick = -3; brick < 4; brick++) if (Math.abs(brick * 9) < half) field.put(boiler + 34 + brick * 9 + (Math.floor(row / 6) % 2 ? 4 : 0), floor - 50 + row, paint("#6a3428"));
        }
        field.rect(boiler + 29, floor - 82, 10, 34, paint("#8a4a36"));
        field.rect(boiler + 27, floor - 84, 14, 4, paint("#a8583c"));
        field.oval(boiler + 34, floor - 14, 15, 12, INK);
        field.rect(boiler + 18, floor - 14, 32, 10, INK);
      } else {
        // A table with a small town on it, and small works in that.
        field.rect(boiler - 26, floor - 26, 120, 4, WOOD[1]);
        field.rect(boiler - 26, floor - 22, 120, 2, WOOD[2]);
        for (const leg of [-22, 84]) field.rect(boiler + leg, floor - 20, 5, 20, WOOD[2]);
        for (let dx = 0; dx < 118; dx++) field.rect(boiler - 25 + dx, floor - 27 - rough(dx / 17, this.seed) * 8, 1, 9, dx % 3 ? paint("#6fae52") : paint("#8cc465"));
        for (let house = 0; house < 9; house++) {
          const x = boiler - 19 + house * 12 + hash(house, this.seed) * 4;
          const tall = 6 + hash(house, this.seed + 1) * 9;
          field.rect(x, floor - 32 - tall, 8, tall + 3, paints("#fff0d8", "#e8a07a", "#9ac0d8", "#f0d080")[house & 3]!);
          for (let row = 0; row < 5; row++) field.run(x - 1 + row, x + 8 - row, floor - 33 - tall - row, paint("#b04a3c"));
          field.rect(x + 2, floor - 30 - tall, 2, 2, paint("#ffe27a"));
          field.rect(x + 5, floor - 30 - tall, 2, 2, paint("#ffe27a"));
        }
      }
      // Drawings of the machine, on blue.
      if (this.left > 40) {
        for (const [x, y] of [[7, 84], [12, 54]] as const) {
          field.rect(x, y, 32, 24, paint("#2f5f9a"));
          field.ring(x + 10, y + 12, 7, paint("#a8d0f0"));
          field.line(x + 17, y + 6, x + 28, y + 17, paint("#a8d0f0"));
          for (let row = 0; row < 4; row++) field.rect(x + 20, y + 4 + row * 3, 5 + ((row * 5) % 4), 1, paint("#a8d0f0"));
          field.put(x + 1, y + 1, paint("#ff6f6f"));
          field.put(x + 30, y + 1, paint("#ff6f6f"));
        }
        // Shelves: the jars that are full stand there.
        for (const [index, y] of [66, 96, 126].entries()) {
          const x = width - 44;
          field.rect(x, y + 20, 42, 3, WOOD[1]);
          field.rect(x, y + 23, 42, 1, WOOD[2]);
          for (let slot = 0; slot < 3; slot++) {
            const jar = index * 3 + slot;
            const [jx, jy] = [x + 2 + slot * 14, y + 6];
            if (jar < this.jars) {
              field.rect(jx, jy, 11, 14, paint("#bfe0e8"));
              for (let row = 0; row < 6; row++) for (let bead = 0; bead < 5; bead++) field.rect(jx + 1 + bead * 2, jy + 2 + row * 2, 2, 2, MARBLES[Math.floor(hash(jar * 40 + row, bead) * 7)]!);
              field.rect(jx + 1, jy - 2, 9, 2, BRASS[0]);
            } else if (hash(jar, 7) > 0.4) {
              const colour = paints("#c9604a", "#4a8a8a", "#d9a04a", "#8a6aa8")[jar & 3]!;
              if (jar % 3 === 0) for (let book = 0; book < 4; book++) field.rect(jx + book * 3, jy + 2 + (book % 2), 2, 12 - (book % 2), paints("#c9604a", "#e8c06a", "#5a8aa8", "#7aa86a")[book]!);
              else if (jar % 3 === 1) {
                field.rect(jx + 2, jy + 8, 7, 6, colour);
                for (let leaf = -2; leaf <= 2; leaf++) field.line(jx + 5, jy + 8, jx + 5 + leaf * 2.4, jy + Math.abs(leaf) * 2, paint("#6fae62"));
              } else {
                field.rect(jx + 1, jy + 5, 9, 9, colour);
                field.rect(jx + 2, jy + 6, 7, 5, paint("#ffe6b0"));
              }
            }
          }
        }
        // In the corner, where there is no clock: books, or something that grows.
        if (this.corner === 1) {
          const y = floor - 104;
          field.rect(8, y, 40, 99, WOOD[2]);
          for (let shelf = 0; shelf < 5; shelf++) {
            field.rect(10, y + 2 + shelf * 19, 36, 17, INK);
            for (let book = 0, x = 11; x < 43; book++) {
              const [wide, tall] = [2 + Math.floor(hash(shelf, book) * 3), 9 + Math.floor(hash(book, shelf + 5) * 7)];
              field.rect(x, y + 19 + shelf * 19 - tall, wide, tall, paints("#c9604a", "#e8c06a", "#5a8aa8", "#7aa86a", "#a87ab8", "#e8dcc4")[Math.floor(hash(shelf * 9, book) * 6)]!);
              x += wide + (hash(book, shelf + 9) > 0.85 ? 4 : 0);
            }
            field.rect(8, y + 19 + shelf * 19, 40, 2, WOOD[1]);
          }
        } else if (this.corner === 2) {
          field.shape([[16, floor - 26], [42, floor - 26], [38, floor - 5], [20, floor - 5]], paint("#c9704a"));
          field.rect(14, floor - 29, 30, 4, paint("#e8906a"));
          for (let leaf = 0; leaf < 11; leaf++) {
            const angle = -Math.PI * (0.08 + leaf * 0.084);
            const reach = 34 + hash(leaf, this.seed) * 34;
            for (let step = 0; step < reach; step++) {
              const share = step / reach;
              field.rect(29 + Math.cos(angle) * step * 0.7, floor - 28 + Math.sin(angle) * step * 1.3 + share * share * 26, 3 - share * 2, 2, leaf % 2 ? paint("#3f8a52") : paint("#6fb862"));
            }
          }
        }
        // Tools, each in its place.
        const bench = width - 42;
        for (let tool = 0; tool < 5; tool++) {
          field.rect(bench + tool * 8, floor - 78, 2, 13, WOOD[1]);
          field.rect(bench - 1 + tool * 8, floor - 81, 4, 4, tool % 2 ? paint("#c9d2dc") : paint("#8a98a8"));
        }
      }
    });
  }

  paint(field: Field): void {
    const { t } = this;
    field.lay(this.wall, 0, 0);
    const hour = hourAt(this.day);
    this.window(field, hour);
    this.clock(field);
    this.gears(field);
    if (this.heart === 0) this.fire(field);
    else this.warm(field);
    this.frame(field);
    this.lift(field);
    this.rows.forEach((row, index) => this.row(field, row, index));
    this.pot(field);
    for (const { from, colour } of this.marbles) {
      const place = (this.beat - from) * FINE;
      const index = clamp(Math.floor(place), 0, this.way.xs.length - 2);
      const share = place - index;
      const [x, y] = [this.way.xs[index]! + (this.way.xs[index + 1]! - this.way.xs[index]!) * share, this.way.ys[index]! + (this.way.ys[index + 1]! - this.way.ys[index]!) * share];
      field.disc(x, y - 2, 2.3, colour);
      field.put(x - 1, y - 3, paint("#ffffff"));
      field.put(x + 1, y - 1, mix(colour, INK, 0.4));
    }
    // Lamps, and at night little else.
    const { night } = hour;
    if (night > 0) field.veil(paint("#1a1038"), night * 0.36);
    const lamps = Math.max(2, Math.round(field.width / 130));
    for (let lamp = 0; lamp < lamps; lamp++) {
      const x = Math.round(((lamp + 0.5) / lamps) * field.width + Math.sin(t * 0.5 + lamp) * 1.2);
      field.rect(x, 0, 1, 15, INK);
      field.shape([[x - 6, 20], [x + 7, 20], [x + 3, 14], [x - 2, 14]], this.look.shade);
      field.rect(x - 2, 20, 5, 2, paint("#fff6cf"));
      field.glow(x, 23, 46 + night * 26, paint("#ffd58a"), 0.3 + night * 0.4);
    }
    this.cat(field);
    // Dust in the light.
    for (let mote = 0; mote < 26; mote++) field.tint(wrap(hash(mote, 1) * field.width + Math.sin(t * 0.2 + mote) * 20, field.width), wrap(hash(mote, 2) * field.height - t * 1.4, field.height), paint("#fff0c9"), 0.18 + 0.16 * Math.sin(t + mote));
  }

  /** What stands in the middle of it, where that isn't the boiler. */
  private warm(field: Field): void {
    const left = Math.round((this.left + this.right) / 2 - 34);
    const { floor, t, beat, seed } = this;
    if (this.heart === 1) {
      const [x, y, wide, tall] = [left - 12, floor - 44, 92, 35];
      for (let row = 0; row < tall; row++) field.rect(x, y + row, wide, 1, mix(paint("#5fd0e0"), paint("#1f6a96"), row / tall));
      for (let dx = 0; dx < wide; dx++) field.rect(x + dx, y + tall - 4 - rough(dx / 9, seed) * 4, 1, 4 + rough(dx / 9, seed) * 4, paint("#f0dca0"));
      for (let weed = 0; weed < 7; weed++) for (let row = 0; row < 10 + hash(weed, seed) * 14; row++) field.rect(x + 6 + weed * 13 + Math.sin(t * 1.3 + row / 4 + weed) * 2, y + tall - 6 - row, 2, 1, weed % 2 ? paint("#3f9a6a") : paint("#6fc05a"));
      for (let fish = 0; fish < 7; fish++) {
        const go = wrap(t * (4 + fish) + fish * 40, (wide - 14) * 2);
        const right = go < wide - 14;
        const fx = x + 6 + (right ? go : (wide - 14) * 2 - go);
        const fy = y + 6 + hash(fish, seed) * (tall - 18) + Math.sin(t * 1.7 + fish) * 2;
        const colour = paints("#ff8a3c", "#ffd34d", "#ff6f8a", "#fff4e0", "#8af0c0")[fish % 5]!;
        field.oval(fx, fy, 3, 2, colour);
        field.rect(fx + (right ? -5 : 4), fy - 1, 2, 3, colour);
        field.put(fx + (right ? 2 : -2), fy, INK);
      }
      for (let bead = 0; bead < 6; bead++) field.put(x + wide - 12 + Math.sin(t * 3 + bead) * 1.5, y + tall - 6 - wrap(t * 13 + bead * 5, tall - 6), paint("#e6fbff"));
      field.rect(x + 3, y + 2, 1, tall - 8, paint("#d6fbff"));
      field.glow(x + wide / 2, y + 12, 58, paint("#7de8ff"), 0.3);
    } else if (this.heart === 2) {
      for (let flame = 0; flame < 15; flame++) {
        const tall = 3 + hash(flame, Math.floor(t * 9)) * 12;
        field.rect(left + 20 + flame * 2, floor - 4 - tall, 2, tall, flame % 3 ? paint("#ff8a3c") : paint("#ffe27a"));
      }
      field.glow(left + 34, floor - 12, 58, paint("#ff8a3c"), 0.5 + 0.1 * Math.sin(t * 9));
      // One turns the pipe, and there is a marble in every breath.
      const blow = wrap(beat / 8, 1);
      const x = left + 82;
      field.rect(x, floor - 16, 11, 12, paint("#4a7a9a"));
      field.rect(x + 1, floor - 25, 9, 9, paint("#e8c49a"));
      field.rect(x, floor - 28, 11, 4, paint("#c9504a"));
      field.put(x + 2, floor - 21, INK);
      field.rect(x + 1, floor - 4, 3, 4, INK);
      field.rect(x + 7, floor - 4, 3, 4, INK);
      field.line(x, floor - 19, x - 22, floor - 15, paint("#c9d2dc"));
      const colour = MARBLES[Math.floor(hash(Math.floor(beat / 8), seed) * MARBLES.length)]!;
      field.disc(x - 24, floor - 15, 1 + blow * 5, mix(paint("#ffd07a"), colour, blow));
      field.put(x - 25 - blow, floor - 17 - blow, paint("#ffffff"));
      field.glow(x - 24, floor - 15, 17, paint("#ffb35a"), 0.7 * (1 - blow) + 0.1);
    } else {
      // The train on the table goes round, and there is weather.
      for (let coach = 0; coach < 4; coach++) {
        const go = wrap(t * 13 - coach * 9, 236);
        const x = left - 24 + (go < 118 ? go : 236 - go);
        if (go < 118) field.rect(x - 3, floor - 31, 7, 4, coach ? paints("#4a8ac0", "#f0b83c", "#5fa070")[coach - 1]! : INK);
        if (!coach && go < 118) for (let puff = 0; puff < 4; puff++) field.disc(x - puff * 3, floor - 34 - puff * 2, 1 + puff * 0.5, paint("#f4ecf0"));
      }
      for (let light = 0; light < 9; light++) field.glow(left - 15 + light * 12, floor - 39, 8, paint("#ffe27a"), 0.4);
      const x = left + 34 + Math.sin(t * 0.3) * 40;
      field.oval(x, floor - 66, 12, 4, paint("#f4ecf6"));
      field.oval(x - 4, floor - 69, 6, 4, paint("#ffffff"));
      for (let drop = 0; drop < 7; drop++) field.put(x - 9 + drop * 3, floor - 60 + wrap(t * 26 + drop * 7, 18), paint("#a8d0ff"));
    }
  }

  private window(field: Field, hour: ReturnType<typeof hourAt>): void {
    // High up behind it all, with the day going by in it.
    const [cx, cy, r] = [Math.round(field.width / 2), Math.round(Math.min(field.height * 0.36, 128)), Math.round(Math.min(58, field.width * 0.27))];
    const { t, pane, outside, look, seed } = this;
    const WOOD = look.wood;
    const view = this.view ?? (this.view = new Field(r * 2 + 1, r * 2 + 1));
    view.sky(stopsOf(hour, 0.6));
    stars(view, t, hour.night, { seed: 3 + seed, every: 120 });
    sunAndMoon(view, this.day, r * 1.7);
    for (let index = 0; index < 3; index++) cloud(view, wrap(index * 67 + t * 1.6, r * 2 + 70) - 35, r * (0.5 + index * 0.28), 13 + index * 4, index + 3 + seed, mix(paint("#ffffff"), hour.sky[2], 0.1 + hour.night * 0.6), mix(paint("#ffffff"), hour.sky[1], 0.3 + hour.night * 0.4), mix(hour.sky[1], hour.sky[0], 0.3));
    const near = (colour: Paint) => mix(colour, hour.air, 0.3 + hour.night * 0.25);
    if (outside === 0) for (let x = 0; x < view.width; x++) {
      const tall = 12 + hash(Math.floor(x / 9), 2 + seed) * 22;
      view.rect(x, view.height - tall - 12, 1, tall + 12, near(paint("#4a4a7a")));
      if (hour.night > 0.3 && x % 3 === 1) for (let y = 0; y < tall; y += 4) if (hash(x, y) > 0.55) view.put(x, view.height - tall - 9 + y, paint("#ffd98a"));
    } else if (outside === 1) {
      // The sea, and who is on it.
      const top = r * 1.32;
      for (let y = Math.round(top); y < view.height; y++) for (let x = 0; x < view.width; x++) view.put(x, y, near(Math.sin(x / 5 + y * 2 + t * 1.6) > 0.8 ? paint("#d6f4ff") : mix(paint("#5fb0d8"), paint("#1f5a90"), (y - top) / r)));
      const boat = wrap(t * 3, view.width + 50) - 25;
      view.shape([[boat - 11, top + 9], [boat + 12, top + 9], [boat + 8, top + 14], [boat - 8, top + 14]], near(paint("#c9604a")));
      view.shape([[boat, top - 14], [boat, top + 7], [boat + 11, top + 7]], near(paint("#fff6e6")));
      view.shape([[boat - 1, top - 9], [boat - 1, top + 7], [boat - 8, top + 7]], near(paint("#ffe0c0")));
    } else if (outside === 2) for (let x = 0; x < view.width; x++) {
      const [far, close] = [r * 0.95 - rough(x / 19, seed) * r * 0.6, r * 1.55 - rough(x / 11, seed + 1) * r * 0.32];
      view.rect(x, far, 1, view.height, near(paint("#7a86b8")));
      if (far < r * 0.74) view.rect(x, far, 1, (r * 0.74 - far) * 0.8 + 1, near(paint("#f4f8ff")));
      view.rect(x, close, 1, view.height, near(paint("#3f6a58")));
      if (x % 5 === 0) view.shape([[x, close - 9], [x + 4, close + 4], [x - 3, close + 4]], near(paint("#2f5648")));
    } else {
      // Another hall, and another window in that.
      view.rect(0, r * 1.2, view.width, r, near(paint("#6a4a5a")));
      for (let house = 0; house < 5; house++) {
        const x = house * r * 0.44;
        const top = r * (1.25 - hash(house, seed) * 0.5);
        view.rect(x, top, r * 0.4, r * 2, near(paints("#8a5a5a", "#5a6a8a", "#8a7a5a")[house % 3]!));
        view.shape([[x - 2, top], [x + r * 0.42, top], [x + r * 0.2, top - r * 0.22]], near(paint("#4a3a56")));
        for (let row = 0; row < 3; row++) view.rect(x + r * 0.13, top + 6 + row * 13, 6, 7, hash(house, row) < 0.3 + hour.night * 0.5 ? paint("#ffd98a") : near(paint("#3a3a5a")));
        const smoke = wrap(t * 0.2 + house / 5, 1);
        view.disc(x + r * 0.3 + smoke * 7, top - r * 0.2 - smoke * 24, 1 + smoke * 4, mix(paint("#f4ecf0"), hour.sky[1], smoke));
      }
    }
    // Round, or three with arches, or with corners, or as wide as the wall allows.
    const open = (dx: number, dy: number): boolean => {
      if (pane === 0) return dx * dx + dy * dy <= r * r;
      if (pane === 1) {
        const third = r * 0.68;
        const x = Math.abs(wrap(dx + third * 1.5, third) - third / 2);
        return Math.abs(dx) < third * 1.5 && x < third * 0.42 && dy < r * 0.86 && (dy > -r * 0.55 || (dy + r * 0.55) ** 2 + x * x < (third * 0.42) ** 2);
      }
      if (pane === 2) return Math.abs(dy) < r * 0.88 && Math.abs(dx) + Math.abs(dy) * 0.55 < r;
      return Math.abs(dx) <= r && Math.abs(dy) < r * 0.66;
    };
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const inside = open(dx, dy);
      if (inside && open(dx - 2, dy) && open(dx + 2, dy) && open(dx, dy - 2) && open(dx, dy + 2)) {
        const bar = pane === 0 ? Math.abs(dx) < 1 || Math.abs(dy) < 1 || Math.abs(Math.hypot(dx, dy) - r * 0.45) < 0.6 || Math.abs(Math.abs(dx) - Math.abs(dy)) < 1 : pane === 2 ? Math.abs(dy) < 1 || wrap(dx + r, 19) < 1 : wrap(dy + r, 21) < 1 || (pane === 3 && wrap(dx + r, 24) < 1);
        field.put(cx + dx, cy + dy, bar ? WOOD[2] : view.at(dx + r, dy + r));
      } else if (inside) field.put(cx + dx, cy + dy, open(dx - 1, dy) && open(dx, dy - 1) ? WOOD[1] : WOOD[2]);
    }
  }
  private view: Field | undefined;

  private clock(field: Field): void {
    if (this.left < 60 || this.corner) return;
    const WOOD = this.look.wood;
    const [x, y] = [16, this.floor - 96];
    field.rect(x, y, 26, 90, WOOD[2]);
    field.rect(x + 2, y + 2, 22, 86, WOOD[0]);
    field.shape([[x - 2, y], [x + 28, y], [x + 13, y - 9]], WOOD[1]);
    field.disc(x + 13, y + 14, 9.5, BRASS[0]);
    field.disc(x + 13, y + 14, 8, paint("#fff6dc"));
    const hour = this.day;
    field.line(x + 13, y + 14, x + 13 + Math.sin(hour * 48 * Math.PI) * 6, y + 14 - Math.cos(hour * 48 * Math.PI) * 6, INK);
    field.line(x + 13, y + 14, x + 13 + Math.sin(hour * 4 * Math.PI) * 4, y + 14 - Math.cos(hour * 4 * Math.PI) * 4, INK);
    field.rect(x + 6, y + 28, 14, 50, INK);
    // It swings with the beat.
    const swing = Math.sin(this.beat * Math.PI) * 4;
    field.line(x + 13, y + 28, x + 13 + swing, y + 66, BRASS[0]);
    field.disc(x + 13 + swing, y + 68, 3.6, BRASS[0]);
    field.put(x + 12 + swing, y + 67, BRASS[1]);
  }

  private gears(field: Field): void {
    const gear = (cx: number, cy: number, r: number, teeth: number, turn: number, colour: Paint) => {
      const [light, dark] = [mix(colour, paint("#ffffff"), 0.35), mix(colour, INK, 0.45)];
      for (let tooth = 0; tooth < teeth; tooth++) {
        const angle = turn + (tooth / teeth) * Math.PI * 2;
        field.line(cx + Math.cos(angle) * (r - 1), cy + Math.sin(angle) * (r - 1), cx + Math.cos(angle) * (r + 3), cy + Math.sin(angle) * (r + 3), colour, 3);
      }
      field.disc(cx, cy, r, colour);
      field.ring(cx, cy, r - 1, light);
      field.disc(cx, cy, r * 0.68, dark);
      for (let spoke = 0; spoke < 5; spoke++) {
        const angle = turn + (spoke / 5) * Math.PI * 2;
        field.line(cx, cy, cx + Math.cos(angle) * r * 0.76, cy + Math.sin(angle) * r * 0.76, colour, 2);
      }
      field.disc(cx, cy, r * 0.24, light);
    };
    // They go on by one tooth every beat, as in a watch.
    const step = Math.floor(this.beat) + ease(this.beat % 1, 0, 0.3);
    const x = this.left - 6;
    gear(x - 4, 42, 15, 16, (step / 16) * Math.PI * 2, paint("#b07a3a"));
    gear(x + 17, 28, 8, 9, (-step / 9) * Math.PI * 2 + 0.2, paint("#8a94a4"));
    const low = this.right + 8;
    gear(low, this.floor - 30, 19, 20, (-step / 20) * Math.PI * 2, paint("#a06a34"));
    gear(low - 25, this.floor - 16, 9, 10, (step / 10) * Math.PI * 2, paint("#c99a4c"));
  }

  /** What burns in the boiler, and what comes out at the top. */
  private fire(field: Field): void {
    const boiler = Math.round((this.left + this.right) / 2 - 34);
    const { floor, t, beat } = this;
    for (let flame = 0; flame < 9; flame++) {
      const tall = 2 + hash(flame, Math.floor(t * 9)) * 6;
      field.rect(boiler + 17 + flame * 1.2, floor - 11 - tall, 2, tall, flame % 3 ? paint("#ff8a3c") : paint("#ffe27a"));
    }
    field.glow(boiler + 22, floor - 14, 28, paint("#ff8a3c"), 0.45 + 0.1 * Math.sin(t * 9));
    for (const [dial, speed] of [[40, 0.5], [50, 0.9]] as const) {
      const angle = Math.sin(beat * speed) * 1.1 + Math.sin(t * 13) * 0.1 - Math.PI / 2;
      field.line(boiler + dial, floor - 17, boiler + dial + Math.cos(angle) * 2.4, floor - 17 + Math.sin(angle) * 2.4, paint("#d8402f"));
    }
    // One puff on the first beat of every bar.
    const since = wrap(beat, 4);
    if (since < 2.4) for (let puff = 0; puff < 6; puff++) {
      const [px, py, r] = [boiler + 53 + Math.sin(puff * 2 + since * 2) * 4, floor - 60 - since * 11 - puff * 2.4, 2 + since * 2.2];
      for (let row = -r; row <= r; row++) for (let dx = -r; dx <= r; dx++) if (dx * dx + row * row < r * r && dither(px + dx, py + row) > since * 0.42) field.tint(px + dx, py + row, paint("#f4ecf0"), 0.32);
    }
  }

  private frame(field: Field): void {
    const top = this.rows[0]!.y - 8;
    for (const x of [this.left + 11, Math.round((this.left + this.right) / 2), this.right - 4]) {
      field.rect(x, top, 3, this.floor - top, BRASS[2]);
      field.rect(x, top, 1, this.floor - top, BRASS[0]);
      field.rect(x - 2, this.floor - 2, 7, 2, BRASS[3]);
    }
  }

  private lift(field: Field): void {
    const { left: x, floor } = this;
    const top = this.rows[0]!.y - 10;
    field.rect(x - 5, top, 1, floor - top, BRASS[2]);
    field.rect(x + 5, top, 1, floor - top, BRASS[2]);
    const every = 14;
    const up = wrap((this.beat * (floor - 8 - top - 6)) / (LIFT * 0.92), every);
    for (let y = floor - 4 - up; y > top; y -= every) {
      field.rect(x - 3, y, 7, 1, BRASS[1]);
      field.put(x - 4, y - 1, BRASS[1]);
      field.put(x + 4, y - 1, BRASS[1]);
      field.rect(x, y - every, 1, every, BRASS[3]);
    }
    for (const y of [top, floor - 4]) {
      field.disc(x, y, 5, BRASS[2]);
      field.disc(x, y, 3, BRASS[0]);
    }
  }

  private hit(row: number, thing: number): number {
    const ago = this.beat - (this.struck.get(row * 10 + thing) ?? -99);
    return ago < 0.6 ? 1 - ago / 0.6 : 0;
  }

  private track(field: Field, from: number, to: number, y: (share: number) => number): void {
    const count = Math.abs(to - from);
    for (let step = 0; step <= count; step++) {
      const x = from + Math.sign(to - from) * step;
      const row = Math.round(y(step / count)) + 1;
      field.put(x, row, BRASS[1]);
      field.put(x, row + 1, BRASS[0]);
      field.put(x, row + 2, step % 9 === 0 ? BRASS[3] : BRASS[2]);
      if (step % 9 === 0) field.rect(x, row + 2, 1, 3, BRASS[3]);
    }
  }

  private row(field: Field, row: Row, index: number): void {
    const [from, to] = this.ends(row);
    const middle = (from + to) / 2;
    const at = (beat: number) => from + (to - from) * (beat / 3.5);
    const { y, side, part } = row;
    if (part === "bars") {
      for (let bar = 0; bar < 6; bar++) {
        const beat = 0.5 + bar * 0.5;
        const hit = this.hit(index, bar + 1);
        const [x, top] = [Math.round(at(beat)), Math.round(y + (beat / 3.5) * 8 + 1 + hit * 2)];
        const colour = BARS[(bar + index) % BARS.length]!;
        field.rect(x - 8, top, 17, 4, mix(colour, paint("#ffffff"), hit * 0.7));
        field.rect(x - 8, top + 3, 17, 1, mix(colour, INK, 0.4));
        field.put(x - 6, top + 1, paint("#ffffff"));
        field.put(x + 6, top + 1, paint("#ffffff"));
        field.rect(x - 1, top + 4, 2, 6, BRASS[3]);
        if (hit) field.glow(x, top, 16, colour, hit * 0.8);
      }
      this.track(field, from - side * 4, Math.round(at(0.26)), (share) => y + share * 1);
      field.line(from, y + 11, to, y + 19, BRASS[2], 2);
      return;
    }
    if (part === "drums") {
      this.track(field, from - side * 4, Math.round(at(0.34)), (share) => y + share);
      for (let drum = 0; drum < 3; drum++) {
        const beat = 0.5 + drum;
        const hit = this.hit(index, drum + 1);
        const [x, top] = [Math.round(at(beat)), Math.round(y + (beat / 3.5) * 8 + 1 + hit * 2)];
        const colour = paints("#e8604a", "#4a8ac0", "#e8b04a")[drum]!;
        field.rect(x - 11, top + 1, 23, 12, colour);
        field.rect(x + 7, top + 1, 5, 12, mix(colour, INK, 0.35));
        for (let lace = 0; lace < 4; lace++) field.line(x - 10 + lace * 6, top + 2, x - 7 + lace * 6, top + 12, paint("#ffeccc"));
        field.oval(x, top + 1, 12, 2, paint("#fff4e0"));
        field.rect(x - 11, top + 12, 23, 1, BRASS[0]);
        if (hit) for (let ring = 0; ring < 2; ring++) field.ring(x, top, 8 + (1 - hit) * 14 + ring * 4, mix(colour, paint("#ffffff"), 0.6));
      }
      this.track(field, Math.round(at(3.1)), to + side * 2, (share) => y + 7 + share);
      return;
    }
    if (part === "harp") {
      this.track(field, from - side * 4, to + side * 2, (share) => y + share * 8);
      const [one, two] = [at(0.6), at(2.7)];
      field.line(one, y - 24, two, y - 12, BRASS[0], 2);
      field.rect(one - 1, y - 24, 3, 25, BRASS[2]);
      for (let string = 0; string < 8; string++) {
        const beat = 0.75 + string * 0.25;
        const hit = this.hit(index, string + 1);
        const x = Math.round(at(beat));
        const top = y - 23 + ((beat - 0.6) / 2.1) * 12;
        const foot = y + (beat / 3.5) * 8;
        for (let line = Math.round(top); line < foot; line++) field.put(x + Math.sin(this.beat * 50 + line) * hit * 1.6 * Math.sin(((line - top) / (foot - top)) * Math.PI), line, hit ? paint("#ffffff") : BARS[string % BARS.length]!);
        if (hit) field.glow(x, y - 6, 13, BARS[string % BARS.length]!, hit * 0.8);
      }
      return;
    }
    if (part === "frogs") {
      this.track(field, from - side * 4, Math.round(at(0.34)), (share) => y + share);
      for (let frog = 0; frog < 3; frog++) {
        const beat = 0.5 + frog;
        const hit = this.hit(index, frog + 1);
        const [x, top] = [Math.round(at(beat)), Math.round(y + (beat / 3.5) * 8 + 1 + hit * 3)];
        const green = paints("#7ac84e", "#4fae8a", "#c9c04a")[(frog + index) % 3]!;
        field.rect(x - 9, y + (beat / 3.5) * 8 + 13, 19, 2, BRASS[0]);
        field.rect(x, y + (beat / 3.5) * 8 + 15, 1, 5, BRASS[3]);
        field.oval(x, top + 8, 9, 5, green);
        field.rect(x - 8, top + 3 - hit * 2, 17, 3, green);
        field.rect(x - 7, top + 6 - hit * 2, 15, 1 + hit * 3, hit ? paint("#d8486a") : mix(green, INK, 0.5));
        for (const eye of [-5, 5]) {
          field.disc(x + eye, top + 1 - hit * 2, 2.4, green);
          field.rect(x + eye - 1, top - hit * 2, 2, 2, hit > 0.5 ? green : INK);
        }
        for (const foot of [-9, 6]) field.rect(x + foot, top + 11, 4, 2, mix(green, INK, 0.25));
      }
      this.track(field, Math.round(at(3.1)), to + side * 2, (share) => y + 7 + share);
      return;
    }
    if (part === "train") {
      this.track(field, from - side * 4, to + side * 2, (share) => y + 3 + share * 8);
      const since = this.beat - (this.struck.get(index * 10 + 1) ?? -99) + 0.5;
      // There with it, and back without.
      const along = since < 3.6 ? ease(since, 0.4, 3.2) : 1 - ease(since, 3.7, 5.6);
      const x = from + (to - from) * along;
      const top = y + along * 8;
      field.rect(x - 6, top - 4, 13, 6, paint("#4a8ac0"));
      field.rect(x - 7, top - 5, 15, 2, paint("#7ab4e0"));
      const engine = x + side * 15;
      field.rect(engine - 6, top - 5, 13, 7, paint("#d8483a"));
      field.rect(engine - side * 5 - 2, top - 10, 5, 8, paint("#a8342c"));
      field.rect(engine + side * 3 - 1, top - 10, 3, 6, INK);
      for (const wheel of [x - 4, x + 4, engine - 4, engine + 4]) field.disc(wheel, top + 2, 1.8, BRASS[1]);
      if (since < 3.5) for (let puff = 0; puff < 4; puff++) field.disc(engine + side * (3 - puff * 5), top - 13 - puff * 2 - wrap(this.t * 6, 2), 1.5 + puff * 0.7, paint("#f4ecf0"));
      field.rect(to - side * 4, y - 12, 1, 24, BRASS[3]);
      field.disc(to - side * 4, y - 13, 2.6, this.hit(index, 3) ? paint("#7ae08a") : paint("#ff5f6f"));
      return;
    }
    if (part === "bells") {
      this.track(field, from - side * 4, to + side * 2, (share) => y + share * 8);
      field.rect(Math.min(at(0.8), at(2.7)), y - 21, Math.abs(at(2.7) - at(0.8)), 2, BRASS[0]);
      for (let bell = 0; bell < 3; bell++) {
        const beat = 1 + bell * 0.75;
        const hit = this.hit(index, bell + 1);
        const x = at(beat) + Math.sin(this.beat * Math.PI * 4) * hit * 4;
        const r = 7 - bell;
        const top = y - 18;
        for (let line = 0; line < r * 1.7; line++) field.run(x - r * (0.45 + (line / (r * 1.7)) ** 2 * 0.6), x + r * (0.45 + (line / (r * 1.7)) ** 2 * 0.6), top + line, line > r * 1.4 ? BRASS[1] : BRASS[0]);
        field.put(x - r * 0.4, top + 3, paint("#ffffff"));
        field.disc(x - Math.sin(this.beat * Math.PI * 4) * hit * 2, top + r * 1.8, 1.4, BRASS[3]);
        if (hit) field.glow(x, top + 5, 21, paint("#ffe9a0"), hit * 0.85);
      }
      return;
    }
    if (part === "waves") {
      this.track(field, from - side * 4, to + side * 2, (share) => y + clamp(share) * 8 + Math.sin(share * Math.PI * 6) * 4 * Math.sin(share * Math.PI));
      // Paper mills, that it brushes by.
      for (let wing = 0; wing < 3; wing++) {
        const x = at(1 + wing * 0.75);
        const hit = this.hit(index, wing + 1);
        const top = y - 12;
        field.rect(x, top, 1, 14, BRASS[3]);
        const turn = this.t * 0.8 + wing + (hit ? (1 - hit) ** 2 * 9 : 0);
        for (let blade = 0; blade < 6; blade++) {
          const angle = turn + (blade / 6) * Math.PI * 2;
          const colour = BARS[(wing * 2 + index + (blade & 1)) % BARS.length]!;
          field.shape([[x, top], [x + Math.cos(angle) * 9, top + Math.sin(angle) * 9], [x + Math.cos(angle + 0.7) * 6, top + Math.sin(angle + 0.7) * 6]], colour);
        }
        field.disc(x, top, 1.3, paint("#ffffff"));
        if (hit) field.glow(x, top, 19, paint("#fff0c0"), hit * 0.6);
      }
      return;
    }
    if (part === "loop") {
      this.track(field, from - side * 4, to + side * 2, (share) => y + share * 8);
      for (const [thing, share] of [[1, 0.3], [2, 0.7]] as const) {
        const [cx, cy] = [from + (to - from) * share, y + share * 8 - 13];
        for (let step = 0; step < 90; step++) {
          const angle = (step / 90) * Math.PI * 2;
          field.put(cx + Math.sin(angle) * 14, cy + Math.cos(angle) * 14, step % 9 ? BRASS[0] : BRASS[3]);
          field.put(cx + Math.sin(angle) * 15, cy + Math.cos(angle) * 15, BRASS[2]);
        }
        const hit = this.hit(index, thing);
        if (hit) field.glow(cx, cy, 26, paint("#ffe9a0"), hit * 0.45);
      }
      const hit = this.hit(index, 3);
      const swing = Math.sin(this.beat * Math.PI * 4) * hit * 3;
      field.rect(middle, y - 21, 1, 7, BRASS[3]);
      for (let line = 0; line < 9; line++) field.run(middle + swing - 2 - line * 0.4, middle + swing + 3 + line * 0.4, y - 15 + line, line > 7 ? BRASS[1] : BRASS[0]);
      if (hit) field.glow(middle, y - 10, 19, paint("#ffe9a0"), hit * 0.8);
      return;
    }
    // The wheel.
    this.track(field, from - side * 4, Math.round(middle - side * 17), (share) => y + share * 4);
    this.track(field, Math.round(middle + side * 17), to + side * 2, (share) => y + 4 + share * 4);
    const turn = (this.beat / 3) * Math.PI * 2 * side;
    field.ring(middle, y + 2, 13, BRASS[2]);
    field.ring(middle, y + 2, 12, BRASS[0]);
    for (let cup = 0; cup < 6; cup++) {
      const angle = turn + (cup / 6) * Math.PI * 2;
      const [x, top] = [middle + Math.cos(angle) * 13, y + 2 + Math.sin(angle) * 13];
      field.line(middle, y + 2, x, top, BRASS[2]);
      field.rect(x - 3, top + 1, 7, 2, paint("#c9604a"));
      field.put(x - 3, top, paint("#c9604a"));
      field.put(x + 3, top, paint("#c9604a"));
    }
    field.disc(middle, y + 2, 3, BRASS[1]);
  }

  /** The jar at the end of it. */
  private pot(field: Field): void {
    const { x, y } = this.jarAt;
    const [wide, tall] = [23, 30];
    const left = Math.round(x - wide / 2);
    for (let row = 0; row < tall; row++) for (let dx = 0; dx < wide; dx++) field.tint(left + dx, y - 1 - row, paint("#c9ecf5"), 0.34);
    const across = 7;
    this.jar.forEach((colour, index) => {
      const row = Math.floor(index / across);
      const bx = left + 2 + (index % across) * 3 - (row % 2 ? 0 : 0) + (row % 2);
      field.rect(bx, y - 3 - row * 3, 2, 2, colour);
      field.put(bx, y - 3 - row * 3, mix(colour, paint("#ffffff"), 0.6));
    });
    field.rect(left - 1, y - tall, 1, tall, paint("#eafcff"));
    field.rect(left + wide, y - tall, 1, tall, paint("#a8d5e2"));
    field.rect(left - 2, y - tall - 1, wide + 4, 2, paint("#eafcff"));
    field.rect(left + 2, y - tall + 4, 1, tall - 10, paint("#ffffff"));
    field.rect(left - 1, y - 1, wide + 2, 1, paint("#a8d5e2"));
    const hit = this.hit(99, 0);
    if (hit) field.glow(x, y - 14, 26, paint("#ffffff"), hit * 0.6);
  }

  private cat(field: Field): void {
    if (this.left < 40) return;
    // It has a shelf of its own, and follows what rolls.
    const [x, y] = [field.width - 26, 58];
    const [coat, light] = ([paints("#e8924a", "#ffd0a0"), paints("#3a3444", "#f4eee6"), paints("#d9d0c4", "#a89a8a"), paints("#8a8fa8", "#dfe4f0")][kindAt(this.number, 4, 5)] ?? []) as [Paint, Paint];
    field.rect(x - 14, y, 32, 2, this.look.wood[1]);
    field.oval(x + 3, y - 4, 8, 5, coat);
    field.disc(x - 5, y - 9, 4.4, coat);
    field.rect(x - 9, y - 15, 2, 3, coat);
    field.rect(x - 3, y - 15, 2, 3, coat);
    field.rect(x - 7, y - 7, 3, 2, light);
    const last = this.marbles[0];
    const look = last ? Math.sign(this.way.ys[clamp(Math.floor((this.beat - last.from) * FINE), 0, this.way.ys.length - 1)]! - 70) : 0;
    const sleepy = !last && Math.sin(this.t * 0.4) > 0.2;
    for (const eye of [-8, -4]) field.rect(x + eye, y - 10 + (sleepy ? 1 : look), sleepy ? 2 : 1, sleepy ? 1 : 2, INK);
    for (let tail = 0; tail < 13; tail++) field.rect(x + 10 + Math.sin(this.beat * Math.PI * 0.5 + tail / 5) * tail * 0.22, y + tail - 2, 2, 1, tail > 10 ? light : coat);
  }
}

/** What is between two halls: an arch, with the pipes going through. */
const ARCH = 78;
/** How long the glove stays in one, in seconds. */
const TEND = [62, 40] as const;

class Works implements Show {
  day: number;
  private t = 0;
  private beat = 0;
  private steps: number | undefined;
  private way: number;
  /** The hall it looks after, and for how long. */
  private hall: number;
  private tend: number;
  private readonly long: number;
  private readonly halls: Pieces<Hall>;
  private readonly actor: Actor;
  private readonly beside: Field;

  constructor(
    private readonly size: Size,
    glove: Glove,
    private readonly seed: number,
    day?: number,
  ) {
    this.day = day ?? 0.05 + hash(seed, 77) * 0.1;
    this.long = size.width + ARCH;
    this.beside = new Field(size.width, size.height);
    this.halls = new Pieces((index) => new Hall(size, seed, index), 4);
    this.hall = Math.floor(hash(seed, 5) * 800);
    this.tend = TEND[0] + hash(seed, 6) * TEND[1];
    this.way = this.hall * this.long;
    const along = () => {
      const [from, to] = this.halls.at(this.hall).reach;
      return this.hall * this.long + from + hash(seed, Math.floor(this.t * 3)) * (to - from);
    };
    this.actor = new Actor(
      glove,
      [
        { mood: "glance", for: 1.6, at: along, odds: 2 },
        { mood: "hammer", for: 4.7, at: along, odds: 2 },
        { mood: "read", for: 9, at: along },
        { mood: "wiggle", for: 2, at: along, odds: 2 },
        { mood: "habit", for: 1, at: along },
        { mood: "yoyo", for: 5.6, at: along },
        { mood: "watch", for: 5, at: along },
        { mood: "sleep", for: 12, at: along, odds: 0.5 },
      ],
      { x: this.way + size.width * 0.6, seed },
    );
  }

  get glove() {
    return { x: this.actor.x - this.way, y: this.size.height - 9 };
  }

  poke(): void {
    this.actor.act("five");
  }

  go(moment: Moment): void {
    const { t, dt, work } = moment;
    const { width } = this.size;
    this.t = t;
    this.beat = moment.beat;
    this.day += dt / 460;
    this.actor.go(moment, { side: clamp((this.actor.x - this.way) / width - 0.5, -0.5, 0.5) * 0.8 });
    this.tend -= dt;
    if (this.tend < 0) {
      this.hall++;
      this.tend = TEND[0] + hash(this.seed, this.hall) * TEND[1] + this.long / this.actor.pace;
    }
    // Between two halls the screen goes with it; in one it shows the whole of that.
    const home = this.hall * this.long;
    const goal = this.actor.x > home + 20 ? home : clamp(this.actor.x - width * 0.4, home - this.long, home);
    const go = (goal - this.way) * (1 - Math.exp(-dt * 0.7));
    this.way += clamp(go, -70 * dt, 70 * dt);
    if (this.steps !== undefined) this.halls.at(Math.round(this.way / this.long)).ask(Math.max(0, work.steps - this.steps));
    this.steps = work.steps;
    const here = Math.round(this.way / this.long);
    for (const [hall, at, index] of this.halls.between(this.way, width, this.long)) hall.go(moment, this.day, index === here, at);
  }

  paint(field: Field, away: boolean): void {
    const { t, size, way, actor } = this;
    const { night } = hourAt(this.day);
    for (const [hall, at, index] of this.halls.between(way, size.width, this.long)) {
      if (Math.round(at) === 0 && !hall.turned) hall.paint(field);
      else {
        if (at + size.width > 0) {
          hall.paint(this.beside);
          if (hall.turned) field.stamp(this.beside, at, 0, { flip: true });
          else field.lay(this.beside, at, 0);
        }
        this.arch(field, Math.round(at) + size.width, index, night);
      }
    }
    if (!away) actor.paint(field, this.glove.y, { x: this.glove.x, wash: paint("#1a1038"), share: night * 0.14 });
    // Somebody has left a ladder, or a cart, close by.
    for (let index = Math.floor(way / this.long); index <= Math.floor(way / this.long) + 1; index++) {
      const x = (index * this.long + size.width + ARCH / 2 - way) * 1.4 - size.width * 0.2;
      if (x < -60 || x > size.width + 60) continue;
      for (const rail of [-13, 13]) field.line(x + rail * 0.6, size.height - 150, x + rail, size.height, INK, 4);
      for (let rung = 0; rung < 8; rung++) field.rect(x - 9 - rung * 0.6, size.height - 142 + rung * 19, 20 + rung, 3, INK);
      field.glow(x + 20, 30 + Math.sin(t) * 2, 40, paint("#ffd58a"), 0.2);
    }
  }

  private arch(field: Field, x: number, index: number, night: number): void {
    if (x > field.width || x + ARCH < 0) return;
    const { height } = field;
    const [stone, light, shade] = paints("#6a5a6e", "#8f7c92", "#4a3e52") as [Paint, Paint, Paint];
    const floor = height - 15;
    const middle = x + ARCH / 2;
    field.rect(x, 0, ARCH, height, stone);
    for (let y = 0; y < floor; y += 13) for (let block = 0; block < 4; block++) field.block(x + block * 20 - (y % 26 ? 10 : 0), y, 20, 13, stone, light, shade);
    for (const side of [0, ARCH - 1]) field.rect(x + side, 0, 1, floor, shade);
    // One sees through it to a stair, with somebody's lamp on it.
    for (let row = 0; row < 92; row++) {
      const half = row < 26 ? 26 * Math.sqrt(1 - ((26 - row) / 26) ** 2) : 26;
      field.run(middle - half - 3, middle + half + 3, floor - 92 + row, light);
      field.run(middle - half, middle + half, floor - 92 + row, paint("#241a30"));
    }
    for (let step = 0; step < 9; step++) field.rect(middle - 24 + step * 5, floor - 6 - step * 7, 26 - Math.max(0, step * 5 - 22), 7, step % 2 ? paint("#4a3a56") : paint("#5a4866"));
    field.glow(middle + 6, floor - 60, 40, paint("#ffd58a"), 0.7);
    field.rect(middle + 5, floor - 64, 3, 5, paint("#fff0c0"));
    field.rect(x, floor, ARCH, 15, paint("#7a6a72"));
    field.rect(x, floor, ARCH, 1, light);
    // The belt that takes them on, for who knows whom.
    const belt = floor - 104;
    field.rect(x, belt, ARCH, 3, INK);
    for (let roll = 0; roll < 8; roll++) field.disc(x + 5 + roll * 10, belt + 4, 2.4, BRASS[roll % 2 ? 2 : 0]);
    for (let one = 0; one < 4; one++) field.disc(x + wrap(one * 21 + this.beat * 5, ARCH), belt - 3, 2.3, MARBLES[(one + index) % MARBLES.length]!);
    field.rect(middle - 19, belt - 26, 39, 13, paint("#2f5f5a"));
    field.rect(middle - 19, belt - 26, 39, 1, paint("#7ab8a8"));
    letters(field, `HALL ${index % 1_000}`, middle - 15, belt - 22, paint("#fff0c0"));
    for (const [y, colour] of [[5, BRASS[2]], [11, paint("#7a8a94")]] as const) {
      field.rect(x, y, ARCH, 4, colour);
      field.rect(x, y, ARCH, 1, mix(colour, paint("#ffffff"), 0.4));
    }
    if (night > 0) for (let y = 0; y < height; y++) for (let dx = 0; dx < ARCH; dx++) field.tint(x + dx, y, paint("#1a1038"), night * 0.3);
  }
}

export const WORKS: Scene<"works"> = {
  id: "works",
  name: "The works",
  about: "A machine for marbles that goes on from hall to hall, and in no two of them is it the same. It plays along with the music.",
  work: "Every step that is done lets a marble go.",
  begin: (size, glove, seed, day) => new Works(size, glove, seed, day),
};
