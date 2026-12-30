import { clamp, ease, hash, lerp, mix, paint, paints, type Paint } from "../field";
import { kindAt } from "../pieces";

// The world from above: how high it is in every place, and what colour. It is
// worked out in squares, a little before one comes there, and what is behind
// is written over: so it never ends, and never takes more room.

/** So many places a side: a power of two. What is further off than half of it is in the haze. */
const WIDE = 1024;
const MASK = WIDE - 1;
/** How long a side of a square is, and one more, to see which way it slopes there. */
const N = 64;
const M = N + 1;
/** How far it is over one kind of land. */
export const LAND = 1_450;
/** How far one kind goes over into the next. */
const EDGE = 70;

/** What a place does besides being there. It is kept where a colour has how clear it is. */
export const KIND = { plain: 0xff, water: 0xfe, lamp: 0xfd, pane: 0xfc, fire: 0xfb, blink: 0xfa } as const;
const as = (colour: Paint, kind: number): Paint => ((colour & 0xffffff) | (kind << 24)) >>> 0;

/** A square that is being worked out. */
class Patch {
  readonly h = new Float32Array(M * M);
  readonly c = new Uint32Array(M * M);
  x = 0;
  y = 0;
  seed = 0;
  private readonly layers = Array.from({ length: 9 }, () => new Float32Array(M * M));
  private used = 0;

  at(x: number, y: number, seed: number): void {
    this.x = x;
    this.y = y;
    this.seed = seed;
    this.used = 0;
  }

  /** Smooth noise over all of it, 0 to 1, its hills about so many places apart. */
  noise(every: number, salt: number): Float32Array {
    const out = this.layers[this.used++ % this.layers.length]!;
    const seed = this.seed + salt * 131;
    const of = (x: number, y: number) => hash(x + seed * 131, y);
    for (let row = 0; row < M; row++) {
      const v = (this.y + row) / every;
      const cy = Math.floor(v);
      const fy = ease(v - cy);
      let was = Number.NaN;
      let [left, right] = [0, 0];
      for (let column = 0; column < M; column++) {
        const u = (this.x + column) / every;
        const cx = Math.floor(u);
        if (cx !== was) {
          left = lerp(of(cx, cy), of(cx, cy + 1), fy);
          right = lerp(of(cx + 1, cy), of(cx + 1, cy + 1), fy);
          was = cx;
        }
        const fx = u - cx;
        out[row * M + column] = left + (right - left) * fx * fx * (3 - 2 * fx);
      }
    }
    return out;
  }

  /** Every place of it: `make` says how high it is, and in `ink` what it is. */
  each(make: (x: number, y: number, index: number) => number): void {
    for (let row = 0, index = 0; row < M; row++) for (let column = 0; column < M; column++, index++) this.h[index] = make(this.x + column, this.y + row, index);
  }
}

const roll = (x: number, y: number, salt = 0): number => hash(x + salt * 7_919, y - salt * 104_729);
/** Which of some it is there. */
const pick = <T>(of: ReadonlyArray<T>, share: number): T => of[Math.min(of.length - 1, Math.floor(share * of.length))]!;

/** The two nearest of points strewn about: how far it is to the border between them, and which is the nearest. */
function cellOf(x: number, y: number, every: number, salt: number): { edge: number; id: number; dx: number; dy: number } {
  const [cx, cy] = [Math.floor(x / every), Math.floor(y / every)];
  let [first, second, id, bx, by] = [1e9, 1e9, 0, 0, 0];
  for (let row = cy - 1; row <= cy + 1; row++) for (let column = cx - 1; column <= cx + 1; column++) {
    const [px, py] = [(column + 0.12 + roll(column, row, salt) * 0.76) * every - x, (row + 0.12 + roll(column, row, salt + 1) * 0.76) * every - y];
    const far = Math.sqrt(px * px + py * py);
    if (far < first) [second, first, id, bx, by] = [first, far, roll(column, row, salt + 2), -px, -py];
    else if (far < second) second = far;
  }
  return { edge: second - first, id, dx: bx, dy: by };
}
/** One of the large things that are far apart: where this place is beside the nearest, and its dice. */
function lone(x: number, y: number, every: number, salt: number): { dx: number; dy: number; dice: number; there: boolean } {
  const [cx, cy] = [Math.floor(x / every), Math.floor(y / every)];
  const [px, py] = [(cx + 0.3 + roll(cx, cy, salt) * 0.4) * every, (cy + 0.3 + roll(cx, cy, salt + 1) * 0.4) * every];
  const dice = roll(cx, cy, salt + 2);
  return { dx: x - px, dy: y - py, dice, there: roll(cx, cy, salt + 3) > 0.3 };
}

export interface Land {
  readonly id: string;
  /** What it does to the distance: its own colour in the haze. */
  readonly haze: Paint;
  /** What comes down here now and then. */
  readonly falls?: "snow" | "leaves" | "sparks" | "threads";
  readonly grow: (patch: Patch) => void;
}

const [SEA, SEA_DEEP, LAGOON, REEF] = paints("#3aa6c6", "#22739f", "#7fe0d4", "#58c4b0") as [Paint, Paint, Paint, Paint];
const ROOFS = paints("#d8604a", "#b8503c", "#e88a5c", "#8a5a54", "#6a7a94");
const WOODS = paints("#3f8a4e", "#549c54", "#2f7048", "#468f4a");
const WARM = paint("#ffd98a");
const BRINE = paint("#8a3c54");

const islands: Land = {
  id: "islands",
  haze: paint("#a8e0ea"),
  grow: (p) => {
    const [a, b, c, d] = [p.noise(150, 1), p.noise(54, 2), p.noise(17, 3), p.noise(8, 4)];
    const [sand, wet, rock] = paints("#f8e6b4", "#ecd294", "#8f7c70") as [Paint, Paint, Paint];
    const leaves = paints("#3f9a52", "#5cb45a", "#2f8050", "#7cc864");
    p.each((x, y, i) => {
      const e = a[i]! * 0.6 + b[i]! * 0.29 + c[i]! * 0.11 - 0.555;
      if (e < 0) {
        const deep = -e * 9;
        const colour = deep < 0.28 ? mix(LAGOON, SEA, deep / 0.28) : mix(SEA, SEA_DEEP, clamp((deep - 0.28) / 0.5));
        p.c[i] = as(deep < 0.34 && d[i]! > 0.66 ? mix(colour, REEF, 0.7) : colour, KIND.water);
        // Somebody is out in a boat.
        const boat = lone(x, y, 58, 12);
        if (boat.there && deep > 0.2) {
          if (Math.abs(boat.dx) < 1.6 && Math.abs(boat.dy) < 3) return ((p.c[i] = paint(boat.dice > 0.5 ? "#ffffff" : "#ffcf6a")), Math.abs(boat.dx) < 0.8 && Math.abs(boat.dy) < 1.2 ? 4.5 : 1.2);
          if (boat.dy < -2 && boat.dy > -19 && Math.abs(Math.abs(boat.dx) - (-boat.dy - 2) * 0.28) < 0.8) p.c[i] = as(paint("#dff8fa"), KIND.water);
        }
        return 0;
      }
      if (e < 0.022) return ((p.c[i] = e < 0.007 ? wet : sand), 0.6 + e * 40);
      if (e > 0.17 && c[i]! > 0.4) return ((p.c[i] = d[i]! > 0.5 ? rock : mix(rock, SEA_DEEP, 0.2)), 3 + e * 170 + c[i]! * 8);
      p.c[i] = pick(leaves, (roll(x, y) + d[i]!) / 2);
      return 1.6 + e * 150 + roll(x, y, 1) * 2;
    });
  },
};

const farms: Land = {
  id: "farms",
  haze: paint("#cfe6e4"),
  grow: (p) => {
    const [a, b, river, road, bent] = [p.noise(150, 1), p.noise(48, 2), p.noise(240, 3), p.noise(210, 4), p.noise(74, 5)];
    const crops = paints("#8cc45c", "#a9d06a", "#e8cc5c", "#f4e06a", "#6fae54", "#c8a860", "#b8d47c", "#d8b468", "#7cb858");
    p.each((x, y, i) => {
      const high = a[i]! * 17 + b[i]! * 6;
      const wet = Math.abs(river[i]! - 0.5);
      if (wet < 0.013) return ((p.c[i] = as(mix(SEA, LAGOON, 0.3), KIND.water)), high * 0.55);
      if (wet < 0.02) return ((p.c[i] = WOODS[(x + y) & 3]!), high * 0.7 + roll(x, y) * 3);
      if (Math.abs(road[i]! - 0.5) < 0.0055) return ((p.c[i] = (x + y) % 9 === 0 ? as(paint("#e8dcc4"), KIND.lamp) : paint("#e8dcc4")), high);
      const [u, v] = [x + (bent[i]! - 0.5) * 46, y + (a[i]! - 0.5) * 34];
      const line = Math.floor(v / 23);
      const across = u + roll(line, 3) * 31;
      const field = Math.floor(across / 31);
      const [fu, fv] = [across - field * 31, v - line * 23];
      const what = roll(field, line, 2);
      if (fu < 1.3 || fv < 1.3) return ((p.c[i] = pick(WOODS, roll(x, y))), high + 1 + roll(x, y, 4) * 1.8);
      if (what > 0.86) return ((p.c[i] = pick(WOODS, (roll(x, y) + b[i]!) / 2)), high + 2.4 + roll(x, y, 1) * 2.6);
      if (what > 0.79) {
        // A village: a house here and there, a garden round each, and a church in the middle.
        const [hx, hy] = [Math.floor(fu / 5), Math.floor(fv / 5)];
        const [ix, iy] = [Math.floor(fu) % 5, Math.floor(fv) % 5];
        if (hx === 3 && hy === 2) return ((p.c[i] = ix < 2 && iy < 2 ? paint("#5a6a80") : paint("#f2e8d8")), high + (ix < 2 && iy < 2 ? 9 : 3.4));
        if (roll(hx + field * 9, hy + line * 9, 5) > 0.36 && ix > 0 && ix < 4 && iy > 0 && iy < 4) return ((p.c[i] = as(pick(ROOFS, roll(hx + field * 9, hy + line * 9, 6)), roll(x, y, 7) > 0.6 ? KIND.lamp : KIND.plain)), high + (ix === 2 ? 3 : 2.2));
        return ((p.c[i] = roll(x, y) > 0.8 ? WOODS[1]! : paint("#a8cc78")), high + (roll(x, y) > 0.8 ? 1.4 : 0));
      }
      const crop = pick(crops, roll(field, line, 8));
      const rows = roll(field, line, 9) > 0.5 ? Math.floor(fu) % 3 === 0 : Math.floor(fv) % 3 === 0;
      if (what < 0.12 && Math.floor(fu) % 6 === 3 && Math.floor(fv) % 5 === 2) return ((p.c[i] = paint("#f0dc9c")), high + 1.2);
      p.c[i] = rows ? mix(crop, WOODS[2]!, 0.16) : crop;
      return high;
    });
  },
};

const alps: Land = {
  id: "alps",
  haze: paint("#c4d8f0"),
  falls: "snow",
  grow: (p) => {
    const [a, b, c, d] = [p.noise(150, 1), p.noise(58, 2), p.noise(15, 3), p.noise(230, 4)];
    const [snow, blue, rock, stone, meadow] = paints("#ffffff", "#d4e2f6", "#8c8698", "#a8a2b0", "#8cc060") as [Paint, Paint, Paint, Paint, Paint];
    p.each((x, y, i) => {
      const [one, two] = [1 - Math.abs(a[i]! * 2 - 1), 1 - Math.abs(b[i]! * 2 - 1)];
      const high = (one * one * 0.66 + one * two * 0.42) * 96 * (0.55 + d[i]! * 0.6) + c[i]! * 8 - 7;
      if (high < 4) return ((p.c[i] = as(mix(paint("#3f8cb4"), LAGOON, clamp(high / 8 + 0.4)), KIND.water)), 4);
      const line = 44 + c[i]! * 20;
      if (high > line) return ((p.c[i] = roll(x >> 1, y >> 1) > 0.72 && c[i]! < 0.4 ? rock : roll(x, y) > 0.8 ? blue : snow), high + 1);
      if (high > line - 13) return ((p.c[i] = roll(x, y) > 0.5 ? rock : stone), high);
      if (high > 13 && c[i]! + b[i]! * 0.5 > 0.62) return ((p.c[i] = pick(paints("#2f6a4c", "#3a7a52", "#275a44"), roll(x, y))), high + 1.5 + roll(x, y, 1) * 2.8);
      const hut = lone(x, y, 44, 9);
      if (hut.there && high < 24 && Math.abs(hut.dx) < 2 && Math.abs(hut.dy) < 1.6) return ((p.c[i] = as(hut.dice > 0.5 ? paint("#a8623c") : paint("#7a4a34"), KIND.lamp)), high + 2.6);
      p.c[i] = roll(x, y) > 0.86 ? paint("#ffe27a") : roll(x >> 2, y >> 2) > 0.5 ? meadow : mix(meadow, WOODS[1]!, 0.4);
      return high;
    });
  },
};

const desert: Land = {
  id: "desert",
  haze: paint("#f4d8b0"),
  grow: (p) => {
    const [a, b, c] = [p.noise(96, 1), p.noise(170, 2), p.noise(36, 3)];
    const [light, sand, dark, stone] = paints("#ffdf9c", "#f2c478", "#d89c58", "#e6bf84") as [Paint, Paint, Paint, Paint];
    p.each((x, y, i) => {
      const along = (x * 0.8 + y * 0.32 + a[i]! * 92) / 44;
      const part = along - Math.floor(along);
      const dune = part < 0.72 ? part / 0.72 : (1 - part) / 0.28;
      let high = dune * dune * (4 + b[i]! * 17) + c[i]! * 3;
      // Older than anybody knows; and somebody has a tent beside it.
      const tomb = lone(x, y, 250, 9);
      const size = 24 + tomb.dice * 26;
      const away = Math.max(Math.abs(tomb.dx), Math.abs(tomb.dy));
      if (tomb.there && away < size) {
        const step = Math.floor((size - away) / 2) * 2;
        p.c[i] = Math.floor(size - away) % 2 ? stone : tomb.dx < -Math.abs(tomb.dy) ? dark : mix(stone, light, 0.5);
        if (away < 3) p.c[i] = as(WARM, KIND.plain);
        return Math.max(high, 2 + step * 0.92);
      }
      if (tomb.there && Math.abs(tomb.dx - size - 14) < 2.4 && Math.abs(tomb.dy + 9) < 2.4) return ((p.c[i] = as(paint("#d8503c"), KIND.lamp)), high + 3);
      const pool = b[i]! + c[i]! * 0.2;
      if (pool > 0.92) return ((p.c[i] = as(LAGOON, KIND.water)), 1);
      if (pool > 0.87) {
        high = 1.5 + c[i]! * 2;
        return ((p.c[i] = roll(x, y) > 0.5 ? paint("#4f9a4c") : paint("#7cb85c")), high + (roll(x >> 1, y >> 1, 3) > 0.7 ? 5 : 0.6));
      }
      p.c[i] = part > 0.72 ? dark : (Math.floor(along * 44) + y) % 6 === 0 ? mix(sand, dark, 0.22) : dune > 0.8 ? light : sand;
      return high;
    });
  },
};

const city: Land = {
  id: "city",
  haze: paint("#c4cfe0"),
  grow: (p) => {
    const [middle, river, green] = [p.noise(210, 1), p.noise(260, 2), p.noise(120, 3)];
    const [street, walk] = paints("#6a6f82", "#9a9fae") as [Paint, Paint];
    const tops = paints("#c8ccd6", "#a8b0c0", "#d8c4a8", "#b88a74", "#8c9cb8", "#d0d8e4", "#9a8a9c");
    p.each((x, y, i) => {
      const [bx, by] = [Math.floor(x / 26), Math.floor(y / 34)];
      const [ix, iy] = [x - bx * 26, y - by * 34];
      const wet = Math.abs(river[i]! - 0.5);
      const onStreet = ix < 5 || iy < 5;
      if (wet < 0.035) {
        // The bridges go on where the streets do.
        if (ix < 4 && by % 2 === 0) return ((p.c[i] = ix === 0 || ix === 3 ? as(paint("#d86a4c"), KIND.lamp) : street), 4);
        p.c[i] = as(mix(SEA, SEA_DEEP, 0.4), KIND.water);
        return 0;
      }
      if (wet < 0.041) return ((p.c[i] = walk), 1.6);
      if (onStreet) {
        const lamp = (ix === 0 || ix === 4 || iy === 0 || iy === 4) && (x + y) % 4 === 0;
        // Those on their way home.
        const car = (ix === 1 || ix === 3) && iy > 5 && roll(x, y >> 1, 6) > 0.86;
        p.c[i] = lamp ? as(walk, KIND.lamp) : car ? as(pick(paints("#e8604a", "#ffd34d", "#ffffff", "#4a90c4"), roll(x, y)), KIND.lamp) : ix === 0 || ix === 4 || iy === 0 || iy === 4 ? walk : ix === 2 && y % 5 < 2 ? paint("#e8e4d4") : street;
        return car ? 2 : 1;
      }
      if (green[i]! > 0.72 || roll(bx, by, 4) > 0.93) {
        const pond = Math.hypot(ix - 15, iy - 18) < 5;
        if (pond) return ((p.c[i] = as(LAGOON, KIND.water)), 0.8);
        const tree = roll(x, y) > 0.55;
        return ((p.c[i] = tree ? pick(WOODS, roll(x, y, 1)) : paint("#8cc468")), tree ? 3.4 + roll(x, y, 2) : 1);
      }
      const [lx, ly] = [Math.floor((ix - 5) / 10.5), Math.floor((iy - 5) / 14.5)];
      const [qx, qy] = [Math.floor((ix - 5) % 10.5), Math.floor((iy - 5) % 14.5)];
      const lot = roll(bx * 2 + lx, by * 2 + ly, 5);
      if (qx > 8 || qy > 12) return ((p.c[i] = walk), 1);
      const down = clamp((middle[i]! - 0.34) * 2.1);
      const edge = qx === 0 || qy === 0 || qx === 8 || qy === 12;
      const tall = 5 + lot * 7 + lot ** 3 * 62 * down;
      const roof = pick(tops, roll(bx * 2 + lx, by * 2 + ly, 7));
      // The tallest get narrower towards the top, and have a light there.
      const inner = tall > 34 && qx > 2 && qx < 6 && qy > 3 && qy < 9;
      if (inner) return ((p.c[i] = qx === 4 && qy === 6 ? as(paint("#ff6a5c"), KIND.blink) : as(mix(roof, SEA, 0.2), KIND.pane)), tall + 9 + (qx === 4 && qy === 6 ? 3 : 0));
      p.c[i] = edge ? as(mix(roof, street, 0.32), KIND.pane) : qx === 4 && qy === 5 ? mix(roof, street, 0.5) : roof;
      return tall + (qx > 2 && qx < 6 && qy > 3 && qy < 7 && !edge ? 1.4 : 0);
    });
  },
};

const ice: Land = {
  id: "ice",
  haze: paint("#d4e6f6"),
  falls: "snow",
  grow: (p) => {
    const [a, c] = [p.noise(150, 1), p.noise(12, 2)];
    const [white, pale, blue, lead] = paints("#ffffff", "#e2eefa", "#a8d0ec", "#2a6c98") as [Paint, Paint, Paint, Paint];
    p.each((x, y, i) => {
      const open = clamp((a[i]! - 0.42) * 3);
      const { edge, id, dx, dy } = cellOf(x + c[i]! * 5, y, 25, 3);
      if (edge < 1.3 + open * 11) {
        // Under water the ice goes on.
        const ship = lone(x, y, 260, 20);
        if (ship.there && Math.abs(ship.dx) < 2.4 && Math.abs(ship.dy) < 9) return ((p.c[i] = Math.abs(ship.dy) < 3 ? as(paint("#fff4e4"), KIND.lamp) : paint("#d8483a")), Math.abs(ship.dy) < 3 ? 6 : 2.6);
        return ((p.c[i] = as(edge < 1.3 + open * 11 - 1.4 ? lead : paint("#5cb4cc"), KIND.water)), 0);
      }
      if (id > 0.84) {
        // A berg: a slab that leans.
        const high = Math.max(2, 9 + (id - 0.84) * 130 + dx * 0.7 + dy * 0.35);
        return ((p.c[i] = roll(x >> 1, y, 3) > 0.7 ? blue : c[i]! > 0.6 ? pale : white), Math.min(high, 34) * clamp(edge / 5, 0.3, 1));
      }
      // Somebody waddles over it in a row.
      const walk = lone(x, y, 96, 24);
      if (walk.there && Math.abs(walk.dx) < 0.8 && walk.dy > 0 && walk.dy < 22 && Math.floor(walk.dy) % 3 === 0) return ((p.c[i] = paint("#2c3444")), 2.6);
      p.c[i] = c[i]! > 0.62 ? pale : roll(x, y) > 0.93 ? blue : white;
      return 1.3 + c[i]! * 1.2;
    });
  },
};

const fire: Land = {
  id: "fire",
  haze: paint("#c89aa0"),
  falls: "sparks",
  grow: (p) => {
    const [a, b, c] = [p.noise(110, 1), p.noise(40, 2), p.noise(13, 3)];
    const [ash, black, rust, hot, hotter] = paints("#6a5c68", "#4a404e", "#8a5a54", "#ff7a3c", "#ffd05a") as [Paint, Paint, Paint, Paint, Paint];
    p.each((x, y, i) => {
      const cone = lone(x, y, 270, 9);
      const away = Math.sqrt(cone.dx * cone.dx + cone.dy * cone.dy) + (c[i]! - 0.5) * 9;
      const wide = 78 + cone.dice * 40;
      let high = a[i]! * 13 + b[i]! * 6;
      if (cone.there && away < wide) {
        const up = (1 - away / wide) ** 1.7 * (70 + cone.dice * 34);
        const angle = Math.atan2(cone.dy, cone.dx);
        const flow = Math.abs(Math.sin(angle * 2.5 + cone.dice * 6 + b[i]! * 2.4 + away / 42));
        high += up;
        if (away < 11) return ((p.c[i] = as(c[i]! > 0.5 ? hotter : hot, KIND.fire)), high - (11 - away) * 1.7);
        if (flow < 0.07 + away / 900) return ((p.c[i] = as(c[i]! > 0.6 ? hotter : hot, KIND.fire)), high - 1.6);
        p.c[i] = flow < 0.2 ? black : up > 60 ? rust : roll(x, y) > 0.6 ? ash : mix(ash, black, 0.6);
        return high;
      }
      const { edge, id } = cellOf(x, y + c[i]! * 6, 34, 15);
      if (edge < 0.9 + b[i]! * 1.1 && b[i]! > 0.42) return ((p.c[i] = as(c[i]! > 0.55 ? hotter : hot, KIND.fire)), high - 1.4);
      // Where it has cooled for long enough, something grows.
      if (id > 0.72) return ((p.c[i] = roll(x, y) > 0.5 ? paint("#5a8a5c") : paint("#7ca864")), high + roll(x, y) * 1.8);
      p.c[i] = c[i]! > 0.6 ? ash : roll(x, y) > 0.85 ? rust : mix(ash, black, 0.7);
      return high + c[i]! * 1.6;
    });
  },
};

const terraces: Land = {
  id: "terraces",
  haze: paint("#d0e8dc"),
  grow: (p) => {
    const [a, b, c, d] = [p.noise(120, 1), p.noise(46, 2), p.noise(18, 3), p.noise(66, 4)];
    const greens = paints("#9cd060", "#7cbc54", "#b8dc78", "#6aac50");
    p.each((x, y, i) => {
      const slope = a[i]! * 74 + b[i]! * 20;
      const step = Math.floor(slope / 4.2);
      const part = slope / 4.2 - step;
      const high = step * 4.2;
      if (part < 0.13) return ((p.c[i] = roll(x, y) > 0.6 ? paint("#4f8a48") : paint("#6aa04c")), high + 0.8);
      // Every pool on a step is somebody's: some have just been planted.
      const pool = roll(step, Math.floor((c[i]! + d[i]! * 2) * 5), 4);
      const hut = lone(x, y, 52, 9);
      if (hut.there && Math.abs(hut.dx) < 2.6 && Math.abs(hut.dy) < 2) return ((p.c[i] = as(paint("#c89a5c"), KIND.lamp)), high + 3.4 - Math.abs(hut.dx) * 0.6);
      if (d[i]! > 0.74) return ((p.c[i] = pick(WOODS, roll(x, y))), high + 2 + roll(x, y, 1) * 4);
      if (pool > 0.5) return ((p.c[i] = as(mix(paint("#a8d8dc"), greens[1]!, (pool - 0.5) * 0.7), KIND.water)), high);
      p.c[i] = (x + y) % 3 === 0 ? mix(pick(greens, pool * 2), WOODS[0]!, 0.25) : pick(greens, pool * 2);
      return high + 0.5;
    });
  },
};

const autumn: Land = {
  id: "autumn",
  haze: paint("#f0d4b4"),
  falls: "leaves",
  grow: (p) => {
    const [a, b, c, d] = [p.noise(130, 1), p.noise(42, 2), p.noise(11, 3), p.noise(88, 4)];
    const leaves = paints("#5a8a4c", "#a8a84c", "#f4c84c", "#f0a03c", "#e07a34", "#c84e34", "#a83c38");
    p.each((x, y, i) => {
      const high = a[i]! * 25 + b[i]! * 6;
      const lake = d[i]! * 0.72 + b[i]! * 0.28;
      if (lake < 0.46) return ((p.c[i] = as(mix(paint("#3a7ca4"), paint("#2a5a84"), clamp((0.46 - lake) * 6)), KIND.water)), 7);
      if (lake < 0.472) return ((p.c[i] = paint("#e8cfa0")), 7.6);
      const jetty = lone(x, y, 74, 9);
      if (jetty.there && Math.abs(jetty.dx) < 2.4 && Math.abs(jetty.dy) < 2.4) return ((p.c[i] = as(paint("#8a4a34"), KIND.lamp)), Math.max(7, high) + 3.4);
      if (jetty.there && Math.abs(jetty.dx) < 7 && Math.abs(jetty.dy) < 7) return ((p.c[i] = paint("#c8b45c")), Math.max(7, high));
      p.c[i] = pick(leaves, clamp(c[i]! * 0.5 + roll(x >> 1, y >> 1) * 0.24 + b[i]! * 0.5 - 0.12));
      return Math.max(7.6, high) + 1.4 + roll(x, y, 1) * 3.2 + c[i]! * 2;
    });
  },
};

const canals: Land = {
  id: "canals",
  haze: paint("#d4e8ec"),
  grow: (p) => {
    const bent = p.noise(260, 1);
    const colours = paints("#e8483c", "#ffd34d", "#ff9ac4", "#a05ac8", "#ff8a3c", "#fff4ea", "#7cb85c", "#d83c6a", "#8cc864");
    p.each((x, y, i) => {
      const [u, v] = [x + bent[i]! * 60, y];
      const [bx, by] = [Math.floor(u / 74), Math.floor(v / 58)];
      const [ix, iy] = [Math.floor(u - bx * 74), v - by * 58];
      if (ix < 4 || iy < 3) return ((p.c[i] = as(mix(SEA, LAGOON, 0.35), KIND.water)), 0);
      if (ix < 6 || iy < 5) return ((p.c[i] = paint("#8cc060")), 1.4);
      if (ix === 7 && iy % 6 === 0) return ((p.c[i] = pick(WOODS, roll(x, y))), 6);
      // A mill at the corner of it.
      const [mx, my] = [ix - 14, iy - 12];
      if (roll(bx, by, 3) > 0.55 && Math.abs(mx) < 11 && Math.abs(my) < 9) {
        if (Math.hypot(mx, my) < 2.6) return ((p.c[i] = as(Math.hypot(mx, my) < 1.4 ? paint("#5a6a5a") : paint("#f0e4d0"), KIND.lamp)), 11);
        if (Math.abs(Math.abs(mx) - Math.abs(my)) < 0.9 && Math.hypot(mx, my) < 9) return ((p.c[i] = paint("#fff8ec")), 9.4);
        return ((p.c[i] = paint("#8cc468")), 1.2);
      }
      const strip = Math.floor((roll(bx, by, 4) > 0.5 ? ix : iy) / 7);
      const colour = pick(colours, roll(bx * 11 + strip, by, 5));
      const row = (roll(bx, by, 4) > 0.5 ? ix : iy) % 7;
      p.c[i] = row === 0 ? paint("#6a9c50") : row % 2 ? colour : mix(colour, WOODS[0]!, 0.16);
      return row === 0 ? 0.8 : 1.5;
    });
  },
};

const clouds: Land = {
  id: "clouds",
  haze: paint("#c4cdf2"),
  grow: (p) => {
    const [a, b, c, d] = [p.noise(84, 1), p.noise(36, 2), p.noise(15, 3), p.noise(200, 4)];
    const [white, pale, lilac] = paints("#ffffff", "#e4e2f6", "#b9b6de") as [Paint, Paint, Paint];
    p.each((x, y, i) => {
      const puff = Math.abs(a[i]! * 2 - 1) * 26 + Math.abs(b[i]! * 2 - 1) * 13 + Math.abs(c[i]! * 2 - 1) * 5;
      const high = 4 + puff * (0.45 + d[i]! * 0.8);
      // Tops of mountains, and once in a while somebody lives on one.
      const top = lone(x, y, 190, 9);
      const away = Math.hypot(top.dx, top.dy) + (c[i]! - 0.5) * 8;
      const peak = (1 - away / (30 + top.dice * 30)) * (58 + top.dice * 34);
      if (top.there && peak > high) {
        if (away < 3.4 && top.dice > 0.4) return ((p.c[i] = as(away < 1.3 ? paint("#d8604a") : paint("#f4ead8"), KIND.lamp)), peak + (away < 1.3 ? 10 : 5));
        return ((p.c[i] = peak > 44 + c[i]! * 10 ? white : roll(x, y) > 0.5 ? paint("#8c86a0") : paint("#746e8c")), peak);
      }
      p.c[i] = high > 22 ? mix(pale, white, clamp((high - 22) / 9)) : mix(lilac, pale, clamp((high - 6) / 16));
      return high;
    });
  },
};

const quilt: Land = {
  id: "quilt",
  haze: paint("#f0d8dc"),
  falls: "threads",
  grow: (p) => {
    const [a, b] = [p.noise(170, 1), p.noise(300, 2)];
    const cloth = paints("#e8604a", "#ffcf5c", "#4a90c4", "#f4ead8", "#5ab08c", "#f08ab0", "#8a6ac0", "#f0a04c", "#7cc4d8", "#c8503c");
    const [thread, dark] = paints("#fffaf0", "#6a4450") as [Paint, Paint];
    const every = 38;
    p.each((x, y, i) => {
      const [cx, cy] = [Math.floor(x / every), Math.floor(y / every)];
      const [ix, iy] = [x - cx * every, y - cy * every];
      const [u, v] = [ix / every, iy / every];
      const dice = roll(cx, cy, 3);
      const hills = a[i]! * 30 + b[i]! * 12;
      const high = hills + 7 * Math.sqrt(Math.max(0, Math.sin(Math.PI * u) * Math.sin(Math.PI * v)));
      const [one, two] = [pick(cloth, roll(cx, cy, 4)), pick(cloth, roll(cx, cy, 5))];
      const rim = Math.min(ix, iy, every - 1 - ix, every - 1 - iy);
      if (rim < 1) return ((p.c[i] = dark), high);
      if (rim === 3 && (ix + iy) % 5 < 3) return ((p.c[i] = thread), high + 0.7);
      // Buttons, balls of wool, reels of thread, and pins somebody forgot.
      const [dx, dy] = [ix - every / 2, iy - every / 2];
      const away = Math.hypot(dx, dy);
      if (dice > 0.86 && away < 12) {
        const ball = Math.sqrt(144 - away * away);
        return ((p.c[i] = Math.floor((dx * (dice > 0.93 ? 1 : -0.6) + dy + ball * 0.4) / 1.7) % 2 ? one : mix(one, thread, 0.3)), high + ball * 1.5);
      }
      if (dice > 0.74 && dice <= 0.86 && away < 8) {
        const hole = Math.hypot(Math.abs(dx) - 2.4, Math.abs(dy) - 2.4) < 1.2;
        return ((p.c[i] = hole ? dark : away > 6.6 ? mix(two, thread, 0.4) : two), high + (hole ? 1 : away > 6.6 ? 3.4 : 2.4));
      }
      if (dice > 0.68 && dice <= 0.74 && away < 7) return ((p.c[i] = away < 2 ? dark : away > 5.4 ? paint("#e8c890") : Math.floor(away * 2) % 2 ? one : mix(one, dark, 0.3)), high + (away > 5.4 ? 17 : 14));
      if (dice > 0.62 && dice <= 0.68 && away < 2.6) return ((p.c[i] = as(two, KIND.lamp)), high + 26 - away * 1.4);
      const kind = Math.floor(roll(cx, cy, 6) * 5);
      const mark = kind === 0 ? Math.hypot((ix % 8) - 3.5, (iy % 8) - 3.5) < 2 : kind === 1 ? Math.floor(ix / 4) % 2 === 0 : kind === 2 ? (Math.floor(ix / 6) + Math.floor(iy / 6)) % 2 === 0 : kind === 3 ? Math.floor((ix + iy) / 5) % 2 === 0 : (ix % 9 === 4 && iy % 3) || (iy % 9 === 4 && ix % 3);
      p.c[i] = mark ? mix(two, one, 0.12) : one;
      return high;
    });
  },
};

const salt: Land = {
  id: "salt",
  haze: paint("#f4e4e8"),
  grow: (p) => {
    const [a, b, c] = [p.noise(120, 1), p.noise(30, 2), p.noise(9, 3)];
    const pools = paints("#f08a9c", "#e8604a", "#f4b04c", "#7cd0bc", "#4aa4bc", "#f8c8d4", "#d84a5c", "#c8e4dc");
    const [white, grey] = paints("#fffdf8", "#e4dce0") as [Paint, Paint];
    p.each((x, y, i) => {
      const { edge, id, dx, dy } = cellOf(x + b[i]! * 7, y, 44, 3);
      if (edge < 3) return ((p.c[i] = c[i]! > 0.5 ? white : grey), 1.6 + c[i]!);
      // The salt lies in heaps, in rows.
      if (id > 0.86) {
        const heap = Math.hypot(((x % 9) + 9) % 9 - 4, ((y % 9) + 9) % 9 - 4);
        return ((p.c[i] = heap < 3.6 ? white : grey), heap < 3.6 ? 1 + (3.6 - heap) * 2.2 : 1);
      }
      const far = Math.hypot(dx, dy) / 30;
      const colour = pick(pools, id / 0.86);
      p.c[i] = as(mix(mix(colour, white, clamp(0.3 - edge / 30)), mix(colour, BRINE, 0.32), clamp(0.6 - far * 0.8 + (a[i]! - 0.5) * 0.5)), KIND.water);
      return 0.4;
    });
  },
};

const board: Land = {
  id: "board",
  haze: paint("#a8d8c4"),
  grow: (p) => {
    const [a] = [p.noise(200, 1)];
    const [green, deep, gold, tin, chip, print] = paints("#2f9468", "#267c5a", "#f0c860", "#dfe6ee", "#33343f", "#c8d4d0") as [Paint, Paint, Paint, Paint, Paint, Paint];
    p.each((x, y, i) => {
      const [bx, by] = [Math.floor(x / 92), Math.floor(y / 76)];
      const [ix, iy] = [x - bx * 92, y - by * 76];
      const dice = roll(bx, by, 3);
      const [dx, dy] = [ix - 46, iy - 38];
      if (dice > 0.34) {
        // Chips, with all their legs on the ground.
        const [half, deepness] = [15 + Math.floor(roll(bx, by, 4) * 15), 12 + Math.floor(roll(bx, by, 5) * 12)];
        const [ax, ay] = [Math.abs(dx), Math.abs(dy)];
        if (ax < half && ay < deepness) {
          const line = ay < deepness - 4 && ax < half - 4 && Math.floor(dy + 60) % 5 < 2 && roll(Math.floor(dx / 2) + bx * 60, Math.floor(dy / 5) + by * 30, 6) > 0.36 && dy < 4;
          const lamp = Math.abs(dx + half - 4) < 1.5 && Math.abs(dy - deepness + 4) < 1.5;
          p.c[i] = lamp ? as(paint("#7af0ff"), KIND.blink) : line ? print : ax > half - 2 || ay > deepness - 2 ? mix(chip, tin, 0.18) : chip;
          return 8 + roll(bx, by, 7) * 14;
        }
        if (ax < half + 6 && ay < deepness && Math.floor(dy + 60) % 4 < 2) return ((p.c[i] = tin), ax < half + 3 ? 5 : 1.6);
        if (ay < deepness + 6 && ax < half && Math.floor(dx + 60) % 4 < 2) return ((p.c[i] = tin), ay < deepness + 3 ? 5 : 1.6);
      } else {
        // Tins that hum, coils, and rows of small lights.
        for (const [px, py, r] of [[-22, -16, 9], [4, -14, 7], [24, 12, 10], [-14, 16, 6]] as const) {
          const far = Math.hypot(dx - px, dy - py);
          if (far < r) return ((p.c[i] = far > r - 1.4 ? (dice > 0.17 ? paint("#4a78c8") : paint("#c8603c")) : Math.abs(dx - px) < 0.8 || Math.abs(dy - py) < 0.8 ? paint("#8f9cac") : tin), 14 + r * 1.4);
        }
        if (iy % 12 === 6 && ix % 7 < 2 && ix > 60) return ((p.c[i] = as(pick(paints("#ff5c6a", "#7af09a", "#ffd34d"), roll(ix, iy, 8)), KIND.blink)), 4);
      }
      // The lines between them: straight on, or once round a corner.
      const [lx, ly] = [Math.floor(x / 6), Math.floor(y / 6)];
      const run = Math.floor((a[i]! > 0.5 ? ly : lx) / 5);
      const wide = a[i]! > 0.5 ? ((y % 6) + 6) % 6 : ((x % 6) + 6) % 6;
      const lane = a[i]! > 0.5 ? ly : lx;
      if (roll(lane, run + 40, 9) > 0.34 && wide < 2) return ((p.c[i] = roll(lx, ly, 10) > 0.92 ? as(paint("#fff6d0"), KIND.blink) : gold), 1);
      if (roll(lx, ly, 11) > 0.965 && Math.hypot(((x % 6) + 6) % 6 - 2.5, ((y % 6) + 6) % 6 - 2.5) < 2) return ((p.c[i] = tin), 1.6);
      p.c[i] = roll(x >> 3, y >> 3) > 0.5 ? green : mix(green, deep, 0.5);
      return 0.6;
    });
  },
};

const canyon: Land = {
  id: "canyon",
  haze: paint("#f0c8b0"),
  grow: (p) => {
    const [a, b, c, d] = [p.noise(230, 1), p.noise(62, 2), p.noise(17, 3), p.noise(100, 4)];
    const layers = paints("#f0a870", "#d8784c", "#c0603f", "#f4c08c", "#a84e3c", "#e08c5c");
    p.each((x, y, i) => {
      const away = Math.abs(a[i]! - 0.5) * 2 + (b[i]! - 0.5) * 0.24 + (c[i]! - 0.5) * 0.05;
      if (away < 0.055) return ((p.c[i] = as(away < 0.04 ? paint("#4aa0a4") : paint("#7cc0b0"), KIND.water)), 0);
      if (away < 0.075) return ((p.c[i] = roll(x, y) > 0.4 ? paint("#7ca85c") : paint("#e0b080")), 1.2 + roll(x, y));
      // It goes up in steps, each of another age.
      const up = clamp((away - 0.075) / 0.36) * 60;
      const step = Math.floor(up / 8.5);
      const part = up / 8.5 - step;
      const high = step * 8.5 + ease(part, 0.62, 1) * 8.5;
      if (up >= 60) {
        const bush = roll(x, y) > 0.88 && d[i]! > 0.4;
        return ((p.c[i] = bush ? paint("#6a8c50") : c[i]! > 0.5 ? paint("#e8b47c") : paint("#dca06c")), 60 + b[i]! * 7 + (bush ? 2 : 0));
      }
      p.c[i] = part > 0.6 ? layers[(step * 2 + Math.floor(part * 9)) % layers.length]! : mix(layers[(step + 3) % layers.length]!, paint("#f8d8a8"), 0.25);
      return high + c[i]! * 1.4;
    });
  },
};

export const LANDS: ReadonlyArray<Land> = [islands, farms, alps, city, desert, clouds, autumn, quilt, ice, terraces, fire, canals, board, salt, canyon];

/** What it is lit by, and what lies in its own shadow. */
const [BRIGHT, SHADOW] = paints("#fff6d8", "#3a3060") as [Paint, Paint];

export class Ground {
  /** Twice how high it is. */
  readonly high = new Uint8Array(WIDE * WIDE);
  readonly ink = new Uint32Array(WIDE * WIDE);
  /** Which square is where. */
  private readonly is = new Map<number, string>();
  private readonly one = new Patch();
  private readonly two = new Patch();

  constructor(private readonly seed: number) {}

  land(y: number): Land {
    return LANDS[kindAt(Math.floor(y / LAND), LANDS.length, this.seed)]!;
  }
  index(x: number, y: number): number {
    return ((Math.floor(y) & MASK) << 10) | (Math.floor(x) & MASK);
  }
  /** How high it is there, if one has been there. */
  at(x: number, y: number): number {
    return this.high[this.index(x, y)]! / 2;
  }

  /** Works out what one is about to see from there. What is only just out of sight is left for later, one square at a time. */
  see(x: number, y: number, lean: number, wide: number, far: number): void {
    const [cos, sin] = [Math.cos(lean), Math.sin(lean)];
    const [cx, cy] = [Math.floor(x / N), Math.floor(y / N)];
    const reach = Math.ceil((far + 90) / N);
    let later: readonly [number, number] | undefined;
    for (let row = -1; row <= reach; row++) for (let column = -reach; column <= reach; column++) {
      const [dx, dy] = [(cx + column + 0.5) * N - x, (cy + row + 0.5) * N - y];
      const ahead = dx * sin + dy * cos;
      const side = Math.abs(dx * cos - dy * sin);
      if (ahead < -60 || ahead > far + 90 || side > Math.max(0, ahead) * wide + 52) continue;
      const [bx, by] = [cx + column, cy + row];
      const slot = ((by & (WIDE / N - 1)) << 4) | (bx & (WIDE / N - 1));
      const name = `${bx} ${by}`;
      if (this.is.get(slot) === name) continue;
      if (ahead > far + 34) {
        later ??= [bx, by];
        continue;
      }
      this.is.set(slot, name);
      this.make(bx * N, by * N);
    }
    if (later) {
      this.is.set(((later[1] & (WIDE / N - 1)) << 4) | (later[0] & (WIDE / N - 1)), `${later[0]} ${later[1]}`);
      this.make(later[0] * N, later[1] * N);
    }
  }

  private make(x: number, y: number): void {
    const { one, two } = this;
    const number = Math.floor(y / LAND);
    const into = y - number * LAND;
    const land = LANDS[kindAt(number, LANDS.length, this.seed)]!;
    one.at(x, y, this.seed + number * 17);
    land.grow(one);
    // Near where another begins there is some of both.
    const side = into < EDGE ? -1 : into + N > LAND - EDGE ? 1 : 0;
    if (side) {
      two.at(x, y, this.seed + (number + side) * 17);
      LANDS[kindAt(number + side, LANDS.length, this.seed)]!.grow(two);
      const border = (side > 0 ? number + 1 : number) * LAND;
      for (let row = 0, index = 0; row < M; row++) for (let column = 0; column < M; column++, index++) {
        const wave = (hash(Math.floor((x + column) / 9), 5) - 0.5) * 20 + Math.sin((x + column) / 31) * 16;
        const share = ease(((y + row - border + wave) * (side > 0 ? 1 : -1) + EDGE) / (EDGE * 2));
        if (share <= 0) continue;
        one.h[index] = lerp(one.h[index]!, two.h[index]!, share);
        if (hash((x + column) >> 1, (y + row) >> 1) < share) one.c[index] = two.c[index]!;
      }
    }
    for (let row = 0; row < N; row++) for (let column = 0; column < N; column++) {
      const from = row * M + column;
      const to = (((y + row) & MASK) << 10) | ((x + column) & MASK);
      const here = one.h[from]!;
      this.high[to] = Math.round(clamp(here, 0, 127) * 2);
      const colour = one.c[from]!;
      const kind = colour >>> 24;
      if (kind === KIND.water || kind === KIND.fire) {
        this.ink[to] = colour;
        continue;
      }
      // The light comes from the right, and a little from ahead.
      const slope = here - one.h[from + 1]! + (here - one.h[from + M]!) * 0.5;
      const lit = slope > 0 ? mix(colour, BRIGHT, Math.min(0.42, slope * 0.085)) : mix(colour, SHADOW, Math.min(0.46, -slope * 0.1));
      this.ink[to] = as(lit, kind);
    }
  }
}
