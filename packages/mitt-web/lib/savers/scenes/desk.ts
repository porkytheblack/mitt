import { clamp, dither, Field, hash, mix, paint, paints, picture, type Paint } from "../field";
import type { Spot } from "../worker";
import type { Plan, Study } from "./study";

// The desk of the writer, and all that is on it: paper with nothing on it,
// paper with something on it, red ink, tea, and a lamp with a chain.

const WHITE = paint("#ffffff");
const DARK = paint("#1c1622");
const LEAF = paint("#fdf8ec");
const EDGE = paint("#d0c4ac");
const GOLD = paint("#ffd34d");

const FROM = 20;
const TO = 780;
const UP = 8;

export class Desk {
  private readonly still: Field;

  constructor(height: number, edge: number, plan: Plan, [lit, body, grain, dim]: Study["look"]["desk"], seed: number) {
    this.still = picture(TO - FROM, UP + height - edge + 30, (field) => {
      const { width } = field;
      for (let y = UP; y < field.height; y++) for (let x = 0; x < width; x++) {
        // Boards of old wood, with their rings along them.
        const down = y - UP;
        const board = Math.floor(down / 44);
        const wave = down * 1.2 + Math.sin(x / 74 + board * 3 + seed) * 6 + Math.sin(x / 23 + down / 7) * 1.6;
        const ring = wave - Math.floor(wave / 11) * 11;
        field.cells[y * width + x] = down < 2 ? lit : down === 2 ? mix(lit, body, 0.5) : down % 44 === 43 ? dim : ring < 1 ? grain : ring < 2.6 && dither(x, y) > 0.55 ? grain : hash(Math.floor(x / 11), y) > 0.985 ? mix(body, lit, 0.4) : body;
      }
      const at = ([x, y]: Spot): Spot => [Math.round(x - FROM), Math.round(y + UP)];
      const shadow = (x: number, y: number, rx: number, ry: number, share = 0.24) => {
        const [px, py] = at([x, y]);
        for (let row = -ry; row <= ry; row++) for (let column = -rx; column <= rx; column++) if ((column / rx) ** 2 + (row / ry) ** 2 < 1) field.tint(px + column, py + row, DARK, share);
      };

      // What is under the machine, so that nobody below hears it.
      {
        const [x, y] = at(plan.type);
        const [felt, seam] = paints("#3c5a4c", "#e8c878") as [Paint, Paint];
        field.shape([[x - 102, y - 50], [x + 102, y - 50], [x + 112, y + 12], [x - 112, y + 12]], mix(felt, DARK, 0.3));
        field.shape([[x - 101, y - 50], [x + 101, y - 50], [x + 110, y + 10], [x - 110, y + 10]], felt);
        for (let dash = 0; dash < 40; dash++) if (dash % 2) field.rect(x - 104 + dash * 5.2, y + 7, 3, 1, seam);
      }
      // Rings of the cups of other days.
      for (let one = 0; one < 5; one++) {
        const [x, y] = at([plan.cup[0] - 24 + hash(one, seed) * 60, plan.cup[1] - 30 + hash(one, seed + 1) * 40]);
        for (let step = 0; step < 60; step++) if (hash(step, one) > 0.4) field.tint(x + Math.cos(step / 9.55) * 11, y + Math.sin(step / 9.55) * 4.6, dim, 0.5);
      }
      // Paper, that nobody has begun on.
      {
        const [x, y] = at(plan.blank);
        shadow(plan.blank[0] + 2, plan.blank[1] - 14, 34, 18, 0.2);
        for (let sheet = 0; sheet < 9; sheet++) {
          field.shape([[x - 25, y - 35 - sheet], [x + 23, y - 35 - sheet], [x + 28, y - sheet], [x - 29, y - sheet]], sheet % 2 ? EDGE : WHITE);
        }
        field.shape([[x - 25, y - 44], [x + 23, y - 44], [x + 28, y - 9], [x - 29, y - 9]], LEAF);
        // A stone from a beach lies on it.
        field.oval(x + 12, y - 29, 8, 5, paint("#6c7480"));
        field.oval(x + 11, y - 31, 6, 3, paint("#a0a8b4"));
        field.run(x + 5, x + 18, y - 29, WHITE);
      }
      // Red ink, and black, and a pot with what one writes with.
      {
        const [x, y] = at(plan.pens);
        shadow(plan.pens[0], plan.pens[1], 15, 5);
        for (const [dx, tall, hex, tip] of [[-6, 23, "#f0b43c", "#f8e0c0"], [-1, 27, "#5a9a6c", "#f8e0c0"], [5, 21, "#4a78b8", "#e0506a"]] as const) {
          field.line(x + dx * 0.5, y - 10, x + dx, y - tall, paint(hex), 3);
          field.rect(x + dx - 1, y - tall - 3, 3, 3, paint(tip));
        }
        field.rect(x - 9, y - 17, 19, 18, paint("#d8e4ec"));
        field.rect(x - 9, y - 17, 5, 18, WHITE);
        field.rect(x + 6, y - 17, 4, 18, paint("#a8bccc"));
        for (const row of [-12, -5]) field.rect(x - 9, y + row, 19, 2, paint("#4a78b8"));
        if (!plan.high) for (const [dx, hex, shine] of [[-34, "#a82434", "#f07080"], [-52, "#2c3458", "#7080b0"]] as const) {
          field.rect(x + dx - 7, y - 9, 15, 11, paint(hex));
          field.rect(x + dx - 7, y - 9, 3, 11, paint(shine));
          field.rect(x + dx - 4, y - 13, 9, 5, DARK);
          field.rect(x + dx - 3, y - 5, 9, 4, LEAF);
        }
      }
      // A saucer, and a mat under what is hot.
      {
        const [x, y] = at(plan.cup);
        field.oval(x, y + 2, 22, 7, mix(dim, DARK, 0.4));
        field.oval(x, y, 22, 7, paint("#dce4ec"));
        field.oval(x, y - 1, 20, 5.6, WHITE);
        field.oval(x, y, 12, 3, paint("#c4d0dc"));
        const [px, py] = at(plan.pot);
        field.oval(px, py + 2, 27, 7, mix(dim, DARK, 0.3));
        field.oval(px, py + 1, 26, 6, paint("#c8a060"));
        for (let ring = 0; ring < 3; ring++) field.oval(px, py + 1, 22 - ring * 7, 5 - ring * 1.6, ring % 2 ? paint("#c8a060") : paint("#e4c488"));
      }
    });
  }

  paint(field: Field, left: number, lift: number, wash: Paint, share: number): void {
    field.stamp(this.still, FROM - left, lift - UP, { wash, share });
  }
}

/** Finished ones, on their shelf: how high each is, and how thick. */
export interface Volume {
  readonly number: number;
  readonly ink: number;
  readonly thick: number;
}
const BINDINGS = [paints("#a8343c", "#d8646a", "#6c1c24"), paints("#2c5c8c", "#5c90c4", "#183858"), paints("#3c7a54", "#70b088", "#205034"), paints("#c88a2c", "#f0bc60", "#8c5c14"), paints("#6a4488", "#9c78bc", "#44285c"), paints("#2c7a80", "#5cb0b4", "#184c54"), paints("#b85a34", "#e88c60", "#783618")] as unknown as ReadonlyArray<readonly [Paint, Paint, Paint]>;
export const inksOf = (ink: number): readonly [Paint, Paint, Paint] => BINDINGS[ink % BINDINGS.length]!;
export const tallOf = ({ number }: Volume): number => 21 + Math.floor(hash(number, 5) * 6);
/** Its back, with its foot at x, y: x is its left. */
export function spine(field: Field, one: Volume, x: number, y: number, lean = 0): void {
  const [body, lit, dim] = inksOf(one.ink);
  const tall = tallOf(one);
  for (let row = 0; row < tall; row++) {
    const from = Math.round(x + (lean * (tall - row)) / tall);
    const top = Math.round(y) - tall + row;
    field.rect(from, top, one.thick, 1, body);
    field.rect(from, top, 1, 1, lit);
    field.rect(from + one.thick - 1, top, 1, 1, dim);
    if (row === 3 || row === tall - 4) field.rect(from, top, one.thick, 1, GOLD);
  }
  if (one.thick > 5) field.rect(x + lean * 0.5 + one.thick / 2 - 1, y - tall * 0.56, 2, 3, GOLD);
}
/** It from before, held up: `size` 1 as it is brought to the shelf. `who` stands on it. */
export function cover(field: Field, one: Volume, x: number, y: number, size: number, who?: Field): void {
  const [body, lit, dim] = inksOf(one.ink);
  const [wide, tall] = [Math.round(50 * size), Math.round(62 * size)];
  const [left, top] = [Math.round(x - wide / 2), Math.round(y - tall / 2)];
  field.rect(left + 2, top + 2, wide + 2, tall, DARK);
  field.rect(left + wide - 1, top + 2, 3, tall - 3, LEAF);
  field.rect(left, top, wide, tall, body);
  field.rect(left, top, Math.max(2, 5 * size), tall, dim);
  field.rect(left, top, wide, 1, lit);
  const inner = Math.round(7 * size);
  for (const [fx, fy, w, h] of [[left + inner + 2, top + 4, wide - inner - 5, 1], [left + inner + 2, top + tall - 5, wide - inner - 5, 1], [left + inner + 2, top + 4, 1, tall - 8], [left + wide - 4, top + 4, 1, tall - 8]] as const) field.rect(fx, fy, w, h, GOLD);
  if (who && size > 0.8) field.stamp(who, left + wide / 2 + 3 - who.width / 2, top + tall / 2 + 2 - who.height / 2);
}

/** `on`: how much it shines; `pull`: how far its chain is down. It stands, or it hangs from the wall. */
export function lamp(field: Field, x: number, y: number, on: number, pull: number, hangs: boolean): void {
  const [brass, shine, low] = paints("#d8a83c", "#ffe89a", "#8c6420") as [Paint, Paint, Paint];
  const [glass, lit, dim] = paints("#2f8a5c", "#7ad09c", "#1c5a3c") as [Paint, Paint, Paint];
  x = Math.round(x);
  y = Math.round(y);
  const top = hangs ? y - 12 : y - 66;
  if (hangs) {
    field.line(x, top, x + 40, top - 10, low, 4);
    field.line(x, top - 1, x + 40, top - 11, brass, 2);
  } else {
    field.oval(x, y + 1, 19, 6, DARK);
    field.oval(x, y - 1, 18, 5.6, low);
    field.oval(x, y - 2, 17, 5, brass);
    field.oval(x - 4, y - 3, 8, 2, shine);
    field.rect(x - 2, top + 8, 4, 56, brass);
    field.rect(x - 2, top + 8, 1, 56, shine);
    field.oval(x, y - 27, 4, 3, brass);
    field.oval(x, y - 9, 5, 3, brass);
  }
  // Its shade, green as they all are.
  const bright = (ink: Paint, share: number) => mix(ink, paint("#d8ffb0"), on * share);
  for (let row = 0; row < 17; row++) {
    const half = 15 + (row / 17) ** 1.4 * 11;
    field.run(x - half, x + half, top - 4 + row, bright(glass, 0.35));
    field.run(x - half, x - half * 0.5, top - 4 + row, bright(lit, 0.4));
    field.run(x + half * 0.55, x + half, top - 4 + row, bright(dim, 0.3));
  }
  field.oval(x, top - 5, 13, 3, brass);
  field.rect(x - 2, top - 11, 5, 5, brass);
  field.run(x - 26, x + 26, top + 13, on > 0.3 ? paint("#fff6c8") : low);
  field.run(x - 24, x + 24, top + 14, on > 0.3 ? paint("#fff6c8") : low);
  for (let bead = 0; bead < 6; bead++) field.rect(x + 14, top + 15 + bead * 3 + pull * 6, 2, 2, bead % 2 ? brass : shine);
  field.disc(x + 14.5, top + 34 + pull * 6, 2, brass);
  if (on <= 0.02) return;
  // What falls from it, onto the desk.
  for (let row = 0; row < 70; row++) {
    const half = 25 + row * 0.9;
    for (let column = -Math.floor(half); column <= half; column++) field.tint(x + column, top + 15 + row, paint("#ffe9a8"), on * 0.2 * (1 - row / 74) * (1 - (column / half) ** 2 * 0.6));
  }
  field.glow(x, top + 16, 110, paint("#ffdf90"), on * 0.42);
}
/** Where one takes its chain. */
export const chainOf = ([x, y]: Spot, hangs: boolean): Spot => [x + 14, (hangs ? y - 12 : y - 66) + 34];

/** A cup on its own, its foot at x, y. `tea`: how full it is. */
export function teacup(field: Field, x: number, y: number, tea: number, size = 1): void {
  const s = size;
  field.ring(x + 14 * s, y - 9 * s, 5 * s, paint("#b8c8d8"));
  field.ring(x + 14 * s, y - 9 * s, 4.2 * s, WHITE);
  for (let row = 0; row < 16 * s; row++) {
    const half = (8 + Math.sin((row / (16 * s)) * Math.PI * 0.5) * 6) * s;
    const at = y - row;
    field.run(x - half, x + half, at, WHITE);
    field.run(x + half * 0.45, x + half, at, paint("#d0dce8"));
    if (row > 7 * s && row < 11 * s) for (let dot = -2; dot <= 2; dot++) field.rect(x + dot * 5 * s - s, at, 2 * s, 1, dot % 2 ? paint("#4a88c8") : paint("#2c5c9c"));
  }
  field.oval(x, y - 16 * s, 14 * s, 4 * s, paint("#e8f0f6"));
  field.oval(x, y - 15.6 * s, 12.4 * s, 3.2 * s, paint("#c4d0dc"));
  if (tea > 0.05) {
    field.oval(x, y - (13.6 + tea * 2) * s, (10.4 + tea * 1.8) * s, 2.8 * s, paint("#a85c24"));
    field.oval(x - 3 * s, y - (14 + tea * 2) * s, 5 * s, 1 * s, paint("#dc9450"));
  }
}

const tipped = (x: number, y: number, tilt: number) => {
  const [sin, cos] = [Math.sin(-tilt * 0.7), Math.cos(tilt * 0.7)];
  return (dx: number, dy: number): Spot => [x + dx * cos - (dy + 14) * sin, y - 14 + dx * sin + (dy + 14) * cos];
};
/** Where it comes out of the pot. */
export const spoutOf = (x: number, y: number, tilt: number): Spot => tipped(x, y, tilt)(-29.5, -26);
/** A pot, held by its handle at the right. `tilt`: how far it is over. */
export function teapot(field: Field, x: number, y: number, tilt: number): void {
  const [body, lit, dim, line] = paints("#4a88c8", "#8cc0f0", "#2c5c9c", "#f4f8fc") as [Paint, Paint, Paint, Paint];
  const at = tipped(x, y, tilt);
  const disc = (dx: number, dy: number, r: number, ink: Paint) => field.disc(...at(dx, dy), r, ink);
  for (let step = 0; step <= 12; step++) disc(-15 - step * 1.15, -10 - step * 1.25, 4.4 - step * 0.17, step < 11 ? body : lit);
  for (let step = 0; step <= 16; step++) {
    const round = -1.35 + (step / 16) * 2.7;
    disc(17 + Math.cos(round) * 10, -15 + Math.sin(round) * 10, 2.2, dim);
    disc(16.6 + Math.cos(round) * 10, -15.6 + Math.sin(round) * 10, 1.2, body);
  }
  const [cx, cy] = at(0, -14);
  field.oval(cx, cy, 20, 15, body);
  field.oval(cx + 4, cy + 4, 14, 10, mix(body, dim, 0.5));
  field.oval(cx - 5, cy - 4, 9, 6, lit);
  field.oval(cx - 7, cy - 6, 4, 2.4, WHITE);
  for (let dot = -3; dot <= 3; dot++) disc(dot * 5.4, -9 + Math.abs(dot) * 0.3, 1.4, line);
  field.oval(...at(0, -27), 9, 3, dim);
  field.oval(...at(0, -28), 8, 2.4, lit);
  disc(0, -32, 2.6, line);
}

/** What was a page. `size`: 1 as it lies in both hands, smaller as it is pressed. */
export function ball(field: Field, x: number, y: number, size: number, turn = 0): void {
  const r = 13 * size;
  field.disc(x, y, r + 1, EDGE);
  field.disc(x, y, r, LEAF);
  for (let fold = 0; fold < 7; fold++) {
    const [a, b] = [hash(fold, 3) * 6.28 + turn, hash(fold, 4) * 6.28 + turn];
    field.line(x + Math.cos(a) * r * 0.85, y + Math.sin(a) * r * 0.85, x + Math.cos(b) * r * 0.5, y + Math.sin(b) * r * 0.5, fold % 2 ? paint("#b8ac94") : WHITE);
  }
  field.line(x - r * 0.4, y + r * 0.3, x + r * 0.3, y + r * 0.4, paint("#8a8ca8"));
}
/** Or what it can be as well. */
export function dart(field: Field, x: number, y: number, vx: number, vy: number, bank: number): void {
  const long = Math.max(1, Math.hypot(vx, vy));
  const [ux, uy] = [vx / long, vy / long];
  const at = (ahead: number, across: number): Spot => [x + ux * ahead - uy * across, y + uy * ahead + ux * across];
  const lift = 5 + bank * 3;
  field.shape([at(20, 0), at(-14, -lift * 1.4 - 6), at(-10, 0)], WHITE);
  field.shape([at(20, 0), at(-14, lift * 1.4), at(-10, 0)], EDGE);
  field.line(...at(20, 0), ...at(-11, 0), paint("#8a7c68"));
}

/** A pen with red ink. Its point is at x, y. */
export function redpen(field: Field, x: number, y: number): void {
  field.line(x + 2, y - 3, x + 15, y - 34, paint("#7a1c28"), 5);
  field.line(x + 1, y - 3, x + 14, y - 34, paint("#d83a3c"), 3);
  field.line(x + 6, y - 14, x + 8, y - 19, paint("#ff9a94"), 1);
  field.shape([[x - 1, y], [x + 5, y - 8], [x, y - 8]], GOLD);
  field.rect(x + 11, y - 30, 6, 2, GOLD);
}

export const leaning = (age: number): number => (age < 0.8 ? Math.sin(age * 12) * 4 * (1 - clamp(age / 0.8)) : 0);
