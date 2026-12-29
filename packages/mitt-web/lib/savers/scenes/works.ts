import { Actor } from "../actor";
import { clamp, dice, dither, ease, Field, hash, mix, paint, paints, picture, wrap, type Paint } from "../field";
import { cloud, hourAt, stars, stopsOf, sunAndMoon } from "../light";
import type { Moment, Scene, Show, Size } from "../scene";
import type { Glove } from "../../mitt/gloves";
import type { Noise } from "../noises";

// The works. A machine for marbles that takes up a whole wall: every step
// that is done lets one go, and it rolls, hops and rings its way down into a
// jar. All of it is measured in beats, so that it plays along with the music.
// Every so often the glove takes one piece out and puts another in.

type Part = "bars" | "loop" | "bells" | "drums" | "waves" | "wheel";
const PARTS: ReadonlyArray<Part> = ["bars", "wheel", "bells", "loop", "drums", "waves"];

const BRASS = paints("#e0a848", "#ffdc8a", "#a06a2a", "#5e3a1c") as [Paint, Paint, Paint, Paint];
const WOOD = paints("#8a5638", "#b07a4e", "#5e3828") as [Paint, Paint, Paint];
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
  part: Part;
  readonly y: number;
  readonly side: 1 | -1;
}

class Works implements Show {
  private t = 0;
  private beat = 0;
  private steps: number | undefined;
  private queue = 0;
  private nextOwn = 2;
  private lastDrop = -9;
  private marbles: Marble[] = [];
  private readonly rows: Row[] = [];
  private way: Way;
  private wall: Field;
  /** When each thing was last struck, in beats. */
  private readonly struck = new Map<number, number>();
  private jar: Paint[] = [];
  private jars = 0;
  private change = 190;
  private changing: { at: number; readonly row: number } | undefined;
  private dust = -9;
  private dusty = 0;
  private readonly actor: Actor;
  private readonly left: number;
  private readonly right: number;
  private readonly floor: number;
  private readonly rowTall = 37;
  private readonly full: number;

  constructor(
    private readonly size: Size,
    glove: Glove,
    private readonly seed: number,
  ) {
    const { width, height } = size;
    const wide = Math.min(width - 44, 330);
    this.left = Math.round((width - wide) / 2 + 8);
    this.right = this.left + wide - 16;
    this.floor = height - 15;
    const top = 26;
    const count = Math.max(2, Math.floor((this.floor - 50 - top - 6) / this.rowTall));
    for (let row = 0; row < count; row++) this.rows.push({ part: PARTS[(row + Math.floor(hash(seed, 1) * 6)) % PARTS.length]!, y: top + 12 + row * this.rowTall, side: row % 2 ? -1 : 1 });
    this.full = 63;
    this.way = this.lay();
    this.wall = this.room();
    const [from, to] = [Math.max(26, this.left - 10), Math.min(width - 26, this.right)];
    const along = () => from + hash(seed, Math.floor(this.t * 3)) * (to - from);
    this.actor = new Actor(
      glove,
      [
        { mood: "glance", for: 1.6, at: along, odds: 2 },
        { mood: "hammer", for: 4.7, at: along },
        { mood: "read", for: 9, at: along },
        { mood: "wiggle", for: 2, at: along, odds: 2 },
        { mood: "habit", for: 1, at: along },
        { mood: "yoyo", for: 5.6, at: along },
        { mood: "sleep", for: 15, at: () => from, odds: 0.6 },
      ],
      { x: width * 0.6, seed },
    );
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
        else if (row.part === "drums") y -= Math.abs(Math.sin((beat - 0.5) * Math.PI)) * (beat < 0.5 ? 0 : 17);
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
      else if (row.part === "waves") for (let wing = 0; wing < 3; wing++) ring(1 + wing * 0.75, "marble", [4, 2, 5][wing]!, 0.55, wing + 1);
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

  get glove() {
    return { x: this.actor.x, y: this.floor + 6 };
  }

  poke(): void {
    this.actor.act("five");
  }

  go(moment: Moment): void {
    const { t, dt, beat, work, say } = moment;
    this.t = t;
    this.beat = beat;
    this.actor.go(moment, { side: (this.actor.x / this.size.width - 0.5) * 0.8 });
    if (this.steps !== undefined) this.queue = Math.min(24, this.queue + Math.max(0, work.steps - this.steps));
    this.steps = work.steps;
    this.nextOwn -= dt;
    if (this.nextOwn < 0) {
      this.nextOwn = 3 + hash(this.seed, Math.floor(t)) * 7;
      if (!this.queue && this.marbles.length < 5) this.queue++;
    }
    // One at a time, and only on a whole beat; two that follow each other are not to be on the same note.
    const whole = Math.floor(beat);
    if (this.queue && !this.changing && this.change > 0 && whole >= this.lastDrop + (this.queue > 6 ? 1 : 2)) {
      this.lastDrop = whole;
      this.queue--;
      this.marbles.push({ from: whole, colour: MARBLES[Math.floor(hash(whole, this.seed) * MARBLES.length)]!, next: 0 });
    }
    for (const marble of this.marbles) {
      for (let ring = this.way.rings[marble.next]; ring && ring.at <= beat - marble.from; ring = this.way.rings[++marble.next]) {
        this.struck.set(ring.row * 10 + ring.thing, beat);
        say(ring.noise, { step: ring.step, loud: ring.loud, side: (ring.x / this.size.width - 0.5) * 1.3 });
      }
      if (beat - marble.from >= this.way.beats) {
        this.jar.push(marble.colour);
        if (this.jar.length >= this.full) {
          this.jar = [];
          this.jars++;
          this.wall = this.room();
          say("glad");
        }
      }
    }
    this.marbles = this.marbles.filter(({ from }) => beat - from < this.way.beats);
    // Now and then one piece is changed for another, when nothing is on its way.
    this.change -= dt;
    if (this.change < 0 && !this.changing && !this.marbles.length) {
      this.changing = { at: 0, row: Math.floor(hash(this.seed, Math.floor(t)) * this.rows.length) };
      this.actor.act("hammer");
    }
    if (this.changing) {
      const before = this.changing.at;
      this.changing.at += dt / 4.6;
      if (before < 0.6 && this.changing.at >= 0.6) {
        const row = this.rows[this.changing.row]!;
        const others = PARTS.filter((part) => part !== row.part && !this.rows.some((one, index) => one.part === part && Math.abs(index - this.changing!.row) === 1));
        row.part = others[Math.floor(hash(this.seed, Math.floor(t) + 5) * others.length)] ?? "bars";
        this.way = this.lay();
        this.dust = t;
        this.dusty = this.changing.row;
        say("set", { loud: 0.7 });
      }
      if (this.changing.at >= 1) {
        this.changing = undefined;
        this.change = 150 + hash(this.seed, Math.floor(t) + 6) * 90;
      }
    }
  }

  /** The wall, with all that hangs on it and does not move. */
  private room(): Field {
    const { width, height } = this.size;
    const { floor } = this;
    return picture(width, height, (field) => {
      const random = dice(this.seed + 5);
      const [wall, light, shade] = paints("#5a3f58", "#6d4e68", "#4a3249") as [Paint, Paint, Paint];
      field.rect(0, 0, width, height, wall);
      for (let y = 0; y < floor; y += 7) {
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
      field.rect(0, floor, width, height, paint("#a8714a"));
      for (let y = floor; y < height; y += 5) {
        field.rect(0, y, width, 1, paint("#7d4f34"));
        for (let x = (y * 13) % 41; x < width; x += 47) field.rect(x, y, 1, 5, paint("#7d4f34"));
      }
      field.rect(width * 0.24, floor + 4, width * 0.52, height, paint("#8a3a4a"));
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
      for (const side of [-1, 1]) for (let pipe = 0; pipe < 9; pipe++) {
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
      // The boiler that drives it all, with its dials.
      const boiler = Math.round(middle - 34);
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
        // Tools, each in its place.
        const bench = width - 42;
        for (let tool = 0; tool < 5; tool++) {
          field.rect(bench + tool * 8, floor - 78, 2, 13, WOOD[1]);
          field.rect(bench - 1 + tool * 8, floor - 81, 4, 4, tool % 2 ? paint("#c9d2dc") : paint("#8a98a8"));
        }
      }
    });
  }

  paint(field: Field, away: boolean): void {
    const { t } = this;
    field.stamp(this.wall, 0, 0);
    const hour = hourAt(0.05 + t / 700);
    this.window(field, hour);
    this.clock(field);
    this.gears(field);
    this.fire(field);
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
    if (night > 0) for (let y = 0; y < field.height; y++) for (let x = 0; x < field.width; x++) field.tint(x, y, paint("#1a1038"), night * 0.36);
    const lamps = Math.max(2, Math.round(field.width / 130));
    for (let lamp = 0; lamp < lamps; lamp++) {
      const x = Math.round(((lamp + 0.5) / lamps) * field.width + Math.sin(t * 0.5 + lamp) * 1.2);
      field.rect(x, 0, 1, 15, INK);
      field.shape([[x - 6, 20], [x + 7, 20], [x + 3, 14], [x - 2, 14]], paint("#3f7a6a"));
      field.rect(x - 2, 20, 5, 2, paint("#fff6cf"));
      field.glow(x, 23, 46 + night * 26, paint("#ffd58a"), 0.3 + night * 0.4);
    }
    this.cat(field);
    if (!away) this.actor.paint(field, this.floor + 6, { wash: paint("#1a1038"), share: night * 0.14 });
    // Dust in the light.
    for (let mote = 0; mote < 26; mote++) field.tint(wrap(hash(mote, 1) * field.width + Math.sin(t * 0.2 + mote) * 20, field.width), wrap(hash(mote, 2) * field.height - t * 1.4, field.height), paint("#fff0c9"), 0.18 + 0.16 * Math.sin(t + mote));
    const gone = t - this.dust;
    if (gone < 1.1) {
      const row = this.rows[this.dusty]!;
      for (let puff = 0; puff < 24; puff++) field.disc(this.left + hash(puff, 1) * (this.right - this.left), row.y + 4 - gone * 11 * hash(puff, 2) - hash(puff, 3) * 14, 5 * (1 - gone * 0.85), paint("#f3e2cf"));
    }
  }

  private window(field: Field, hour: ReturnType<typeof hourAt>): void {
    // Round, high up behind it all, with the day going by in it.
    const [cx, cy, r] = [Math.round(field.width / 2), Math.round(Math.min(field.height * 0.36, 128)), Math.round(Math.min(58, field.width * 0.27))];
    const view = this.view ?? (this.view = new Field(r * 2 + 1, r * 2 + 1));
    view.sky(stopsOf(hour, 0.6));
    stars(view, this.t, hour.night, { seed: 3, every: 120 });
    sunAndMoon(view, 0.05 + this.t / 700, r * 1.7);
    for (let index = 0; index < 3; index++) cloud(view, wrap(index * 67 + this.t * 1.6, r * 2 + 70) - 35, r * (0.5 + index * 0.28), 13 + index * 4, index + 3, mix(paint("#ffffff"), hour.sky[2], 0.1 + hour.night * 0.6), mix(paint("#ffffff"), hour.sky[1], 0.3 + hour.night * 0.4), mix(hour.sky[1], hour.sky[0], 0.3));
    for (let x = 0; x < view.width; x++) {
      const tall = 12 + hash(Math.floor(x / 9), 2) * 22;
      view.rect(x, view.height - tall - 12, 1, tall + 12, mix(paint("#4a4a7a"), hour.air, 0.35));
      if (hour.night > 0.3 && x % 3 === 1) for (let y = 0; y < tall; y += 4) if (hash(x, y) > 0.55) view.put(x, view.height - tall - 9 + y, paint("#ffd98a"));
    }
    for (let dy = -r; dy <= r; dy++) {
      const half = Math.floor(Math.sqrt(r * r - dy * dy));
      for (let dx = -half; dx <= half; dx++) field.put(cx + dx, cy + dy, view.at(dx + r, dy + r));
    }
    for (const [ring, colour] of [[r, WOOD[2]], [r + 1, WOOD[1]], [r + 2, WOOD[0]], [r + 3, WOOD[2]]] as const) field.ring(cx, cy, ring, colour);
    for (let spoke = 0; spoke < 4; spoke++) {
      const angle = (spoke * Math.PI) / 4;
      field.line(cx - Math.cos(angle) * r, cy - Math.sin(angle) * r, cx + Math.cos(angle) * r, cy + Math.sin(angle) * r, WOOD[2]);
    }
    field.ring(cx, cy, r * 0.45, WOOD[2]);
  }
  private view: Field | undefined;

  private clock(field: Field): void {
    if (this.left < 60) return;
    const [x, y] = [16, this.floor - 96];
    field.rect(x, y, 26, 90, WOOD[2]);
    field.rect(x + 2, y + 2, 22, 86, WOOD[0]);
    field.shape([[x - 2, y], [x + 28, y], [x + 13, y - 9]], WOOD[1]);
    field.disc(x + 13, y + 14, 9.5, BRASS[0]);
    field.disc(x + 13, y + 14, 8, paint("#fff6dc"));
    const hour = 0.05 + this.t / 700;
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
    const gone = this.changing?.row === index ? this.changing.at : 0;
    // The one that is changed goes up to the ceiling, and the new one comes down.
    if (gone > 0 && gone < 0.6 && dither(gone * 40, index) < ease(gone, 0.1, 0.6)) return;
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
    const [coat, light] = paints("#e8924a", "#ffd0a0") as [Paint, Paint];
    field.rect(x - 14, y, 32, 2, WOOD[1]);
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

export const WORKS: Scene<"works"> = {
  id: "works",
  name: "The works",
  about: "A machine for marbles across a whole wall. It plays along with the music, and it is never the same machine for long.",
  work: "Every step that is done lets a marble go.",
  begin: (size, glove, seed) => new Works(size, glove, seed),
};
