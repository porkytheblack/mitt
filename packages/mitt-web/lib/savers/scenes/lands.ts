import { dice, hash, lerp, mix, noise, paint, paints, picture, rough, type Field, type Paint } from "../field";
import { kindAt } from "../pieces";

// The countries the train comes through: what their hills are like, and what
// grows, stands and grazes on them. In which order they come nobody has
// written down; no two pieces of the same one are alike.

export const LANDS = ["meadow", "village", "forest", "sea", "snow", "canyon", "city", "tulips", "blossom", "autumn", "terraces", "desert", "jungle", "mushrooms", "clouds"] as const;
export type Land = (typeof LANDS)[number];
/** How long it is in one country, in cells of track. */
export const STRETCH = 1_700;

/** Which country comes when. */
export class Route {
  constructor(private readonly seed: number) {}

  at(way: number): Land {
    return LANDS[kindAt(Math.floor(way / STRETCH), LANDS.length, this.seed)]!;
  }
}
/** Where there is no ground to build on, and the track goes over a bridge. */
export const bridged = (land: Land): boolean => land === "sea" || land === "clouds";

interface Style {
  /** How high its mountains and its hills are. */
  readonly far: number;
  readonly near: number;
  readonly light: Paint;
  readonly body: Paint;
  readonly shade: Paint;
  readonly ground: Paint;
  readonly tuft: Paint;
}
const style = (far: number, near: number, ...inks: readonly [string, string, string, string, string]): Style => {
  const [light, body, shade, ground, tuft] = paints(...inks) as [Paint, Paint, Paint, Paint, Paint];
  return { far, near, light, body, shade, ground, tuft };
};
export const HILLS: Readonly<Record<Land, Style>> = {
  meadow: style(34, 24, "#a9cf6a", "#7fb356", "#5b8f49", "#6fa64c", "#4f8440"),
  village: style(26, 20, "#c4d271", "#97b85a", "#6d944b", "#83a851", "#5c8544"),
  forest: style(46, 32, "#5f9c63", "#437c55", "#2f5f49", "#477a4a", "#2f5c3d"),
  sea: style(4, -30, "#8fb98a", "#6e9c7b", "#4f7d6c", "#8a8f86", "#6c7a66"),
  snow: style(86, 36, "#f4f8ff", "#cfdcf0", "#9fb4d6", "#e6eefb", "#b5c6e2"),
  canyon: style(58, 34, "#f0a765", "#cf7647", "#994d3c", "#d38c55", "#a05f3e"),
  city: style(22, 14, "#93a7b8", "#74889c", "#586a80", "#7d858c", "#5d666f"),
  tulips: style(3, 10, "#a8cf72", "#84b85c", "#5e9450", "#78ac50", "#54883e"),
  blossom: style(64, 28, "#cfe08a", "#9fc470", "#749c60", "#a5c878", "#e79ab4"),
  autumn: style(42, 30, "#e0b45a", "#c08a44", "#8f6038", "#b98a4a", "#d8603a"),
  terraces: style(60, 46, "#b6dc6c", "#86ba54", "#5a8c48", "#7fb052", "#d6e8a0"),
  desert: style(12, 24, "#f8dc9a", "#eabf74", "#c69458", "#e8c07a", "#c89a58"),
  jungle: style(40, 34, "#5fb060", "#2f8050", "#1d5a44", "#3a7a48", "#1f5a3c"),
  mushrooms: style(30, 26, "#8fc4a0", "#5c987e", "#41705f", "#5a907a", "#3f6e60"),
  clouds: style(9, -34, "#ffffff", "#e6e4f4", "#bcbcdc", "#c4c0d8", "#a8a4c4"),
};

/** How long a piece of the hills is, and how high a picture of it. */
export const PIECE = 160;
export const TALL = 130;

/** What turns in the wind there. */
interface Turns {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly blades: number;
  readonly colour: Paint;
}
export interface Piece {
  readonly field: Field;
  /** What is lit in it after dark. */
  readonly lamps: ReadonlyArray<readonly [x: number, y: number, colour: Paint]>;
  readonly turns: ReadonlyArray<Turns>;
  /** Which row the ground begins on, by column. */
  readonly top: (x: number) => number;
}

const LAMP = paints("#ffd977", "#ffb84d", "#ffeeb0", "#ff9d5c");
const TRUNK = paint("#6b4a34");

function pine(field: Field, x: number, y: number, tall: number, body: Paint, light: Paint, snow: boolean): void {
  field.rect(x, y - 3, 1 + (tall > 18 ? 1 : 0), 4, TRUNK);
  for (let row = 0; row < tall; row++) {
    const tier = (row % Math.max(4, tall / 4)) / Math.max(4, tall / 4);
    const half = (row / tall) * tall * 0.2 + tier * tall * 0.11;
    field.run(x - half, x + half, y - 3 - tall + row, body);
    field.run(x - half, x - half * 0.3, y - 3 - tall + row, snow && tier < 0.5 ? paint("#f3f8ff") : light);
  }
}

function tree(field: Field, x: number, y: number, r: number, body: Paint, light: Paint, shade: Paint): void {
  field.rect(x - 1, y - r, 2, r + 1, TRUNK);
  field.disc(x + 1, y - r * 1.6, r, shade);
  field.disc(x, y - r * 1.7, r * 0.92, body);
  field.disc(x - r * 0.32, y - r * 2, r * 0.5, light);
  for (let index = 0; index < r; index++) field.put(x - r * 0.7 + hash(x, index) * r * 1.4, y - r * 2.3 + hash(x + 1, index) * r * 1.3, index % 2 ? shade : light);
}

const WALLS = paints("#f2e3c6", "#e8c9a0", "#dcd8cf", "#e7b49a", "#c9d6cf");
const ROOFS = [paints("#c65a3f", "#9d4231"), paints("#8a5a44", "#69422f"), paints("#5b6c86", "#455268"), paints("#a8743c", "#81552a")];
export const WINDOW = paint("#5a6f8e");
type Lamps = Array<readonly [number, number, Paint]>;

function house(field: Field, lamps: Lamps, x: number, y: number, seed: number, snow = false): void {
  const [wide, tall] = [14 + Math.floor(hash(seed, 1) * 14), 9 + Math.floor(hash(seed, 2) * 9)];
  const wall = WALLS[Math.floor(hash(seed, 3) * WALLS.length)]!;
  const [roof, under] = ROOFS[Math.floor(hash(seed, 4) * ROOFS.length)]!;
  const peak = 6 + Math.floor(wide / 4);
  field.rect(x, y - tall, wide, tall + 2, wall);
  field.rect(x + wide - 4, y - tall, 4, tall + 2, mix(wall, paint("#5a4a55"), 0.28));
  if (hash(seed, 5) > 0.4) {
    field.rect(x + wide - 8, y - tall - peak - 1, 3, peak, under!);
    field.rect(x + wide - 9, y - tall - peak - 2, 5, 1, roof!);
  }
  for (let row = 0; row < peak; row++) {
    const half = (row / peak) * (wide / 2 + 2) + 1;
    field.run(x + wide / 2 - half, x + wide / 2 + half, y - tall - peak + row, snow ? paint("#f7fbff") : row % 3 === 2 ? under! : roof!);
  }
  field.run(x - 2, x + wide + 1, y - tall, under!);
  for (let row = 0; row * 7 + 5 < tall + 1; row++) for (let column = 0; column * 7 + 6 < wide; column++) {
    const [wx, wy] = [x + 3 + column * 7, y - tall + 3 + row * 7];
    field.rect(wx, wy, 3, 3, WINDOW);
    field.put(wx, wy, paint("#a9c2dc"));
    if (hash(seed, 20 + row * 5 + column) > 0.3) for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) lamps.push([wx + dx, wy + dy, dx === 1 && dy !== 1 ? LAMP[1]! : LAMP[2]!]);
  }
}

function tower(field: Field, lamps: Lamps, x: number, y: number, wide: number, tall: number, seed: number, body: Paint): void {
  const shade = mix(body, paint("#2a3350"), 0.3);
  field.rect(x, y - tall, wide, tall + 4, body);
  field.rect(x + wide - Math.ceil(wide / 3), y - tall, Math.ceil(wide / 3), tall + 4, shade);
  const top = hash(seed, 1);
  if (top > 0.7) {
    field.rect(x + wide / 2 - 3, y - tall - 5, 6, 5, shade);
    field.rect(x + wide / 2, y - tall - 16, 1, 11, shade);
    lamps.push([Math.round(x + wide / 2), Math.round(y - tall - 16), paint("#ff5b5b")]);
  } else if (top > 0.45) {
    for (let row = 0; row < 7; row++) field.run(x + row, x + wide - 1 - row, y - tall - 1 - row, row % 2 ? body : shade);
  } else if (top > 0.25) {
    field.rect(x + 2, y - tall - 6, 6, 5, paint("#8b6248"));
    field.run(x + 1, x + 8, y - tall - 7, paint("#69472f"));
  }
  for (let row = 0; row < (tall - 4) / 5; row++) for (let column = 0; column < (wide - 3) / 4; column++) {
    const [wx, wy] = [x + 2 + column * 4, y - tall + 3 + row * 5];
    field.rect(wx, wy, 2, 3, mix(shade, paint("#9fc4e6"), 0.45));
    if (hash(seed + row * 31, column) > 0.52) for (let dy = 0; dy < 3; dy++) lamps.push([Math.round(wx), Math.round(wy + dy), LAMP[Math.floor(hash(seed, row + column) * 4)]!], [Math.round(wx + 1), Math.round(wy + dy), LAMP[2]!]);
  }
}

function palm(field: Field, x: number, y: number, tall: number): void {
  for (let row = 0; row < tall; row++) field.rect(x + Math.sin(row / tall * 1.5) * 3, y - row, 2, 1, row % 3 ? paint("#a87848") : paint("#7a5434"));
  const [cx, cy] = [x + 3, y - tall];
  for (const [dx, dy] of [[-9, 3], [-7, -3], [-2, -6], [4, -5], [9, -1], [8, 5]] as const) {
    field.line(cx, cy, cx + dx * 0.6, cy + dy * 0.8 - 2, paint("#5aa85a"), 2);
    field.line(cx + dx * 0.6, cy + dy * 0.8 - 2, cx + dx, cy + dy + 2, paint("#3f8a4c"));
  }
}
function jungleTree(field: Field, x: number, y: number, tall: number, seed: number): void {
  field.rect(x - 1, y - tall, 3, tall + 1, paint("#5a4a3a"));
  field.rect(x - 1, y - tall, 1, tall + 1, paint("#7a6650"));
  const wide = 8 + hash(seed, 1) * 8;
  for (let layer = 0; layer < 3; layer++) {
    const [cx, cy] = [x + (hash(seed, layer + 2) - 0.5) * 8, y - tall + layer * 5];
    field.oval(cx, cy + 1, wide - layer, 5, paint("#1d5a44"));
    field.oval(cx, cy - 1, wide - layer - 1, 4, hash(seed, 7) > 0.5 ? paint("#2f8a50") : paint("#4a9a48"));
    field.oval(cx - 3, cy - 3, wide * 0.5, 2, paint("#86cc6a"));
  }
  for (let vine = 0; vine < 3; vine++) field.rect(x - wide * 0.7 + vine * wide * 0.7, y - tall + 6, 1, 6 + hash(seed, vine + 9) * tall * 0.5, paint("#6ab05a"));
  if (hash(seed, 12) > 0.7) for (let bloom = 0; bloom < 3; bloom++) field.rect(x - 5 + bloom * 5, y - tall + hash(seed, bloom + 13) * 7, 2, 2, paint("#ff6a8a"));
}
/** The larger ones are lived in. */
function mushroom(field: Field, lamps: Lamps, x: number, y: number, tall: number, seed: number): void {
  const wide = tall * (0.34 + hash(seed, 1) * 0.22);
  const stem = Math.max(2, tall * 0.13);
  const [cap, light, shade] = [paints("#d8483a", "#ff8a6a", "#a02f30"), paints("#8a5ac0", "#bc92ec", "#5f3a90"), paints("#3f9ab0", "#8ae0e4", "#2a6a84"), paints("#e8a03c", "#ffd47a", "#b06f28"), paints("#e07aa8", "#ffb4d0", "#a84a7c")][Math.floor(hash(seed, 2) * 5)]! as [Paint, Paint, Paint];
  for (let row = 0; row < tall * 0.8; row++) field.run(x - stem - (row / tall) * 2, x + stem + (row / tall) * 2, y - tall * 0.8 + row, paint("#f0e4d0"));
  field.rect(x + stem - 1, y - tall * 0.8, 2, tall * 0.8, paint("#c9b8a4"));
  for (let row = 0; row < tall * 0.42; row++) {
    const half = wide * Math.sqrt(1 - (1 - row / (tall * 0.42)) ** 2);
    field.run(x - half, x + half, y - tall + row, row < 2 ? light : cap);
    field.run(x + half * 0.45, x + half, y - tall + row, shade);
  }
  for (let spot = 0; spot < 5; spot++) field.disc(x - wide * 0.6 + spot * wide * 0.3, y - tall + tall * (0.16 + hash(seed, spot + 4) * 0.2), tall > 24 ? 1.6 : 0.6, paint("#fff6e4"));
  field.run(x - wide * 0.86, x + wide * 0.86, y - tall * 0.57, paint("#d8c4ae"));
  if (tall > 25) {
    field.rect(x - 2, y - 7, 5, 8, paint("#7a4a34"));
    field.put(x + 1, y - 3, paint("#ffcf5a"));
    field.rect(x - 1, y - tall * 0.45, 3, 3, WINDOW);
    for (let dot = 0; dot < 9; dot++) lamps.push([Math.round(x) - 1 + (dot % 3), Math.round(y - tall * 0.45) + Math.floor(dot / 3), LAMP[2]!]);
  } else for (let dot = 0; dot < 6; dot++) lamps.push([Math.round(x - wide * 0.7 + dot * wide * 0.28), Math.round(y - tall * 0.56), mix(light, paint("#ffffff"), 0.4)]);
}
function windmill(field: Field, lamps: Lamps, turns: Turns[], x: number, y: number, seed: number): void {
  for (let row = 0; row < 30; row++) field.run(x - 5 - row * 0.17, x + 5 + row * 0.17, y - 30 + row, row % 6 === 0 ? paint("#8a4a3c") : hash(seed, 1) > 0.5 ? paint("#b0604a") : paint("#e6dcc8"));
  field.rect(x - 8, y - 12, 17, 2, paint("#f4ecdc"));
  field.shape([[x - 6, y - 30], [x + 7, y - 30], [x + 3, y - 37], [x - 2, y - 37]], paint("#4a5a4a"));
  field.rect(x - 1, y - 7, 4, 8, paint("#4a7a5a"));
  field.rect(x - 1, y - 21, 3, 3, WINDOW);
  lamps.push([Math.round(x) - 1, Math.round(y) - 21, LAMP[0]!], [Math.round(x), Math.round(y) - 20, LAMP[2]!], [Math.round(x) + 1, Math.round(y) - 21, LAMP[0]!]);
  turns.push({ x, y: y - 33, r: 20, blades: 4, colour: paint("#f6efe2") });
}
function pagoda(field: Field, lamps: Lamps, x: number, y: number, floors: number): void {
  for (let floor = 0; floor < floors; floor++) {
    const [half, top] = [15 - floor * 2, y - 12 - floor * 12];
    field.rect(x - half + 4, top, half * 2 - 8, 12, paint("#f6ead6"));
    for (let post = -half + 4; post <= half - 5; post += 5) field.rect(x + post, top, 1, 12, paint("#c9432f"));
    for (let row = 0; row < 4; row++) field.run(x - half - 2 + (3 - row) * 2, x + half + 2 - (3 - row) * 2, top - 3 + row, row ? paint("#3f5a5a") : paint("#6a8a86"));
    for (const side of [-1, 1]) field.put(x + side * (half + 3), top - 1, paint("#3f5a5a"));
    for (const at of [-3, 2]) lamps.push([Math.round(x) + at, Math.round(top) + 6, LAMP[1]!], [Math.round(x) + at, Math.round(top) + 7, LAMP[2]!], [Math.round(x) + at + 1, Math.round(top) + 6, LAMP[2]!]);
  }
  field.rect(x, y - 12 - floors * 12 - 8, 1, 9, paint("#e8b84a"));
}

/** Cattle, sheep, a tractor: what there is to see on the way. */
function grazing(field: Field, x: number, y: number, seed: number): void {
  const kind = hash(seed, 77);
  if (kind > 0.66) {
    for (let index = 0; index < 4; index++) {
      const [sx, sy] = [x + index * 9 + hash(seed, index) * 4, y + hash(seed, index + 5) * 4];
      field.oval(sx, sy - 3, 3, 2, paint("#fbf6ea"));
      field.rect(sx + 3, sy - 4, 2, 2, paint("#473c3c"));
      field.put(sx - 1, sy, paint("#473c3c"));
      field.put(sx + 1, sy, paint("#473c3c"));
    }
  } else if (kind > 0.33) {
    for (let index = 0; index < 2; index++) {
      const sx = x + index * 16;
      field.rect(sx, y - 6, 8, 4, paint("#f6efe4"));
      field.rect(sx + 2, y - 6, 3, 2, paint("#5d3d2f"));
      field.rect(sx + 8, y - 7, 2, 3, paint("#5d3d2f"));
      for (const leg of [0, 2, 5, 7]) field.rect(sx + leg, y - 2, 1, 2, paint("#e2d5c4"));
    }
  } else {
    field.rect(x, y - 7, 10, 5, paint("#d8483a"));
    field.rect(x, y - 12, 5, 5, paint("#b5382d"));
    field.rect(x + 1, y - 11, 3, 3, paint("#bfe0f0"));
    field.disc(x + 2, y - 2, 3, paint("#33303a"));
    field.disc(x + 9, y - 1, 2, paint("#33303a"));
    field.put(x + 2, y - 2, paint("#ffcf5a"));
  }
}

/** A piece of the hills in the middle: `index` along its layer, in this land. */
export function hillPiece(index: number, land: Land, before: Land, after: Land): Piece {
  const lamps: Lamps = [];
  const turns: Turns[] = [];
  const style = HILLS[land];
  const height = (x: number) => {
    const share = x / PIECE;
    const near = share < 0.5 ? lerp((HILLS[before].near + style.near) / 2, style.near, share * 2) : lerp(style.near, (HILLS[after].near + style.near) / 2, share * 2 - 1);
    // Dunes are smooth, and fields by the sea are flat.
    const bump = land === "desert" ? noise((index * PIECE + x) / 60, 3) : rough((index * PIECE + x) / 74, 3);
    const all = near + (near > 0 ? (land === "city" || land === "tulips" ? 8 : 20) * Math.min(1, near / 14) + (bump - 0.4) * (land === "tulips" ? 9 : land === "terraces" ? 44 : 30) : 0);
    return land === "terraces" ? Math.floor(all / 7) * 7 : all;
  };
  const ground = (x: number) => Math.round(TALL - 16 - height(x));
  const field = picture(PIECE, TALL, (field) => {
    for (let x = 0; x < PIECE; x++) {
      const top = Math.round(TALL - 16 - height(x));
      const slope = height(x + 3) - height(x - 3);
      for (let y = Math.max(0, top); y < TALL; y++) {
        const deep = y - top;
        const step = land === "canyon" && (Math.floor((y + Math.sin((index * PIECE + x) / 17) * 2) / 5) & 1) === 1;
        const dots = hash(index * PIECE + x, y);
        field.put(x, y, deep < 2 ? style.light : step ? style.shade : slope > 1 ? (dots > 0.6 ? style.light : style.body) : dots > 0.86 ? style.shade : deep > 22 && dots > 0.55 ? style.shade : style.body);
      }
      if (land === "tulips") for (let y = top + 3; y < TALL; y++) {
        // Row after row, each of another colour.
        const strip = Math.floor((y - top - 3 + noise((index * PIECE + x) / 50, 8) * 5) / 5);
        const flowers = paints("#e8483c", "#ffd23c", "#ff8ab4", "#fff4e6", "#9a5ad0", "#ff8a2c")[Math.floor(hash(strip, Math.floor((index * PIECE + x) / 97)) * 6)]!;
        if ((y - top) % 5 !== 2 && hash(index * PIECE + x, y + 9) > 0.24) field.put(x, y, flowers);
      }
      if (land === "terraces") for (let y = top; y < TALL; y++) {
        // Water that stands on every step, with the sky in it.
        const step = (y - top) % 8;
        if (step === 1 || step === 2) field.put(x, y, hash((index * PIECE + x) >> 2, y) > 0.8 ? paint("#ffffff") : paint("#a5dcec"));
        else if (step === 3 && (index * PIECE + x) % 3 === 0) field.put(x, y, paint("#d6f07a"));
        else if (step > 5) field.put(x, y, paint("#8a6a44"));
      }
      if (land === "desert" && slope > 0.6) for (let y = top + 1; y < top + 30; y++) if (hash(index * PIECE + x, y) > (y - top) / 30) field.put(x, y, style.shade);
      // Fields, furrow by furrow.
      if ((land === "meadow" || land === "village") && noise((index * PIECE + x) / 40, 21) > 0.62) for (let y = top + 7; y < top + 24; y += 3) field.put(x, y + Math.round(Math.sin(x / 9)), mix(paint("#e3c15e"), style.body, 0.25));
    }
    const random = dice(index * 97 + land.length);
    const count = { meadow: 5, village: 8, forest: 34, sea: 0, snow: 16, canyon: 9, city: 0, tulips: 3, blossom: 13, autumn: 22, terraces: 6, desert: 2, jungle: 30, mushrooms: 9, clouds: 0 }[land];
    for (let item = 0; item < count; item++) {
      const x = 6 + random() * (PIECE - 12);
      const y = ground(x) + 2 + random() * 16;
      if (land === "forest") pine(field, x, y, 14 + random() * 17, mix(paint("#2c6348"), paint("#4c8a55"), random()), paint("#6fae6a"), false);
      else if (land === "snow") pine(field, x, y, 11 + random() * 13, paint("#3f6f72"), paint("#6fa0a0"), true);
      else if (land === "canyon") {
        const tall = 6 + random() * 8;
        field.rect(x, y - tall, 3, tall, paint("#5c8a4c"));
        field.rect(x, y - tall, 1, tall, paint("#86b065"));
        field.rect(x - 4, y - tall * 0.7, 4, 2, paint("#5c8a4c"));
        field.rect(x - 4, y - tall * 0.7 - 3, 2, 3, paint("#5c8a4c"));
        field.rect(x + 3, y - tall * 0.5, 3, 2, paint("#5c8a4c"));
        field.rect(x + 5, y - tall * 0.5 - 4, 2, 4, paint("#5c8a4c"));
      } else if (land === "blossom") tree(field, x, y, 5 + random() * 5, paint("#ffb3cc"), paint("#ffe2ec"), paint("#e07fa4"));
      else if (land === "autumn") {
        const [body, light, shade] = [paints("#e07a34", "#ffb04c", "#a84e28"), paints("#d04a34", "#f47a4c", "#8f2f2a"), paints("#e8b03c", "#ffdc6a", "#b07a2c"), paints("#8a9a4c", "#b8c468", "#5f7038")][Math.floor(random() * 4)]! as [Paint, Paint, Paint];
        tree(field, x, y, 5 + random() * 5, body, light, shade);
      } else if (land === "jungle") jungleTree(field, x, y, 16 + random() * 26, index * 50 + item);
      else if (land === "mushrooms") mushroom(field, lamps, x, y + 3, 12 + random() * 34, index * 50 + item);
      else if (land === "desert" || land === "terraces") palm(field, x, y, 13 + random() * 9);
      else tree(field, x, y, 4 + random() * 4, paint("#5d9a4e"), paint("#92c763"), paint("#3f7442"));
    }
    if (land === "village") {
      for (let item = 0; item < 5; item++) house(field, lamps, 6 + item * 30 + random() * 6, ground(12 + item * 30) + 5 + random() * 6, index * 11 + item);
      if (index % 2 === 0) {
        // The church, and its clock.
        const [x, y] = [70, ground(74) + 6];
        field.rect(x, y - 34, 11, 36, paint("#e6dcc8"));
        field.rect(x + 8, y - 34, 3, 36, paint("#bfae9b"));
        for (let row = 0; row < 16; row++) field.run(x + 5 - row * 0.4, x + 5 + row * 0.4, y - 50 + row, row % 3 ? paint("#58708c") : paint("#465a73"));
        field.disc(x + 5, y - 27, 3, paint("#fff7de"));
        field.line(x + 5, y - 27, x + 5, y - 29, paint("#3b3440"));
        field.line(x + 5, y - 27, x + 7, y - 27, paint("#3b3440"));
        lamps.push([x + 5, y - 28, LAMP[2]!], [x + 4, y - 27, LAMP[2]!], [x + 5, y - 15, LAMP[0]!], [x + 5, y - 14, LAMP[0]!]);
      }
    } else if (land === "meadow") {
      grazing(field, 20 + random() * 60, ground(60) + 14, index);
      if (index % 3 === 0) house(field, lamps, 112, ground(118) + 6, index * 7 + 1);
      if (index % 3 === 1) for (let mill = 0; mill < 3; mill++) {
        const [x, y] = [24 + mill * 52, ground(24 + mill * 52) + 4];
        for (let row = 0; row < 46; row++) field.rect(x - (row > 30 ? 1 : 0), y - 46 + row, row > 30 ? 3 : 2, 1, row % 2 ? paint("#f4f6fa") : paint("#dde4ee"));
        turns.push({ x: x + 1, y: y - 46, r: 19, blades: 3, colour: paint("#ffffff") });
      }
    } else if (land === "tulips") {
      windmill(field, lamps, turns, 34 + random() * 14, ground(40) + 8, index);
      if (index % 2) house(field, lamps, 106, ground(112) + 8, index * 7 + 1);
      // A canal, and what goes on it.
      const y = ground(120) + 22;
      field.rect(86, y, 62, 5, paint("#5aa8d0"));
      field.rect(86, y, 62, 1, paint("#bfe6f4"));
      field.rect(104, y - 2, 22, 5, paint("#7a4a34"));
      field.rect(118, y - 5, 6, 3, paint("#d8483a"));
    } else if (land === "blossom") {
      if (index % 2) pagoda(field, lamps, 96, ground(96) + 6, 3 + (index % 3));
      else {
        const [x, y] = [74, ground(80) + 9];
        for (const leg of [0, 19]) field.rect(x + leg, y - 26, 3, 27, paint("#d8432f"));
        field.rect(x - 5, y - 30, 32, 3, paint("#e8573f"));
        field.rect(x - 7, y - 32, 36, 2, paint("#4a2c34"));
        field.rect(x - 1, y - 22, 24, 2, paint("#d8432f"));
        for (let step = 0; step < 7; step++) field.rect(x + 2 - step, y + step * 2, 18 + step * 2, 1, paint("#c9c0b4"));
      }
    } else if (land === "autumn") {
      const [x, y] = [92, ground(98) + 7];
      house(field, lamps, x, y, index * 5 + 2);
      for (let pumpkin = 0; pumpkin < 8; pumpkin++) {
        const [px, py] = [16 + pumpkin * 8 + random() * 3, ground(16 + pumpkin * 8) + 17 + random() * 5];
        field.oval(px, py, 3, 2, paint("#f08a2c"));
        field.put(px - 1, py - 1, paint("#ffc06a"));
        field.put(px, py - 3, paint("#5a7a3c"));
      }
    } else if (land === "terraces") {
      for (let who = 0; who < 3; who++) {
        const [x, y] = [24 + who * 50, ground(24 + who * 50)];
        field.rect(x, y - 5, 4, 6, paints("#3f6ab0", "#c9504a", "#5a8a5a")[who]!);
        field.shape([[x - 3, y - 6], [x + 7, y - 6], [x + 2, y - 10]], paint("#e8d08a"));
      }
      if (index % 2) {
        const [x, y] = [64, ground(68)];
        field.rect(x, y - 8, 14, 7, paint("#5a4a50"));
        field.rect(x + 13, y - 10, 5, 5, paint("#6a585e"));
        field.line(x + 17, y - 11, x + 13, y - 14, paint("#e8dcc4"));
        for (const leg of [1, 4, 9, 12]) field.rect(x + leg, y - 1, 1, 2, paint("#4a3a40"));
      } else house(field, lamps, 118, ground(124) + 3, index * 3 + 5);
    } else if (land === "desert") {
      if (index % 3 === 0) for (const [x, big] of [[52, 44], [104, 28]] as const) {
        const y = ground(x) + 9;
        for (let row = 0; row < big; row++) {
          field.run(x - row, x + row, y - big + row, row % 4 === 0 ? paint("#d8a860") : paint("#f2cf86"));
          field.run(x + row * 0.25, x + row, y - big + row, row % 4 === 0 ? paint("#a8763f") : paint("#c08f50"));
        }
      } else if (index % 3 === 1) {
        // An oasis, and those who have found it.
        const y = ground(76) + 13;
        field.oval(76, y, 30, 4, paint("#4aa8c8"));
        field.oval(72, y - 1, 18, 2, paint("#a5e4f0"));
        for (const x of [44, 52, 101, 110, 62]) palm(field, x, y, 14 + random() * 10);
        field.shape([[120, y], [146, y], [133, y - 15]], paint("#c9504a"));
        field.shape([[128, y], [138, y], [133, y - 12]], paint("#fff0d0"));
        lamps.push([133, y - 3, LAMP[0]!], [133, y - 4, LAMP[1]!], [132, y - 3, LAMP[1]!]);
      } else for (let camel = 0; camel < 5; camel++) {
        const x = 24 + camel * 24;
        const y = ground(x + 5) + 2;
        const coat = paint("#a8703f");
        field.rect(x, y - 8, 11, 4, coat);
        field.oval(x + 5, y - 9, 3, 3, coat);
        field.rect(x + 3, y - 11, 5, 3, paints("#d8483a", "#4a78bf", "#e8b84a")[camel % 3]!);
        field.line(x + 11, y - 6, x + 14, y - 12, coat, 2);
        field.rect(x + 14, y - 13, 4, 2, coat);
        for (const leg of [0, 3, 7, 10]) field.rect(x + leg, y - 5, 1, 6, coat);
      }
    } else if (land === "jungle") {
      if (index % 2) {
        // Somebody built this, and went home.
        const [x, y] = [80, ground(80) + 16];
        for (let step = 0; step < 7; step++) {
          field.rect(x - 34 + step * 4, y - 8 - step * 7, 68 - step * 8, 8, step % 2 ? paint("#8f8a78") : paint("#a39c86"));
          field.rect(x - 34 + step * 4, y - 8 - step * 7, 68 - step * 8, 1, paint("#c4bda2"));
          for (let moss = 0; moss < 9; moss++) field.rect(x - 32 + step * 4 + hash(moss, step) * (60 - step * 8), y - 8 - step * 7, 3, 1 + hash(step, moss) * 5, paint("#5f9a58"));
        }
        field.rect(x - 5, y - 57, 10, 9, paint("#8f8a78"));
        field.rect(x - 2, y - 54, 4, 6, paint("#2a2430"));
        for (let row = 0; row < 7; row++) field.rect(x - 5, y - 6 - row * 7, 10, 4, paint("#c4bda2"));
        lamps.push([x - 1, y - 52, LAMP[1]!], [x, y - 51, LAMP[1]!], [x, y - 52, LAMP[3]!]);
      }
      for (let fall = 0; fall < (index % 3 ? 0 : 1); fall++) for (let row = 0; row < 40; row++) for (let dx = 0; dx < 7; dx++) field.put(24 + dx, ground(26) + 2 + row, hash(dx, row) > 0.5 ? paint("#e8fbff") : paint("#a5dcec"));
    } else if (land === "clouds") {
      // Bits of land that have come loose.
      for (let bit = 0; bit < 2; bit++) {
        const [x, y, half] = [40 + bit * 74 + random() * 12, 34 + random() * 42, 15 + random() * 13];
        for (let row = 0; row < half * 1.1; row++) {
          const wide = half * (1 - (row / (half * 1.1)) ** 1.6) + hash(row, index) * 3;
          field.run(x - wide, x + wide * 0.86, y + row, row < 2 ? paint("#8cc465") : hash(row, bit) > 0.6 ? paint("#8a6a58") : paint("#a5826a"));
        }
        field.rect(x - half, y - 1, half * 2 - 2, 2, paint("#b2e07a"));
        if (random() > 0.5) house(field, lamps, x - 9, y, index * 9 + bit);
        else for (let one = 0; one < 3; one++) tree(field, x - half * 0.6 + one * half * 0.5, y, 4 + random() * 3, paint("#5d9a4e"), paint("#92c763"), paint("#3f7442"));
        if (random() > 0.4) for (let row = 0; row < 26; row++) field.rect(x + half * 0.5, y + 2 + row, 2, 1, mix(paint("#d6f4ff"), paint("#ffffff"), hash(row, 2)));
      }
    } else if (land === "snow" && index % 2 === 0) house(field, lamps, 62, ground(70) + 8, index * 5, true);
    else if (land === "city") {
      let x = -4;
      while (x < PIECE) {
        const wide = 12 + Math.floor(random() * 16);
        tower(field, lamps, x, TALL - 14, wide, 26 + random() * 74, index * 101 + x, mix(paint("#7b8ea6"), paint("#a58d92"), random()));
        x += wide + (random() > 0.6 ? 3 : 0);
      }
    } else if (land === "canyon" && index % 3 === 1) {
      // An arch the river left behind.
      const y = ground(90) + 4;
      field.disc(90, y - 14, 19, paint("#c46d43"));
      field.disc(88, y - 16, 16, paint("#dd8a52"));
      field.disc(91, y - 6, 12, 0);
      for (let row = 0; row < 14; row++) for (let x = 78; x < 104; x++) if (Math.hypot(x - 91, row + y - 6 - (y - 6)) < 12) field.put(x, y - 6 + row, 0);
    }
  });
  return { field, lamps, turns, top: ground };
}
