import { clamp, dither, Field, hash, lerp, mix, noise, paint, paints, picture, type Paint } from "../field";
import { letters } from "../letters";
import type { Place } from "./parlour";

// The counter one works at, and all that is on it: the machine, the mill, the
// cups, and what goes into them. Places are measured from the counter's far
// edge, down towards oneself.

type Spot = readonly [x: number, y: number];
/** Where things stand. */
export const SPOTS = {
  group: [178, 20],
  /** The other one, which is never asked for anything. */
  spare: [112, 20],
  wand: [250, 6],
  mill: [302, 2],
  mat: [340, 60],
  work: [392, 74],
  pass: [436, 13],
  cups: [168, -92],
  glasses: [356, 12],
  kettle: [598, 72],
  jar: [497, 9],
  till: [548, 16],
  dome: [622, 16],
  ice: [506, 78],
  tin: [474, 40],
  siphon: [526, 44],
  shaker: [552, 58],
  jug: [282, 66],
  cloth: [448, 96],
} as const satisfies Readonly<Record<string, Spot>>;

/** The counter from the left to the right, and how far things stand up over its edge. */
const FROM = -70;
const TO = 740;
const UP = 126;
/** Where the counter ends on one's own side. */
const DEEP = 124;

const WHITE = paint("#ffffff");
const DARK = paint("#1c1420");
const [STEEL_LIT, STEEL, STEEL_DIM, STEEL_DARK] = paints("#f0f4f8", "#bcc6d0", "#8390a0", "#4c5666") as [Paint, Paint, Paint, Paint];
const [CREAM, CREAM_DIM] = paints("#fff8ec", "#e4d4bc") as [Paint, Paint];
export const COFFEE = { dark: paint("#3a1c10"), crema: paint("#b8743a"), pale: paint("#d8a878"), beans: paint("#4a2818") } as const;

export class Bar {
  private readonly still: Field;
  private readonly washed = new Map<number, Field>();

  constructor(
    height: number,
    private readonly edge: number,
    private readonly place: Place,
    seed: number,
  ) {
    const tall = UP + Math.max(DEEP + 4, height - edge + 30);
    this.still = picture(TO - FROM, tall, (field) => this.build(field, seed));
  }

  private build(field: Field, seed: number): void {
    const { top: [body, light, shade], stone, dado: [panel, line] } = this.place;
    const at = (x: number, y: number) => [x - FROM, y + UP] as const;
    const { width, height } = field;
    for (let y = UP; y < height; y++) for (let x = 0; x < width; x++) {
      const down = y - UP;
      let colour = body;
      if (down >= DEEP) colour = down < DEEP + 7 ? (down === DEEP ? light : shade) : (x + 40) % 120 < 2 ? line : panel;
      else if (stone) {
        const vein = Math.abs(noise(x / 34 + down / 21, seed) + noise(x / 11 - down / 16, seed + 4) * 0.4 - 0.7);
        colour = vein < 0.018 ? shade : vein < 0.045 ? mix(body, shade, 0.3) : hash(x, y) > 0.95 ? mix(body, light, 0.5) : body;
      } else {
        // Boards that lie along it, broader the nearer they are, with their grain.
        const row = Math.floor(Math.sqrt(down * 1.7));
        const first = down > 2 && Math.floor(Math.sqrt((down - 1) * 1.7)) !== row;
        const end = (x + Math.floor(hash(row, seed) * 190)) % 190 === 0;
        const grain = noise(x / 38 + hash(down, seed) * 90, down);
        const tone = mix(body, hash(row, seed + 2) > 0.5 ? light : shade, 0.14);
        colour = first || end ? mix(body, shade, 0.6) : grain > 0.8 ? mix(tone, shade, 0.32) : grain < 0.14 ? mix(tone, light, 0.4) : tone;
      }
      if (down < DEEP && dither(x, y) < 0.35 - down / 90) colour = mix(colour, shade, 0.35);
      field.put(x, y, colour);
    }
    field.rect(0, UP, width, 2, light);
    field.rect(0, UP + 2, width, 1, mix(body, light, 0.5));

    const under = (x: number, y: number, rx: number, ry: number) => {
      const [cx, cy] = at(x, y);
      for (let row = -ry; row <= ry; row++) for (let column = -rx; column <= rx; column++) if ((column / rx) ** 2 + (row / ry) ** 2 < 1) field.tint(cx + column, cy + row, DARK, 0.3);
    };
    this.machine(field, at, under);
    this.mill(field, at, under);

    // The mat one presses the coffee on.
    const [mx, my] = at(...SPOTS.mat);
    field.shape([[mx - 25, my - 9], [mx + 25, my - 9], [mx + 30, my + 17], [mx - 30, my + 17]], DARK);
    field.shape([[mx - 24, my - 8], [mx + 24, my - 8], [mx + 28, my + 15], [mx - 28, my + 15]], paint("#33303c"));
    for (let row = 0; row < 5; row++) field.rect(mx - 23 - row, my - 5 + row * 4, 47 + row * 2, 1, paint("#454250"));

    // Glasses, on their heads.
    const [gx, gy] = at(...SPOTS.glasses);
    under(SPOTS.glasses[0], SPOTS.glasses[1] + 1, 27, 6);
    for (const [dx, dy] of [[-17, -5], [0, -6], [17, -5], [-9, 0], [9, 0]] as const) {
      field.rect(gx + dx - 6, gy + dy - 21, 13, 21, mix(paint("#cfe4ee"), body, 0.3));
      field.rect(gx + dx - 6, gy + dy - 21, 1, 21, WHITE);
      field.rect(gx + dx + 6, gy + dy - 21, 1, 21, STEEL_DIM);
      field.rect(gx + dx - 3, gy + dy - 18, 2, 14, WHITE);
      field.oval(gx + dx, gy + dy - 21, 6, 1.6, paint("#e8f6fc"));
      field.rect(gx + dx - 6, gy + dy, 13, 1, STEEL_DIM);
    }

    // What the ice is in.
    const [ix, iy] = at(...SPOTS.ice);
    under(SPOTS.ice[0], SPOTS.ice[1] + 2, 26, 9);
    for (let row = 0; row < 22; row++) field.run(ix - 22 + row * 0.18, ix + 22 - row * 0.18, iy - 18 + row, row < 2 ? STEEL_LIT : STEEL);
    for (let row = 2; row < 22; row++) {
      field.run(ix - 21 + row * 0.18, ix - 15 + row * 0.18, iy - 18 + row, STEEL_LIT);
      field.run(ix + 11, ix + 22 - row * 0.18, iy - 18 + row, STEEL_DIM);
    }
    field.oval(ix, iy - 19, 22, 7, STEEL_LIT);
    field.oval(ix, iy - 19, 20, 5.6, paint("#7aa8c8"));
    for (let cube = 0; cube < 11; cube++) block(field, ix - 15 + hash(cube, 3) * 30, iy - 23 + hash(cube, 4) * 8, 1);

    // A tin of green tea, and its whisk on its foot.
    const [tx, ty] = at(...SPOTS.tin);
    under(SPOTS.tin[0], SPOTS.tin[1], 9, 3);
    field.rect(tx - 7, ty - 17, 15, 17, paint("#3f7a4c"));
    field.rect(tx - 7, ty - 17, 3, 17, paint("#62a46c"));
    field.rect(tx + 5, ty - 17, 3, 17, paint("#2b5636"));
    field.rect(tx - 7, ty - 11, 15, 6, CREAM);
    field.disc(tx, ty - 8, 1.6, paint("#e05a4a"));
    field.oval(tx, ty - 17, 7, 2, STEEL);

    // Cream, and what is dusted over it.
    const [cx, cy] = at(...SPOTS.shaker);
    under(SPOTS.shaker[0], SPOTS.shaker[1], 8, 3);
    field.rect(cx - 6, cy - 16, 13, 16, STEEL);
    field.rect(cx - 6, cy - 16, 3, 16, STEEL_LIT);
    field.rect(cx + 4, cy - 16, 3, 16, STEEL_DIM);
    field.oval(cx, cy - 16, 6.4, 2.6, STEEL_LIT);
    for (let hole = 0; hole < 5; hole++) field.put(cx - 4 + hole * 2, cy - 16 + (hole % 2), DARK);
    letters(field, "C", cx - 1, cy - 10, paint("#6a3a22"));

    // What pays: the till, seen from behind its counter.
    const [sx, sy] = at(...SPOTS.till);
    under(SPOTS.till[0], SPOTS.till[1], 22, 5);
    field.shape([[sx - 5, sy], [sx + 6, sy], [sx + 4, sy - 14], [sx - 3, sy - 14]], STEEL_DIM);
    field.rect(sx - 24, sy - 42, 48, 32, DARK);
    field.rect(sx - 22, sy - 40, 44, 28, paint("#2a3448"));

    // Cakes, under glass.
    const [dx, dy] = at(...SPOTS.dome);
    under(SPOTS.dome[0], SPOTS.dome[1] + 2, 34, 6);
    field.rect(dx - 4, dy - 8, 9, 8, CREAM_DIM);
    field.oval(dx, dy, 13, 3, CREAM_DIM);
    field.oval(dx, dy - 9, 32, 5, CREAM);
    field.oval(dx, dy - 10, 30, 4, WHITE);

    // The beans there are today, on a slate.
    const [bx, by] = at(674, 10);
    under(674, 10, 18, 4);
    field.rect(bx - 17, by - 40, 34, 40, paint("#7a5a3c"));
    field.rect(bx - 15, by - 38, 30, 34, paint("#2c3438"));
    letters(field, "TODAY", bx - 11, by - 35, paint("#ffe08a"));
    for (let row = 0; row < 4; row++) field.rect(bx - 11, by - 26 + row * 5, 12 + hash(row, seed) * 9, 1, paint("#c8d4d4"));
  }

  private machine(field: Field, at: (x: number, y: number) => readonly [number, number], under: (x: number, y: number, rx: number, ry: number) => void): void {
    const { accent } = this.place;
    const [lit, dim] = [mix(accent, WHITE, 0.35), mix(accent, DARK, 0.35)];
    const [x, y] = at(56, 0);
    const wide = 188;
    under(150, 32, 104, 7);
    // Its back wall, of steel that has the room in it.
    field.rect(x + 6, y - 52, wide - 12, 60, STEEL_DIM);
    for (let column = 0; column < wide - 12; column++) {
      const gleam = Math.sin(column / 13) + Math.sin(column / 5.1) * 0.4;
      if (gleam > 0.7) field.rect(x + 6 + column, y - 52, 1, 56, STEEL);
      else if (gleam < -0.8) field.rect(x + 6 + column, y - 52, 1, 56, mix(STEEL_DIM, STEEL_DARK, 0.5));
    }
    field.rect(x + 6, y - 52, wide - 12, 5, STEEL_DARK);
    for (const side of [0, wide - 9]) {
      field.rect(x + side, y - 86, 9, 116, dim);
      field.rect(x + side, y - 86, 3, 116, side ? accent : lit);
      field.rect(x + side + 7, y - 86, 2, 116, mix(dim, DARK, 0.4));
    }
    // Its brow, with a name on it.
    field.rect(x - 3, y - 88, wide + 6, 37, dim);
    field.rect(x - 3, y - 88, wide + 6, 33, accent);
    field.rect(x - 3, y - 88, wide + 6, 3, lit);
    field.rect(x - 3, y - 57, wide + 6, 2, STEEL_LIT);
    field.rect(x - 3, y - 55, wide + 6, 2, STEEL_DIM);
    field.rect(x + 74, y - 80, 38, 16, STEEL_LIT);
    field.rect(x + 74, y - 65, 38, 1, STEEL_DIM);
    letters(field, "MITT", x + 78, y - 77, dim, 2);
    // Round glasses with a hand in each.
    for (const dial of [SPOTS.spare[0] - 34, SPOTS.group[0] + 42]) {
      const [dx, dy] = at(dial, -71);
      field.disc(dx, dy, 10, STEEL_DARK);
      field.disc(dx, dy, 9, STEEL_LIT);
      field.disc(dx, dy, 7.4, CREAM);
      for (let mark = 0; mark < 7; mark++) {
        const angle = Math.PI * (0.8 + mark * 0.233);
        field.put(Math.round(dx + Math.cos(angle) * 6), Math.round(dy + Math.sin(angle) * 6), mark > 4 ? paint("#d8443c") : DARK);
      }
    }
    // Its top is warm: that is where the cups are kept.
    field.rect(x - 1, y - 93, wide + 2, 5, STEEL);
    field.rect(x - 1, y - 93, wide + 2, 1, STEEL_LIT);
    for (let post = 0; post < 8; post++) field.rect(x + 2 + post * 26, y - 104, 2, 12, STEEL_DIM);
    for (let row = 0; row < 2; row++) for (let cup = 0; cup < 10 - row; cup++) {
      const [cx, cy] = [x + 14 + cup * 17.5 + row * 8, y - 94 - row * 10];
      if (row && hash(cup, 5) > 0.75) continue;
      const glaze = paints("#ffffff", "#f4ead8", "#ffffff", "#dce8ec")[Math.floor(hash(cup, row) * 4)]!;
      for (let up = 0; up < 9; up++) field.run(cx - 7 + up * 0.32, cx + 7 - up * 0.32, cy - up, up === 0 ? CREAM_DIM : glaze);
      for (let up = 1; up < 9; up++) field.run(cx + 3, cx + 7 - up * 0.32, cy - up, mix(glaze, paint("#8a7a88"), 0.3));
      field.ring(cx + 7, cy - 4, 2.4, glaze);
    }
    field.rect(x - 1, y - 104, wide + 2, 1, STEEL_LIT);
    // Where the coffee comes from.
    for (const group of [SPOTS.spare[0], SPOTS.group[0]]) {
      const [gx, gy] = at(group, -52);
      field.rect(gx - 11, gy, 23, 7, STEEL_DARK);
      field.rect(gx - 15, gy + 6, 31, 11, STEEL);
      field.rect(gx - 15, gy + 6, 31, 2, STEEL_LIT);
      field.rect(gx - 13, gy + 8, 5, 8, STEEL_LIT);
      field.rect(gx + 9, gy + 8, 6, 9, STEEL_DIM);
      field.oval(gx, gy + 17, 14, 2.4, STEEL_DARK);
      for (let button = 0; button < 4; button++) {
        field.rect(gx - 17 + button * 9, gy - 14, 7, 6, STEEL_DARK);
        field.rect(gx - 16 + button * 9, gy - 13, 5, 4, CREAM_DIM);
      }
    }
    // The tray it drips on.
    field.rect(x + 5, y + 4, wide - 10, 18, STEEL_DARK);
    for (let slot = 0; slot < 28; slot++) field.shape([[x + 10 + slot * 6.2, y + 5], [x + 13 + slot * 6.2, y + 5], [x + 12 + slot * 6.24, y + 20], [x + 8.4 + slot * 6.24, y + 20]], STEEL_DIM);
    field.rect(x + 2, y + 21, wide - 4, 11, STEEL);
    field.rect(x + 2, y + 21, wide - 4, 2, STEEL_LIT);
    field.rect(x + 2, y + 30, wide - 4, 2, STEEL_DARK);
    // And the knob for the steam.
    const [kx, ky] = at(SPOTS.wand[0] - 2, -62);
    field.rect(kx - 6, ky - 2, 9, 5, STEEL_DIM);
    field.disc(kx + 5, ky, 6, DARK);
    field.disc(kx + 4, ky - 1, 3.4, paint("#4a4654"));
  }

  private mill(field: Field, at: (x: number, y: number) => readonly [number, number], under: (x: number, y: number, rx: number, ry: number) => void): void {
    const [x, y] = at(SPOTS.mill[0], 0);
    const { accent } = this.place;
    under(SPOTS.mill[0], 32, 25, 6);
    field.rect(x - 21, y + 22, 43, 9, DARK);
    field.rect(x - 21, y + 22, 43, 2, STEEL_DARK);
    field.rect(x - 15, y - 44, 31, 67, mix(accent, DARK, 0.3));
    field.rect(x - 15, y - 44, 6, 67, mix(accent, WHITE, 0.25));
    field.rect(x - 9, y - 44, 16, 67, accent);
    field.rect(x - 18, y - 50, 37, 7, STEEL);
    field.rect(x - 18, y - 50, 37, 2, STEEL_LIT);
    // Where it comes out, and the fork that holds what it falls into.
    field.shape([[x - 7, y - 32], [x + 7, y - 32], [x + 4, y - 18], [x - 4, y - 18]], STEEL_DARK);
    field.rect(x - 9, y - 36, 19, 5, STEEL_DIM);
    field.rect(x - 13, y - 3, 4, 3, STEEL_LIT);
    field.rect(x + 10, y - 3, 4, 3, STEEL_LIT);
    field.rect(x - 6, y + 9, 12, 7, paint("#20303c"));
    // The beans over it.
    for (let row = 0; row < 40; row++) {
      const half = 9 + row * 0.27;
      field.run(x - half, x + half, y - 51 - row, row > 30 ? mix(paint("#d8c4a4"), WHITE, 0.3) : COFFEE.beans);
    }
    for (let bean = 0; bean < 90; bean++) {
      const row = Math.floor(hash(bean, 1) * 30);
      field.rect(x + (hash(bean, 2) - 0.5) * (17 + row * 0.5), y - 52 - row, 2, 1, bean % 3 ? paint("#6e4028") : paint("#8e5a38"));
    }
    for (let row = 3; row < 38; row++) field.put(Math.round(x - 7 - row * 0.26), y - 51 - row, WHITE);
    field.rect(x - 21, y - 94, 43, 4, DARK);
    field.rect(x - 21, y - 94, 43, 1, paint("#5a5664"));
  }

  /** `x`: what of the counter is at the left of the screen. `y`: how far it is down from where it is. */
  paint(field: Field, x: number, y: number, wash: Paint, share: number): void {
    const step = Math.round(share * 60);
    let done = this.washed.get(step);
    if (!done) {
      done = step === 0 ? this.still : picture(this.still.width, this.still.height, (into) => into.stamp(this.still, 0, 0, { wash, share: step / 60 }));
      if (this.washed.size > 2) this.washed.clear();
      this.washed.set(step, done);
    }
    field.stamp(done, FROM - x, this.edge - UP + y);
  }
  /** What the machine is painted, and with it all that belongs to it. */
  get accent(): Paint {
    return this.place.accent;
  }
}

/** A cube of ice. */
export function block(field: Field, x: number, y: number, size: number): void {
  const long = Math.round(6 * size);
  field.rect(x, y, long, long, paint("#c4e4f6"));
  field.rect(x, y, long, 2, WHITE);
  field.rect(x, y, 1, long, WHITE);
  field.rect(x + long - 1, y + 1, 1, long - 1, paint("#8abcdc"));
  field.rect(x, y + long - 1, long, 1, paint("#8abcdc"));
}

// ── What it is drunk from ─────────────────────────────────────────────────

export type Ware = "cup" | "small" | "glass" | "bowl" | "mug" | "tea" | "shot" | "plate";
export type Figure = "heart" | "fern" | "tulip" | "cat" | "glove" | "star" | "moon";
export const FIGURES: ReadonlyArray<Figure> = ["heart", "fern", "tulip", "cat", "glove", "star", "moon"];

export interface Drink {
  readonly ware: Ware;
  readonly glaze: Paint;
  /** What is in it from the bottom up, each with how much of the whole it is. */
  readonly layers: { colour: Paint; share: number }[];
  /** What the milk draws on it, and how far that has got. */
  figure?: Figure;
  drawn: number;
  ice: number;
  cream: number;
  dust: number;
  straw: boolean;
  bag: boolean;
  lemon: boolean;
  /** Which cake. */
  cake?: number;
  froth: number;
}
export const emptyWare = (ware: Ware, glaze: Paint): Drink => ({ ware, glaze, layers: [], drawn: 0, ice: 0, cream: 0, dust: 0, straw: false, bag: false, lemon: false, froth: 0 });
export const fullOf = ({ layers }: Drink): number => Math.min(1, layers.reduce((sum, { share }) => sum + share, 0));

const FORM: Readonly<Record<Ware, readonly [wide: number, tall: number, foot: number]>> = {
  cup: [14, 15, 7], small: [9, 11, 5], glass: [10, 31, 7.5], bowl: [18, 13, 8], mug: [12, 19, 10], tea: [14, 13, 6], shot: [8, 14, 6.5], plate: [18, 3, 12],
};
/** How high it is, for what falls into it. */
export const rimOf = (ware: Ware): number => FORM[ware][1];
export const wideOf = (ware: Ware): number => FORM[ware][0];

/** Paints one with its foot at x, y. `tip`: how far it is tipped towards oneself, so that one sees into it. */
export function ware(field: Field, drink: Drink, x: number, y: number, { size = 1, tip = 0, saucer = false, t = 0 }: { size?: number; tip?: number; saucer?: boolean; t?: number } = {}): void {
  const [w, h, f] = FORM[drink.ware];
  const [rx, tall, foot] = [w * size, h * size * (1 - tip * 0.3), f * size];
  const ry = rx * (0.34 + tip * 0.4);
  const top = y - tall;
  const { glaze } = drink;
  const [lit, dim, edge] = [mix(glaze, WHITE, 0.5), mix(glaze, paint("#6a5a78"), 0.32), mix(glaze, paint("#2a1c2c"), 0.72)];
  if (drink.ware === "plate") {
    field.oval(x, y - 1, rx * 1.05, rx * 0.32 + tip * 5, edge);
    field.oval(x, y - 2, rx, rx * 0.3 + tip * 5, glaze);
    field.oval(x, y - 2, rx * 0.7, rx * 0.18 + tip * 3, dim);
    if (drink.cake !== undefined) cake(field, drink.cake, x, y - 3, size);
    return;
  }
  if (saucer && drink.ware !== "glass" && drink.ware !== "bowl" && drink.ware !== "shot") {
    field.oval(x, y, rx * 1.55, rx * 0.46, edge);
    field.oval(x, y - 1, rx * 1.5, rx * 0.43, glaze);
    field.oval(x, y - 1, rx * 1.02, rx * 0.26, dim);
  }
  const clear = drink.ware === "glass" || drink.ware === "tea" || drink.ware === "shot";
  const full = fullOf(drink);
  // Its ear.
  if (drink.ware === "cup" || drink.ware === "small" || drink.ware === "mug" || drink.ware === "tea") {
    const r = tall * 0.32;
    field.ring(x + rx * 0.94, top + tall * 0.46, r + 1, edge, 4);
    field.ring(x + rx * 0.94, top + tall * 0.46, r, clear ? paint("#d8eef6") : glaze, 2);
  }
  const half = (share: number) => lerp(rx, foot, drink.ware === "glass" || drink.ware === "mug" || drink.ware === "shot" ? share : share ** 2.1);
  const rows = Math.ceil(tall);
  for (let row = 0; row <= rows; row++) {
    const share = row / rows;
    const wide = half(share);
    const at = Math.round(top + row);
    if (clear) {
      let colour: Paint | undefined;
      if (1 - share < full) {
        let up = 0;
        for (const layer of drink.layers) {
          up += layer.share;
          colour = layer.colour;
          if (1 - share < up + (dither(row, 3) - 0.5) * 0.03) break;
        }
      }
      for (let column = -Math.floor(wide); column <= wide; column++) {
        const rim = Math.abs(column) > wide - 1;
        if (colour) field.put(x + column, at, rim ? mix(colour, WHITE, 0.45) : column > wide * 0.5 ? mix(colour, DARK, 0.16) : colour);
        else field.tint(x + column, at, rim ? paint("#f0fbff") : paint("#d8eef6"), rim ? 0.85 : 0.28);
      }
      for (const line of [0.62, 0.5]) field.tint(x - wide * line, at, WHITE, 0.5);
    } else {
      field.run(x - wide - 1, x + wide + 1, at, edge);
      field.run(x - wide, x + wide, at, glaze);
      field.run(x - wide, x - wide * 0.62, at, lit);
      field.run(x + wide * 0.45, x + wide, at, dim);
      if (drink.ware !== "small" && row > rows * 0.5 && row < rows * 0.5 + 2.5 * size) field.run(x - wide, x + wide, at, mix(paint("#c8583c"), glaze, 0.25));
    }
  }
  field.oval(x, y, foot, foot * 0.22, clear ? paint("#b8d8e6") : dim);

  // Into it.
  const inner = rx - Math.max(1, size);
  const flat = ry - Math.max(0.7, size * 0.8);
  if (!clear) {
    field.oval(x, top, rx + 1, ry + 1, edge);
    field.oval(x, top, rx, ry, lit);
    field.oval(x, top, inner, flat, dim);
  } else field.ring(x, top, 0.1, WHITE);
  if (full > 0.02) {
    const sunk = (1 - full) * tall * (clear ? 1 : 0.62);
    const across = clear ? half(1 - full) - 1 : inner * lerp(0.72, 1, full);
    const deep = clear ? across * (ry / rx) : flat * lerp(0.72, 1, full);
    const last = drink.layers[drink.layers.length - 1]!.colour;
    for (let row = -Math.floor(deep); row <= deep; row++) for (let column = -Math.floor(across); column <= across; column++) {
      const [u, v] = [column / across, row / deep];
      const far = u * u + v * v;
      if (far > 1) continue;
      const py = top + sunk + row;
      // Not over the near side of the rim.
      if (!clear && (column / inner) ** 2 + ((py - top) / flat) ** 2 > 1) continue;
      let colour = far > 0.82 ? mix(last, DARK, 0.18) : u * 0.6 + v < -0.62 ? mix(last, WHITE, 0.16) : last;
      if (drink.froth > 0 && hash(column + 40, row + 40) < drink.froth * 0.5) colour = mix(last, WHITE, 0.45);
      if (drink.figure && drink.drawn > 0) {
        const milk = figured(drink.figure, u, v, drink.drawn);
        if (milk > 0) colour = milk > 0.5 ? CREAM : mix(CREAM, last, 0.45);
      }
      field.put(Math.round(x + column), Math.round(py), colour);
    }
  }
  if (clear) {
    // Its rim, the far side and the near.
    const steps = Math.ceil(rx * 7);
    for (let step = 0; step < steps; step++) {
      const angle = (step / steps) * Math.PI * 2;
      field.tint(Math.round(x + Math.cos(angle) * rx), Math.round(top + Math.sin(angle) * ry), WHITE, 0.8);
    }
  }
  for (let cube = 0; cube < drink.ice; cube++) {
    const level = full > 0.2 ? top + (1 - full) * tall : y - 7 * size;
    block(field, x - rx * 0.62 + (cube % 2) * rx * 0.62 + (hash(cube, 2) - 0.5) * 2, level + 2 * size + (Math.floor(cube / 2) * -5 + (full > 0.2 ? 6 : 0)) * size + Math.sin(t * 1.4 + cube) * (full > 0.2 ? 0.8 : 0), size * 0.95);
  }
  if (drink.bag) {
    field.line(x + rx * 0.4, top, x + rx + 2 * size, top + tall * 0.5, WHITE);
    field.rect(x + rx + size, top + tall * 0.5, 4 * size, 5 * size, paint("#e8b440"));
  }
  if (drink.lemon) {
    const [lx, ly] = [x - rx * 0.86, top - 1];
    field.disc(lx, ly, 5 * size, paint("#f4c820"));
    field.disc(lx, ly, 3.8 * size, paint("#fff3a8"));
    for (let part = 0; part < 6; part++) field.line(lx, ly, lx + Math.cos(part) * 3.4 * size, ly + Math.sin(part) * 3.4 * size, paint("#f4d84a"));
  }
  if (drink.cream > 0) {
    const turns = Math.ceil(drink.cream * 5);
    for (let turn = 0; turn < turns; turn++) {
      const [r, cy] = [rx * (0.92 - turn * 0.17), top - turn * 4 * size];
      field.oval(x, cy, r + 0.6, r * 0.42 + 1, CREAM_DIM);
      field.oval(x - size, cy - size, r * 0.92, r * 0.4, WHITE);
      for (let rib = -2; rib <= 2; rib++) field.put(x + rib * r * 0.36, cy + 1, CREAM_DIM);
    }
  }
  if (drink.dust > 0) for (let speck = 0; speck < 26 * drink.dust; speck++) {
    const [u, v] = [(hash(speck, 21) - 0.5) * 1.5, hash(speck, 22)];
    const up = drink.cream > 0 ? drink.cream * 19 * size : 0;
    const wide = rx * (drink.cream > 0 ? lerp(0.9, 0.2, v) : 0.9);
    field.rect(x + u * wide, top - up * v + (drink.cream > 0 ? 1 : (v - 0.5) * ry * 1.4), 1, 1, speck % 6 === 0 && drink.cream > 0 ? paint("#f07aa0") : COFFEE.beans);
  }
  if (drink.straw) {
    const [sx, sy] = [x + rx * 0.2, top + 3];
    field.line(sx, sy, sx + 5 * size, top - 15 * size, paint("#e05a4a"), Math.max(2, Math.round(2 * size)));
    for (let ring = 0; ring < 4; ring++) field.rect(sx + ring * 1.3 * size, top - ring * 4 * size - 1, 2 * size, 1, WHITE);
  }
}

/** Whether there is milk at this place of the cup: 1 is, a little is its edge. `share`: how far it has been drawn. */
export function figured(figure: Figure, u: number, v: number, share: number): number {
  const grown = 0.25 + 0.75 * share;
  const inside = (value: number) => (value > 0.12 ? 1 : value > 0 ? 0.4 : 0);
  // A white ring round it, where the milk went first.
  const [a, b] = [u / grown, v / grown];
  switch (figure) {
    case "heart": {
      const [x, y] = [a * 1.35, -(b * 1.3 - 0.12)];
      const q = x * x + y * y - 0.62;
      return inside((x * x * y * y * y - q * q * q) * 6);
    }
    case "fern": {
      if (Math.abs(a) < 0.045 && b > -0.75 && b < 0.95) return share > 0.8 ? 1 : 0;
      const wide = 0.74 * Math.sin(clamp((b + 0.86) / 1.62) * Math.PI) ** 0.8;
      if (Math.abs(a) > wide) return 0;
      return Math.sin((b - Math.abs(a) * 0.72) * 17) > -0.15 ? 1 : 0;
    }
    case "tulip": {
      for (const [index, at] of [0.52, 0.12, -0.3].entries()) {
        if (index / 3 > share) continue;
        const [x, y] = [a / (0.8 - index * 0.14), (b - at) / 0.3];
        const bow = y - x * x * 0.7;
        if (Math.abs(x) < 0.95 && bow > -0.75 && bow < 0.35 && (index === 2 || y > -0.7 + (1 - Math.abs(x)) * 0.25)) return 1;
      }
      return 0;
    }
    case "cat": {
      const face = 0.62 - Math.hypot(a, (b - 0.12) * 1.06);
      const ear = Math.abs(Math.abs(a) - 0.42) * 1.5 + (b + 0.78) * -1 < 0.12 && b > -0.8 && b < -0.2 && Math.abs(Math.abs(a) - 0.42) < (b + 0.82) * 0.55;
      if (face <= 0 && !ear) return 0;
      if (share > 0.75) {
        if (Math.hypot(Math.abs(a) - 0.25, b - 0.02) < 0.1) return 0;
        if (Math.hypot(a, (b - 0.24) * 1.4) < 0.07) return 0;
        if (Math.abs(a) > 0.32 && Math.abs(a) < 0.56 && Math.abs(Math.abs(b - 0.28) - 0.07) < 0.03) return 0;
      }
      return 1;
    }
    case "glove": {
      if (Math.abs(a + 0.04) < 0.42 && b > -0.12 && b < 0.46) return share > 0.8 && b < 0.24 && b > 0.08 && Math.abs(Math.abs(a + 0.04) - 0.17) < 0.055 ? 0 : 1;
      if (b > 0.54 && b < 0.74 && Math.abs(a + 0.04) < 0.46) return 1;
      for (let finger = 0; finger < 4; finger++) if (Math.abs(a + 0.38 - finger * 0.23) < 0.09 && b > -0.72 + Math.abs(finger - 1.4) * 0.1 && b < 0) return 1;
      return Math.hypot(a - 0.52, b - 0.06 + (a - 0.5) * 1.1) < 0.17 ? 1 : 0;
    }
    case "star": {
      const angle = Math.atan2(a, -b);
      const r = Math.hypot(a, b);
      const part = Math.abs((((angle / (Math.PI * 2)) * 5 + 5) % 1) - 0.5) * 2;
      return inside((lerp(0.34, 0.84, part ** 1.4) - r) * 3);
    }
    case "moon":
      return Math.hypot(a, b) < 0.68 && Math.hypot(a - 0.3, b + 0.12) > 0.52 ? 1 : Math.hypot(a - 0.42, b + 0.1) < 0.1 || Math.hypot(a - 0.22, b - 0.3) < 0.06 ? 1 : 0;
  }
}

/** A piece of cake, one of five. */
export function cake(field: Field, kind: number, x: number, y: number, size = 1): void {
  const [crumb, icing, bright] = ([["#e8b878", "#fff4e4", "#e0473c"], ["#6a3a24", "#4a2414", "#f07aa0"], ["#f0d49c", "#ffe9a0", "#e8a030"], ["#8ab85a", "#d8f0b0", "#ffffff"], ["#c8703c", "#fff8ec", "#8a4a24"]] as const)[kind % 5]!.map(paint) as [Paint, Paint, Paint];
  const s = (value: number) => value * size;
  field.shape([[x - s(12), y], [x + s(10), y], [x + s(13), y - s(4)], [x + s(13), y - s(14)], [x - s(10), y - s(14)], [x - s(12), y - s(10)]], mix(crumb, DARK, 0.55));
  field.rect(x - s(11), y - s(10), s(21), s(9), crumb);
  field.rect(x - s(11), y - s(6), s(21), Math.max(1, s(2)), icing);
  field.shape([[x - s(11), y - s(10)], [x + s(10), y - s(10)], [x + s(12), y - s(13)], [x - s(9), y - s(13)]], icing);
  field.shape([[x + s(10), y - 1], [x + s(12), y - s(4)], [x + s(12), y - s(13)], [x + s(10), y - s(10)]], mix(crumb, DARK, 0.25));
  field.disc(x, y - s(14), s(2.4), bright);
  field.put(x - 1, y - s(15), WHITE);
}

// ── What one does it with ─────────────────────────────────────────────────

/** Draws something that is turned: corners from its middle, in its own measure. */
function turned(field: Field, x: number, y: number, angle: number, size: number) {
  const [sin, cos] = [Math.sin(angle) * size, Math.cos(angle) * size];
  const at = (u: number, v: number) => [x + u * cos - v * sin, y + u * sin + v * cos] as const;
  return {
    at,
    shape: (colour: Paint, ...corners: ReadonlyArray<Spot>) => field.shape(corners.map(([u, v]) => at(u, v)), colour),
    line: (u0: number, v0: number, u1: number, v1: number, colour: Paint, thick = 1) => field.line(...at(u0, v0), ...at(u1, v1), colour, Math.max(1, Math.round(thick * size))),
    disc: (u: number, v: number, r: number, colour: Paint) => field.disc(...at(u, v), r * size, colour),
  };
}

/** The jug for the milk. Its lip is to the left; says where that is. */
export function jug(field: Field, x: number, y: number, angle: number, milk: number, size = 1): Spot {
  const own = turned(field, x, y, angle, size);
  for (const [colour, thick] of [[DARK, 5], [STEEL, 3]] as const) {
    own.line(9, -9, 19, -7, colour, thick);
    own.line(19, -7, 18, 7, colour, thick);
    own.line(18, 7, 11, 9, colour, thick);
  }
  own.shape(DARK, [-14, 15], [14, 15], [12, -13], [-10, -13], [-18, -17], [-13, -7]);
  own.shape(STEEL, [-13, 14], [13, 14], [11, -12], [-10, -12], [-16.5, -15.5], [-12, -7]);
  own.shape(STEEL_LIT, [-12, 13], [-6, 13], [-5, -11], [-10, -11]);
  own.shape(STEEL_DIM, [6, 13], [13, 13], [11, -11], [6, -11]);
  own.shape(WHITE, [0, 11], [2, 11], [2, -10], [1, -10]);
  own.shape(milk > 0 ? CREAM : STEEL_DARK, [-14.5, -14.5], [-9, -12], [11, -12], [9, -14.5], [-8, -15]);
  return own.at(-16.5, -14.5);
}

/** The kettle with a neck like a goose. Says where its spout is. */
export function kettle(field: Field, x: number, y: number, angle: number, accent: Paint): Spot {
  const own = turned(field, x, y, angle, 1);
  const lit = mix(accent, WHITE, 0.35);
  for (const [colour, thick] of [[DARK, 6], [accent, 4]] as const) {
    own.line(-13, 10, -24, 4, colour, thick);
    own.line(-24, 4, -27, -15, colour, thick - 1);
    own.line(-27, -15, -35, -19, colour, thick - 1);
  }
  own.line(12, -9, 26, -10, DARK, 5);
  own.line(26, -10, 25, 9, DARK, 5);
  own.shape(DARK, [-17, 16], [17, 16], [12, -13], [-12, -13]);
  own.shape(accent, [-16, 15], [16, 15], [11, -12], [-11, -12]);
  own.shape(lit, [-14, 14], [-8, 14], [-6, -11], [-10, -11]);
  own.shape(mix(accent, DARK, 0.3), [8, 14], [16, 14], [11, -11], [6, -11]);
  own.shape(DARK, [-8, -13], [8, -13], [6, -17], [-6, -17]);
  own.disc(0, -19, 2.4, DARK);
  return own.at(-36, -18);
}

/** What the ground coffee is pressed into: a sieve on a handle. The handle points towards oneself, and `turn` off to the side. */
export function sieve(field: Field, x: number, y: number, { grounds = 0, turn = 0, mounted = false }: { grounds?: number; turn?: number; mounted?: boolean } = {}): void {
  const own = turned(field, x, y, turn, 1);
  if (mounted) {
    field.oval(x, y - 2, 15, 3.4, DARK);
    field.oval(x, y - 3, 14, 2.8, STEEL);
    field.rect(x - 5, y, 3, 6, STEEL_DIM);
    field.rect(x + 3, y, 3, 6, STEEL_DIM);
    field.rect(x - 6, y - 1, 13, 3, STEEL_DARK);
  }
  own.line(0, mounted ? 2 : 4, 0, mounted ? 25 : 36, DARK, 8);
  own.line(0, mounted ? 6 : 13, 0, mounted ? 24 : 35, paint("#4a2c1c"), 6);
  own.line(-1.5, mounted ? 8 : 15, -1.5, mounted ? 21 : 32, paint("#8a5a38"), 2);
  own.line(0, mounted ? 3 : 6, 0, mounted ? 5 : 11, STEEL, 5);
  if (mounted) return;
  field.oval(x, y, 15, 7.4, DARK);
  field.oval(x, y - 1, 14, 6.6, STEEL);
  field.oval(x, y - 1, 11.6, 5, STEEL_DARK);
  if (grounds > 0) {
    field.oval(x, y - 1 - Math.max(0, grounds - 0.6) * 5, 11.6 * Math.min(1, 0.5 + grounds * 0.6), 5 * Math.min(1, 0.5 + grounds * 0.6), paint("#5e341e"));
    for (let grain = 0; grain < 14; grain++) field.put(x + (hash(grain, 3) - 0.5) * 18, y - 2 + (hash(grain, 4) - 0.5) * 5 - Math.max(0, grounds - 0.6) * 5, paint("#7e4c2c"));
  }
}

export type Tool = "tamper" | "scoop" | "whisk" | "siphon" | "shaker" | "cloth" | "spoon" | "tongs" | "glass" | "bottle";
/** What is in a hand, with its working end at x, y. */
export function tool(field: Field, kind: Tool, x: number, y: number, t: number, accent: Paint): void {
  if (kind === "tamper") {
    field.oval(x, y, 12, 4.6, DARK);
    field.oval(x, y - 1, 11.4, 4, STEEL);
    field.rect(x - 2, y - 14, 5, 13, STEEL_DIM);
    field.oval(x, y - 16, 7, 6, DARK);
    field.oval(x, y - 17, 6, 5, accent);
  } else if (kind === "scoop") {
    field.line(x + 6, y - 2, x + 24, y + 20, DARK, 5);
    field.line(x + 6, y - 2, x + 24, y + 20, STEEL, 3);
    field.shape([[x - 13, y - 6], [x + 9, y - 9], [x + 10, y + 4], [x - 9, y + 8]], DARK);
    field.shape([[x - 11, y - 5], [x + 8, y - 8], [x + 9, y + 3], [x - 8, y + 6]], STEEL_LIT);
  } else if (kind === "whisk") {
    field.rect(x - 4, y - 30, 9, 15, paint("#e8cc94"));
    field.rect(x - 4, y - 30, 2, 15, paint("#fff0c4"));
    for (let tine = -5; tine <= 5; tine++) field.line(x + tine * 0.6, y - 15, x + tine * 1.5, y, tine % 2 ? paint("#d8b878") : paint("#f4dca8"));
    field.rect(x - 4, y - 16, 9, 2, paint("#a8443c"));
  } else if (kind === "siphon") {
    field.rect(x - 1, y - 9, 4, 10, STEEL_DIM);
    field.line(x + 1, y - 8, x + 10, y - 20, DARK, 7);
    field.line(x + 8, y - 17, x + 26, y - 42, DARK, 19);
    field.line(x + 8, y - 17, x + 26, y - 42, mix(accent, WHITE, 0.2), 15);
    field.line(x + 4, y - 20, x + 21, y - 44, mix(accent, WHITE, 0.6), 3);
  } else if (kind === "bottle") {
    // The same, stood up.
    field.oval(x, y, 10, 3.4, DARK);
    field.rect(x - 10, y - 32, 21, 32, DARK);
    field.rect(x - 9, y - 32, 19, 32, mix(accent, WHITE, 0.2));
    field.rect(x - 8, y - 31, 4, 30, mix(accent, WHITE, 0.6));
    field.rect(x + 6, y - 32, 4, 32, mix(accent, DARK, 0.1));
    field.oval(x, y - 33, 10, 4, DARK);
    field.oval(x, y - 33, 9, 3.2, STEEL);
    field.rect(x - 3, y - 41, 6, 7, STEEL_DIM);
    field.line(x, y - 41, x - 11, y - 39, DARK, 3);
    field.line(x + 2, y - 42, x + 11, y - 34, STEEL_LIT, 2);
  } else if (kind === "shaker") {
    field.shape([[x - 8, y - 4], [x + 7, y + 2], [x + 14, y - 17], [x - 1, y - 23]], DARK);
    field.shape([[x - 7, y - 5], [x + 6, y], [x + 13, y - 17], [x, y - 22]], STEEL);
    field.shape([[x - 7, y - 5], [x - 3, y - 4], [x + 3, y - 21], [x, y - 22]], STEEL_LIT);
  } else if (kind === "cloth") {
    const fold = Math.sin(t * 6) * 2;
    field.shape([[x - 22, y - 9 + fold], [x + 18, y - 12], [x + 25, y + 8], [x - 16, y + 13 - fold]], mix(accent, DARK, 0.5));
    field.shape([[x - 21, y - 8 + fold], [x + 17, y - 11], [x + 24, y + 7], [x - 15, y + 12 - fold]], CREAM);
    for (const row of [-0.5, 0, 0.5]) field.line(x - 19 + row * 6, y + 2 + row * 16 + fold * 0.5, x + 20 + row * 6, y - 2 + row * 16, accent, 2);
  } else if (kind === "spoon") {
    field.line(x, y - 4, x + 9, y - 34, DARK, 3);
    field.line(x, y - 4, x + 9, y - 34, STEEL_LIT);
    field.oval(x - 1, y - 2, 3.4, 4.6, STEEL);
  } else if (kind === "tongs") {
    for (const side of [-1, 1]) {
      field.line(x + side * 7, y, x + 14 + side * 2, y - 34, DARK, 4);
      field.line(x + side * 7, y, x + 14 + side * 2, y - 34, STEEL_LIT, 2);
    }
  } else {
    field.rect(x - 8, y - 26, 17, 26, mix(paint("#cfe4ee"), WHITE, 0.2));
    field.rect(x - 8, y - 26, 1, 26, WHITE);
    field.rect(x + 8, y - 26, 1, 26, STEEL_DIM);
    field.rect(x - 4, y - 23, 2, 18, WHITE);
    field.oval(x, y - 26, 8, 2.4, paint("#e8f6fc"));
  }
}
