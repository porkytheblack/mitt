import { clamp, dither, ease, hash, lerp, mix, noise, paint, paints, picture, wrap, type Field, type Paint } from "../field";
import { kindAt } from "../pieces";

// The Earth from four hundred kilometres up, going by under one: seas, coasts
// and weather, worked out strip by strip before they come over the edge, and
// the night side with its towns. It never comes round to where it was.

const WIDE = 2_048;
const MASK = WIDE - 1;
const ROWS = 256;
const STRIP = 64;
/** So far it goes in a second. */
export const PACE = 9;
/** How far one kind of country goes on. */
const LONG = 760;

const [DEEP, SEA, SHALLOW, REEF] = paints("#173f8a", "#235fb4", "#3f97d0", "#7fd4d8") as [Paint, Paint, Paint, Paint];
const [SNOW, ICE, ROCK] = paints("#f6faff", "#cfe4f6", "#8b7768") as [Paint, Paint, Paint];
const [CLOUD, CLOUD_DIM] = paints("#ffffff", "#d3e0f0") as [Paint, Paint];
const [NIGHT_SEA, NIGHT_LAND, LAMP, LAMP_DIM] = paints("#060c24", "#0c1430", "#ffd98a", "#c98a3c") as [Paint, Paint, Paint, Paint];
const [BLACK, FLASH, HAZE] = paints("#04050f", "#c8d0ff", "#1c2850") as [Paint, Paint, Paint];

interface Climate {
  /** Low, middle, high. */
  readonly inks: readonly [Paint, Paint, Paint];
  /** How much of it is land, how much cloud, and how many towns. */
  readonly land: number;
  readonly cloud: number;
  readonly towns: number;
  readonly cold?: true;
}
const climate = (low: string, middle: string, high: string, land: number, cloud: number, towns: number, cold?: true): Climate => ({ inks: paints(low, middle, high) as [Paint, Paint, Paint], land, cloud, towns, ...(cold ? { cold } : {}) });
const CLIMATES: ReadonlyArray<Climate> = [
  climate("#6aa84f", "#4a8f48", "#8c9a58", 0.52, 0.5, 0.9),
  climate("#e2bd74", "#cf9a55", "#a8703f", 0.62, 0.2, 0.35),
  climate("#2f8a4c", "#23733f", "#3f8a58", 0.56, 0.62, 0.25),
  climate("#4f9a5a", "#7fae5a", "#c8b878", 0.36, 0.45, 0.7),
  climate("#b8c8c8", "#dfeaf4", "#f6faff", 0.55, 0.42, 0.08, true),
  climate("#b9ae58", "#a08a45", "#7f6a44", 0.6, 0.34, 0.5),
  climate("#58a888", "#3f8f70", "#86b878", 0.24, 0.55, 0.4),
];

/** Smooth noise over a strip, 0 to 1, its hills so many places apart. */
function strip(from: number, every: number, seed: number): Float32Array {
  const out = new Float32Array(STRIP * ROWS);
  for (let row = 0; row < ROWS; row++) {
    const v = row / every;
    const cy = Math.floor(v);
    const fy = ease(v - cy);
    let [was, left, right] = [Number.NaN, 0, 0];
    for (let column = 0; column < STRIP; column++) {
      const u = (from + column) / every;
      const cx = Math.floor(u);
      if (cx !== was) {
        left = lerp(hash(cx + seed * 131, cy), hash(cx + seed * 131, cy + 1), fy);
        right = lerp(hash(cx + 1 + seed * 131, cy), hash(cx + 1 + seed * 131, cy + 1), fy);
        was = cx;
      }
      const fx = u - cx;
      out[row * STRIP + column] = left + (right - left) * fx * fx * (3 - 2 * fx);
    }
  }
  return out;
}

/** Islands that somebody must have drawn: seen once in a while, and never quite believed. */
const SHAPES: ReadonlyArray<ReadonlyArray<string>> = [
  ["......##........", ".....####..##...", ".##..####.####..", "####.####.####..", "####.####.####..", "####.####.####.#", "####.####.######", "##############.#", "##############..", ".#############..", "..###########...", "...#########....", "...#########...."],
  [".####...####.", "######.######", "#############", "#############", ".###########.", "..#########..", "...#######...", "....#####....", ".....###.....", "......#......"],
  ["......#......", ".....###.....", ".....###.....", "#############", ".###########.", "...#######...", "...#######...", "..####.####..", "..##.....##.."],
  ["...#######...", ".###########.", "#############", "###..###..###", "###..###..###", "#############", "#############", "##.#######.##", "###.......###", ".###.....###.", "...#######..."],
];

export class Orbit {
  /** What is there by day, and by night. */
  private readonly day = new Uint32Array(WIDE * ROWS);
  private readonly night = new Uint32Array(WIDE * ROWS);
  /** So far it is worked out. */
  private done: number;
  /** For every cell of the picture and a little to its sides: where on the Earth that is. */
  private readonly across: Int16Array;
  private readonly down: Uint8Array;
  private readonly rim: Float32Array;
  private readonly wide: number;
  private gone: number;

  constructor(
    private readonly width: number,
    /** From this row on the rest hides it. */
    private readonly foot: number,
    private readonly seed: number,
    /** Where it begins at the middle of the picture, and how round it is. */
    private readonly top: number,
    private readonly radius: number,
  ) {
    this.gone = hash(seed, 71) * 9_000;
    this.wide = width + 2 * MARGIN;
    const count = this.wide * foot;
    this.across = new Int16Array(count);
    this.down = new Uint8Array(count);
    this.rim = new Float32Array(count);
    const middle = this.wide / 2;
    for (let y = 0; y < foot; y++) for (let x = 0; x < this.wide; x++) {
      const index = y * this.wide + x;
      const inside = radius - Math.hypot((x - middle) * 0.92 + (y - top) * 0.16, y - top - radius);
      this.rim[index] = inside;
      if (inside < 0) continue;
      const near = 126 / (inside + 80);
      this.across[index] = Math.round((x - middle) * near);
      this.down[index] = Math.min(ROWS - 1, Math.round(near * 156));
    }
    this.done = (Math.floor((this.gone - WIDE / 2) / STRIP) + 1) * STRIP;
    while (this.done < this.gone + WIDE / 2 - STRIP) this.work();
  }

  go(dt: number): void {
    this.gone += dt * PACE;
    if (this.done < this.gone + WIDE / 2 - STRIP) this.work();
  }

  /** One more strip of it. */
  private work(): void {
    const { seed, done } = this;
    const at = (every: number, salt: number) => strip(done, every, seed + salt);
    const [a, b, c, wet, d, e, f] = [at(150, 1), at(56, 2), at(19, 3), at(90, 4), at(62, 5), at(21, 6), at(6, 7)];
    const number = Math.floor(done / LONG);
    const here = CLIMATES[kindAt(number, CLIMATES.length, seed)]!;
    const next = CLIMATES[kindAt(number + 1, CLIMATES.length, seed)]!;
    const [mark, storm] = [hash(number, seed + 11) > 0.55, hash(number, seed + 12) > 0.5];
    const shape = SHAPES[kindAt(number, SHAPES.length, seed + 13)]!;
    const [mx, my] = [(number + 0.3 + hash(number, 14) * 0.4) * LONG, 128 + hash(number, 15) * 24];
    const [sx, sy] = [(number + 0.2 + hash(number, 16) * 0.6) * LONG, 120 + hash(number, 17) * 60];
    for (let row = 0; row < ROWS; row++) for (let column = 0; column < STRIP; column++) {
      const i = row * STRIP + column;
      const x = done + column;
      const over = ease((x / LONG - number - 0.86) / 0.14 + (b[i]! - 0.5) * 0.7);
      const now = over > f[i]! ? next : here;
      let high = a[i]! * 0.56 + b[i]! * 0.3 + c[i]! * 0.14 - (1 - now.land) * 0.62 - 0.17;
      if (mark) {
        const [u, v] = [Math.floor((x - mx) / 2.6), Math.floor((row - my) / 3)];
        const far = Math.max(Math.abs(u - 6) / 11, Math.abs(v - 6) / 10);
        if (far < 1) high = shape[v]?.[u] === "#" ? 0.1 + c[i]! * 0.06 : Math.min(high, -0.06 - (1 - far) * 0.06);
      }
      let [day, night]: [Paint, Paint] = [DEEP, NIGHT_SEA];
      if (high < 0) {
        const deep = -high * 8;
        day = deep < 0.1 ? (now.cold ? ICE : REEF) : deep < 0.34 ? SHALLOW : deep < 0.9 + (f[i]! - 0.5) * 0.3 ? SEA : DEEP;
        if (now.cold && c[i]! > 0.62) day = ICE;
      } else {
        const [low, middle, top] = now.inks;
        day = high < 0.05 + (f[i]! - 0.5) * 0.05 ? low : high < 0.13 + (f[i]! - 0.5) * 0.08 ? middle : top;
        if (wet[i]! > 0.6 && !now.cold) day = mix(day, now.inks[1], 0.5);
        if (high > 0.17) day = c[i]! > 0.5 ? SNOW : ROCK;
        // A river, where two hills meet.
        if (Math.abs(b[i]! - 0.5) < 0.012 && high < 0.15 && !now.cold) day = SHALLOW;
        night = NIGHT_LAND;
        const town = hash(x >> 3, (row >> 3) + seed) < now.towns * (high < 0.04 ? 0.6 : 0.24) && d[i]! > 0.34;
        if (town && hash(x, row) > 0.5) night = hash(x, row + 7) > 0.5 ? LAMP : LAMP_DIM;
        // Roads from the one to the other.
        else if (now.towns > 0.3 && Math.abs(e[i]! - 0.5) < 0.01 && (x + row) % 3) night = mix(NIGHT_LAND, LAMP_DIM, 0.5);
      }
      // The weather over it, and the shadow it throws.
      const swirl = storm ? whirl(x - sx, row - sy) : 0;
      const sky = (d[i]! * 0.42 + e[i]! * 0.33 + f[i]! * 0.25) * 1.12 + swirl;
      const line = 1 - now.cloud * 0.56;
      if (sky > line) {
        const thick = clamp((sky - line) * 9);
        day = thick > 0.42 ? CLOUD : mix(day, CLOUD_DIM, 0.62);
        night = mix(night, HAZE, thick > 0.4 ? 0.8 : 0.4);
      } else if (sky > line - 0.03) day = mix(day, DEEP, 0.3);
      const index = row * WIDE + (x & MASK);
      this.day[index] = day;
      this.night[index] = night;
    }
    this.done += STRIP;
  }

  /** How dark it is there, 0 to 1, so far to the side of the middle. `at`: what part of the day it is. */
  static dark(at: number, side = 0): number {
    const turn = (((at + side * 0.07) % 1) + 1) % 1;
    return ease(turn, 0.56, 0.68) * (1 - ease(turn, 0.94, 1.04)) + (1 - ease(turn + 1, 0.94, 1.04));
  }

  /** `cam`: so far to the side one looks. From the row `to` on something hides it. */
  paint(field: Field, t: number, at: number, cam: number, to = this.foot): void {
    const foot = Math.min(this.foot, Math.ceil(to));
    const { wide, rim, across, down, day, night, width, seed } = this;
    const from = Math.round(clamp(MARGIN + cam, 0, 2 * MARGIN));
    const gone = Math.floor(this.gone);
    // How dark, and how near dusk or dawn it is, from the left to the right.
    const dim = new Float32Array(width);
    const dusk = new Float32Array(width);
    for (let x = 0; x < width; x++) {
      dim[x] = Orbit.dark(at, x / width - 0.5);
      dusk[x] = 1 - Math.abs(dim[x]! * 2 - 1);
    }
    const flash = Math.floor(t * 9);
    const [fx, fy] = [Math.floor(hash(flash >> 4, seed) * width), Math.floor(lerp(this.top + 24, foot, hash(flash >> 4, 2)))];
    const storm = hash(flash, 3) > 0.6 && hash(flash >> 4, 4) > 0.4;
    const [air, high, fire, glow] = AIR;
    for (let y = Math.max(0, Math.floor(this.top) - 14); y < foot; y++) {
      const row = y * wide + from;
      const out = y * field.width;
      for (let x = 0; x < width; x++) {
        const inside = rim[row + x]!;
        if (inside < -13) continue;
        const [n, warm] = [dim[x]!, dusk[x]!];
        if (inside < 0) {
          // The air over it: thin, and the first to be lit.
          const level = 1 + inside / 13;
          const lit = level * level * (1 - n * 0.86);
          if (lit * 1.25 < dither(x, y) * 0.4) continue;
          const colour = warm > 0.05 ? mix(mix(high, fire, warm * level), glow, warm * level * level * 0.6) : high;
          field.cells[out + x] = mix(field.cells[out + x]!, inside > -3 ? mix(colour, air, 1 - warm) : colour, Math.min(1, lit * (0.75 + warm * 0.5)));
          continue;
        }
        const index = down[row + x]! * WIDE + ((across[row + x]! + gone) & MASK);
        let colour = day[index]!;
        if (n > 0) {
          let dark = night[index]!;
          if (storm && n > 0.6 && (x - fx) ** 2 + ((y - fy) * 2) ** 2 < 420 + hash(flash, 5) * 900) dark = mix(dark, FLASH, 0.6 - Math.hypot(x - fx, (y - fy) * 2) * 0.012);
          colour = n >= 1 ? dark : mix(warm > 0.05 ? mix(colour, fire, warm * 0.36) : colour, dark, n);
        }
        // It pales towards its edge.
        if (inside < 34) {
          const haze = (1 - inside / 34) ** 2;
          colour = mix(colour, warm > 0.05 ? mix(air, fire, warm * 0.8) : air, haze * (1 - n * 0.82) * 0.92);
        }
        field.cells[out + x] = colour;
      }
    }
    // Curtains of light over the pole, now and then, by night.
    const shine = ease(noise(t / 40, seed + 5), 0.36, 0.5) * Orbit.dark(at);
    if (shine > 0.02) for (let x = 0; x < width; x++) {
      const wave = Math.sin(x / 23 + t * 0.35) * 5 + Math.sin(x / 9 - t * 0.6) * 2;
      const edge = this.edge(x, cam) + 3 + wave * 0.5;
      const tall = (24 + Math.sin(x / 13 + t * 0.8) * 9 + noise(x / 3 + t, 3) * 16) * shine;
      for (let up = 0; up < tall; up++) if (dither(x, Math.floor(edge - up)) < shine) field.tint(x, edge - up, up > tall * 0.62 ? CURTAIN[1]! : CURTAIN[0]!, (1 - up / tall) * 0.7);
    }
  }

  /** The row the Earth begins at, there. */
  edge(x: number, cam: number): number {
    const side = (x + clamp(cam, -MARGIN, MARGIN) - this.width / 2) * 0.92;
    return this.top + this.radius - Math.sqrt(Math.max(0, this.radius ** 2 - side ** 2)) - side * 0.16;
  }
}

/** A storm that turns, seen from above: thick along its arms, and clear in the middle. */
function whirl(dx: number, dy: number): number {
  const far = Math.hypot(dx, dy * 1.25);
  if (far > 58) return 0;
  if (far < 3.4) return -0.6;
  const arm = Math.sin(Math.atan2(dy * 1.25, dx) * 2 + Math.log(far) * 4.6);
  return (1 - far / 58) * (0.34 + arm * 0.32);
}

/** How far one can look to each side. */
const MARGIN = 40;
const AIR = paints("#bfe8ff", "#3f86e8", "#ff8a4a", "#ffe08a") as [Paint, Paint, Paint, Paint];
const CURTAIN = paints("#5ff0a8", "#b070f0");

const STARS = paints("#ffffff", "#cfe0ff", "#ffe7c2", "#8f9bd0");
/** All there is where there is nothing. */
export class Dark {
  private readonly still: Field;
  private readonly stars: ReadonlyArray<readonly [x: number, y: number, pace: number, ink: Paint]>;

  constructor(width: number, bottom: number, seed: number) {
    const stars: [number, number, number, Paint][] = [];
    this.still = picture(width + SIDE, bottom, (field) => {
      field.fill(BLACK);
      // The river of them.
      const milk = paint("#2a2a58");
      for (let y = 0; y < bottom; y++) for (let x = (y * 3) % 2; x < field.width; x += 2) {
        const off = Math.abs(y - bottom * (0.46 - Math.sin((x / field.width) * Math.PI * 2 - 1.6) * 0.42) + Math.sin((x / field.width) * Math.PI * 14) * 5);
        if (off < 30 && noise(x / 8, seed + (y >> 3)) * (1 - off / 30) > dither(x, y) * 0.8) field.put(x, y, off < 12 && dither(x + 3, y + 5) > 0.55 ? paint("#4a427a") : milk);
      }
      for (let star = 0; star < (field.width * bottom) / 190; star++) {
        const [x, y, kind] = [Math.floor(hash(star, seed) * field.width), Math.floor(hash(star, seed + 1) * bottom), hash(star, seed + 2)];
        const ink = STARS[kind > 0.9 ? 0 : kind > 0.7 ? 1 : kind > 0.6 ? 2 : 3]!;
        if (star % 3 === 0) stars.push([x, y, 1 + kind * 3, ink]);
        else field.put(x, y, ink);
        if (kind > 0.985) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) field.put(x + dx, y + dy, STARS[3]!);
      }
    });
    this.stars = stars;
  }

  paint(field: Field, t: number, cam: number, bottom: number): void {
    const { still } = this;
    const left = wrap(Math.round(cam * 0.3), still.width);
    const foot = Math.min(bottom, still.height);
    // It goes all the way round.
    const first = Math.min(field.width, still.width - left);
    for (let y = 0; y < foot; y++) {
      field.cells.set(still.cells.subarray(y * still.width + left, y * still.width + left + first), y * field.width);
      if (first < field.width) field.cells.set(still.cells.subarray(y * still.width, y * still.width + field.width - first), y * field.width + first);
    }
    for (const [star, [x, y, pace, ink]] of this.stars.entries()) if (y < foot && Math.sin(t * pace + star) > -0.93) field.put(wrap(x - left, still.width), y, ink);
  }
}
/** So much more of it there is than one sees. */
const SIDE = 180;
