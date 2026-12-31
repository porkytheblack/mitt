import { clamp, cloudy, dither, ease, Field, hash, lerp, mix, noise, paint, paints, rough, type Paint } from "../field";
import { Pieces } from "../pieces";
import { Dark } from "./orbit";

// The ground of the Moon as one walks over it: dust with a thousand small
// holes in it, craters, and hills with nothing between them and the stars.
// What is a way off is told in metres, and how high one's eyes are changes
// with every bound.

export interface Land {
  /** From its darkest to its lightest. */
  readonly ramp: readonly [Paint, Paint, Paint, Paint];
  /** The hills: lit, and in the shade. */
  readonly hills: readonly [Paint, Paint];
  readonly high: number;
  /** What glows in the holes by night. */
  readonly glow?: Paint;
}

/** How wide the ground is that is laid out again and again, in cells, and how large one is in metres. */
const TILE = 512;
const CELL = 0.085;
const TONES = 20;
const LAYERS = 6;
/** A colour by the light of the Earth, which is little, and blue. */
export function after(colour: Paint, night: number): Paint {
  const part = (shift: number, less: number) => Math.round(((colour >>> shift) & 255) * (1 - less * night)) << shift;
  return (0xff000000 | part(16, 0.44) | part(8, 0.62) | part(0, 0.68)) >>> 0;
}
const [BLACK, LAMP] = paints("#03040c", "#ffeec4") as [Paint, Paint];

/** How the hills are folded, and by how much a dot of the ground is off where it is taken from. */
const FOLDS = 4_096;
const folds = Float32Array.from({ length: FOLDS }, (_, at) => (lerp(noise(at / 35, 50), noise((at - FOLDS) / 35, 50), ease(at / FOLDS, 0.9, 1)) - 0.5) * 1.6);
const OFF = Float32Array.from({ length: 64 }, (_, at) => dither(at & 7, at >> 3) - 0.5);

let tile: ReadonlyArray<Uint8Array> | undefined;
/** Dust, stones and small holes, lit from the left; and the same seen ever flatter. */
function tileOf(): ReadonlyArray<Uint8Array> {
  const seed = 5;
  const high = new Float32Array(TILE * TILE);
  const add = (x: number, y: number, much: number) => {
    const index = (y & (TILE - 1)) * TILE + (x & (TILE - 1));
    high[index] = high[index]! + much;
  };
  for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) high[y * TILE + x] = 0.56 + (hash(x, y * 3 + seed) - 0.5) * 0.05;
  // Soft patches of it, that meet at the edges.
  for (let patch = 0; patch < 70; patch++) {
    const [cx, cy, r, much] = [Math.floor(hash(patch, seed) * TILE), Math.floor(hash(patch, seed + 1) * TILE), 14 + hash(patch, 2) * 34, (hash(patch, 3) - 0.5) * 0.16];
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const far = Math.sqrt(dx * dx + dy * dy) / r;
      if (far < 1) add(Math.round(cx + dx), Math.round(cy + dy), much * (1 - far));
    }
  }
  for (let hole = 0; hole < 760; hole++) {
    const [cx, cy] = [Math.floor(hash(hole, seed + 4) * TILE), Math.floor(hash(hole, seed + 5) * TILE)];
    const r = 1.2 + hash(hole, seed + 6) ** 6 * 15;
    for (let dy = -Math.ceil(r + 1); dy <= r + 1; dy++) for (let dx = -Math.ceil(r + 1); dx <= r + 1; dx++) {
      const far = Math.sqrt(dx * dx + dy * dy) / r;
      if (far > 1.35) continue;
      const side = (dx * 0.85 + dy * 0.4) / r;
      // The near wall of a hole is dark, the far one lit; its rim is the other way about.
      add(cx + dx, cy + dy, far < 0.95 ? side * 0.34 - 0.05 : -side * 0.13);
    }
  }
  for (let stone = 0; stone < 520; stone++) {
    const [cx, cy] = [Math.floor(hash(stone, seed + 7) * TILE), Math.floor(hash(stone, seed + 8) * TILE)];
    add(cx, cy, 0.34);
    add(cx + 1, cy, 0.1);
    add(cx + 2, cy, -0.34);
    add(cx, cy + 1, 0.12);
    add(cx + 1, cy + 1, -0.22);
    if (stone % 4 === 0) add(cx, cy - 1, 0.36);
  }
  const layers: Uint8Array[] = [];
  let now = high;
  for (let layer = 0; layer < LAYERS; layer++) {
    layers.push(Uint8Array.from(now, (value) => clamp(Math.round(value * TONES), 0, TONES - 1)));
    const next = new Float32Array(TILE * TILE);
    const step = 1 << layer;
    for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) next[y * TILE + x] = (now[y * TILE + x]! + now[((y + step) & (TILE - 1)) * TILE + x]!) / 2;
    now = next;
  }
  return layers;
}

interface Crater {
  /** Where it is: so far along, so far to the side, and how large. */
  readonly at: number;
  readonly side: number;
  readonly r: number;
  readonly seed: number;
}
/** So many metres of the way are made in one go. */
const PIECE = 14;

export interface Eyes {
  /** So far one has come, in metres. */
  readonly s: number;
  /** How high one's eyes are, in metres. */
  readonly high: number;
  /** Where straight ahead is, and the horizon. */
  readonly mid: number;
  readonly row: number;
}
export interface Place {
  readonly x: number;
  readonly y: number;
  /** How large a metre is there. */
  readonly scale: number;
}

export class Plain {
  private readonly tile: ReadonlyArray<Uint8Array>;
  private readonly sky: Dark;
  private readonly craters: Pieces<ReadonlyArray<Crater>>;
  private eyes!: Eyes;

  constructor(
    private readonly width: number,
    private readonly height: number,
    /** How large a metre is, a metre away. */
    readonly focal: number,
    private readonly seed: number,
  ) {
    this.tile = tile ??= tileOf();
    this.sky = new Dark(width, Math.round(height * 0.62), seed + 9);
    this.craters = new Pieces((index) => {
      const any = (which: number) => hash(index * 5 + which, seed + 60);
      return Array.from({ length: 3 }, (_, one): Crater => {
        const r = 0.6 + any(one) ** 3 * 4.4;
        return { at: (index + any(one + 5)) * PIECE, side: (any(one + 10) > 0.5 ? 1 : -1) * (1.6 + r + any(one + 15) ** 1.5 * 34), r, seed: index * 3 + one };
      });
    }, 30);
  }

  /** The way isn't straight: how far to the side it is there. */
  private bend(s: number): number {
    return Math.sin(s / 72 + this.seed) * 6.4 + Math.sin(s / 29 + this.seed * 2) * 1.5;
  }
  private get heads(): number {
    return (this.bend(this.eyes.s + 0.5) - this.bend(this.eyes.s - 0.5)) || 0;
  }

  look(eyes: Eyes): void {
    this.eyes = eyes;
  }
  /** Where something is on the screen that is so far along and so far to the side, `up` metres over the ground. */
  place(at: number, side: number, up = 0): Place | undefined {
    const { s, high, mid, row } = this.eyes;
    const far = at - s;
    if (far < 0.8) return undefined;
    const scale = this.focal / far;
    return { x: mid + (side + this.bend(at) - this.bend(s) - this.heads * far) * scale, y: row + (high - up) * scale, scale };
  }

  // ── The sky, and all that is far off ────────────────────────────────────

  paint(field: Field, t: number, night: number, land: Land, next: Land, over: number): void {
    const { row, mid } = this.eyes;
    const turned = mid - this.width / 2 - this.heads * this.focal;
    this.sky.paint(field, t, this.eyes.s * 1.3 - turned * 2.4, Math.ceil(row) + 1);
    this.home(field, t, night, this.width * 0.7 + turned * 0.8);
    this.sun(field, night, this.width * 0.36 + turned * 0.8);
    this.hills(field, night, land, next, over, turned);
    this.ground(field, night, land, next, over);
    this.holes(field, night, land, next, over);
  }

  /** Where everybody else is. */
  private home(field: Field, t: number, night: number, x: number): void {
    const wide = this.width > this.height;
    const r = wide ? 27 : 30;
    const y = this.height * (wide ? 0.19 : 0.17);
    field.glow(x, y, r * 2, paint("#5f9ef0"), 0.28 + night * 0.1);
    // It turns so slowly that it needn't be painted anew more than once in a while.
    if (this.turned !== Math.floor(t / 1.5)) {
      this.turned = Math.floor(t / 1.5);
      this.globe(this.earth, r, this.turned * 1.5);
    }
    field.stamp(this.earth, Math.round(x) - 32, Math.round(y) - 32);
  }
  private turned = -1;
  private readonly earth = new Field(65, 65);
  private globe(field: Field, r: number, t: number): void {
    const [x, y] = [32, 32];
    const [sea, deep, land, sand, cloud, ice] = HOME;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const far = Math.hypot(dx, dy) / r;
      if (far > 1) continue;
      const lat = Math.asin(dy / r);
      const lon = Math.asin(clamp(dx / Math.max(0.5, Math.sqrt(r * r - dy * dy)), -1, 1)) + t * 0.012;
      const high = cloudy(lon * 1.5 + 9, lat * 1.7 + 5, 12);
      const white = cloudy(lon * 2.1 + 40 + t * 0.006, lat * 4.6 + 30, 31);
      let colour = Math.abs(lat) > 1.16 ? ice : white > 0.62 ? cloud : high > 0.53 ? (high > 0.62 ? sand : land) : high > 0.46 ? sea : deep;
      // Lit from where the sun is.
      const lit = (-dx * 0.8 - dy * 0.3) / r + Math.sqrt(1 - far * far) * 0.55;
      if (lit < 0.12) colour = mix(colour, BLACK, lit < 0 || dither(dx + 64, dy + 64) > lit / 0.12 ? 0.86 : 0.5);
      field.put(x + dx, y + dy, colour);
    }
    for (let angle = 0; angle < 60; angle++) {
      const way = 1.9 + (angle / 60) * 2.5;
      field.tint(x + Math.cos(way) * (r + 1), y + Math.sin(way) * (r + 1), paint("#a8dcff"), 0.7);
    }
  }
  private sun(field: Field, night: number, x: number): void {
    if (night >= 1) return;
    const y = lerp(this.height * 0.13, this.eyes.row + 14, ease(night, 0.15, 1));
    field.glow(x, y, 86, paint("#fff0c0"), 0.55);
    field.disc(x, y, 9, paint("#ffffff"));
    for (let ray = 0; ray < 8; ray++) for (let step = 12; step < 34; step++) field.tint(x + Math.cos(ray * 0.785 + 0.3) * step, y + Math.sin(ray * 0.785 + 0.3) * step, paint("#ffffff"), 0.5 * (1 - step / 34));
  }
  /** Three rows of them, one behind the other. */
  private hills(field: Field, night: number, land: Land, next: Land, over: number, turned: number): void {
    const { row } = this.eyes;
    const [lit, shade] = [mix(land.hills[0], next.hills[0], over), mix(land.hills[1], next.hills[1], over)];
    const high = lerp(land.high, next.high, over);
    for (const [index, far] of [0.62, 0.3, 0].entries()) {
      const tone = (colour: Paint) => after(mix(colour, BLACK, far * 0.62), night);
      const [light, dark] = [tone(lit), tone(shade)];
      const at = (x: number) => rough((x - turned * (1 - far * 0.3)) / (74 - index * 15) + index * 40, this.seed + index) * high * (1 - index * 0.24) + (index === 0 ? 7 : 0);
      const moved = Math.round(turned * (1 - far * 0.3)) - index * 700;
      let was = at(-1);
      for (let x = 0; x < field.width; x++) {
        const now = at(x);
        const top = Math.round(row - now);
        // The side towards the sun is lit: where it goes up from the left.
        const slope = now - was;
        was = now;
        for (let y = Math.max(0, top); y <= row; y++) {
          field.cells[y * field.width + x] = slope * 2.4 + folds[(5 * (x - moved) + 7 * y) & (FOLDS - 1)]! + (y - top) * 0.02 > OFF[((y & 7) << 3) | (x & 7)]! * 0.5 ? light : dark;
        }
      }
    }
  }

  // ── The ground ──────────────────────────────────────────────────────────

  private readonly ramps = new Uint32Array(TONES);
  private inks(land: Land, next: Land, over: number, night: number): readonly [Paint, Paint, Paint, Paint] {
    return [0, 1, 2, 3].map((tone) => after(mix(land.ramp[tone]!, next.ramp[tone]!, over), night)) as unknown as readonly [Paint, Paint, Paint, Paint];
  }
  private ground(field: Field, night: number, land: Land, next: Land, over: number): void {
    const { s, high, mid, row } = this.eyes;
    const { width, focal, tile, ramps } = this;
    const inks = this.inks(land, next, over, night);
    const here = this.bend(s);
    const heads = this.heads;
    const first = Math.max(0, Math.floor(row) + 1);
    let was = -1;
    for (let y = first; y < field.height; y++) {
      const far = (focal * high) / (y - row + 0.35);
      const [z, across] = [(s + far) / CELL, far / focal / CELL];
      const layer = clamp(Math.round(Math.log2((far * far) / (focal * high) / CELL)), 0, LAYERS - 1);
      const from = tile[layer]!;
      // The further off, the flatter its light.
      const band = Math.min(24, Math.floor(Math.log2(1 + far) * 3.4));
      if (band !== was) {
        was = band;
        const flat = clamp((band - 10) / 12);
        for (let tone = 0; tone < TONES; tone++) {
          const level = clamp(lerp(tone / (TONES - 1), 0.62, flat * 0.7)) * 3;
          const low = Math.min(2, Math.floor(level));
          ramps[tone] = mix(inks[low]!, inks[low + 1]!, Math.round((level - low) * 4) / 4);
        }
      }
      const out = y * width;
      let at = (here + heads * far) / CELL + (0.5 - mid) * across + 4_096;
      if (across > 0.7) {
        const line = (Math.floor(z) & (TILE - 1)) * TILE;
        for (let x = 0; x < width; x++, at += across) field.cells[out + x] = ramps[from[line + ((at | 0) & (TILE - 1))]!]!;
        continue;
      }
      // Close by, where a cell of it is many dots large, one goes over into the next in dots.
      for (let x = 0; x < width; x++, at += across) {
        const dot = (y & 7) << 3;
        field.cells[out + x] = ramps[from[((z + OFF[dot | (x & 7)]!) & (TILE - 1)) * TILE + ((at + OFF[dot | ((x + 5) & 7)]!) & (TILE - 1))]!]!;
      }
    }
    // The lamp on one's helmet, after dark.
    if (night > 0.25) {
      const foot = row + this.height * 0.4;
      field.glow(mid, foot, width * 0.46, LAMP, night * 0.42, 0.5);
    }
  }

  private holes(field: Field, night: number, land: Land, next: Land, over: number): void {
    const { s } = this.eyes;
    const inks = this.inks(land, next, over, night);
    const glow = over > 0.5 ? next.glow : land.glow;
    for (let index = Math.floor((s + 120) / PIECE); index >= Math.floor(s / PIECE); index--) for (const { at, side, r, seed } of this.craters.at(index)) {
      const spot = this.place(at, side);
      if (!spot || at - s < r + 0.9) continue;
      const wide = r * spot.scale;
      const flat = (wide * this.eyes.high) / (at - s);
      if (wide < 2 || spot.x + wide * 1.3 < 0 || spot.x - wide * 1.3 > field.width) continue;
      const [x, y] = [Math.round(spot.x), Math.round(spot.y)];
      const far = clamp((at - s) / 110);
      const tones = Array.from({ length: 13 }, (_, tone) => {
        const level = (tone / 12) * 3;
        const under = Math.min(2, Math.floor(level));
        return mix(mix(inks[under]!, inks[under + 1]!, level - under), inks[1], far * 0.5);
      });
      const [tall, broad] = [flat * 1.28, wide * 1.28];
      for (let row = Math.max(0, Math.floor(y - tall)); row <= Math.min(field.height - 1, y + tall); row++) {
        const v = (row - y) / Math.max(0.6, flat);
        for (let column = Math.max(0, Math.floor(x - broad)); column <= Math.min(field.width - 1, x + broad); column++) {
          const u = (column - x) / wide;
          const out = Math.hypot(u, v);
          if (out > 1.27) continue;
          const dots = dither(column, row) - 0.5;
          // Its rim stands up towards the sun; inside, the near wall is in the dark and the far one lit.
          if (out > 1) {
            const up = (1.27 - out) / 0.27;
            if (up < 0.5 + dots * 0.9) continue;
            field.put(column, row, tones[clamp(Math.round((0.66 - u * 0.36 * up - v * 0.08) * 12 + dots), 0, 12)]!);
          } else {
            const deep = out > 0.62 ? 1 : 0.35 + out;
            field.put(column, row, tones[clamp(Math.round((0.36 + (u * 0.62 + v * 0.16) * deep) * 12 + dots), 0, 12)]!);
          }
        }
      }
      if (glow && night > 0.2 && hash(seed, 7) > 0.4) field.glow(x, y, wide * 0.9, glow, night * 0.6, Math.max(0.12, flat / wide));
    }
  }
}
const HOME = paints("#3a86d8", "#1f56a8", "#5aa850", "#d8b068", "#ffffff", "#eaf6ff") as [Paint, Paint, Paint, Paint, Paint, Paint];
