// What a saver is painted on: a small grid of colours, scaled up by whole
// pixels, on the same grid as the glove. No canvas and no DOM here, so a test
// can paint an hour of a scene and look at it.

/** A colour as the canvas keeps it, 0xAABBGGRR. 0 is clear. */
export type Paint = number;

export const paint = (hex: string): Paint => (0xff000000 | (parseInt(hex.slice(5, 7), 16) << 16) | (parseInt(hex.slice(3, 5), 16) << 8) | parseInt(hex.slice(1, 3), 16)) >>> 0;
export const paints = (...hexes: ReadonlyArray<string>): Paint[] => hexes.map(paint);

/** `a` with `share` of `b` in it, 0 to 1. */
export function mix(a: Paint, b: Paint, share: number): Paint {
  const s = share <= 0 ? 0 : share >= 1 ? 256 : (share * 256) | 0;
  const r = 256 - s;
  return (0xff000000 | ((((a & 0xff00ff) * r + (b & 0xff00ff) * s) >>> 8) & 0xff00ff) | ((((a & 0xff00) * r + (b & 0xff00) * s) >>> 8) & 0xff00)) >>> 0;
}

export const clamp = (value: number, low = 0, high = 1): number => (value < low ? low : value > high ? high : value);
export const lerp = (a: number, b: number, share: number): number => a + (b - a) * share;
/** 0 before `from`, 1 after `to`, eased between. */
export const ease = (value: number, from = 0, to = 1): number => {
  const share = clamp((value - from) / (to - from));
  return share * share * (3 - 2 * share);
};
export const wrap = (value: number, length: number): number => ((value % length) + length) % length;

/** The same number for the same place, 0 to 1: what is where in a world nobody drew by hand. */
export function hash(a: number, b = 0): number {
  let h = Math.imul((a | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((b | 0) + 0x7f4a7c15, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}
/** Dice that fall the same way every time for the same seed. */
export function dice(seed: number): () => number {
  let count = 0;
  return () => hash(seed, count++);
}
/** Smooth noise along a line, 0 to 1. */
export function noise(x: number, seed = 0): number {
  const at = Math.floor(x);
  return lerp(hash(at, seed), hash(at + 1, seed), ease(x - at));
}
/** The same, with finer noise on top of coarse. */
export const rough = (x: number, seed = 0): number => noise(x, seed) * 0.6 + noise(x * 2.3, seed + 7) * 0.28 + noise(x * 5.1, seed + 13) * 0.12;
/** Smooth noise over a plane, 0 to 1. */
export function cloudy(x: number, y: number, seed = 0): number {
  const [cx, cy] = [Math.floor(x), Math.floor(y)];
  const [fx, fy] = [ease(x - cx), ease(y - cy)];
  const at = (dx: number, dy: number) => hash(cx + dx + seed * 131, cy + dy);
  return lerp(lerp(at(0, 0), at(1, 0), fx), lerp(at(0, 1), at(1, 1), fx), fy);
}

const BAYER = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21].map((value) => (value + 0.5) / 64);
/** The threshold a pixel has when a shade is made of dots of two, 0 to 1. */
export const dither = (x: number, y: number): number => BAYER[((y & 7) << 3) | (x & 7)]!;

const CUTS = new Float64Array(64);

export interface Stop {
  readonly at: number;
  readonly paint: Paint;
}

export class Field {
  readonly cells: Uint32Array;

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.cells = new Uint32Array(width * height);
  }

  at(x: number, y: number): Paint {
    return x < 0 || y < 0 || x >= this.width || y >= this.height ? 0 : this.cells[y * this.width + x]!;
  }

  put(x: number, y: number, colour: Paint): void {
    x |= 0;
    y |= 0;
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    this.cells[y * this.width + x] = colour;
  }

  /** Lets what is there show through. */
  tint(x: number, y: number, colour: Paint, share: number): void {
    x |= 0;
    y |= 0;
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const index = y * this.width + x;
    const was = this.cells[index]!;
    if (was) this.cells[index] = mix(was, colour, share);
  }

  fill(colour: Paint): void {
    this.cells.fill(colour);
  }

  /** A row from `from` to `to`, both ends included. */
  run(from: number, to: number, y: number, colour: Paint): void {
    y = Math.floor(y);
    if (y < 0 || y >= this.height) return;
    const [a, b] = [Math.max(0, Math.round(from)), Math.min(this.width - 1, Math.round(to))];
    if (b >= a) this.cells.fill(colour, y * this.width + a, y * this.width + b + 1);
  }

  rect(x: number, y: number, width: number, height: number, colour: Paint): void {
    x = Math.round(x);
    y = Math.round(y);
    for (let row = 0; row < height; row++) this.run(x, x + width - 1, y + row, colour);
  }

  /** A block with a lit top and left, and a shaded right and foot. */
  block(x: number, y: number, width: number, height: number, colour: Paint, light: Paint, shade: Paint): void {
    this.rect(x, y, width, height, colour);
    this.rect(x, y, width, 1, light);
    this.rect(x, y, 1, height, light);
    this.rect(x + width - 1, y, 1, height, shade);
    this.rect(x, y + height - 1, width, 1, shade);
  }

  line(x0: number, y0: number, x1: number, y1: number, colour: Paint, thick = 1): void {
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
    const back = (thick - 1) >> 1;
    for (let step = 0; step <= steps; step++) {
      const [x, y] = [Math.round(x0 + ((x1 - x0) * step) / steps), Math.round(y0 + ((y1 - y0) * step) / steps)];
      if (thick === 1) this.put(x, y, colour);
      else this.rect(x - back, y - back, thick, thick, colour);
    }
  }

  oval(cx: number, cy: number, rx: number, ry: number, colour: Paint): void {
    for (let dy = -Math.floor(ry); dy <= ry; dy++) {
      const half = rx * Math.sqrt(Math.max(0, 1 - (dy * dy) / (ry * ry + 0.01)));
      this.run(cx - half, cx + half, Math.round(cy + dy), colour);
    }
  }

  disc(cx: number, cy: number, r: number, colour: Paint): void {
    this.oval(cx, cy, r + 0.3, r + 0.3, colour);
  }

  ring(cx: number, cy: number, r: number, colour: Paint, thick = 1): void {
    const steps = Math.ceil(r * 7);
    for (let step = 0; step < steps; step++) {
      const angle = (step / steps) * Math.PI * 2;
      for (let t = 0; t < thick; t++) this.put(Math.round(cx + Math.cos(angle) * (r - t)), Math.round(cy + Math.sin(angle) * (r - t)), colour);
    }
  }

  /** The shape between these corners, filled. */
  shape(corners: ReadonlyArray<readonly [number, number]>, colour: Paint): void {
    let [top, foot] = [Infinity, -Infinity];
    for (const [, y] of corners) {
      if (y < top) top = y;
      if (y > foot) foot = y;
    }
    const last = Math.min(this.height - 1, Math.ceil(foot));
    for (let y = Math.max(0, Math.floor(top)); y <= last; y++) {
      // Where its edges cross this row, from the left to the right.
      let count = 0;
      for (let index = 0; index < corners.length; index++) {
        const [one, two] = [corners[index]!, corners[index + 1 === corners.length ? 0 : index + 1]!];
        if (one[1] <= y + 0.5 === two[1] <= y + 0.5) continue;
        const x = one[0] + ((y + 0.5 - one[1]) / (two[1] - one[1])) * (two[0] - one[0]);
        let at = count++;
        for (; at > 0 && CUTS[at - 1]! > x; at--) CUTS[at] = CUTS[at - 1]!;
        CUTS[at] = x;
      }
      for (let index = 0; index + 1 < count; index += 2) this.run(CUTS[index]!, CUTS[index + 1]! - 1, y, colour);
    }
  }

  /** Top to bottom through these colours, in dots rather than in a smear. */
  sky(stops: ReadonlyArray<Stop>, top = 0, bottom = this.height, bands = 26): void {
    const ramp = Array.from({ length: bands + 2 }, (_, band) => {
      const at = Math.min(1, band / bands);
      const next = Math.max(1, stops.findIndex((stop) => stop.at >= at));
      const [a, b] = [stops[next - 1]!, stops[next] ?? stops[stops.length - 1]!];
      return mix(a.paint, b.paint, (at - a.at) / Math.max(0.0001, b.at - a.at));
    });
    const [from, to] = [Math.max(0, Math.floor(top)), Math.min(this.height, Math.ceil(bottom))];
    for (let y = from; y < to; y++) {
      const level = ((y - top) / Math.max(1, bottom - top)) * bands;
      const base = Math.floor(level);
      const part = level - base;
      const row = y * this.width;
      for (let x = 0; x < this.width; x++) this.cells[row + x] = ramp[part > dither(x, y) ? base + 1 : base]!;
    }
  }

  /** Light round a lamp: a few rings of it, their edges in dots. */
  glow(cx: number, cy: number, r: number, colour: Paint, strength = 0.5, squash = 1): void {
    const [x0, x1] = [Math.max(0, Math.floor(cx - r)), Math.min(this.width - 1, Math.ceil(cx + r))];
    const [y0, y1] = [Math.max(0, Math.floor(cy - r * squash)), Math.min(this.height - 1, Math.ceil(cy + r * squash))];
    for (let y = y0; y <= y1; y++) {
      const down = ((y - cy) / squash) ** 2;
      const half = Math.sqrt(Math.max(0, r * r - down));
      for (let x = Math.max(x0, Math.floor(cx - half)); x <= Math.min(x1, cx + half + 1); x++) {
        const far = Math.sqrt((x - cx) * (x - cx) + down) / r;
        if (far >= 1) continue;
        const level = Math.floor((1 - far) * (1 - far) * 5 + dither(x, y)) / 5;
        if (level <= 0) continue;
        const index = y * this.width + x;
        const was = this.cells[index]!;
        if (was) this.cells[index] = mix(was, colour, level * strength);
      }
    }
  }

  /** Another picture with its top left at x, y; clear cells leave what is there. `wash`: mixed into it, as air or night is. */
  stamp(picture: Field, x: number, y: number, { wash = 0, share = 0, flip = false }: { wash?: Paint; share?: number; flip?: boolean } = {}): void {
    x = Math.round(x);
    y = Math.round(y);
    const [from, to] = [Math.max(0, -x), Math.min(picture.width, this.width - x)];
    for (let row = Math.max(0, -y); row < Math.min(picture.height, this.height - y); row++) {
      const into = (y + row) * this.width + x;
      const out = row * picture.width;
      for (let column = from; column < to; column++) {
        const colour = picture.cells[out + (flip ? picture.width - 1 - column : column)]!;
        if (colour) this.cells[into + column] = share > 0 ? mix(colour, wash, share) : colour;
      }
    }
  }

  /** A picture of the same size, moved: only what of it is in sight. */
  lay(from: Field, dx: number, dy: number): void {
    dx = Math.round(dx);
    dy = Math.round(dy);
    const [left, right] = [Math.max(0, dx), Math.min(this.width, from.width + dx)];
    if (right <= left) return;
    for (let y = Math.max(0, dy); y < Math.min(this.height, from.height + dy); y++) {
      const out = (y - dy) * from.width;
      this.cells.set(from.cells.subarray(out + left - dx, out + right - dx), y * this.width + left);
    }
  }

  /** Everything, with this much of a colour over it. */
  veil(colour: Paint, share: number): void {
    if (share <= 0) return;
    for (let index = 0; index < this.cells.length; index++) {
      const was = this.cells[index]!;
      if (was) this.cells[index] = mix(was, colour, share);
    }
  }

  /** Art drawn as rows of letters. */
  art(rows: ReadonlyArray<string>, x: number, y: number, inks: Readonly<Record<string, Paint>>, flip = false): void {
    rows.forEach((row, dy) => {
      for (let dx = 0; dx < row.length; dx++) {
        const colour = inks[row[flip ? row.length - 1 - dx : dx]!];
        if (colour) this.put(Math.round(x) + dx, Math.round(y) + dy, colour);
      }
    });
  }
}

/** Something drawn once and stamped often. */
export function picture(width: number, height: number, draw: (field: Field) => void): Field {
  const field = new Field(Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(height)));
  draw(field);
  return field;
}
