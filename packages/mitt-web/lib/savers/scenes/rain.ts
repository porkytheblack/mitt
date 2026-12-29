import { Actor, type Errand } from "../actor";
import { clamp, cloudy, dice, dither, ease, Field, hash, mix, noise, paint, paints, picture, rough, wrap, type Paint } from "../field";
import { letters } from "../letters";
import { hourAt, stars, type Hour } from "../light";
import { kindAt, Pieces } from "../pieces";
import type { Moment, Scene, Show, Size } from "../scene";
import type { Glove } from "../../mitt/gloves";
import type { Mood } from "../../mitt/moods";
import { fireworks, landmark, STANDS, type Stand } from "./roofs";

// Rain on the roofs. The glove goes over the roofs of a city that has no end,
// from one to the next, and on nearly every one of them there is somebody. It
// pours, it snows, it eases off, now and then there are fireworks. Every step
// that is done, somebody puts a lamp on.

const NIGHT = paints("#0c0a24", "#241443", "#5c2458", "#a8416a") as [Paint, Paint, Paint, Paint];
const INK = paint("#0d0b1e");
const NEON = paints("#ff4f9a", "#45e6ff", "#ffc93c", "#7dff9a", "#b57aff", "#ff7a45");
const GLASS = paints("#ffdf94", "#ffc46a", "#fff2c9", "#ffb0a0", "#a8e8ff");

interface Pane {
  readonly x: number;
  readonly y: number;
  /** When somebody put the lamp on. */
  lit?: number;
}
interface Sign {
  readonly x: number;
  readonly y: number;
  readonly colour: Paint;
  readonly kind: "word" | "bowl" | "arrow" | "cat" | "ring" | "fish" | "moon";
  readonly text: string;
}
/** A piece of the town over there. */
interface Block {
  readonly field: Field;
  readonly panes: ReadonlyArray<Pane>;
  readonly signs: ReadonlyArray<Sign>;
  readonly tops: ReadonlyArray<readonly [x: number, y: number, wide: number]>;
}
/** A roof, with the one behind it a plank away. */
interface Roof {
  readonly field: Field;
  readonly pools: Float32Array;
  readonly stand: Stand;
  readonly gap: boolean;
  /** Where the box that hums is. */
  readonly box: number | undefined;
}

/** How long a piece of each is, and how much of the way it goes by. */
const FAR = { long: 300, near: 0.16 } as const;
const MID = { long: 260, near: 0.42 } as const;
const ROOF = 236;
const GAP = 30;
/** How long the clouds are before they come round again. */
const LONG = 640;
/** How long one kind of weather lasts, in seconds. */
const FRONT = 170;
type Weather = "rain" | "snow" | "clear";

const WORDS = ["MITT", "HOTEL", "NOODLES", "TEA", "OPEN", "24H", "CINEMA", "BOOKS", "JAZZ", "BATHS", "PEARS", "RECORDS", "SOUP", "KEYS", "UMBRELLAS", "PIANOS", "CAKE", "ROOMS", "MAPS", "KITES", "TOYS", "SOCKS", "LAMPS", "GLOVES", "RADIO", "PLANTS", "NIGHT BUS", "CHESS", "HATS", "PIZZA"];

class Rain implements Show {
  day: number;
  private t = 0;
  private beat = 0;
  private steps: number | undefined;
  private flash = -99;
  private nextThunder = 60;
  private hum = 5;
  /** Where the left of the screen is on the way, and where the glove goes next. */
  private way: number;
  private stop: number;
  private white = 0;
  private deep: Field;
  private deepAt = -99;
  private readonly clouds: Float32Array;
  private readonly far: Pieces<Field>;
  private readonly mid: Pieces<Block>;
  private readonly roofs: Pieces<Roof>;
  private readonly actor: Actor;
  private readonly roof: number;

  constructor(
    private readonly size: Size,
    glove: Glove,
    private readonly seed: number,
    day?: number,
  ) {
    this.day = day ?? 0.7 + hash(seed, 77) * 0.1;
    const { width, height } = size;
    this.roof = Math.round(height - Math.max(42, height * 0.17));
    this.deep = new Field(width, height);
    // Too much to work out anew for every picture.
    const high = Math.round(this.roof * 0.66);
    this.clouds = new Float32Array(LONG * high);
    for (let y = 0; y < high; y++) for (let x = 0; x < LONG; x++) {
      const thick = (at: number) => cloudy(at / 58, y / 21, seed) * 0.68 + cloudy(at / 19, y / 9, seed + 3) * 0.32;
      const seam = clamp((x - LONG + 130) / 130);
      this.clouds[y * LONG + x] = thick(x) * (1 - seam) + thick(x - LONG) * seam;
    }
    this.far = new Pieces((index) => this.skyline(index), Math.ceil(width / FAR.long) + 4);
    this.mid = new Pieces((index) => this.houses(index), Math.ceil(width / MID.long) + 4);
    this.roofs = new Pieces((index) => this.laid(index), Math.ceil(width / ROOF) + 4);
    this.stop = Math.floor(hash(seed, 9) * 900);
    // Each does it where there is a reason for it.
    const moods = new Map<Mood, number>(STANDS.map((stand) => [stand.mood, stand.for]));
    this.actor = new Actor(
      glove,
      [...moods].map(([mood, long]): Errand => ({ mood, for: long, at: () => this.spot(), when: () => this.standAt(this.stop).mood === mood })),
      { x: this.stop * ROOF - 34, seed },
    );
    this.way = this.actor.x - width * 0.34;
  }

  private standAt(index: number): Stand {
    return STANDS[kindAt(index, STANDS.length, this.seed)]!;
  }
  /** Where the middle of what is on a roof is. */
  private middleOf(index: number): number {
    return index * ROOF + (ROOF - GAP) * 0.5 + (hash(index, this.seed) - 0.5) * 26;
  }
  /** Beside the next that there is something on; the one after that is next. */
  private spot(): number {
    const index = this.stop++;
    return this.middleOf(index) + this.standAt(index).aside;
  }

  private get front(): { readonly kind: Weather; readonly much: number; readonly round: number } {
    const at = this.t / FRONT + hash(this.seed, 41);
    const round = Math.floor(at);
    const roll = round === 0 ? 0 : hash(round, this.seed + 42);
    return { kind: roll < 0.55 ? "rain" : roll < 0.76 ? "snow" : "clear", much: Math.min(1, Math.sin((at - round) * Math.PI) * 3), round };
  }
  /** How hard it comes down, 0 to 1. */
  private get fall(): number {
    const { kind, much } = this.front;
    return kind === "clear" ? 0 : clamp((rough(this.t / 95 + 3, this.seed) - 0.3) * 2.3 + 0.1) * much;
  }

  private skyline(index: number): Field {
    return picture(FAR.long, this.roof, (field) => {
      const random = dice(this.seed * 31 + index);
      for (const [level, colour] of [[0.58, "#40204f"], [0.44, "#331b48"]] as const) for (let x = -8; x < field.width; ) {
        const [wide, tall] = [12 + random() * 22, field.height * level * (0.42 + rough(index * 3 + x / 100, this.seed + 6) * 0.9)];
        const top = field.height - tall;
        const body = paint(colour);
        field.rect(x, top, wide, tall, body);
        if (random() > 0.7) {
          field.rect(x + wide / 2 - 1, top - 20, 2, 20, body);
          field.put(x + wide / 2, top - 21, paint("#ff5a6a"));
        } else if (random() > 0.6) field.shape([[x, top], [x + wide, top], [x + wide, top - 9]], body);
        for (let row = 0; row < tall / 5; row++) for (let column = 0; column < (wide - 3) / 3; column++) if (random() > 0.78) field.put(x + 2 + column * 3, top + 4 + row * 5, mix(paint("#ffc98a"), body, random() * 0.7));
        x += wide + random() * 3;
      }
    });
  }

  private houses(index: number): Block {
    const [panes, signs, tops] = [[] as Pane[], [] as Sign[], [] as (readonly [number, number, number])[]];
    const field = picture(MID.long, this.roof, (into) => {
      const random = dice(this.seed * 17 + index);
      let house = Math.floor(hash(index, this.seed + 2) * 90);
      for (let x = 0; x < into.width - 20; house++) {
        const left = into.width - x;
        const wide = left < 72 ? left - 2 : Math.round(38 + random() * 34);
        // Some parts of the town are higher than others.
        const tall = Math.round(into.height * (0.22 + rough(index * 2.6 + x / 100, this.seed + 12) * 0.56) + (house % 3 === 1 ? 18 : 0));
        const top = into.height - tall;
        const body = paints("#241a3e", "#2b1b3c", "#1e2145", "#301f42", "#1c2a48", "#38203a")[house % 6]!;
        const side = mix(body, INK, 0.45);
        into.rect(x, top, wide, tall, body);
        into.rect(x + wide - 7, top, 7, tall, side);
        into.rect(x - 1, top - 3, wide + 2, 3, mix(body, paint("#8a5a9a"), 0.35));
        tops.push([x - 1, top - 3, wide + 2]);
        // What stands on the roofs over there.
        const what = random();
        const pale = mix(body, paint("#7a4a5a"), 0.35);
        if (what > 0.78) {
          into.rect(x + 8, top - 21, 17, 13, pale);
          into.shape([[x + 7, top - 21], [x + 26, top - 21], [x + 16, top - 28]], side);
          for (const leg of [9, 23]) into.rect(x + leg, top - 9, 1, 7, side);
        } else if (what > 0.56) {
          into.rect(x + 12, top - 25, 1, 23, side);
          for (let bar = 0; bar < 4; bar++) into.rect(x + 7 + bar, top - 23 + bar * 4, 11 - bar * 2, 1, side);
        } else if (what > 0.4) {
          // A dome.
          for (let row = 0; row < 14; row++) into.run(x + wide / 2 - 14 * Math.sqrt(1 - (row / 14) ** 2), x + wide / 2 + 14 * Math.sqrt(1 - (row / 14) ** 2), top - 3 - row, row > 9 ? pale : side);
          into.rect(x + wide / 2, top - 24, 1, 8, side);
        } else if (what > 0.24) {
          // Gables, one behind the other.
          for (let gable = 0; gable + 12 < wide; gable += 13) into.shape([[x + gable, top - 2], [x + gable + 13, top - 2], [x + gable + 13, top - 14]], gable % 2 ? pale : side);
        } else for (let box = 0; box < 3; box++) into.rect(x + 5 + box * 11, top - 8, 8, 6, side);
        const signed = random() > 0.25;
        const round = random() > 0.8;
        for (let row = 0; row < Math.floor((tall - 12) / 11); row++) for (let column = 0; column < Math.floor((wide - 14) / 9); column++) {
          const [px, py] = [x + 5 + column * 9, top + 8 + row * 11];
          if (signed && row < 2) continue;
          into.rect(px - 1, py - 1, 7, 8, side);
          into.rect(px, py, 5, 6, mix(paint("#3d3a6e"), body, 0.35));
          into.put(px + 1, py + 1, paint("#5a5590"));
          if (round) for (const [dx, dy] of [[0, 0], [4, 0]] as const) into.put(px + dx, py + dy, side);
          if (random() > 0.82) into.rect(px, py + 7, 6, 3, mix(body, paint("#6d6488"), 0.5));
          panes.push({ x: px, y: py, ...(hash(px + index * 300, py) < 0.17 ? { lit: -99 } : {}) });
        }
        if (signed) {
          const text = WORDS[house % WORDS.length]!;
          const size = text.length * 8 < wide - 10 ? 2 : 1;
          if (text.length * 4 < wide - 8) signs.push({ x: Math.round(x + (wide - 7 - (text.length * 4 - 1) * size) / 2), y: top + 8, colour: NEON[house % NEON.length]!, kind: "word", text });
        }
        if (random() > 0.45) {
          const kinds = ["bowl", "arrow", "cat", "ring", "fish", "moon"] as const;
          signs.push({ x: Math.min(into.width - 16, x + wide - 4), y: top + 26 + Math.round(random() * 14), colour: NEON[(house * 3 + 1) % NEON.length]!, kind: kinds[house % kinds.length]!, text: "" });
        }
        x += wide + (random() > 0.55 ? 9 : 2);
      }
    });
    return { field, panes, signs, tops };
  }

  /** A roof as it was built. What lives there is painted every time. */
  private laid(index: number): Roof {
    const { height } = this.size;
    const { roof, seed } = this;
    const look = Math.floor(hash(index, seed + 21) * 4);
    const [wall, light, shade] = [paints("#3a2c50", "#6a5078", "#241a38"), paints("#5a3440", "#8a5a5c", "#3a222e"), paints("#2c3a58", "#54688c", "#1c2540"), paints("#46405a", "#7a7290", "#2c283c")][look]! as [Paint, Paint, Paint];
    const gap = hash(index, seed + 22) > 0.4;
    const wide = gap ? ROOF - GAP : ROOF;
    const middle = this.middleOf(index) - index * ROOF;
    const box = hash(index, seed + 23) > 0.55 ? Math.round(middle + (hash(index, seed + 24) > 0.5 ? 82 : -100)) : undefined;
    const field = picture(ROOF, height, (into) => {
      into.rect(0, roof - 9, wide, 11, wall);
      into.rect(0, roof - 11, wide, 2, light);
      if (look === 1) for (let x = 0; x < wide; x += 14) into.rect(x, roof - 15, 8, 5, wall);
      else if (look === 2) for (let x = 0; x < wide; x += 6) {
        // Railings.
        into.rect(x, roof - 20, 1, 10, light);
        into.rect(x, roof - 21, 6, 1, light);
      } else for (let x = 0; x < wide; x += 11) for (let row = 0; row < 2; row++) into.rect(x + row * 5, roof - 9 + row * 5, 1, 5, shade);
      const [floor, line] = [paints("#2a2140", "#1d1631"), paints("#3a2630", "#281a24"), paints("#22304a", "#182238"), paints("#2e3a34", "#212b28")][look]! as [Paint, Paint];
      into.rect(0, roof + 2, wide, height, floor);
      for (let y = roof + 2; y < height; y++) for (let x = 0; x < wide; x++) {
        const down = y - roof - 2;
        const seam = look === 0 ? (x + Math.floor(down * 1.4)) % 38 === 0 || down % 13 === 0 : look === 1 ? down % 7 === 0 || (x + Math.floor(down / 7) * 9) % 27 === 0 : look === 2 ? (x + down * 2) % 24 === 0 : hash(x, y) > 0.93;
        if (seam) into.put(x, y, line);
      }
      if (gap) {
        // Down there is a street, with everything a street has.
        for (let y = roof - 40; y < height; y++) for (let x = wide; x < ROOF; x++) if (y > roof - 11 + 2 * hash(x, 1)) into.put(x, y, mix(paint("#5c2458"), INK, clamp((y - roof + 20) / 40) * 0.85));
        for (let lamp = 0; lamp < 9; lamp++) into.rect(wide + 3 + hash(lamp, index) * (GAP - 8), roof + 24 + hash(lamp, index + 1) * (height - roof), 2, 1, GLASS[lamp % 5]!);
        into.rect(wide, roof - 11, 2, height, shade);
        into.rect(ROOF - 2, roof - 11, 2, height, light);
        const plank = this.ground - 4;
        for (let board = 0; board < 2; board++) {
          into.rect(wide - 9, plank + board * 5, GAP + 18, 4, paint("#a8784e"));
          into.rect(wide - 9, plank + board * 5, GAP + 18, 1, paint("#d8a870"));
          into.rect(wide - 9, plank + board * 5 + 3, GAP + 18, 1, paint("#6a4630"));
        }
      }
      // Pots with something in them, a hatch, a chimney or two.
      for (let one = 0; one < 5; one++) {
        const x = 8 + hash(index, one + 30) * (wide - 22);
        if (Math.abs(x - middle) < 62) continue;
        const what = hash(index, one + 40);
        if (what < 0.5) {
          into.rect(x - 4, roof - 1, 9, 6, paints("#a85a48", "#4a7a8a", "#c98a4a", "#8a5a8a")[one & 3]!);
          into.rect(x - 5, roof - 2, 11, 2, paints("#c97a60", "#6a9aaa", "#e8aa6a", "#aa7aaa")[one & 3]!);
          for (let leaf = -4; leaf <= 4; leaf++) into.line(x, roof - 2, x + leaf * 2, roof - 11 - hash(index + one, leaf + 9) * 9 + Math.abs(leaf), leaf % 2 ? paint("#3a7a5a") : paint("#58a870"), 1);
          if (one % 2) for (let bloom = 0; bloom < 4; bloom++) into.rect(x - 6 + bloom * 4, roof - 14 - hash(index, bloom) * 5, 2, 2, paint("#ff8ab0"));
        } else if (what < 0.72) {
          into.rect(x - 6, roof - 38, 13, 38, mix(wall, paint("#8a4a44"), 0.5));
          for (let brick = 0; brick < 6; brick++) into.rect(x - 6 + (brick % 2) * 5, roof - 34 + brick * 6, 6, 1, shade);
          into.rect(x - 8, roof - 41, 17, 4, light);
          for (const pot of [-4, 2]) into.rect(x + pot, roof - 47, 4, 6, paint("#a85a48"));
        } else {
          into.rect(x, roof - 34, 1, 34, light);
          for (let bar = 0; bar < 4; bar++) into.rect(x - 6 + bar, roof - 32 + bar * 5, 13 - bar * 2, 1, light);
        }
      }
    });
    const pools = new Float32Array(ROOF * (height - roof));
    for (let y = 0; y < height - roof; y++) for (let x = 0; x < ROOF; x++) pools[y * ROOF + x] = x > wide ? 0 : cloudy((x + index * ROOF) / 34 + 4_000, y / 7, seed + 8);
    return { field, pools, stand: this.standAt(index), gap, box };
  }

  get glove() {
    return { x: this.actor.x - this.way, y: this.ground };
  }
  private get ground(): number {
    return Math.round(this.roof + (this.size.height - this.roof) * 0.4);
  }

  poke(): void {
    this.actor.act("five");
  }

  go(moment: Moment): void {
    const { t, dt, beat, work, say } = moment;
    this.t = t;
    this.day += dt / 460;
    this.beat = beat;
    const { width } = this.size;
    this.actor.go(moment, { side: ((this.actor.x - this.way) / width - 0.5) * 0.8 });
    // The screen goes with it, a little ahead when it walks.
    const lead = this.actor.walking && this.actor.turn > 0 ? 0.34 : 0.45;
    this.way += (this.actor.x - width * lead - this.way) * (1 - Math.exp(-dt * 0.8));
    const { fall } = this;
    const { kind } = this.front;
    this.white = clamp(this.white + (kind === "snow" ? fall * 0.016 : -0.02 - (kind === "rain" ? fall * 0.03 : 0)) * dt);
    if (this.steps !== undefined) for (let step = this.steps; step < Math.min(work.steps, this.steps + 6); step++) {
      const dark = [...this.mid.between(this.way * MID.near, width, MID.long)].flatMap(([block, at]) => block.panes.filter((pane) => pane.lit === undefined && pane.x + at > 0 && pane.x + at < width));
      const pane = dark[Math.floor(hash(step, this.seed) * dark.length)];
      if (pane) pane.lit = t;
      say("chime", { step: step % 7, loud: 0.55, side: hash(step, 4) - 0.5 });
    }
    this.steps = work.steps;
    this.nextThunder -= dt;
    if (this.nextThunder < 0) {
      this.nextThunder = 50 + hash(this.seed, Math.floor(t)) * 80;
      if (fall > 0.55 && kind === "rain") {
        this.flash = t;
        say("thunder", { loud: 0.7 });
      }
    }
    this.hum -= dt;
    if (this.hum < 0) {
      this.hum = 6 + hash(this.seed, Math.floor(t) + 7) * 9;
      // The nearest of them is heard.
      const index = Math.round((this.actor.x - ROOF / 2) / ROOF);
      const side = clamp(((this.middleOf(index) - this.way) / width) * 1.6 - 0.8, -0.8, 0.8);
      say(hash(4, Math.floor(t)) > 0.24 ? this.standAt(index).noise : fall < 0.2 ? "cat" : "neon", { loud: 0.4, side, step: Math.floor(hash(6, Math.floor(t)) * 5) });
    }
  }

  private sky(hour: Hour): Field {
    if (this.t - this.deepAt < 1.5 && this.t >= this.deepAt) return this.deep;
    this.deepAt = this.t;
    // By day it is a wet grey with all its signs on.
    const share = (1 - hour.night) * 0.72;
    const [top, mid, low] = hour.sky.map((colour) => mix(colour, paint("#6a6484"), 0.42)) as [Paint, Paint, Paint];
    this.deep.sky([{ at: 0, paint: mix(NIGHT[0], top, share) }, { at: 0.42, paint: mix(NIGHT[1], mix(top, mid, 0.5), share) }, { at: 0.72, paint: mix(NIGHT[2], mid, share) }, { at: 1, paint: mix(NIGHT[3], low, share) }], 0, this.roof);
    this.deep.rect(0, this.roof, this.size.width, this.size.height, INK);
    return this.deep;
  }

  paint(field: Field, away: boolean): void {
    const { t, roof, fall, way, beat } = this;
    const { width, height } = field;
    const hour = hourAt(this.day);
    const { kind, much } = this.front;
    field.lay(this.sky(hour), 0, 0);
    const clear = clamp(1 - fall * 2.6);
    const air = { wash: mix(hour.air, paint("#8a86a8"), 0.4), share: (1 - hour.night) * 0.5 };
    stars(field, t, clear * 0.9 * clamp(hour.night + 0.1), { bottom: roof * 0.6, seed: this.seed });
    this.weather(field, clear, 1 - hour.night);
    if (kind === "clear" && hour.night > 0.4) fireworks(field, t, this.seed, roof, 0.75 * much);
    const since = t - this.flash;
    const bright = since < 0.09 || (since > 0.17 && since < 0.3) ? 1 : 0;
    if (since < 0.34) this.bolt(field, bright);
    for (const [piece, at] of this.far.between(way * FAR.near, width, FAR.long)) field.stamp(piece, at, 0, { ...air, share: air.share * 1.3 });
    // Every so often something one would know the town by.
    const far = way * 0.26;
    for (let index = Math.floor((far - 130) / 340); index * 340 < far + width + 130; index++) landmark(field, kindAt(index, 5, this.seed + 5), index * 340 - far, Math.round(roof * 0.68), t, mix(paint("#3a1f50"), air.wash, air.share));
    if (bright) for (let y = 0; y < roof; y++) for (let x = y & 1; x < width; x += 2) field.tint(x, y, paint("#c9c0ff"), 0.35);
    this.traffic(field);
    const haze = mix(NIGHT[3], hour.air, air.share);
    for (let y = Math.round(roof * 0.5); y < roof; y++) for (let x = 0; x < width; x++) if (dither(x, y) < ((y - roof * 0.5) / (roof * 0.5)) * 0.6) field.tint(x, y, haze, 0.24);
    const blocks = [...this.mid.between(way * MID.near, width, MID.long)].map(([block, at]) => [block, Math.round(at)] as const);
    for (const [block, at] of blocks) {
      field.stamp(block.field, at, 0, { ...air, share: air.share * 0.6 });
      if (this.white > 0.05) for (const [x, y, wide] of block.tops) for (let dx = 0; dx < wide; dx++) field.rect(at + x + dx, y - this.white * 2 * noise((x + dx) / 4, 3), 1, 1 + this.white * 2, paint("#dfe6ff"));
      this.lamps(field, block, at);
    }
    for (const [block, at] of blocks) for (const sign of block.signs) this.sign(field, sign, at);
    this.rail(field);
    if (kind === "snow") this.flakes(field, 0.5, 50, roof);
    else this.shower(field, 0.45, 60, roof, 0.26);
    const roofs = [...this.roofs.between(way, width, ROOF, 60)];
    for (const [one, at, index] of roofs) {
      field.stamp(one.field, at, 0, { ...air, share: air.share * 0.3 });
      if (one.box !== undefined) this.box(field, at + one.box);
      one.stand.draw(field, Math.round(this.middleOf(index) - way), { t: t + index * 7, beat, roof, ground: this.ground, seed: this.seed + index, night: hour.night, fall });
    }
    this.string(field);
    this.puddles(field, roofs.map(([one, at]) => [one, Math.round(at)] as const));
    if (this.white > 0.02) this.snowed(field);
    if (!away) this.somebody(field);
    if (kind === "snow") {
      this.flakes(field, 1, 60, height);
      this.flakes(field, 1.8, 16, height);
    } else {
      this.shower(field, 1, 74, height, 0.42);
      // Where it lands.
      for (let index = 0; index < fall * 46; index++) {
        const round = Math.floor(t * 7 + hash(index, 1) * 9);
        const [x, y] = [hash(index, round) * width, roof + 4 + hash(index, round + 1) * (height - roof - 5)];
        const age = wrap(t * 7 + hash(index, 1) * 9, 1);
        if (age < 0.5) field.tint(x, y - 2, paint("#d9e8ff"), 0.7);
        else for (const dx of [-2, 2]) field.tint(x + dx, y - 1, paint("#d9e8ff"), 0.5);
        const over = hash(index, round + 2) * width;
        if (age < 0.5) field.tint(over, roof - 13, paint("#d9e8ff"), 0.6);
      }
      this.shower(field, 1.8, 26, height, 0.3);
    }
    this.close(field);
  }

  private weather(field: Field, clear: number, light: number): void {
    const { t, roof } = this;
    const { width } = field;
    const [mx, my] = [Math.round(width * 0.24), Math.round(roof * 0.2)];
    if (clear > 0.05) {
      field.glow(mx, my, 46, paint("#ffe9c9"), 0.5 * clear);
      field.disc(mx, my, 14, mix(NIGHT[1], paint("#fff4dc"), clear));
      for (const [dx, dy, r] of [[-5, -3, 3], [4, 4, 2.4], [5, -5, 1.5], [-3, 6, 1.5]] as const) field.disc(mx + dx, my + dy, r, mix(NIGHT[1], paint("#e2cfb4"), clear));
    }
    // Lit from below, by all those signs.
    const much = 0.6 - (1 - clear) * 0.26;
    const high = Math.round(roof * 0.66);
    const at = wrap(Math.floor(t * 5 + this.way * 0.06), LONG);
    const [lit, body, dark] = [mix(paint("#7a3f78"), paint("#d9d2e2"), light * 0.7), mix(paint("#4a2a62"), paint("#a09ab8"), light * 0.7), mix(paint("#2c1a48"), paint("#7a7496"), light * 0.7)];
    for (let y = 0; y < high; y++) {
      const less = much + (y / roof) * 0.16;
      for (let x = 0; x < width; x++) {
        const thick = this.clouds[y * LONG + ((x + at) % LONG)]! - less;
        if (thick <= 0 || (thick < 0.09 && dither(x, y) > thick * 11)) continue;
        const under = thick - (this.clouds[Math.min(high - 1, y + 5) * LONG + ((x + at) % LONG)]! - less);
        const shine = under * 5 + 0.3 - thick;
        field.tint(x, y, shine > 0.42 + dither(x, y) * 0.22 ? lit : shine > 0.02 + dither(x, y) * 0.2 ? body : dark, 0.85);
      }
    }
  }

  private bolt(field: Field, bright: number): void {
    if (!bright) return;
    let x = field.width * (0.2 + hash(Math.floor(this.flash), 1) * 0.6);
    for (let y = 0; y < this.roof * 0.72; y += 5) {
      const next = x + (hash(Math.floor(this.flash), y + 2) - 0.5) * 13;
      field.line(x, y, next, y + 5, paint("#fff6ff"), 2);
      if (hash(Math.floor(this.flash), y + 3) > 0.8) field.line(next, y + 5, next + (hash(y, 4) - 0.5) * 34, y + 21, paint("#d5c0ff"));
      x = next;
    }
  }

  private lamps(field: Field, { panes }: Block, at: number): void {
    const { t } = this;
    for (const pane of panes) {
      const x = pane.x + at;
      if (pane.lit === undefined || x < -8 || x > field.width + 8) continue;
      const age = t - pane.lit;
      const colour = GLASS[Math.floor(hash(pane.x, pane.y) * GLASS.length)]!;
      // It takes a lamp a moment.
      if (age < 0.5 && Math.floor(age * 16) % 3 === 1) continue;
      field.rect(x, pane.y, 5, 6, colour);
      const who = hash(pane.y, pane.x);
      if (who > 0.82) {
        const walk = Math.sin(t * 0.3 + pane.x) * 1.6;
        field.rect(x + 1.5 + walk, pane.y + 3, 2, 3, mix(colour, INK, 0.75));
        field.rect(x + 1.5 + walk, pane.y + 1, 2, 2, mix(colour, INK, 0.75));
      } else if (who > 0.66) field.rect(x, pane.y, 2, 6, mix(colour, paint("#a8486a"), 0.6));
      else if (who > 0.52) field.rect(x, pane.y, 5, 6, mix(paint("#5f8fff"), paint("#c9e0ff"), hash(Math.floor(t * 5), pane.x)));
      else field.rect(x + 2, pane.y, 1, 6, mix(colour, paint("#7a4a3a"), 0.4));
      field.glow(x + 2, pane.y + 3, age < 3 ? 20 - age * 3.4 : 9, colour, age < 3 ? 0.8 - age * 0.18 : 0.22);
    }
  }

  private sign(field: Field, { x: from, y, colour, kind, text }: Sign, at: number): void {
    const { t } = this;
    const x = from + at;
    if (x < -50 || x > field.width + 30) return;
    // One of them has something loose.
    const loose = Math.floor(hash(from, 3) * 6) === 0;
    const on = !loose || noise(t * 3, from) > 0.3 || hash(Math.floor(t * 14), from) > 0.4;
    const ink = on ? mix(colour, paint("#ffffff"), 0.35) : mix(colour, INK, 0.72);
    if (kind === "word") {
      const size = text.length * 8 < 44 ? 2 : 1;
      const wide = (text.length * 4 - 1) * size;
      field.rect(x - 3, y - 3, wide + 6, 5 * size + 6, INK);
      if (on) field.glow(x + wide / 2, y + 2 * size, wide * 0.75 + 8, colour, 0.4);
      const shown = hash(from, 5) > 0.6 ? text.slice(0, Math.min(text.length, Math.floor(wrap(t * 2, text.length + 4)) + 1)) : text;
      letters(field, text, x, y, mix(colour, INK, 0.7), size);
      if (on) letters(field, shown, x, y, ink, size);
      for (let bulb = 0; bulb < wide + 6; bulb += 4) {
        if (!on || (bulb / 4 + Math.floor(t * 3)) % 3 !== 0) continue;
        field.put(x - 3 + bulb, y - 4, colour);
        field.put(x - 3 + bulb, y + 5 * size + 3, colour);
      }
      return;
    }
    field.rect(x - 1, y - 3, 17, 19, INK);
    field.rect(x - 1, y - 4, 17, 1, paint("#5a4a6a"));
    if (on) field.glow(x + 7, y + 6, 19, colour, 0.42);
    if (kind === "bowl") {
      for (let row = 0; row < 6; row++) field.run(x + 2 + row, x + 13 - row, y + 6 + row, ink);
      field.line(x + 9, y + 5, x + 13, y - 1, paint("#fff0c0"));
      for (let wisp = 0; wisp < 3; wisp++) field.put(x + 4 + wisp * 2 + (Math.sin(t * 3 + wisp) > 0 ? 1 : 0), y + 3 - (Math.floor(t * 3) + wisp) % 4, paint("#ffffff"));
    } else if (kind === "arrow") {
      for (let head = 0; head < 3; head++) if ((Math.floor(t * 4) + 3 - head) % 4 !== 0) for (let row = -4; row <= 4; row++) field.rect(x + 3 + head * 4 + (4 - Math.abs(row)) * 0.7 - 1, y + 6 + row, 2, 1, ink);
    } else if (kind === "cat") {
      field.disc(x + 7, y + 7, 4.4, ink);
      field.rect(x + 3, y + 1, 2, 3, ink);
      field.rect(x + 10, y + 1, 2, 3, ink);
      const wink = Math.sin(t * 1.3) > 0.9;
      field.rect(x + 5, y + 6, 1, 2, INK);
      field.rect(x + 9, y + (wink ? 7 : 6), 1, wink ? 1 : 2, INK);
    } else if (kind === "ring") {
      field.ring(x + 7, y + 6, 6, ink);
      field.ring(x + 7, y + 6, 1 + wrap(t * 2, 5), mix(colour, paint("#ffffff"), 0.1));
    } else if (kind === "fish") {
      const swim = Math.round(Math.sin(t * 3));
      field.oval(x + 6, y + 6 + swim, 4.4, 3, ink);
      field.shape([[x + 10, y + 6 + swim], [x + 14, y + 2 + swim], [x + 14, y + 10 + swim]], ink);
      field.put(x + 4, y + 5 + swim, INK);
    } else {
      field.disc(x + 7, y + 6, 5.6, ink);
      field.disc(x + 9.5, y + 4.5, 4.6, INK);
    }
  }

  /** What flies between the houses, and the line that runs behind the nearest. */
  private traffic(field: Field): void {
    const { t } = this;
    for (let lane = 0; lane < 3; lane++) for (let car = 0; car < 5; car++) {
      const go = lane % 2 ? -1 : 1;
      const x = wrap(car * 143 + hash(car, lane) * 80 + go * t * (15 + lane * 6) - this.way * 0.3, field.width + 90) - 45;
      const y = this.roof * (0.3 + lane * 0.12) + Math.sin(t * 0.8 + car) * 2;
      field.rect(x, y, 8, 2, paint("#1a1030"));
      field.rect(x + 2, y - 1, 4, 1, paint("#3a3060"));
      field.put(go > 0 ? x + 8 : x - 1, y, paint("#fff6d8"));
      field.put(go > 0 ? x - 1 : x + 8, y, paint("#ff4a5a"));
      for (let trail = 1; trail < 9; trail++) field.tint(go > 0 ? x - 1 - trail : x + 8 + trail, y, paint("#ff4a5a"), 0.5 - trail * 0.05);
    }
  }
  private rail(field: Field): void {
    const { t } = this;
    const y = Math.round(this.roof * 0.79);
    const near = this.way * 0.6;
    field.rect(0, y, field.width, 3, paint("#120d28"));
    field.rect(0, y, field.width, 1, paint("#6a4a7a"));
    for (let x = -wrap(near, 118); x < field.width; x += 118) field.rect(x, y + 3, 5, this.roof - y, paint("#120d28"));
    // Each time another train, and not always from the same side.
    const round = Math.floor(t / 31);
    const gone = wrap(t, 31);
    const long = 3 + Math.floor(hash(round, this.seed) * 5);
    const go = hash(round, 5) > 0.5 ? 1 : -1;
    const head = gone * 66 - 40;
    if (head - long * 47 > field.width + 60) return;
    const [body, stripe] = [paints("#d9dcec", "#ff4f9a"), paints("#5f8a7a", "#ffe27a"), paints("#c9604a", "#fff0d8"), paints("#4a5a9a", "#7de8ff")][round & 3]! as [Paint, Paint];
    const place = (at: number, wide: number) => (go > 0 ? at : field.width - at - wide);
    for (let coach = 0; coach < long; coach++) {
      const at = Math.round(head - coach * 47);
      const x = place(at, 45);
      field.rect(x, y - 15, 45, 14, body);
      field.rect(x, y - 5, 45, 2, stripe);
      field.rect(x, y - 1, 45, 1, paint("#3a3458"));
      if (coach === 0) field.shape(go > 0 ? [[x + 45, y - 15], [x + 54, y - 4], [x + 45, y - 1]] : [[x, y - 15], [x - 9, y - 4], [x, y - 1]], body);
      for (let pane = 0; pane < 6; pane++) {
        field.rect(x + 3 + pane * 7, y - 12, 5, 6, paint("#ffe6a0"));
        if (hash(coach + round, pane) > 0.45) field.rect(x + 4 + pane * 7, y - 9, 3, 3, paint("#5a3a4a"));
      }
      field.glow(x + 22, y - 8, 28, paint("#ffe6a0"), 0.3);
    }
    field.glow(place(head + 54, 0), y - 5, 17, paint("#ffffff"), 0.8);
  }

  private shower(field: Field, near: number, count: number, bottom: number, share: number): void {
    const many = Math.round((count * this.fall * field.width) / 200);
    for (let index = 0; index < many; index++) {
      const speed = 210 * (0.6 + near * 0.6);
      const fallen = hash(index, near * 10) * (bottom + 40) + this.t * speed * (0.9 + hash(index, 7) * 0.2);
      const y = wrap(fallen, bottom + 30) - 20;
      const round = Math.floor(fallen / (bottom + 30));
      const x = hash(index + round * 31, near * 10 + 2) * (field.width + 60) - y * 0.16;
      for (let step = 0; step < 4 + near * 6; step++) if (y + step < bottom) field.tint(x - step * 0.16, y + step, paint("#c9dcff"), share);
    }
  }
  private flakes(field: Field, near: number, count: number, bottom: number): void {
    const many = Math.round((count * this.fall * field.width) / 90);
    for (let index = 0; index < many; index++) {
      const y = wrap(hash(index, near * 10) * (bottom + 10) + this.t * (13 + near * 15) * (0.8 + hash(index, 7) * 0.4), bottom + 10) - 5;
      const x = wrap(hash(index, near * 10 + 2) * field.width - this.way * near * 0.9 + Math.sin(this.t * 0.9 + index) * 5 * near - this.t * 5, field.width);
      if (near > 1.5) field.disc(x, y, 1.6, paint("#ffffff"));
      else field.rect(x, y, near < 1 ? 1 : 2, near < 1 ? 1 : 2, paint(near < 1 ? "#c9d0ee" : "#f4f6ff"));
    }
  }
  /** What stays lying. */
  private snowed(field: Field): void {
    const { roof, white } = this;
    for (let x = 0; x < field.width; x++) {
      const at = Math.floor(x + this.way);
      if (wrap(at, ROOF) > ROOF - GAP && this.roofs.at(Math.floor(at / ROOF)).gap) continue;
      const deep = white * (1.5 + noise(at / 9, 4) * 2.4);
      if (field.at(x, roof - 11) === field.at(x, roof - 10) || white > 0.4) field.rect(x, roof - 11 - deep, 1, 1 + deep, paint("#e6ebff"));
      for (let y = roof + 2; y < field.height; y++) if (dither(wrap(at, 8), y) < white * (0.45 + noise(at / 13 + y / 5, 6) * 0.8)) field.tint(x, y, paint("#cdd6f6"), 0.75);
    }
  }

  /** A line of lamps that somebody has hung from roof to roof, right over the town. */
  private string(field: Field): void {
    const { t, roof, way } = this;
    for (let x = 0; x < field.width; x++) {
      const at = Math.floor(x + way);
      const share = wrap(at, 118) / 118;
      const y = roof - 72 + Math.sin(share * Math.PI) * 13 + Math.sin(t * 0.9 + at / 40) * 0.8;
      field.put(x, y, paint("#1a1230"));
      if (wrap(at, 118) === 0) field.rect(x, y, 2, roof - y, paint("#4a3a5a"));
      if (wrap(at, 14) !== 7) continue;
      const colour = [paint("#ffd98a"), paint("#ff9ab0"), paint("#9ae0ff")][wrap(Math.floor(at / 14), 3)]!;
      field.rect(x, y + 1, 2, 3, colour);
      field.glow(x, y + 2, 12, colour, 0.5 + 0.1 * Math.sin(t * 2 + at));
    }
  }
  /** The box that hums. */
  private box(field: Field, x: number): void {
    const { t, roof } = this;
    x = Math.round(x);
    field.rect(x, roof - 17, 27, 16, paint("#6a6a8a"));
    field.rect(x, roof - 17, 27, 2, paint("#9a9aba"));
    field.disc(x + 9, roof - 8, 6, paint("#2a2540"));
    for (let blade = 0; blade < 3; blade++) {
      const angle = t * 7 + (blade * Math.PI * 2) / 3;
      field.line(x + 9, roof - 8, x + 9 + Math.cos(angle) * 5, roof - 8 + Math.sin(angle) * 5, paint("#9a9aba"));
    }
    for (let slat = 0; slat < 4; slat++) field.rect(x + 18, roof - 13 + slat * 3, 7, 1, paint("#3a3458"));
  }
  /** What goes by so near that it is only a shape. */
  private close(field: Field): void {
    const near = this.way * 1.7;
    for (let index = Math.floor((near - 60) / 610); index * 610 < near + field.width + 60; index++) {
      const x = index * 610 - near + hash(index, 3) * 200;
      const what = kindAt(index, 3, this.seed + 8);
      const { height } = field;
      if (what === 0) {
        for (let row = 0; row < 26; row++) field.rect(x - 9 + row * 0.1, height - row, 19, 1, INK);
        for (const pot of [-7, 2]) field.rect(x + pot, height - 34, 6, 9, INK);
      } else if (what === 1) for (let leaf = 0; leaf < 13; leaf++) field.line(x, height, x + (leaf - 6) * 5, height - 14 - hash(leaf, index) * 22, INK, 2);
      else {
        // A cat that thinks nobody sees it.
        field.oval(x, height - 4, 15, 12, INK);
        field.disc(x - 11, height - 17, 7, INK);
        for (const ear of [-17, -9]) field.shape([[x + ear, height - 20], [x + ear + 3, height - 28], [x + ear + 6, height - 20]], INK);
        for (let tail = 0; tail < 22; tail++) field.rect(x + 13 + Math.sin(tail / 6 + this.t) * 3, height - 8 - tail, 3, 1, INK);
        if (Math.sin(this.t * 0.9) > -0.8) for (const eye of [-14, -9]) field.rect(x + eye, height - 18, 2, 2, paint("#ffe27a"));
      }
    }
  }

  /** What stands over the roof, once more in the wet of it. */
  private puddles(field: Field, roofs: ReadonlyArray<readonly [Roof, number]>): void {
    const { t, roof } = this;
    const wet = 0.2 + (this.front.kind === "rain" ? this.fall * 0.3 : 0);
    const top = roof + 3;
    for (const [{ pools }, at] of roofs) for (let y = field.height - 1; y >= top; y--) for (let x = Math.max(0, at); x < Math.min(field.width, at + ROOF); x++) {
      const pool = pools[(y - roof) * ROOF + x - at]!;
      if (!pool) continue;
      const wave = Math.round(Math.sin(y * 1.3 + t * 2.2 + (x - at) / 17) * 1.4);
      const colour = field.at(clamp(x + wave, 0, field.width - 1), Math.round(roof - 2 - (y - top) * 3.1));
      if (colour) field.tint(x, y, colour, pool > 0.5 ? wet + 0.22 : wet * 0.5);
    }
  }

  private somebody(field: Field): void {
    const { actor, fall, t, ground } = this;
    const x = Math.round(actor.x - this.way);
    const quiet = actor.mood === "idle" || actor.mood === "walk" || actor.mood === "read" || actor.mood === "sleep" || actor.mood === "glance" || actor.mood === "habit";
    const open = quiet ? ease(fall, 0.12, 0.24) : 0;
    const top = ground - 62 + (actor.mood === "walk" ? Math.round(Math.abs(Math.sin(t * 5))) : 0);
    // The umbrella, with its handle behind the cuff.
    if (open > 0) field.line(x - 17, top + 3, x - 17, ground - 17, paint("#d9c9a8"));
    // What it stands on shows it again, the wrong way up.
    for (let row = 0; row < 14; row++) for (let dx = -20; dx <= 20; dx++) field.tint(x + dx, ground + row, INK, 0.42 * clamp(1 - Math.abs(dx) / 21) * (1 - row / 14));
    actor.paint(field, ground, { x, wash: NIGHT[2], share: 0.13, ...(open > 0 && actor.mood !== "read" ? { pose: { thumb: "hi" } } : {}) });
    if (open > 0) field.line(x - 17, ground - 30, x - 17, ground - 17, paint("#d9c9a8"));
    if (open <= 0) return;
    const half = Math.round(27 * open);
    for (let dx = -half; dx <= half; dx++) {
      const high = Math.sqrt(1 - (dx / (half + 1)) ** 2) * 15;
      const panel = Math.floor(((dx + half) / (half * 2 + 1)) * 6);
      const scallop = Math.abs(((dx + half) % 9) - 4) < 3 ? 1 : 0;
      field.rect(x + dx - 6, top + 9 - high, 1, high + scallop, panel % 2 ? paint("#ffd34d") : paint("#f0a83c"));
      field.put(x + dx - 6, top + 9 - high, paint("#fff0b0"));
      // It runs off the edge.
      if (dx % 9 === 4 && hash(dx, Math.floor(t * 4)) < fall && this.front.kind === "rain") field.rect(x + dx - 6, top + 12 + wrap(t * 90 + dx * 7, 50), 1, 3, paint("#c9dcff"));
    }
    field.rect(x - 6, top - 9, 1, 4, paint("#d9c9a8"));
  }
}

export const RAIN: Scene<"rain"> = {
  id: "rain",
  name: "Rain on the roofs",
  about: "Over the roofs of a town without an end: noodles, a band, a bath, somebody nearly done with an aeroplane.",
  work: "Every step that is done, somebody puts a lamp on.",
  begin: (size, glove, seed, day) => new Rain(size, glove, seed, day),
};
