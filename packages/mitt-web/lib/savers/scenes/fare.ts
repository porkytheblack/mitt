import { clamp, hash, lerp, mix, paint, paints, wrap, type Field, type Paint } from "../field";
import type { Spot } from "../worker";

// What a sushi chef makes, and what it is made of. All of it is drawn at any
// size, so that a plate is the same on the board and on the belt.

export type Fish = "tuna" | "salmon" | "bream" | "mackerel" | "egg" | "shrimp" | "eel";
export const FISH: ReadonlyArray<Fish> = ["tuna", "salmon", "bream", "mackerel", "egg", "shrimp", "eel"];
type Flesh = readonly [lit: Paint, body: Paint, dim: Paint, line: Paint];
const FLESH: Readonly<Record<Fish, Flesh>> = {
  tuna: paints("#f06a6a", "#cc3444", "#96202e", "#e88a88") as unknown as Flesh,
  salmon: paints("#ffb07a", "#f5813f", "#cc5a24", "#ffdcbc") as unknown as Flesh,
  bream: paints("#ffffff", "#f8e4e0", "#d8b4b4", "#f0a8b0") as unknown as Flesh,
  mackerel: paints("#e8f0f6", "#a8bccc", "#5c7488", "#3c5268") as unknown as Flesh,
  egg: paints("#fff0a0", "#f8cc4c", "#cc962c", "#ffe480") as unknown as Flesh,
  shrimp: paints("#fff4ec", "#ffd4bc", "#ec8a60", "#f06a3c") as unknown as Flesh,
  eel: paints("#c07a3c", "#8a4c20", "#5a2e14", "#40200e") as unknown as Flesh,
};
export const [RICE, RICE_LIT, RICE_DIM] = paints("#f4f0e8", "#ffffff", "#cfc8bc") as [Paint, Paint, Paint];
export const [NORI, NORI_LIT, NORI_DIM] = paints("#24382e", "#3e5a4a", "#141f1a") as [Paint, Paint, Paint];
const WHITE = paint("#ffffff");
const DARK = paint("#221a20");
const [LEAF, LEAF_LIT] = paints("#5aa04a", "#8ccc6c") as [Paint, Paint];
export const WASABI = paint("#a4cc6a");
export const SOY = paint("#3c1c14");
/** What a plate can cost, one colour each. */
export const PLATES = paints("#3f7ab8", "#c8443c", "#e8b43c", "#4a9a6a", "#8a5ab0", "#e88aa8", "#2c2c38");

export type Meal = "nigiri" | "maki" | "gunkan" | "cone" | "pudding" | "melon" | "dango" | "cake" | "tea" | "duck";
export interface Dish {
  readonly meal: Meal;
  readonly fish: Fish;
  readonly plate: number;
  /** How much of it is left, 0 to 1. */
  left: number;
  /** A small flag stands in it: the agent has sent it. */
  readonly flag?: boolean;
  torched?: number;
  /** How much of it shines already: all of it, once it is done. */
  glazed?: number;
  /** While it is made: how far the seaweed is round, and how much is in it. */
  wall?: number;
  heap?: number;
}
const OTHERS: ReadonlyArray<Meal> = ["nigiri", "nigiri", "maki", "gunkan", "nigiri", "pudding", "maki", "dango", "nigiri", "melon", "gunkan", "cake"];
/** What the kitchen sends. */
export function dishOf(number: number, flag = false): Dish {
  const meal = hash(number, 1) > 0.985 ? "duck" : OTHERS[Math.floor(hash(number, 2) * OTHERS.length)]!;
  return { meal, fish: FISH[Math.floor(hash(number, 3) * FISH.length)]!, plate: Math.floor(hash(number, 4) * PLATES.length), left: 1, flag };
}

/** One of them with its foot at x, y. `lay`: how far what is on it has come down, and nothing is on it yet below zero. */
export function nigiri(field: Field, x: number, y: number, fish: Fish, s = 1, { lay = 1, torched = 0, glazed = 0, loose = 0 }: { lay?: number; torched?: number; glazed?: number; /** The rice isn't pressed yet. */ loose?: number } = {}): void {
  const [half, tall] = [(15 - loose * 3) * s, (9.4 + loose * 3) * s];
  for (let row = 0; row <= tall; row++) {
    const share = row / tall;
    const wide = half * (1 - Math.max(0, 0.42 - share) ** 2 * 2.4) * (share > 0.88 ? 0.94 : 1);
    for (let column = -Math.floor(wide); column <= wide; column++) {
      const [px, py] = [Math.round(x + column), Math.round(y - tall + row)];
      const grain = hash(Math.round(column / Math.max(1, s)) + 40, Math.round(row / Math.max(1, s)) + 9);
      field.put(px, py, share > 0.76 || column > wide * 0.8 ? RICE_DIM : grain > 0.72 ? RICE_LIT : grain < 0.16 && s > 0.7 ? RICE_DIM : RICE);
    }
  }
  if (lay >= 0) topping(field, x, y - tall - (1 - lay) * 26 * s, fish, s, { torched, glazed });
  if (fish === "egg" && lay >= 1) for (let row = 0; row < 13 * s; row++) field.rect(x - 2.6 * s, y - 13.4 * s + row, Math.max(1, Math.round(5 * s)), 1, row < 1 ? NORI_LIT : NORI);
}
/** What lies on it, with its middle at x, y: it hangs down at both ends. `flat`: it lies on the board. */
export function topping(field: Field, x: number, y: number, fish: Fish, s = 1, { torched = 0, glazed = 0, flat = false }: { torched?: number; glazed?: number; flat?: boolean } = {}): void {
  const [lit, body, dim, line] = FLESH[fish];
  const half = 18 * s;
  const thick = (fish === "egg" ? 6.4 : 5.4) * s;
  const burnt = paint("#6a3418");
  for (let column = -Math.floor(half); column <= half; column++) {
    const u = column / half;
    const droop = flat ? 0 : u * u * 6.4 * s;
    const end = Math.sqrt(Math.max(0, 1 - Math.max(0, Math.abs(u) - 0.86) ** 2 * 40));
    const top = Math.round(y - 4.4 * s + droop + (1 - end) * thick * 0.6);
    const rows = Math.max(1, Math.round(thick * end + (flat ? 0 : Math.abs(u) * 1.4 * s)));
    for (let row = 0; row < rows; row++) {
      const share = row / rows;
      const along = column / s + row / s * 0.9;
      let colour = share < 0.24 ? lit : share > 0.78 ? dim : body;
      if (fish === "salmon" || fish === "tuna") {
        if (wrap(along, fish === "salmon" ? 5 : 8) < 1.1) colour = share > 0.78 ? mix(line, dim, 0.4) : line;
      } else if (fish === "bream") {
        if (share < 0.4 && wrap(along, 7) < 2.4) colour = line;
      } else if (fish === "mackerel") {
        if (share < 0.5 && wrap(along * 1.1, 6) < 2.6) colour = line;
      } else if (fish === "shrimp") {
        if (wrap(column / s, 6) < 2.6) colour = share > 0.5 ? dim : line;
      } else if (fish === "eel") {
        if (wrap(column / s, 4.4) < 1) colour = line;
        else if (share < 0.3) colour = lit;
      }
      if (torched > 0 && fish !== "egg" && hash(Math.floor(column / s / 2) + 9, Math.floor(row / 2)) < torched * 0.62) colour = mix(colour, burnt, 0.7);
      if (glazed > (column + half) / (half * 2) && share < 0.3 && wrap(column, 5) < 3) colour = mix(colour, WHITE, 0.7);
      field.put(x + column, top + row, colour);
    }
  }
  if (fish === "shrimp") for (const fin of [-1, 1]) field.shape([[x + half - 2 * s, y + (flat ? -2 : 3) * s], [x + half + 7 * s, y + (flat ? -2 : 3) * s + fin * 4 * s], [x + half + 5 * s, y + (flat ? -1 : 4) * s]], paint("#e8502c"));
}

/** A piece of a roll, that stands on its end. */
export function wheel(field: Field, x: number, y: number, fish: Fish, s = 1): void {
  const [rx, ry, tall] = [8 * s, 4.6 * s, 8 * s];
  for (let row = 0; row <= tall; row++) {
    const half = row > tall - ry ? rx * Math.sqrt(Math.max(0, 1 - ((row - tall + ry) / ry) ** 2)) : rx;
    field.run(x - half, x + half, y - tall + row, NORI);
    field.run(x - half, x - half + s, y - tall + row, NORI_LIT);
  }
  field.oval(x, y - tall, rx, ry, NORI_DIM);
  field.oval(x, y - tall - 0.3 * s, rx - 1.1 * s, ry - 0.8 * s, RICE);
  if (s > 0.7) for (let grain = 0; grain < 7; grain++) field.put(x + (hash(grain, 5) - 0.5) * rx * 1.4, y - tall + (hash(grain, 6) - 0.5) * ry * 1.2, grain % 2 ? RICE_LIT : RICE_DIM);
  const [lit, body] = FLESH[fish];
  field.oval(x - 1.4 * s, y - tall - 0.4 * s, 2.7 * s, 1.7 * s, body);
  field.oval(x - 1.8 * s, y - tall - 0.8 * s, 1.4 * s, 0.7 * s, lit);
  field.oval(x + 2 * s, y - tall, 1.6 * s, 1.1 * s, LEAF_LIT);
}
/** A small ship of rice with a wall of seaweed. `wall`: how far round it is, `heap`: how much is in it. */
export function boat(field: Field, x: number, y: number, fish: Fish, s = 1, { wall = 1, heap = 1 }: { wall?: number; heap?: number } = {}): void {
  const [rx, ry, tall] = [13 * s, 5 * s, 12 * s];
  if (wall <= 0) return nigiri(field, x, y, fish, s * 0.86, { lay: -1 });
  field.oval(x, y - tall * 0.55, rx - s, ry, RICE);
  for (let row = 0; row <= tall; row++) for (let column = -Math.floor(rx); column <= rx; column++) {
    const down = ry * Math.sqrt(Math.max(0, 1 - (column / rx) ** 2));
    const py = y - tall + row;
    if (py > y - ry + down || py < y - tall - down * 0.1 + down * 0.7) continue;
    if ((column + rx) / (rx * 2) > wall) continue;
    field.put(x + column, py, column < -rx * 0.7 ? NORI_LIT : column > rx * 0.7 ? NORI_DIM : hash(column + 20, row) > 0.86 ? NORI_LIT : NORI);
  }
  if (wall < 1) return;
  const many = Math.round((s > 0.8 ? 26 : 12) * heap);
  const yellow = fish === "egg" || fish === "bream";
  const [bead, shine, low] = yellow ? paints("#f0a83c", "#ffd88a", "#c07c20") : paints("#ff6a2c", "#ffc89a", "#c8421c");
  field.oval(x, y - tall + 0.6 * s, (rx - 1.4 * s) * Math.min(1, 0.4 + heap), ry * 0.72 * Math.min(1, heap * 1.4), heap > 0.05 ? low! : RICE);
  for (let one = 0; one < many; one++) {
    const [u, v] = [(hash(one, 11) * 2 - 1) * 0.82, (hash(one, 12) * 2 - 1) * 0.6];
    const [bx, by] = [x + u * rx, y - tall + v * ry * 0.7 - (1 - Math.hypot(u, v)) * 4 * s];
    if (yellow) field.oval(bx, by, 2.4 * s, 1.6 * s, one % 3 ? bead! : shine!);
    else {
      field.disc(bx, by, 1.7 * s, bead!);
      field.put(bx - 0.6 * s, by - 0.6 * s, shine!);
    }
  }
  if (heap >= 1) field.shape([[x + rx * 0.4, y - tall - 1 * s], [x + rx * 0.9, y - tall - 6 * s], [x + rx * 0.95, y - tall]], LEAF_LIT);
}
/** One for the hand. `round`: how far it is rolled up, from a sheet to a cone. */
export function cone(field: Field, x: number, y: number, fish: Fish, s = 1, { round = 1, rice = 1, sticks = 3 }: { round?: number; rice?: number; sticks?: number } = {}): void {
  const wide = lerp(20, 11, round) * s;
  const [top, foot] = [y - 32 * s, y];
  const low = lerp(20, 1, round) * s;
  if (round < 1) field.shape([[x - wide, top], [x + wide, top], [x + low, foot - (1 - round) * 4 * s], [x - low, foot - (1 - round) * 4 * s]], NORI);
  if (rice > 0) {
    field.oval(x, top + (1 - round) * 14 * s, wide * 0.8 * Math.min(1, rice * 1.2), (3.4 + (1 - round) * 8) * s, RICE);
    for (let grain = 0; grain < 14 * rice; grain++) field.put(x + (hash(grain, 3) - 0.5) * wide * 1.4, top + (1 - round) * 14 * s + (hash(grain, 4) - 0.5) * 5 * s, grain % 2 ? RICE_LIT : RICE_DIM);
  }
  const [lit, body, dim] = FLESH[fish];
  for (let stick = 0; stick < sticks; stick++) {
    const lean = (stick - 1) * 5 * s;
    const [ink, shine, shade] = stick === 1 ? [LEAF, LEAF_LIT, paint("#3c7234")] : [body, lit, dim];
    const from = top + (1 - round) * 12 * s;
    for (let row = 0; row < 14 * s; row++) {
      const px = x + lean * (0.7 + (1 - row / (14 * s)) * 0.5);
      field.rect(px - 2 * s, from - 12 * s + row, Math.max(1, Math.round(4 * s)), 1, row < 1 ? shine : ink);
      field.put(px - 2 * s, from - 12 * s + row, shine);
      field.put(px + 1.6 * s, from - 12 * s + row, shade);
    }
  }
  if (round >= 1) {
    for (let row = 0; row <= foot - top; row++) {
      const share = row / (foot - top);
      const half = lerp(wide, 1.4 * s, share);
      const cut = -Math.abs(half) + half * 2 * share;
      for (let column = -Math.floor(half); column <= half; column++) field.put(x + column, top + 2 * s + row, Math.abs(column - cut) < 0.8 ? NORI_DIM : column < -half * 0.5 ? NORI_LIT : hash(column + 30, row) > 0.9 ? NORI_LIT : NORI);
    }
  }
}

export function saucer(field: Field, x: number, y: number, plate: number, s = 1): void {
  const ink = PLATES[plate % PLATES.length]!;
  field.oval(x, y + 1.6 * s, 12 * s, 4 * s, mix(ink, DARK, 0.55));
  field.oval(x, y, 23 * s, 7 * s, mix(ink, DARK, 0.35));
  field.oval(x, y - s, 23 * s, 6.6 * s, ink);
  field.oval(x, y - s, 20 * s, 5.4 * s, mix(ink, WHITE, 0.75));
  field.oval(x, y - 0.6 * s, 17 * s, 4.4 * s, mix(ink, WHITE, 0.9));
  field.run(x - 16 * s, x - 6 * s, y - 6.4 * s, mix(ink, WHITE, 0.5));
}
/** A plate, and what is on it. */
export function dish(field: Field, one: Dish, x: number, y: number, s = 1, t = 0): void {
  const { meal, fish, plate, left, flag, torched, glazed, wall, heap } = one;
  if (meal === "tea") {
    field.rect(x - 7 * s, y - 15 * s, 14 * s, 15 * s, paint("#5a7a6a"));
    field.rect(x - 7 * s, y - 15 * s, 3 * s, 15 * s, paint("#8aa898"));
    field.oval(x, y, 7 * s, 2.4 * s, paint("#5a7a6a"));
    field.oval(x, y - 15 * s, 7 * s, 2.6 * s, paint("#3c5448"));
    if (left > 0) field.oval(x, y - (13.4 + left * 1.2) * s, 5.6 * s, 1.8 * s, paint("#a8c05a"));
    return;
  }
  saucer(field, x, y, plate, s);
  const foot = y + 0.6 * s;
  const many = (of: number) => Math.ceil(left * of - 0.001);
  switch (meal) {
    case "nigiri":
      for (const [index, dx] of [-8.4, 8.4].entries()) if (index < many(2)) nigiri(field, x + dx * s, foot + (index ? 1.4 : -1) * s, fish, s * 0.62, { torched: torched ?? 0, glazed: glazed ?? 1 });
      break;
    case "maki":
      for (const [index, [dx, dy]] of ([[-9, -2], [0, -2.6], [9, -2], [-9.6, 2.4], [0, 3], [9.6, 2.4]] as const).entries()) if (index < many(6)) wheel(field, x + dx * s, foot + dy * s, fish, s * 0.56);
      break;
    case "gunkan":
      for (const [index, dx] of [-8.6, 8.6].entries()) if (index < many(2)) boat(field, x + dx * s, foot + (index ? 1.4 : 0) * s, fish, s * 0.64, { wall: wall ?? 1, heap: heap ?? 1 });
      break;
    case "cone":
      if (left > 0) cone(field, x, foot, fish, s * 0.7);
      break;
    case "pudding":
      if (left > 0) {
        const jig = Math.sin(t * 9) * 0.6 * s;
        field.shape([[x - 7 * s + jig, y - 12 * s], [x + 7 * s + jig, y - 12 * s], [x + 9.5 * s, y], [x - 9.5 * s, y]], paint("#f8d880"));
        field.oval(x, y, 9.5 * s, 2.6 * s, paint("#e0b050"));
        field.oval(x + jig, y - 12 * s, 7 * s, 2.4 * s, paint("#8a4420"));
        field.rect(x - 7 * s, y - 11 * s, 2 * s, 6 * s, paint("#8a4420"));
        field.disc(x + jig, y - 14.6 * s, 1.8 * s, paint("#e83c4c"));
      }
      break;
    case "melon":
      if (left > 0) {
        field.oval(x, y - 3 * s, 13 * s, 4.6 * s, paint("#5a9a4a"));
        field.oval(x, y - 5 * s, 12 * s, 4 * s, paint("#b8e07a"));
        field.oval(x, y - 5.6 * s, 8.4 * s, 2.4 * s, paint("#e4f4a8"));
        for (const dx of [-7, 0, 7]) field.rect(x + dx * s, y - 8 * s, Math.max(1, s), 5 * s, paint("#8abc58"));
      }
      break;
    case "dango":
      field.line(x - 16 * s, y - 2 * s, x + 14 * s, y - 7 * s, paint("#c89a5c"), Math.max(1, Math.round(1.6 * s)));
      for (const [index, ink] of paints("#f8b0c4", "#fffaf0", "#a8cc7a").entries()) if (index < many(3)) {
        const [bx, by] = [x + (index - 1) * 8.4 * s, y - 5 * s - (index - 1) * 1.3 * s];
        field.disc(bx, by, 4.4 * s, mix(ink, DARK, 0.18));
        field.disc(bx - 0.5 * s, by - 0.6 * s, 3.7 * s, ink);
        field.disc(bx - 1.6 * s, by - 1.8 * s, 1.1 * s, WHITE);
      }
      break;
    case "cake":
      if (left > 0) {
        field.shape([[x - 11 * s, y - 9 * s], [x + 9 * s, y - 11 * s], [x + 10 * s, y - 1 * s], [x - 10 * s, y + 1.4 * s]], paint("#fff4e4"));
        field.shape([[x - 11 * s, y - 9 * s], [x + 9 * s, y - 11 * s], [x + 3 * s, y - 14 * s]], WHITE);
        for (const row of [0.3, 0.62]) field.line(x - 10.6 * s, y - (9 - row * 10) * s, x + 9.6 * s, y - (11 - row * 10) * s, paint("#f0708a"), Math.max(1, Math.round(1.4 * s)));
        field.disc(x - 3 * s, y - 14 * s, 2.6 * s, paint("#e83c4c"));
      }
      break;
    case "duck":
      // Nobody knows who put it there.
      field.oval(x, y - 5 * s, 9 * s, 5 * s, paint("#f8d040"));
      field.shape([[x - 8 * s, y - 6 * s], [x - 13 * s, y - 11 * s], [x - 4 * s, y - 9 * s]], paint("#f8d040"));
      field.disc(x + 5 * s, y - 12 * s, 4.6 * s, paint("#f8d040"));
      field.shape([[x + 9 * s, y - 13 * s], [x + 14 * s, y - 11.4 * s], [x + 9 * s, y - 10 * s]], paint("#f0803c"));
      field.rect(x + 6 * s, y - 14 * s, Math.max(1, 1.6 * s), Math.max(1, 1.6 * s), DARK);
  }
  if (flag && left > 0.5) {
    const top = y - 27 * s;
    field.rect(x, top, 1, 20 * s, paint("#c89a5c"));
    const blow = Math.sin(t * 5 + x * 0.05) * 1.4;
    field.shape([[x + 1, top], [x + 11 * s, top + 2.4 * s + blow], [x + 1, top + 6 * s]], paint("#f0a030"));
  }
}

/** A piece of a fish as it lies in the case, or on the board. `cut`: how much of it is gone, from its right. */
export function slab(field: Field, x: number, y: number, fish: Fish, s = 1, cut = 0): void {
  const [lit, body, dim, line] = FLESH[fish];
  const [half, tall] = [24 * s, 13 * s];
  const to = half - cut * half * 1.6;
  for (let column = -Math.floor(half); column <= to; column++) {
    const end = Math.min(1, (column + half) / (5 * s) + 0.35);
    const top = Math.round(y - tall * end - 3 * s * end);
    for (let py = top; py <= y; py++) {
      const down = (py - top) / Math.max(1, y - top);
      const face = column > to - 5 * s;
      let colour = down < 0.28 ? lit : down > 0.8 ? dim : body;
      if (face) colour = down < 0.1 ? lit : mix(body, lit, 0.3);
      const along = column / s + (py - top) / s * 0.8;
      if ((fish === "salmon" || fish === "tuna") && wrap(along, fish === "salmon" ? 6 : 10) < 1.2) colour = mix(line, colour, 0.25);
      if (fish === "mackerel" && down < 0.4 && wrap(along, 7) < 3) colour = line;
      if (fish === "bream" && down < 0.26) colour = wrap(along, 9) < 5 ? line : lit;
      if (fish === "egg" && wrap(py - top, 4) < 1) colour = dim;
      if (fish === "eel" && wrap(column / s, 5) < 1) colour = line;
      if (fish === "shrimp" && wrap(column / s, 8) < 3) colour = line;
      field.put(x + column, py, colour);
    }
  }
}

/** The sheet of bamboo, seen from its near side. `up`: how far it is rolled up from there. */
export function mat(field: Field, x: number, y: number, up: number): void {
  const [cane, lit, dim] = paints("#d4bc7c", "#f0dca4", "#a08a50") as [Paint, Paint, Paint];
  const [wide, deep] = [47, 34 * (1 - up * 0.72)];
  for (let row = 0; row < deep; row++) {
    const py = y - 34 + row;
    const off = (1 - row / 34) * 5;
    field.run(x - wide + off, x + wide - off, py, row % 3 === 0 ? dim : row % 3 === 1 ? lit : cane);
  }
  for (const cord of [-0.6, 0, 0.6]) field.line(x + cord * (wide - 5), y - 34, x + cord * wide, y - 34 + deep, paint("#f8f4e8"));
  if (up <= 0.02) return;
  const r = 5 + Math.sin(up * Math.PI * 0.5) * 6;
  const cy = y - 34 + deep;
  for (let row = -r; row <= r; row++) field.run(x - wide, x + wide, cy + row, Math.abs(Math.round(row + up * 20)) % 3 === 0 ? dim : row < -r * 0.3 ? lit : cane);
  for (const cord of [-0.6, 0, 0.6]) field.rect(x + cord * wide, cy - r, 1, r * 2, paint("#f8f4e8"));
  field.oval(x + wide, cy, 3, r, dim);
  field.oval(x + wide, cy, 1.6, r * 0.6, RICE);
}
/** The sheet of seaweed on it, how far rice is spread over that, and what lies along the middle. */
export function sheet(field: Field, x: number, y: number, rice: number, fills: number, fish: Fish, up: number): void {
  const deep = 28 * (1 - up);
  for (let row = 0; row < deep; row++) {
    const half = 41 - (1 - row / 28) * 4;
    field.run(x - half, x + half, y - 32 + row, hash(row, 3) > 0.8 ? NORI_LIT : NORI);
    if (row < 4) continue;
    const spread = lerp(-half + 1, half - 1, rice);
    for (let px = -half + 1; px < spread; px++) {
      const grain = hash(Math.round(px) + 60, row);
      field.put(x + px, y - 32 + row, grain > 0.75 ? RICE_LIT : grain < 0.2 ? RICE_DIM : RICE);
    }
  }
  const [lit, body, dim] = FLESH[fish];
  const from = y - 20;
  if (from > y - 32 + deep - 6) return;
  for (const [index, [a, b, c]] of ([[lit, body, dim], [LEAF_LIT, LEAF, paint("#3c7234")]] as const).entries()) if (fills > index) {
    const drop = (1 - clamp(fills - index)) * 18;
    field.rect(x - 38, from + index * 6 - drop, 76, 5, b);
    field.rect(x - 38, from + index * 6 - drop, 76, 1, a);
    field.rect(x - 38, from + index * 6 + 4 - drop, 76, 1, c);
  }
}
/** The whole roll, cut so many times from its right, and how many pieces of it are gone already. */
export function log(field: Field, x: number, y: number, fish: Fish, cuts: number, gone = 0): void {
  for (let piece = 0; piece < 6 - gone; piece++) {
    const free = piece >= 6 - cuts;
    const left = x - 42 + piece * 14 + (free ? (piece - 6 + cuts) * 2 + 3 : 0);
    for (let row = -8; row <= 8; row++) field.run(left, left + 13, y - 8 + row, row < -5 ? NORI_LIT : row > 4 ? NORI_DIM : NORI);
    if (piece !== 5 - gone && !(free || piece === 5 - cuts)) continue;
    field.oval(left + 13, y - 8, 4, 8, NORI_DIM);
    field.oval(left + 13, y - 8, 3, 6.6, RICE);
    field.oval(left + 13, y - 9, 1.4, 2.4, FLESH[fish][1]);
    field.oval(left + 13, y - 5, 1, 1.4, LEAF_LIT);
  }
}

export type Ware = "knife" | "brush" | "torch" | "pot" | "spoon";
/** What it is done with, by its grip. `on`: the torch burns, or how far the pot is tipped. */
export function ware(field: Field, kind: Ware, x: number, y: number, t: number, on = 0): Spot {
  const [steel, shine, dim] = paints("#c3cbd6", "#f4f8fc", "#7a8494") as [Paint, Paint, Paint];
  const [wood, light, shade] = paints("#d8b480", "#f0d4a8", "#a07c4c") as [Paint, Paint, Paint];
  switch (kind) {
    case "knife":
      // Long, and very thin: it is only ever pulled.
      field.shape([[x - 4, y - 8], [x + 5, y - 8], [x + 1, y - 64], [x - 5, y - 54]], steel);
      field.line(x - 4, y - 8, x - 5, y - 54, WHITE);
      field.line(x + 4, y - 9, x + 1, y - 62, dim);
      field.line(x - 1, y - 12, x - 2, y - 52, shine);
      field.block(x - 4, y - 9, 9, 30, wood, light, shade);
      field.rect(x - 4, y - 9, 9, 5, DARK);
      return [x - 4, y - 40];
    case "brush":
      field.line(x + 7, y + 18, x, y - 8, shade, 4);
      field.line(x + 6, y + 18, x - 1, y - 8, light, 2);
      field.rect(x - 4, y - 14, 8, 6, steel);
      field.shape([[x - 4, y - 14], [x + 4, y - 14], [x + 2, y - 25], [x - 3, y - 25]], paint("#f4ecd8"));
      field.shape([[x - 3, y - 20], [x + 3, y - 20], [x + 1, y - 26], [x - 3, y - 26]], SOY);
      return [x - 1, y - 26];
    case "torch":
      field.block(x - 7, y - 6, 15, 34, paint("#3a78b8"), paint("#7cb0e0"), paint("#24507c"));
      field.rect(x - 7, y + 4, 15, 5, paint("#f0c040"));
      field.rect(x - 5, y - 14, 11, 9, dim);
      field.rect(x - 5, y - 14, 11, 1, shine);
      field.line(x, y - 14, x - 12, y - 24, steel, 5);
      if (on > 0) for (let step = 0; step < 24; step++) {
        const far = step / 24;
        const flick = Math.sin(t * 40 + step) * far * 2;
        field.disc(x - 13 - step * 1.05 + flick, y - 25 + step * 0.72, (1 - far) * 3.4 + 0.6, far < 0.4 ? paint("#7cc8ff") : far < 0.7 ? paint("#ffd880") : paint("#ff8a3c"));
      }
      return [x - 38, y - 8];
    case "pot": {
      // It tips to the left.
      const [sin, cos] = [Math.sin(-on), Math.cos(-on)];
      const at = (dx: number, dy: number): Spot => [x - 20 + dx * cos - dy * sin, y + dx * sin + dy * cos];
      const [clay, bright, low] = paints("#4a5a54", "#7c9086", "#2c3834") as [Paint, Paint, Paint];
      field.oval(...at(0, 2), 19, 15, low);
      field.oval(...at(-1, 0), 18, 14, clay);
      field.oval(...at(-6, -5), 7, 5, bright);
      field.line(...at(-15, 4), ...at(-29, -10), low, 7);
      field.line(...at(-15, 3), ...at(-29, -11), clay, 5);
      field.oval(...at(0, -13), 9, 3, low);
      field.disc(...at(0, -17), 2.4, bright);
      field.line(...at(16, -6), ...at(26, -8), shade, 5);
      field.line(...at(16, -7), ...at(26, -9), light, 2);
      return at(-31, -12);
    }
    case "spoon":
      field.line(x + 8, y + 20, x - 6, y - 14, shade, 3);
      field.line(x + 7, y + 20, x - 7, y - 14, light, 1);
      field.oval(x - 8, y - 19, 6, 5, shade);
      field.oval(x - 8, y - 20, 5, 4, wood);
      if (on > 0) for (let bead = 0; bead < 8; bead++) field.disc(x - 8 + (hash(bead, 1) - 0.5) * 9, y - 22 - hash(bead, 2) * 4, 1.6, bead % 3 ? paint("#ff6a2c") : paint("#ffb07a"));
      return [x - 10, y - 20];
  }
}
