import { Actor } from "../actor";
import { clamp, dice, dither, ease, Field, hash, lerp, mix, noise, paint, paints, picture, rough, wrap, type Paint } from "../field";
import { cloud, hourAt, stars, stopsOf, sunAndMoon } from "../light";
import type { Moment, Scene, Show, Size } from "../scene";
import type { Glove } from "../../mitt/gloves";

// The night train, which goes by day too. The land comes by in pieces, made
// as they come into sight, each after the country the train is in by then;
// the glove has the roof to itself, and the engine when it likes.

type Land = "meadow" | "village" | "forest" | "sea" | "snow" | "canyon" | "city";
const ROUTE: ReadonlyArray<Land> = ["meadow", "village", "forest", "sea", "meadow", "snow", "forest", "city", "canyon", "sea", "village"];
/** How long it is in one country, in cells of track. */
const STRETCH = 1_700;
const landAt = (way: number): Land => ROUTE[wrap(Math.floor(way / STRETCH), ROUTE.length)]!;

/** What the hills of each are like: how high, and of what. */
const HILLS: Readonly<Record<Land, { far: number; near: number; light: Paint; body: Paint; shade: Paint; ground: Paint; tuft: Paint }>> = {
  meadow: { far: 34, near: 24, light: paint("#a9cf6a"), body: paint("#7fb356"), shade: paint("#5b8f49"), ground: paint("#6fa64c"), tuft: paint("#4f8440") },
  village: { far: 26, near: 20, light: paint("#c4d271"), body: paint("#97b85a"), shade: paint("#6d944b"), ground: paint("#83a851"), tuft: paint("#5c8544") },
  forest: { far: 46, near: 32, light: paint("#5f9c63"), body: paint("#437c55"), shade: paint("#2f5f49"), ground: paint("#477a4a"), tuft: paint("#2f5c3d") },
  sea: { far: 4, near: -30, light: paint("#8fb98a"), body: paint("#6e9c7b"), shade: paint("#4f7d6c"), ground: paint("#8a8f86"), tuft: paint("#6c7a66") },
  snow: { far: 86, near: 36, light: paint("#f4f8ff"), body: paint("#cfdcf0"), shade: paint("#9fb4d6"), ground: paint("#e6eefb"), tuft: paint("#b5c6e2") },
  canyon: { far: 58, near: 34, light: paint("#f0a765"), body: paint("#cf7647"), shade: paint("#994d3c"), ground: paint("#d38c55"), tuft: paint("#a05f3e") },
  city: { far: 22, near: 14, light: paint("#93a7b8"), body: paint("#74889c"), shade: paint("#586a80"), ground: paint("#7d858c"), tuft: paint("#5d666f") },
};

const PIECE = 160;
const TALL = 130;

interface Piece {
  readonly field: Field;
  /** What is lit in it after dark. */
  readonly lamps: ReadonlyArray<readonly [x: number, y: number, colour: Paint]>;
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
const WINDOW = paint("#5a6f8e");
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
function hillPiece(index: number, land: Land, before: Land, after: Land): Piece {
  const lamps: Lamps = [];
  const field = picture(PIECE, TALL, (field) => {
    const style = HILLS[land];
    const height = (x: number) => {
      const share = x / PIECE;
      const near = share < 0.5 ? lerp((HILLS[before].near + style.near) / 2, style.near, share * 2) : lerp(style.near, (HILLS[after].near + style.near) / 2, share * 2 - 1);
      const bump = rough((index * PIECE + x) / 74, 3);
      return near + (near > 0 ? (bump - 0.4) * 30 : 0);
    };
    for (let x = 0; x < PIECE; x++) {
      const top = Math.round(TALL - 16 - height(x));
      const slope = height(x + 3) - height(x - 3);
      for (let y = Math.max(0, top); y < TALL; y++) {
        const deep = y - top;
        const step = land === "canyon" && (Math.floor((y + Math.sin((index * PIECE + x) / 17) * 2) / 5) & 1) === 1;
        const dots = hash(index * PIECE + x, y);
        field.put(x, y, deep < 2 ? style.light : step ? style.shade : slope > 1 ? (dots > 0.6 ? style.light : style.body) : dots > 0.86 ? style.shade : deep > 22 && dots > 0.55 ? style.shade : style.body);
      }
      // Fields, furrow by furrow.
      if ((land === "meadow" || land === "village") && noise((index * PIECE + x) / 40, 21) > 0.62) for (let y = top + 7; y < top + 24; y += 3) field.put(x, y + Math.round(Math.sin(x / 9)), mix(paint("#e3c15e"), style.body, 0.25));
    }
    const ground = (x: number) => Math.round(TALL - 16 - height(x));
    const random = dice(index * 97 + land.length);
    const count = { meadow: 5, village: 8, forest: 34, sea: 0, snow: 16, canyon: 9, city: 0 }[land];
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
      } else tree(field, x, y, 4 + random() * 4, paint("#5d9a4e"), paint("#92c763"), paint("#3f7442"));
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
  return { field, lamps };
}

const WATER = paints("#2f79b8", "#4b97cf", "#7cc0e4", "#1f5c98");

const COACH = { long: 118, tall: 34 };
const LIVERY = [paints("#b8402f", "#d9614a", "#8c2c26", "#f2d9a4"), paints("#2f6b5c", "#458c78", "#214d45", "#f2d9a4"), paints("#2f5597", "#4a78bf", "#223d70", "#f5e2b0"), paints("#8a5a2b", "#ad7a42", "#66401f", "#fbe6b8")];
const [STEEL, STEEL_LIGHT, STEEL_DARK, TYRE] = paints("#4c5260", "#8a93a5", "#2f3340", "#20232c") as [Paint, Paint, Paint, Paint];

/** A coach without its wheels: what goes on inside is painted into its windows. */
const coach = (seed: number): Field =>
  picture(COACH.long, COACH.tall, (field) => {
    const [body, light, shade, trim] = LIVERY[seed % LIVERY.length]! as [Paint, Paint, Paint, Paint];
    field.rect(2, 0, COACH.long - 4, 3, STEEL_LIGHT);
    field.rect(0, 3, COACH.long, 2, STEEL);
    field.rect(0, 5, COACH.long, 25, body);
    field.run(0, COACH.long - 1, 5, light);
    field.rect(0, 22, COACH.long, 1, trim);
    field.rect(0, 23, COACH.long, 7, shade);
    field.rect(0, 24, COACH.long, 1, body);
    field.rect(0, 30, COACH.long, 2, STEEL_DARK);
    for (let x = 6; x < COACH.long - 6; x += 5) field.put(x, 28, trim);
    // Vents on the roof, a door at each end.
    for (const x of [22, 54, 86]) field.rect(x, -1, 8, 2, STEEL);
    for (const x of [3, COACH.long - 11]) {
      field.rect(x, 8, 8, 21, shade);
      field.rect(x + 1, 9, 6, 9, WINDOW);
      field.put(x + 6, 20, trim);
    }
  });
/** Where its windows are. */
const PANES = [16, 34, 52, 70, 88] as const;

/** The lowest row of a piece, for the ground between it and the track. */
const FEET = new WeakMap<Piece, Field>();
function footOf(piece: Piece): Field {
  let foot = FEET.get(piece);
  if (!foot) FEET.set(piece, (foot = picture(PIECE, 1, (field) => field.stamp(piece.field, 0, 1 - TALL))));
  return foot;
}

const PEOPLE = paints("#e8b48c", "#8a5a3c", "#f3cba6", "#5d3b2a", "#d39a70");
const CLOTHES = paints("#d9574a", "#4a78bf", "#e8b84a", "#5a9c6c", "#8a63b0", "#ececec");

/** Somebody at a window: reads, sleeps, drinks, or looks out. */
function passenger(field: Field, x: number, y: number, seed: number, t: number): void {
  const kind = hash(seed, 3);
  if (kind < 0.16) return;
  const skin = PEOPLE[Math.floor(hash(seed, 4) * PEOPLE.length)]!;
  const shirt = CLOTHES[Math.floor(hash(seed, 5) * CLOTHES.length)]!;
  const hair = mix(paint("#2c1f1a"), paint("#d9a14a"), hash(seed, 6));
  const nod = kind > 0.75 ? Math.round(Math.sin(t * 0.8 + seed)) : 0;
  field.rect(x + 3, y + 8, 7, 4, shirt);
  field.rect(x + 4, y + 3 + nod, 5, 5, skin);
  field.rect(x + 4, y + 2 + nod, 5, 2, hair);
  field.put(x + 4, y + 4 + nod, hair);
  if (kind < 0.4) {
    field.rect(x + 8, y + 8, 5, 4, paint("#f7f2e4"));
    field.rect(x + 10, y + 8, 1, 4, paint("#c9bfa8"));
  } else if (kind < 0.55) {
    field.rect(x + 10, y + 8, 2, 3, paint("#ffffff"));
    if (Math.sin(t * 2 + seed) > 0) field.put(x + 11, y + 6, paint("#fff4d8"));
  } else field.put(x + 7, y + 5 + nod, paint("#2b1a14"));
}

const ENGINE = 112;
/** The engine, on its way to the right, but for its wheels. */
const engine = picture(ENGINE, 52, (field) => {
  const [body, light, shade, trim] = paints("#25425c", "#3f6b8f", "#172c40", "#e8b84a") as [Paint, Paint, Paint, Paint];
  // The boiler, round in the light.
  for (let row = 0; row < 20; row++) field.run(38, 100, 18 + row, row < 2 ? light : row < 5 ? mix(light, body, 0.5) : row < 14 ? body : shade);
  for (const x of [50, 66, 82]) field.rect(x, 18, 2, 20, trim);
  field.rect(98, 17, 5, 22, STEEL_DARK);
  field.disc(103, 28, 9, STEEL_DARK);
  field.disc(103, 28, 7, STEEL);
  field.disc(104, 28, 3, trim);
  // Chimney, dome, whistle, lamp.
  field.rect(88, 5, 7, 13, STEEL_DARK);
  field.rect(86, 2, 11, 4, STEEL);
  field.rect(86, 2, 11, 1, STEEL_LIGHT);
  field.oval(73, 17, 6, 6, trim);
  field.oval(72, 16, 3, 4, paint("#ffe08a"));
  field.rect(56, 12, 2, 6, trim);
  field.rect(55, 10, 4, 2, paint("#ffe08a"));
  field.rect(99, 10, 6, 7, STEEL);
  field.rect(104, 11, 2, 5, paint("#fff3c0"));
  // The cab, open at the side: that is where the glove goes.
  field.rect(2, 6, 34, 4, trim);
  field.rect(0, 3, 38, 4, body);
  field.rect(0, 3, 38, 1, light);
  field.rect(4, 10, 3, 28, body);
  field.rect(33, 10, 5, 28, body);
  field.rect(4, 28, 34, 12, body);
  field.rect(6, 30, 28, 1, trim);
  field.rect(6, 37, 28, 1, trim);
  field.rect(2, 40, 104, 3, STEEL_DARK);
  // The cowcatcher.
  field.shape([[104, 40], [112, 51], [96, 51], [96, 40]], paint("#b8402f"));
  for (let index = 0; index < 4; index++) field.line(99 + index * 3, 41, 98 + index * 4, 50, paint("#7a2820"));
});

function wheel(field: Field, x: number, y: number, r: number, turn: number, rim: Paint): void {
  field.disc(x, y, r, TYRE);
  field.disc(x, y, r - 1.4, rim);
  field.disc(x, y, r - 2.6, STEEL_DARK);
  for (let spoke = 0; spoke < 3; spoke++) {
    const angle = turn + (spoke * Math.PI) / 3;
    const [dx, dy] = [Math.cos(angle) * (r - 2), Math.sin(angle) * (r - 2)];
    field.line(x - dx, y - dy, x + dx, y + dy, rim);
  }
  field.disc(x, y, 1, STEEL_LIGHT);
}

interface Puff {
  x: number;
  y: number;
  r: number;
  age: number;
  readonly white: boolean;
}
interface Bird {
  readonly x: number;
  readonly y: number;
  readonly from: number;
}

class Train implements Show {
  private t = 0;
  private way: number;
  private speed = 30;
  private day: number;
  private readonly pieces = new Map<number, Piece>();
  private readonly coaches = [0, 1, 2, 3, 4, 5].map(coach);
  private readonly actor: Actor;
  private readonly puffs: Puff[] = [];
  private nextPuff = 0;
  private steps: number | undefined;
  private whistle = 0;
  private birds: Bird | undefined;
  private balloon = 40;
  private nextJoint = 0;
  /** Where the front of the engine is. */
  private readonly nose: number;
  private readonly rail: number;
  private readonly horizon: number;

  constructor(
    private readonly size: Size,
    glove: Glove,
    private readonly seed: number,
  ) {
    const { width, height } = size;
    this.nose = Math.round(width > 330 ? width * 0.86 : width + 26);
    this.rail = height - 30;
    this.horizon = Math.round(height * 0.6);
    this.day = 0.5 + hash(seed, 1) * 0.12;
    this.way = hash(seed, 2) * STRETCH * ROUTE.length;
    const [from, to] = [24, Math.max(60, this.nose - ENGINE - 20)];
    const along = () => from + hash(seed, Math.floor(this.t)) * (to - from);
    const night = () => hourAt(this.day).night > 0.6;
    this.actor = new Actor(
      glove,
      [
        { mood: "drive", for: 5.9, at: this.nose - ENGINE + 21, odds: width > 330 ? 1.6 : 0 },
        { mood: "perch", for: 5.8, at: along, turn: 1, odds: 1.4 },
        { mood: "habit", for: 1, at: along },
        { mood: "glance", for: 2, at: along, odds: 1.5 },
        { mood: "yoyo", for: 5.6, at: along },
        { mood: "wiggle", for: 2, at: along },
        { mood: "read", for: 12, at: along },
        { mood: "sleep", for: 26, at: along, odds: 1.6, when: night },
        { mood: "stretch", for: 1.7, when: () => !night(), odds: 0.7 },
      ],
      { x: width * 0.42, seed },
    );
  }

  get glove() {
    return { x: this.actor.x, y: this.roofAt(this.actor.x) };
  }

  poke(): void {
    this.actor.act("five");
    this.whistle = 1.4;
  }

  private get driving(): boolean {
    return this.actor.x > this.nose - ENGINE + 4;
  }

  /** What it stands on there: the roof of a coach, or the floor of the cab. */
  private roofAt(x: number): number {
    const into = ease(x, this.nose - ENGINE - 6, this.nose - ENGINE + 14);
    return Math.round(lerp(this.rail - COACH.tall - 7, this.rail - 17, into) + this.sway(x));
  }

  private sway(x: number): number {
    return Math.round(Math.sin(this.t * 5 + Math.floor((x - this.nose + ENGINE) / (COACH.long + 6)) * 1.7) * 0.6);
  }

  go(moment: Moment): void {
    const { dt, work, say } = moment;
    this.t = moment.t;
    this.day += dt / 420;
    this.speed += ((this.driving && this.actor.mood === "drive" ? 52 : 34) - this.speed) * dt * 0.4;
    this.way += this.speed * dt;
    this.actor.go(moment, { side: (this.actor.x / this.size.width) * 1.4 - 0.7 });
    // Every step it finishes, the engine says so.
    if (this.steps !== undefined && work.steps > this.steps && this.whistle < -3) {
      this.whistle = 1.4;
      say("whistle", { loud: 0.5, side: 0.5, step: work.steps % 3 });
    }
    this.steps = work.steps;
    this.whistle -= dt;
    // The wheels over the joints in the rails: two and two, as they go.
    if (moment.beat > this.nextJoint) {
      this.nextJoint = Math.ceil(moment.beat * 2 + 0.01) / 2;
      const at = Math.round(this.nextJoint * 2) % 4;
      if (at < 2) say("joint", { loud: at ? 0.5 : 0.8, side: at ? 0.2 : -0.2 });
    }
    this.nextPuff -= dt;
    if (this.nextPuff < 0) {
      this.nextPuff = 11 / this.speed;
      this.puffs.push({ x: this.nose - 20, y: this.rail - 52, r: 3, age: 0, white: false });
    }
    if (this.whistle > 0 && Math.floor(this.whistle * 14) % 2 === 0) this.puffs.push({ x: this.nose - 55, y: this.rail - 42, r: 1.6, age: 0, white: true });
    for (const puff of this.puffs) {
      puff.age += dt;
      puff.x -= this.speed * dt * (puff.white ? 0.9 : 1.15);
      puff.y -= dt * (puff.white ? 26 : 13 / (1 + puff.age * 0.5));
      puff.r += dt * (puff.white ? 5 : 3.4);
    }
    while (this.puffs.length && this.puffs[0]!.age > 6) this.puffs.shift();
    if (!this.birds && hash(this.seed, Math.floor(this.t / 3)) > 0.93) {
      this.birds = { x: this.size.width + 20, y: 30 + hash(this.seed, Math.floor(this.t)) * 50, from: this.t };
      if (hourAt(this.day).night < 0.4) say("bird", { loud: 0.4, side: 0.7 });
    }
    if (this.birds && this.t - this.birds.from > this.size.width / 26 + 4) this.birds = undefined;
    this.balloon -= dt * 3.2;
    if (this.balloon < -this.size.width * 1.4) this.balloon = this.size.width * 0.6;
  }

  private piece(index: number, layer: number): Piece {
    let piece = this.pieces.get(index);
    if (!piece) {
      // The land it is in when this comes into sight.
      const land = (at: number) => landAt((at * PIECE - this.size.width * 0.5) / layer);
      this.pieces.set(index, (piece = hillPiece(index, land(index), land(index - 1), land(index + 1))));
      for (const old of this.pieces.keys()) if (old < index - 8) this.pieces.delete(old);
    }
    return piece;
  }

  paint(field: Field, away: boolean): void {
    const { width, height } = field;
    const { t, way, horizon, rail } = this;
    const hour = hourAt(this.day);
    field.sky(stopsOf(hour), 0, horizon + 6);
    stars(field, t, hour.night, { bottom: horizon, seed: this.seed });
    const light = sunAndMoon(field, this.day, horizon);
    // Clouds, far ones slower.
    for (let index = 0; index < 7; index++) {
      const deep = 0.3 + (index / 7) * 0.7;
      const span = width + 190;
      const x = wrap(hash(index, 40) * span - way * 0.022 * (0.5 + deep), span) - 95;
      const [top, body, under] = [mix(paint("#ffffff"), hour.sky[2], 0.16 + hour.night * 0.6), mix(paint("#ffffff"), hour.sky[1], 0.42 + hour.night * 0.36), mix(hour.sky[1], hour.sky[0], 0.3)];
      cloud(field, x, 24 + hash(index, 41) * horizon * 0.45, 20 + deep * 26, index + this.seed, top, body, under);
    }
    this.air(field, hour.night);
    this.mountains(field, hour);
    this.water(field, light, hour);
    // The hills, piece by piece, and what is lit on them.
    const drift = way * 0.3;
    for (let index = Math.floor(drift / PIECE); index * PIECE < drift + width; index++) {
      const piece = this.piece(index, 0.3);
      const [x, y] = [Math.round(index * PIECE - drift), rail - 12 - TALL + 16];
      if (landAt((index * PIECE) / 0.3 - width * 0.5) !== "sea") for (let row = 0; row < 16; row++) field.stamp(footOf(piece), x, y + TALL + row, { wash: mix(hour.air, hour.wash, 0.55), share: clamp(0.14 + hour.share) });
      field.stamp(piece.field, x, y, { wash: mix(hour.air, hour.wash, 0.55), share: clamp(0.14 + hour.share) });
      if (hour.night > 0.25) for (const [lx, ly, colour] of piece.lamps) if (hash(lx + index, ly >> 2) < hour.night * 1.1) field.put(x + lx, y + ly, colour);
    }
    this.nearby(field, hour);
    this.track(field, hour);
    this.train(field, hour, away);
    this.close(field, hour);
    if (landAt(way) === "snow") this.snow(field, height);
  }

  /** A balloon, and birds on their way south. */
  private air(field: Field, night: number): void {
    const [x, y] = [this.balloon + field.width * 0.5, 52 + Math.sin(this.t * 0.24) * 7];
    const [red, cream, shade] = paints("#e8604a", "#fff0cf", "#b8402f") as [Paint, Paint, Paint];
    if (x > -20 && x < field.width + 20) {
      for (let row = -12; row <= 11; row++) {
        const half = row < 4 ? 12 * Math.sqrt(1 - (row * row) / 150) : 12 * Math.sqrt(1 - 16 / 150) * (1 - (row - 4) / 9.5);
        for (let dx = -Math.floor(half); dx <= half; dx++) {
          const gore = Math.floor(((dx / (half + 0.5)) * 0.5 + 0.5) * 6);
          const colour = gore % 2 ? cream : dx > half * 0.4 ? shade : red;
          field.put(x + dx, y + row, mix(colour, paint("#1a2150"), night * 0.45));
        }
      }
      field.line(x - 3, y + 11, x - 2, y + 17, paint("#6b4a34"));
      field.line(x + 3, y + 11, x + 2, y + 17, paint("#6b4a34"));
      field.rect(x - 3, y + 17, 7, 4, paint("#a06a3c"));
      if (Math.sin(this.t * 3) > 0.4) field.glow(x, y + 10, 16, paint("#ffcf6a"), 0.7);
    }
    if (this.birds) {
      const from = this.birds.x - (this.t - this.birds.from) * 26;
      for (let index = 0; index < 9; index++) {
        const arm = index === 0 ? 0 : Math.ceil(index / 2);
        const [bx, by] = [from + arm * 8, this.birds.y + arm * (index % 2 ? 4 : -3) + Math.sin(this.t + index) * 1.5];
        const up = Math.sin(this.t * 9 + index) > 0 ? -1 : 1;
        const colour = paint("#3a3350");
        field.put(bx, by, colour);
        field.put(bx - 1, by + up, colour);
        field.put(bx + 1, by + up, colour);
        field.put(bx + 2, by + up, colour);
      }
    }
  }

  private mountains(field: Field, hour: ReturnType<typeof hourAt>): void {
    for (const [layer, deep] of [[0.035, 0.68], [0.08, 0.46]] as const) {
      const drift = this.way * layer;
      const here = this.way / STRETCH;
      const [a, b] = [HILLS[landAt(this.way - STRETCH / 2)], HILLS[landAt(this.way + STRETCH / 2)]];
      const share = ease(wrap(here + 0.5, 1), 0.2, 0.8);
      const far = lerp(a.far, b.far, share) * (layer < 0.05 ? 1.25 : 0.8);
      const [bright, body, shade] = [mix(a.light, b.light, share), mix(a.body, b.body, share), mix(a.shade, b.shade, share)].map((colour) => mix(mix(colour, hour.wash, hour.share * 0.8), hour.air, deep)) as [Paint, Paint, Paint];
      const snow = mix(mix(paint("#ffffff"), hour.wash, hour.share * 0.7), hour.air, deep * 0.6);
      const height = (x: number) => 6 + far * (1 - Math.abs(((x / 63 + noise(x / 90, 5) * 1.4) % 1) * 2 - 1) * 0.55) * (0.5 + rough(x / 58, layer * 100) * 0.95);
      for (let x = 0; x < field.width; x++) {
        const at = x + drift;
        const top = height(at);
        const slope = height(at + 2) - height(at - 2);
        const from = Math.round(this.horizon + 8 - top);
        for (let y = from; y < this.horizon + 26; y++) {
          const down = y - from;
          const crag = noise(at / 5 + down / 7, 11);
          const white = far > 44 && down < (top - 38) * 0.6 + crag * 11;
          field.put(x, y, white ? (slope > 0 ? snow : mix(snow, shade, 0.42)) : slope + crag * 1.6 - 0.8 > 0.4 ? (down < 3 ? bright : body) : shade);
        }
      }
    }
  }

  /** The sea, or a lake in the valley: the light lies on it. */
  private water(field: Field, light: { x: number }, hour: ReturnType<typeof hourAt>): void {
    const top = this.horizon + 6;
    const tint = (colour: Paint) => mix(mix(colour, hour.sky[1], 0.35), hour.wash, hour.share * 0.75);
    const [body, bright, glint, deep] = WATER.map(tint) as [Paint, Paint, Paint, Paint];
    field.sky([{ at: 0, paint: mix(bright, hour.sky[2], 0.4) }, { at: 0.35, paint: body }, { at: 1, paint: deep }], top, field.height, 14);
    for (let y = top; y < field.height; y += 2) {
      const near = (y - top) / (field.height - top);
      for (let index = 0; index < 11; index++) {
        const long = 3 + near * 13;
        const x = wrap(hash(index, y) * (field.width + 60) - this.way * (0.05 + near * 0.4), field.width + 60) - 30;
        if (Math.sin(this.t * 1.4 + index * 2 + y) > 0) field.run(x, x + long, y, index % 4 ? bright : glint);
      }
      const wide = 4 + near * 17;
      for (let index = 0; index < 4; index++) if (hash(index + Math.floor(this.t * 5), y) > 0.42) {
        const x = light.x + (hash(index, y + Math.floor(this.t * 5)) - 0.5) * wide * 2;
        field.run(x, x + 1 + near * 5, y, mix(paint("#fff3cf"), glint, 0.2 + hour.night * 0.2));
      }
    }
    // Sails, and a lighthouse that looks round at night.
    if (landAt(this.way) !== "sea" && landAt(this.way + 200) !== "sea") return;
    for (let index = 0; index < 4; index++) {
      const x = wrap(hash(index, 60) * 700 - this.way * (0.1 + index * 0.03), field.width + 80) - 40;
      const y = top + 8 + index * 9;
      const big = 5 + index * 3;
      field.shape([[x, y - big * 2.1], [x + big, y - 2], [x, y - 2]], tint(paint("#fffaf0")));
      field.shape([[x - 1, y - big * 1.7], [x - 1, y - 2], [x - big * 0.7, y - 2]], tint(paint("#f2b5a0")));
      field.shape([[x - big, y - 1], [x + big * 1.1, y - 1], [x + big * 0.7, y + big * 0.35], [x - big * 0.7, y + big * 0.35]], tint(paint("#7a4a34")));
    }
    const x = wrap(field.width * 0.9 - this.way * 0.12, field.width * 3) - 30;
    for (let row = 0; row < 12; row++) field.run(x - 16 - row * 1.3 + hash(row, 3) * 4, x + 16 + row * 1.2, top + 6 + row, tint(row < 3 ? paint("#9c948a") : paint("#6d6866")));
    for (let row = 0; row < 34; row++) field.run(x - 3 - row / 12, x + 3 + row / 12, top - 28 + row, tint(Math.floor(row / 7) % 2 ? paint("#d8483a") : paint("#fbf4e6")));
    field.rect(x - 4, top - 35, 9, 7, tint(paint("#3b4254")));
    field.rect(x - 2, top - 34, 5, 5, paint("#ffeeb0"));
    field.shape([[x - 5, top - 35], [x + 6, top - 35], [x + 0.5, top - 41]], tint(paint("#b8402f")));
    if (hour.night > 0.2) {
      const angle = this.t * 0.9;
      const reach = Math.cos(angle) * field.width * 0.7;
      const half = 2 + Math.abs(Math.sin(angle)) * 3;
      for (let step = 0; step < Math.abs(reach); step++) for (let row = -half - step * 0.05; row <= half + step * 0.05; row++) if ((step + Math.round(row)) % 2 === 0) field.tint(x + Math.sign(reach) * step, top - 32 + row, paint("#fff3c0"), 0.42 * hour.night * (1 - step / Math.abs(reach)));
      field.glow(x, top - 32, 16, paint("#fff3c0"), 0.7);
    }
  }

  /** Bank, fences and poles beside the track; over the water, a bridge. */
  private nearby(field: Field, hour: ReturnType<typeof hourAt>): void {
    const drift = Math.floor(this.way);
    const wash = (colour: Paint) => mix(colour, hour.wash, hour.share * 0.9);
    const { rail } = this;
    const stone = paints("#a99c8e", "#c8bba9", "#7e7369").map(wash) as [Paint, Paint, Paint];
    for (let x = 0; x < field.width; x++) {
      const at = x + drift;
      const here = landAt(at - field.width / 2);
      const ragged = landAt(at - field.width / 2 + (hash(at, 90) - 0.5) * 22);
      const land = here === "sea" || ragged === "sea" ? here : ragged;
      if (land === "sea") {
        // Arch after arch, with the water showing through.
        const across = wrap(at, 58);
        const arch = Math.sqrt(Math.max(0, 1 - ((across - 29) / 23) ** 2)) * 17;
        const under = rail + 9 + (17 - arch);
        for (let y = rail + 2; y < field.height; y++) if (across < 6 || across > 52 || y < under) field.put(x, y, y < rail + 4 ? stone[1] : (y + (Math.floor(at / 7) % 2) * 2) % 5 === 0 || (across + Math.floor(y / 5) * 4) % 9 === 0 ? stone[2] : y > under - 2 && across >= 6 && across <= 52 ? stone[1] : stone[0]);
        continue;
      }
      const style = HILLS[land];
      const top = Math.round(rail - 3 + rough(at / 23, 31) * 6);
      const [ground, tuft, bright] = [wash(style.ground), wash(style.tuft), wash(style.light)];
      for (let y = top; y < field.height; y++) field.put(x, y, y - top < 1 ? bright : hash(at, y) > 0.8 ? tuft : ground);
      if (hash(at, 8) > 0.72) field.rect(x, top - 1 - Math.floor(hash(at, 9) * 3), 1, 3, hash(at, 10) > 0.5 ? bright : tuft);
      if (land === "meadow" && hash(at, 12) > 0.965) field.rect(x, top - 3, 2, 2, wash([paint("#fff4f0"), paint("#ffd34d"), paint("#e8604a"), paint("#b48af0")][Math.floor(hash(at, 13) * 4)]!));
      if ((land === "meadow" || land === "village") && wrap(at, 12) < 2) field.rect(x, top - 7, 1, 8, wash(paint("#d9c4a0")));
      if ((land === "meadow" || land === "village") && wrap(at, 200) < 150) {
        field.put(x, top - 5, wash(paint("#c3ab86")));
        field.put(x, top - 2, wash(paint("#c3ab86")));
      }
    }
    // The poles, and the wire that hangs from one to the next.
    const pole = wash(paint("#5d4636"));
    for (let index = Math.floor(drift / 118); index * 118 < drift + field.width + 118; index++) {
      const x = index * 118 - drift;
      field.rect(x, rail - 70, 2, 72, pole);
      field.rect(x - 7, rail - 66, 16, 2, pole);
      for (const dx of [-6, 1, 8]) field.put(x + dx, rail - 67, wash(paint("#cfe5ea")));
      for (let step = 0; step < 118; step++) {
        const sag = Math.sin((step / 118) * Math.PI) * 9;
        field.tint(x + 1 + step, rail - 67 + sag, pole, 0.75);
        field.tint(x + 8 + step, rail - 64 + sag * 1.05, pole, 0.55);
      }
      // Somebody sits on it.
      if (hash(index, 4) > 0.6) for (let bird = 0; bird < 3; bird++) {
        const step = 34 + bird * 9 + Math.floor(hash(index, bird) * 5);
        const y = Math.round(rail - 67 + Math.sin((step / 118) * Math.PI) * 9);
        field.rect(x + step, y - 3, 3, 2, wash(paint("#33304a")));
        field.put(x + step + 2, y - 4, wash(paint("#33304a")));
      }
    }
  }

  private track(field: Field, hour: ReturnType<typeof hourAt>): void {
    const { rail } = this;
    const wash = (colour: Paint) => mix(colour, hour.wash, hour.share * 0.85);
    const drift = Math.floor(this.way);
    for (let x = 0; x < field.width; x++) {
      for (let y = rail + 1; y < rail + 7; y++) field.put(x, y, wash(hash(x + drift, y) > 0.5 ? paint("#8d8378") : paint("#6d655f")));
      if (wrap(x + drift, 9) < 5) field.rect(x, rail + 1, 1, 3, wash(paint("#5a4032")));
    }
    field.run(0, field.width, rail, wash(paint("#d9dee6")));
    field.run(0, field.width, rail + 1, wash(paint("#6b7180")));
  }

  private train(field: Field, hour: ReturnType<typeof hourAt>, away: boolean): void {
    const { rail, nose, t, actor } = this;
    const turn = this.way / 5;
    const wash = { wash: hour.wash, share: hour.share * 0.62 };
    const dark = (colour: Paint) => mix(colour, hour.wash, hour.share * 0.62);
    for (const puff of this.puffs) {
      if (puff.white) continue;
      const share = clamp(1 - puff.age / 6);
      const colour = mix(mix(paint("#f7f3ee"), hour.sky[2], 0.3), hour.wash, hour.share * 0.75);
      for (let row = -Math.floor(puff.r); row <= puff.r; row++) {
        const half = Math.sqrt(puff.r * puff.r - row * row);
        const bright = row < -puff.r * 0.2 ? mix(colour, paint("#ffffff"), 0.4) : colour;
        for (let x = Math.floor(puff.x - half); x <= puff.x + half; x++) if (dither(x, Math.round(puff.y) + row) < share * 1.3 - 0.1) field.tint(x, puff.y + row, bright, 0.2 + share * 0.5);
      }
    }
    const lit = clamp(hour.night * 1.4);
    let index = 0;
    for (let x = nose - ENGINE - COACH.long - 5; x > -COACH.long; x -= COACH.long + 6, index++) {
      const y = rail - COACH.tall - 7 + this.sway(x + 10);
      field.rect(x + COACH.long, rail - 12, 6, 3, dark(STEEL_DARK));
      field.stamp(this.coaches[(index + this.seed) % this.coaches.length]!, x, y, wash);
      for (const [pane, at] of PANES.entries()) {
        const seed = index * 10 + pane + this.seed;
        const inside = mix(mix(paint("#6d86a4"), paint("#b9d4e8"), 0.3), hour.wash, hour.share * 0.5);
        field.rect(x + at - 1, y + 7, 16, 14, dark(paint("#f2d9a4")));
        field.rect(x + at, y + 8, 14, 12, mix(inside, paint("#ffdc8a"), lit));
        field.rect(x + at, y + 8, 14, 2, mix(inside, paint("#fff0c0"), lit));
        passenger(field, x + at, y + 8, seed, t);
        if (hash(seed, 9) > 0.7) field.rect(x + at, y + 8, 4, 12, dark(paint("#b04a44")));
        if (lit > 0.3) field.glow(x + at + 7, rail + 7, 13, paint("#ffcf6a"), 0.32 * lit, 0.45);
      }
      for (const bogie of [18, COACH.long - 30]) {
        field.rect(x + bogie - 4, rail - 9, 24, 4, dark(STEEL_DARK));
        wheel(field, x + bogie, rail - 5, 5, turn, dark(STEEL_LIGHT));
        wheel(field, x + bogie + 14, rail - 5, 5, turn + 0.5, dark(STEEL_LIGHT));
      }
    }
    // The engine, with the glove at the wheel of it or not.
    const [ex, ey] = [nose - ENGINE, rail - 51 + this.sway(nose)];
    field.rect(ex + 6, ey + 9, 28, 20, dark(paint("#1c2733")));
    if (lit > 0.1) field.glow(ex + 20, ey + 24, 24, paint("#ff9d4c"), 0.55 * lit);
    if (!away && this.driving) actor.paint(field, this.roofAt(actor.x), { ...wash, share: hour.share * 0.2 });
    field.stamp(engine, ex, ey, wash);
    for (const [at, r] of [[16, 6], [44, 9], [64, 9], [84, 9]] as const) wheel(field, ex + at, rail - r, r, turn * (5 / r), dark(paint("#c0392f")));
    const [rx, ry] = [Math.cos(turn * 0.55) * 5, Math.sin(turn * 0.55) * 5];
    field.line(ex + 44 + rx, rail - 9 + ry, ex + 84 + rx, rail - 9 + ry, dark(STEEL_LIGHT), 2);
    field.line(ex + 84 + rx, rail - 9 + ry, ex + 100, rail - 9, dark(STEEL_LIGHT));
    field.rect(ex + 94, rail - 12, 11, 6, dark(STEEL));
    if (hour.night > 0.15) {
      field.glow(ex + 106, ey + 13, 15, paint("#fff3c0"), 0.8 * hour.night);
      for (let step = 0; step < field.width - ex - 106; step++) for (let row = -2 - step * 0.16; row <= 2 + step * 0.3; row++) if ((step + Math.round(row)) % 2 === 0) field.tint(ex + 106 + step, ey + 13 + row, paint("#fff0b8"), 0.34 * hour.night);
    }
    for (const puff of this.puffs) if (puff.white) field.glow(puff.x, puff.y, puff.r + 2, paint("#ffffff"), clamp(1.1 - puff.age));
    if (!away && !this.driving) actor.paint(field, this.roofAt(actor.x), { wash: hour.wash, share: hour.share * 0.42 });
  }

  /** What goes by right in front of you, too fast to see. */
  private close(field: Field, hour: ReturnType<typeof hourAt>): void {
    const drift = this.way * 1.9;
    const land = landAt(this.way);
    if (land === "sea" || land === "city") return;
    const [body, bright] = [mix(HILLS[land].shade, hour.wash, clamp(hour.share + 0.25)), mix(HILLS[land].body, hour.wash, clamp(hour.share + 0.15))];
    for (let index = Math.floor(drift / 96); index * 96 < drift + field.width + 60; index++) {
      if (hash(index, 50) < 0.35) continue;
      const x = index * 96 - drift + hash(index, 51) * 50;
      for (let blade = 0; blade < 15; blade++) {
        const [at, tall] = [x + blade * 3 + hash(index, blade) * 4, 7 + hash(index + 9, blade) * 14 * Math.sin(((blade + 1) / 16) * Math.PI)];
        field.line(at, field.height, at + 3 + hash(blade, index) * 3, field.height - tall, blade % 3 ? body : bright, 2);
      }
    }
  }

  private snow(field: Field, height: number): void {
    for (let index = 0; index < 150; index++) {
      const deep = 0.4 + hash(index, 70) * 0.6;
      const x = wrap(hash(index, 71) * field.width - this.way * deep * 0.9 + Math.sin(this.t + index) * 5, field.width);
      const y = wrap(hash(index, 72) * height + this.t * 17 * deep, height);
      field.tint(x, y, paint("#ffffff"), 0.4 + deep * 0.5);
      if (deep > 0.86) field.tint(x + 1, y, paint("#ffffff"), 0.7);
    }
  }
}

export const TRAIN: Scene<"train"> = {
  id: "train",
  name: "The long way round",
  about: "A steam train through seven countries, from one evening to the next.",
  work: "The whistle goes for every step that is done.",
  begin: (size, glove, seed) => new Train(size, glove, seed),
};
