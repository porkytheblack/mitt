import { clamp, dither, ease, Field, hash, lerp, mix, noise, paint, paints, picture, rough, wrap, type Paint } from "../field";
import { letters } from "../letters";
import { cloud, hourAt, stars, stopsOf, sunAndMoon } from "../light";
import type { Spot } from "../worker";
import { guestOf, person, type Guest } from "./guests";

// Where programs are written: anywhere there is a plug. High over a town, in a
// loft with others who do the same, in somebody's parents' garage, in a van in
// the desert, and under the ground, where it blinks. Another one every day.

export type View = "flat" | "loft" | "garage" | "van" | "cellar";
export interface Look {
  readonly view: View;
  readonly wall: readonly [body: Paint, lit: Paint, dim: Paint];
  readonly wood: readonly [lit: Paint, body: Paint, dim: Paint];
  /** The desk itself. */
  readonly desk: readonly [lit: Paint, body: Paint, grain: Paint, dim: Paint];
  /** What the strip of light behind the screens is like when nothing is the matter. */
  readonly strip: readonly [Paint, Paint];
}
const look = (view: View, wall: string[], wood: string[], desk: string[], strip: string[]): Look => ({ view, wall: paints(...wall), wood: paints(...wood), desk: paints(...desk), strip: paints(...strip) }) as unknown as Look;
export const LOOKS: ReadonlyArray<Look> = [
  look("flat", ["#3c3a5c", "#4c4a70", "#2a2844"], ["#6c6a90", "#4a4870", "#302e50"], ["#5c4a60", "#46384c", "#3c3042", "#2a2230"], ["#ff5ab0", "#7a5cff"]),
  look("garage", ["#8cb0a8", "#a4c4bc", "#6c9088"], ["#e8dcc4", "#c4b498", "#8c7c64"], ["#d8a868", "#b88848", "#a4763c", "#7c5628"], ["#ffb84a", "#ff7a4a"]),
  look("van", ["#c08c5c", "#d8a878", "#8c6038"], ["#f4e4c8", "#d4b890", "#9c7c54"], ["#e4c08c", "#c89c64", "#b48850", "#8a6438"], ["#ffd34d", "#ff8a5c"]),
  look("cellar", ["#4c5462", "#5c6474", "#363c48"], ["#7c8698", "#58606e", "#383e4a"], ["#6c7484", "#525a68", "#48505e", "#30363f"], ["#4af0b0", "#3aa0ff"]),
  look("loft", ["#b06048", "#c47458", "#84422f"], ["#54505c", "#3c3844", "#26242c"], ["#f0e0c0", "#d8c098", "#c8ae84", "#a08860"], ["#5ab8ff", "#8a7aff"]),
];

const WHITE = paint("#ffffff");
const DARK = paint("#1a1826");
const NIGHT = paint("#11173a");
const LAMP = paint("#ffd98a");
const [RED, GOLD, GREEN, BLUE, PINK] = paints("#f0506a", "#ffd34d", "#5ae08c", "#5aa8f0", "#ff6ac0") as [Paint, Paint, Paint, Paint, Paint];
const [STEEL, IRON, SHINE] = paints("#8c98ac", "#5a6478", "#c8d2e0") as [Paint, Paint, Paint];

/** Where everything stands, from the back edge of the desk: beside one another where it is wide, one over the other where it is high. */
export interface Plan {
  readonly high: boolean;
  /** The screens: the middle of each, where its foot is, and how large it is within its frame. */
  readonly main: Pane;
  readonly small: Pane;
  readonly keys: Spot;
  readonly mouse: Spot;
  readonly mug: Spot;
  readonly duck: Spot;
  readonly jar: Spot;
  readonly bot: Spot;
  readonly pad: Spot;
  readonly cat: Spot;
  /** What isn't behind anything, and so is looked at: the middle of it, half of how wide it is, and its upper and lower end. */
  readonly nook: { readonly x: number; readonly half: number; readonly top: number; readonly foot: number };
}
export interface Pane {
  readonly x: number;
  readonly foot: number;
  readonly wide: number;
  readonly high: number;
}
export function planOf(width: number, height: number, edge: number): Plan {
  const deep = height - edge;
  if (width > height) {
    const tall = Math.max(36, Math.min(110, edge - 30));
    return {
      high: false,
      main: { x: 386, foot: -14, wide: 186, high: tall }, small: { x: 556, foot: -52, wide: 116, high: Math.max(44, Math.min(84, edge - 70)) },
      keys: [384, 70], mouse: [494, 78], mug: [262, 62], duck: [302, 30], jar: [630, 46], bot: [562, 26], pad: [574, 92], cat: [222, -8],
      nook: { x: 212, half: 77, top: -edge, foot: -2 },
    };
  }
  const y = deep - 60;
  const wide = Math.max(60, Math.min(186, Math.floor(width - 14)));
  const tall = Math.max(36, Math.min(104, Math.round(edge * 0.44)));
  const above = -14 - tall - 12;
  return {
    high: true,
    main: { x: 400, foot: -14, wide, high: tall }, small: { x: 400 + width * 0.2, foot: above, wide: Math.max(40, Math.min(100, Math.round(width * 0.5))), high: Math.max(44, Math.min(84, edge + above - 14)) },
    keys: [390, y], mouse: [400 + width * 0.4, y + 8], mug: [400 - width * 0.38, y - 64], duck: [400 - width * 0.3, 34], jar: [400 + width * 0.39, y - 62], bot: [400 + 8, y - 66], pad: [400 - width * 0.36, y + 48], cat: [400 - width * 0.28, -14 - tall - 5],
    nook: { x: 400, half: width / 2 + 6, top: -edge, foot: -14 - tall - 4 },
  };
}

/** How often what stands still is looked at anew, in seconds. */
const ANEW = 0.45;
const SIGNS = ["NOODLES", "24H", "HOTEL", "KARAOKE", "DONUTS", "ARCADE", "RAMEN", "OPEN"] as const;

export class Den {
  readonly look: Look;
  /** The room, with holes in it where one sees out. */
  private readonly near: Field;
  private readonly foot: Field;
  /** What is outside and stays there. */
  private readonly far: Field;
  /** Both as they look at this hour. */
  private readonly shade: Field;
  private readonly still: Field;
  private due = -9;
  /** Behind which there may be light at night. */
  private readonly lamps: [x: number, y: number, wide: number, high: number][] = [];
  private readonly signs: { x: number; y: number; text: string; ink: Paint; down: boolean }[] = [];
  private readonly mates: Guest[];
  private readonly level: number;

  constructor(
    private readonly width: number,
    private readonly height: number,
    readonly edge: number,
    readonly plan: Plan,
    /** What of the room one looks at the middle of. */
    private readonly home: number,
    private readonly margin: number,
    private readonly seed: number,
    readonly index: number,
  ) {
    this.look = LOOKS[index]!;
    const { foot, top } = plan.nook;
    const tall = foot - top;
    this.level = Math.round(edge + foot - tall * { flat: 0.12, loft: 0.46, garage: 0.3, van: 0.36, cellar: 0.72 }[this.look.view]);
    const wide = width + margin * 2;
    this.mates = Array.from({ length: 6 }, (_, one) => guestOf(seed * 7 + one * 13 + index));
    this.far = picture(wide, edge + 4, (field) => this.build(field));
    this.near = picture(wide, edge + 4, (field) => this.join(field));
    this.foot = picture(wide, Math.max(1, height - edge - 4), (field) => this.floor(field));
    this.shade = new Field(wide, edge + 4);
    this.still = new Field(wide, edge + 4);
  }

  /** Where something in the room is in its picture. */
  private px(x: number): number {
    return this.width / 2 + this.margin + x - this.home;
  }
  private get nook(): { x: number; half: number; top: number; foot: number } {
    const { x, half, top, foot } = this.plan.nook;
    return { x: this.px(x), half, top: this.edge + top, foot: this.edge + foot };
  }
  /** How much it rains there. */
  wet(t: number): number {
    const { view } = this.look;
    return view === "flat" || view === "cellar" || view === "loft" ? ease(noise(t / 46, this.seed + this.index), 0.48, 0.62) : 0;
  }

  // ── What is outside, as far as it keeps still ───────────────────────────

  private build(field: Field): void {
    const { level, seed, nook } = this;
    const { width, height } = field;
    const ridge = (base: number, high: number, long: number, colour: Paint, lit: Paint, which: number) => {
      for (let x = 0; x < width; x++) {
        const y = Math.floor(base - high * rough(x / long, which + seed));
        for (let row = y; row < height; row++) field.put(x, row, row < y + 2 ? lit : colour);
      }
    };
    switch (this.look.view) {
      case "flat": {
        // Towers behind towers, down to where one can't see any more.
        for (let layer = 0; layer < 3; layer++) {
          const [body, lit, pane] = [paints("#7c8cb8", "#90a0cc", "#a8b8e0"), paints("#5c6a9c", "#7484b8", "#8ca0d0"), paints("#3c4674", "#52609a", "#6c80b8")][layer]! as [Paint, Paint, Paint];
          const pitch = [30, 40, 58][layer]!;
          for (let house = -1; house < width / pitch + 1; house++) {
            const key = house + layer * 70 + seed;
            const wide = Math.round(pitch * (0.7 + hash(key, 2) * 0.22));
            const x = Math.round(house * pitch + hash(key, 3) * 6);
            const tall = [92, 70, 34][layer]! + hash(key, 4) * [44, 50, 38][layer]!;
            const y = Math.round(level - tall);
            field.rect(x, y, wide, height - y, body);
            field.rect(x, y, 2, height - y, lit);
            const top = Math.floor(hash(key, 5) * 5);
            if (top === 0) field.shape([[x, y], [x + wide - 1, y], [x + wide - 1, y - 14]], body);
            else if (top === 1) {
              field.rect(x + 4, y - 7, wide - 8, 7, body);
              field.rect(x + 8, y - 12, wide - 16, 5, body);
            } else if (top === 2) field.oval(x + wide / 2, y, wide / 2, 8, body);
            else if (top === 3) field.rect(x + wide / 2, y - 18, 1, 18, lit);
            const [gap, row] = [4 + (key & 1), 6 + (house & 1)];
            for (let wy = y + 5; wy < height; wy += row) for (let wx = x + 4; wx < x + wide - 3; wx += gap) {
              field.rect(wx, wy, 2, 3, pane);
              if (hash(wx, wy + layer) > 0.5) this.lamps.push([wx, wy, 2, 3]);
            }
            if (layer > 0 && hash(key, 6) > 0.4) {
              const text = SIGNS[Math.floor(hash(key, 7) * SIGNS.length)]!;
              const down = text.length * 8 > wide;
              this.signs.push({ x: down ? x + wide - 9 : x + 4, y: y + 9 + Math.floor(hash(key, 8) * 10), text, ink: [PINK, BLUE, GOLD, GREEN][Math.floor(hash(key, 9) * 4)]!, down });
            }
          }
        }
        return;
      }
      case "loft": {
        ridge(level + 8, 24, 60, paint("#8cacc4"), paint("#a4c0d4"), 2);
        for (let house = -1; house < width / 26 + 1; house++) {
          const key = house + seed * 3;
          const [x, tall] = [house * 26, 16 + hash(key, 2) * 26];
          const wall = paints("#a8705c", "#c4a484", "#8c8494", "#b89070")[Math.floor(hash(key, 3) * 4)]!;
          field.rect(x, level + 10 - tall, 25, height, wall);
          field.shape([[x - 1, level + 10 - tall], [x + 26, level + 10 - tall], [x + 13, level + 1 - tall]], mix(wall, DARK, 0.4));
          for (let row = 0; row < 7; row++) for (const at of [4, 11, 18]) {
            field.rect(x + at, level + 15 - tall + row * 9, 4, 5, mix(wall, DARK, 0.5));
            this.lamps.push([x + at, Math.round(level + 15 - tall + row * 9), 4, 5]);
          }
        }
        for (let tree = 0; tree < width / 34; tree++) for (const [dx, dy, r] of [[-7, 4, 9], [7, 3, 10], [0, -5, 11]] as const) field.disc(tree * 34 + hash(tree, 5) * 16 + dx, level + 30 + dy, r, tree % 2 ? paint("#5c9450") : paint("#74a858"));
        return;
      }
      case "garage": {
        const { x: mid } = nook;
        ridge(level - 4, 22, 46, paint("#8cc09c"), paint("#a8d4b0"), 1);
        // Three houses that would be the same, if nobody lived in them.
        for (const [index, at] of [-74, -6, 64, -150, 134].entries()) {
          const x = mid + at;
          const [wall, roof] = [paints("#f4e8d0", "#f0b8a8", "#b8d4e8", "#dce8b8", "#e8d0f0")[wrap(index + seed, 5)]!, paints("#a8584c", "#5c6c8c", "#7c5c4c")[index % 3]!];
          field.rect(x - 24, level - 24, 49, 28, wall);
          field.shape([[x - 29, level - 23], [x + 30, level - 23], [x + 17, level - 41], [x - 16, level - 41]], roof);
          field.run(x - 28, x + 29, level - 24, mix(roof, WHITE, 0.3));
          field.rect(x + 9, level - 47, 6, 12, mix(roof, DARK, 0.3));
          field.rect(x - 4, level - 13, 8, 17, mix(roof, DARK, 0.2));
          field.put(x + 2, level - 5, GOLD);
          for (const side of [-17, 10]) {
            field.rect(x + side - 1, level - 17, 11, 11, WHITE);
            field.rect(x + side, level - 16, 9, 9, paint("#54688c"));
            this.lamps.push([Math.round(x + side), level - 16, 9, 9]);
            field.rect(x + side + 4, level - 16, 1, 9, WHITE);
          }
        }
        for (let y = level + 3; y < height; y++) for (let x = 0; x < width; x++) {
          const down = y - level;
          field.put(x, y, down < 9 ? (dither(x, y) > 0.7 ? paint("#94d074") : paint("#7cc060")) : down < 12 ? paint("#d8d0c4") : down < 30 ? (down === 20 && wrap(x, 22) < 12 ? paint("#f4e8c0") : paint("#6c6c78")) : down < 33 ? paint("#d8d0c4") : dither(x, y) > 0.7 ? paint("#88c868") : paint("#74b858"));
        }
        // A way up to the door.
        field.shape([[mid - 34, level + 33], [mid + 40, level + 33], [mid + 62, height], [mid - 56, height]], paint("#c4bcb0"));
        for (const [at, s] of [[-42, 1], [38, 0.8], [104, 1]] as const) {
          field.rect(mid + at - 1, level - 8, 4, 14, paint("#7c5438"));
          for (const [ink, lift, grow] of [["#4c8c44", 0, 1], ["#64a854", 3, 0.9], ["#8cc870", 6, 0.55]] as const) field.oval(mid + at, level - 20 - lift, 14 * s * grow, 13 * s * grow, paint(ink));
        }
        field.rect(mid + 58, level + 1, 2, 9, WHITE);
        field.rect(mid + 54, level - 3, 10, 5, RED);
        return;
      }
      case "van": {
        const { x: mid } = nook;
        const [far, farLit, body, lit, dim] = paints("#d89c88", "#e8b49c", "#c8643c", "#e88c54", "#94402c") as [Paint, Paint, Paint, Paint, Paint];
        ridge(level + 2, 16, 40, far, farLit, 4);
        for (const [at, wide, tall] of [[-62, 34, 50], [6, 22, 38], [60, 44, 58], [-170, 50, 44], [170, 40, 50]] as const) {
          const x = mid + at;
          for (let row = 0; row < tall; row++) {
            const share = row / tall;
            const half = wide * (share < 0.4 ? 0.62 + share * 0.1 : share < 0.55 ? 0.8 : 0.8 + (share - 0.55) * 1.1) * 0.5 + (hash(row, at) - 0.5) * 2;
            const band = Math.floor(row / 6 + Math.sin(at) * 2) % 3;
            field.run(x - half, x + half, level - tall + row + 3, band === 1 ? mix(body, lit, 0.4) : body);
            field.run(x - half, x - half + 4, level - tall + row + 3, lit);
            field.run(x + half * 0.4, x + half, level - tall + row + 3, band === 1 ? mix(dim, body, 0.4) : dim);
          }
        }
        for (let y = level + 2; y < height; y++) for (let x = 0; x < width; x++) field.put(x, y, dither(x * 3, y + Math.floor(Math.sin(x / 17) * 2)) > 0.76 ? paint("#f4c084") : paint("#e8a868"));
        field.shape([[mid - 14, level + 3], [mid - 10, level + 3], [mid + 60, height], [mid - 40, height]], paint("#8c7468"));
        for (let dash = 0; dash < 6; dash++) field.rect(mid - 11 + dash * dash * 0.7, level + 7 + dash * dash * 1.8, 1 + dash * 0.4, 2 + dash, paint("#f4e0a0"));
        for (let one = 0; one < 9; one++) {
          const [x, y, s] = [mid - 120 + hash(one, 5 + seed) * 240, level + 8 + hash(one, 6) * 18, 0.6 + hash(one, 7) * 0.7];
          if (Math.abs(x - mid) < 24) continue;
          const [green, light] = [paint("#3c8454"), paint("#6cb870")];
          field.rect(x - 2 * s, y - 24 * s, 5 * s, 25 * s, green);
          field.rect(x - 2 * s, y - 24 * s, 1, 25 * s, light);
          for (const [side, at] of [[-1, 11], [1, 15]] as const) {
            field.rect(side < 0 ? x - 8 * s : x + 2 * s, y - at * s, 7 * s, 3 * s, green);
            field.rect(side < 0 ? x - 8 * s : x + 6 * s, y - (at + 7) * s, 3 * s, 9 * s, green);
          }
          if (one % 3 === 0) field.disc(x, y - 25 * s, 2, PINK);
        }
        return;
      }
      case "cellar": {
        // Only the pavement, and whoever goes by on it.
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) field.put(x, y, y < level ? 0 : y === level ? paint("#c4bcb0") : paint("#8c8880"));
        for (let house = 0; house < width / 40 + 1; house++) {
          field.rect(house * 40, level - 40, 36, 38, paints("#a87864", "#7c8ca4", "#c4a880")[house % 3]!);
          field.rect(house * 40 + 13, level - 18, 10, 16, paint("#4c4054"));
        }
        field.run(0, width, level - 2, paint("#6c6c78"));
        field.run(0, width, level - 1, paint("#6c6c78"));
      }
    }
  }

  // ── The room ────────────────────────────────────────────────────────────

  private join(field: Field): void {
    const { look: { view, wall: [body, lit, dim], wood }, edge, nook, plan } = this;
    const { width, height } = field;
    const { x: mid, half, top, foot } = nook;
    const hole = (x0: number, y0: number, x1: number, y1: number) => {
      for (let y = Math.max(0, Math.round(y0)); y < Math.min(height, y1); y++) for (let x = Math.max(0, Math.round(x0)); x <= Math.min(width - 1, x1); x++) field.cells[y * width + x] = 0;
    };
    const box = (x: number, y: number, wide: number, high: number, ink: Paint) => field.block(x, y, wide, high, ink, mix(ink, WHITE, 0.3), mix(ink, DARK, 0.35));
    switch (view) {
      case "flat": {
        field.fill(0);
        field.rect(0, 0, width, 6, dim);
        field.run(0, width, 6, lit);
        // The glass goes from wall to wall, with as little as can be between one's nose and the street.
        for (let at = this.px(400) - 118 * 5 - 72; at < width; at += 118) {
          field.rect(at - 1, 6, 4, height, body);
          field.rect(at - 1, 6, 1, height, lit);
        }
        field.rect(0, foot - 15, width, 3, lit);
        field.rect(0, foot - 12, width, height, body);
        field.rect(0, foot - 12, width, 2, dim);
        if (plan.high) return;
        // Something green, and something to look further with.
        const px = this.px(142);
        box(px - 11, edge - 26, 23, 30, paint("#e8e4f0"));
        for (let leaf = 0; leaf < 15; leaf++) {
          const way = -2.8 + leaf * 0.17;
          const long = 34 + hash(leaf, 2) * 32;
          for (let step = 0; step < long; step++) field.rect(px + Math.cos(way) * step * 0.7, edge - 26 + Math.sin(way) * step + (step / long) ** 2 * 18, 3 - (step / long) * 2, 2, leaf % 3 ? paint("#3c8c6c") : paint("#5cb488"));
        }
        const rx = this.px(500);
        field.rect(rx, edge - 40, 190, 4, wood[0]);
        field.rect(rx, edge - 36, 190, 40, wood[1]);
        for (let one = 0; one < 5; one++) field.rect(rx + one * 38, edge - 36, 2, 40, wood[2]);
        this.shelf(field, rx + 4, rx + 186, edge - 8, 5);
        for (const [at, ink] of [[22, "#f0c040"], [96, "#e0607a"], [150, "#5ab8a0"]] as const) {
          field.rect(rx + at, edge - 49, 9, 9, paint(ink));
          field.disc(rx + at + 4, edge - 52, 4, paint(ink));
        }
        return;
      }
      case "loft": {
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
          const row = Math.floor(y / 6);
          const at = x + (row % 2) * 7;
          field.cells[y * width + x] = y % 6 === 0 || at % 14 === 0 ? mix(dim, WHITE, 0.24) : hash(Math.floor(at / 14), row) > 0.74 ? (hash(Math.floor(at / 14), row + 3) > 0.5 ? lit : mix(body, dim, 0.5)) : body;
        }
        const sill = top + (foot - top) * (plan.high ? 0.6 : 0.56);
        for (let one = -4; one < 5; one++) {
          const [x0, x1] = [this.px(210) + one * 176 - 64, this.px(210) + one * 176 + 66];
          field.rect(x0 - 5, 0, x1 - x0 + 11, sill + 5, wood[2]);
          hole(x0, 0, x1, sill);
          for (let bar = 0; bar <= 4; bar++) field.rect(x0 + ((x1 - x0) * bar) / 4 - 1, 0, 3, sill, wood[1]);
          for (const row of [0.34, 0.68]) field.rect(x0, sill * row, x1 - x0, 3, wood[1]);
          field.rect(x0 - 9, sill, x1 - x0 + 19, 5, wood[0]);
        }
        for (const at of [122, 298, 474, 650]) {
          field.rect(this.px(at) - 3, 0, 7, height, IRON);
          field.rect(this.px(at) - 3, 0, 2, height, STEEL);
        }
        return;
      }
      case "garage": {
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) field.cells[y * width + x] = x % 13 === 0 ? dim : x % 13 === 1 ? lit : body;
        const [x0, x1, y0] = [mid - half + 6, mid + half - (plan.high ? 6 : 0), top + 19];
        field.rect(x0 - 7, y0 - 19, x1 - x0 + 15, height, wood[1]);
        field.rect(x0 - 7, y0 - 19, 2, height, wood[0]);
        hole(x0, y0, x1, foot + 2);
        // The door is up, and rolled in.
        for (let row = 0; row < 3; row++) {
          field.rect(x0, y0 - 17 + row * 6, x1 - x0 + 1, 6, WHITE);
          field.rect(x0, y0 - 13 + row * 6, x1 - x0 + 1, 2, paint("#c8c4cc"));
        }
        field.rect((x0 + x1) / 2 - 8, y0 - 2, 17, 3, IRON);
        if (plan.high) return;
        const [bx, by] = [this.px(498), edge];
        field.rect(bx, by - 150, 200, 104, paint("#e4c48c"));
        for (let y = by - 146; y < by - 48; y += 6) for (let x = bx + 4; x < bx + 198; x += 6) field.put(x, y, paint("#a8844c"));
        // A saw, a hammer, spanners by size: whoever hung them up means to find them again.
        const wx = bx + 130;
        for (let one = 0; one < 5; one++) {
          field.rect(wx + one * 12, by - 132, 3, 18 + one * 4, STEEL);
          field.ring(wx + one * 12 + 1, by - 133, 3, STEEL, 2);
        }
        field.rect(wx, by - 86, 34, 9, SHINE);
        field.rect(wx + 32, by - 90, 14, 16, paint("#c8643c"));
        // On the bench below: tins, a vice, and a radio.
        field.rect(bx - 2, by - 14, 204, 4, wood[0]);
        field.rect(bx - 2, by - 10, 204, 14, wood[1]);
        for (const [at, ink] of [[84, "#e0504c"], [97, "#4a90d8"], [110, "#f4b840"]] as const) {
          box(bx + at, by - 27, 12, 13, SHINE);
          field.rect(bx + at + 1, by - 23, 10, 6, paint(ink));
        }
        field.rect(bx + 6, by - 24, 20, 10, paint("#3c6ab0"));
        field.rect(bx + 2, by - 30, 6, 12, paint("#3c6ab0"));
        field.rect(bx + 20, by - 30, 6, 12, paint("#3c6ab0"));
        field.line(bx + 26, by - 20, bx + 38, by - 20, SHINE, 2);
        return;
      }
      case "van": {
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) field.cells[y * width + x] = y % 15 === 0 ? dim : y % 15 === 1 ? lit : dither(Math.floor(x / 9), y) > 0.93 ? mix(body, dim, 0.5) : body;
        const [x0, x1, y0, y1] = [mid - half + 12, mid + half - 8, top + 20, foot - (plan.high ? 10 : 34)];
        for (const [grow, ink] of [[6, wood[1]], [4, wood[0]]] as const) this.round(field, x0 - grow, y0 - grow, x1 + grow, y1 + grow, 14, ink);
        this.round(field, x0, y0, x1, y1, 11, 0);
        for (const [side, at] of [[-1, x0], [1, x1]] as const) for (let row = 0; row < y1 - y0 + 12; row++) for (let column = 0; column < 15 + Math.sin(row / 9) * 2; column++) {
          const x = at - side * (column - 8);
          field.put(x, y0 - 6 + row, (Math.floor(row / 7) + Math.floor(column / 5)) % 3 === 0 ? paint("#f4e4c8") : Math.sin(column * 1.1) > 0.4 ? paint("#3ca49c") : paint("#2c8480"));
        }
        field.rect(x0 - 14, y0 - 9, x1 - x0 + 29, 3, wood[2]);
        if (plan.high) return;
        field.rect(0, foot - 14, width, 4, wood[0]);
        field.rect(0, foot - 10, width, 16, wood[1]);
        // The kitchen: one ring, one pot, and all the spices.
        const kx = this.px(504);
        field.rect(kx, edge - 48, 190, 4, wood[0]);
        field.rect(kx, edge - 44, 190, 48, paint("#5aa89c"));
        for (let row = 0; row < 6; row++) for (let one = 0; one < 20; one++) if ((row + one) % 2) field.rect(kx + one * 10, edge - 44 + row * 8, 10, 8, paint("#e8f0e4"));
        box(kx + 74, edge - 26, 30, 14, paint("#e0584c"));
        field.rect(kx + 70, edge - 28, 38, 3, SHINE);
        field.disc(kx + 89, edge - 30, 2, DARK);
        for (let one = 0; one < 5; one++) {
          box(kx + 6 + one * 11, edge - 25, 8, 13, paints("#d8823c", "#6c9c4c", "#b8402c", "#e8c048", "#7c5c44")[one]!);
          field.rect(kx + 7 + one * 11, edge - 28, 6, 3, IRON);
        }
        field.rect(kx, edge - 12, 190, 16, wood[1]);
        field.rect(kx, edge - 12, 190, 2, wood[0]);
        return;
      }
      case "cellar": {
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
          const row = Math.floor(y / 11);
          const at = x + (row % 2) * 12;
          field.cells[y * width + x] = y % 11 === 0 || at % 24 === 0 ? dim : y % 11 === 1 ? lit : dither(x, y) > 0.94 ? dim : body;
        }
        for (const [row, thick, ink] of [[4, 6, "#8c5a44"], [13, 4, "#5c7c8c"]] as const) {
          field.rect(0, row, width, thick, paint(ink));
          field.run(0, width, row + 1, mix(paint(ink), WHITE, 0.35));
          for (let x = 20; x < width; x += 74) field.rect(x, row - 1, 5, thick + 2, mix(paint(ink), DARK, 0.3));
        }
        const wx = plan.high ? mid - half * 0.44 : mid + 34;
        const wide = plan.high ? half * 0.4 : 44;
        field.rect(wx - wide - 5, top + 22, wide * 2 + 11, 33, dim);
        field.rect(wx - wide - 5, top + 22, wide * 2 + 11, 1, lit);
        hole(wx - wide, top + 26, wx + wide, top + 51);
        for (let bar = 1; bar < 5; bar++) field.rect(wx - wide + (bar * wide * 2) / 5, top + 26, 2, 26, IRON);
        const racks = plan.high ? [this.px(400) - half + 6, this.px(400) + half * 0.62] : [mid - half + 4, this.px(494), this.px(662), this.px(66), this.px(728)];
        for (const x of racks) {
          field.block(x, top + 26 + (plan.high ? 32 : 0), 56, height, paint("#262a36"), paint("#454c5e"), paint("#14161e"));
          for (let y = top + 31 + (plan.high ? 32 : 0); y < height; y += 9) {
            field.rect(x + 4, y, 48, 7, paint("#343a4a"));
            field.rect(x + 4, y, 48, 1, paint("#4c5468"));
          }
        }
        if (!plan.high) for (let one = 0; one < 5; one++) for (let x = 0; x < 34; x++) field.rect(this.px(178) + x, edge - 22 + one * 3 - Math.sin((x / 34) * Math.PI) * -9, 1, 2, paints("#e0504c", "#4a90d8", "#f4b840", "#5ac07c", "#a878e0")[one]!);
      }
    }
  }
  private round(field: Field, x0: number, y0: number, x1: number, y1: number, r: number, ink: Paint): void {
    for (let y = Math.round(y0); y <= y1; y++) for (let x = Math.round(x0); x <= x1; x++) {
      const [dx, dy] = [Math.max(x0 + r - x, x - x1 + r, 0), Math.max(y0 + r - y, y - y1 + r, 0)];
      if (dx * dx + dy * dy <= r * r && x >= 0 && y >= 0 && x < field.width && y < field.height) field.cells[y * field.width + x] = ink;
    }
  }
  private shelf(field: Field, from: number, to: number, y: number, seed: number): void {
    for (let x = from, one = 0; x < to - 8; one++) {
      const [wide, tall] = [3 + Math.floor(hash(one, seed) * 5), 15 + hash(one, seed + 1) * 9];
      const ink = paints("#e0705c", "#5a9cc8", "#e8c45c", "#7cb87c", "#c48cd0", "#e8e4dc")[Math.floor(hash(one, seed + 2) * 6)]!;
      if (hash(one, seed + 3) > 0.14) {
        field.rect(x, y - tall, wide, tall, ink);
        field.rect(x, y - tall, 1, tall, mix(ink, WHITE, 0.3));
      }
      x += wide + 1;
    }
  }

  /** What there is where the desk was, for when it isn't there. */
  private floor(field: Field): void {
    const { look: { view, wall: [body, lit, dim], desk, wood } } = this;
    const { width, height } = field;
    const skirt = Math.min(22, Math.round(height * 0.22));
    const mid = this.px(400);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (y < skirt) {
        field.cells[y * width + x] = y > skirt - 7 ? (y === skirt - 6 ? lit : dim) : view === "loft" ? mix(body, dim, 0.4) : view === "van" ? wood[1] : body;
        continue;
      }
      const near = (y - skirt) / Math.max(1, height - skirt);
      const across = (x - mid) / (0.6 + near * 0.62);
      const board = Math.floor(across / 24);
      const at = across - board * 24;
      if (view === "cellar" || view === "garage") field.cells[y * width + x] = dither(x, y) > 0.95 ? desk[3] : at < 1 && board % 4 === 0 ? desk[3] : mix(desk[1], paint("#8c8c94"), 0.6);
      else field.cells[y * width + x] = at < 1 ? desk[3] : hash(board, 4) > 0.5 ? desk[1] : hash(Math.floor(at / 3) + board * 9, Math.floor(y / 9)) > 0.86 ? desk[2] : mix(desk[1], desk[2], 0.5);
    }
    // Something soft to stand on, with a game on it.
    const [ry, high] = [skirt + (height - skirt) * 0.52, (height - skirt) * 0.34];
    const [one, two] = this.look.strip;
    for (const [grow, ink] of [[1, mix(two, DARK, 0.45)], [0.94, mix(one, DARK, 0.2)], [0.8, mix(two, DARK, 0.45)]] as const) field.oval(mid + 14, ry, 158 * grow, high * grow, ink);
    const rows = [".....#.....", ".....#.....", ".#########.", "##..###..##", "##..###..##", "###########", "##.#.#.#.##", ".#########."];
    rows.forEach((row, dy) => [...row].forEach((dot, dx) => {
      if (dot === "#") field.rect(mid + 14 + (dx - 5.5) * 9, ry + (dy - 4) * high * 0.17, 9, Math.ceil(high * 0.17), mix(one, WHITE, 0.4));
    }));
  }

  // ── The picture ─────────────────────────────────────────────────────────

  /** `side`: how far to the right one looks. `glad`: something has just gone right. `lamp`: how far the light is on. */
  paint(field: Field, t: number, day: number, side: number, { glad = 0, lamp = 1, bare = false }: { glad?: number; lamp?: number; bare?: boolean }): void {
    const { margin, edge } = this;
    const hour = hourAt(day);
    const left = Math.round(margin + side);
    if (t - this.due > ANEW || t < this.due) this.anew(t, day, lamp);
    // It is further off, and so goes along less.
    const far = Math.round(margin + side * 0.4);
    const rows = Math.min(edge + 4, field.height);
    const { still, shade } = this;
    for (let y = 0; y < rows; y++) field.cells.set(still.cells.subarray(y * still.width + far, y * still.width + far + field.width), y * field.width);
    this.beyond(field, t, day, -far, hour.night, glad);
    field.stamp(shade, -left, 0);
    if (bare) field.stamp(this.foot, -left, edge + 4, { wash: NIGHT, share: this.dark(hour.night, lamp) });
    this.within(field, t, day, -left, hour.night, glad);
  }
  private dark(night: number, lamp: number): number {
    return this.look.view === "cellar" ? 0.34 : night * (0.62 - lamp * 0.18);
  }

  private anew(t: number, day: number, lamp: number): void {
    this.due = t;
    const { still, shade, near, far, look: { view }, edge, level, seed, lamps } = this;
    const hour = hourAt(day);
    const { night } = hour;
    const { width } = still;
    still.sky(stopsOf(hour), 0, Math.max(20, level + 6), 24);
    for (let y = Math.max(20, level + 6); y < still.height; y++) still.run(0, width, y, hour.sky[2]);
    if (view !== "cellar") {
      stars(still, t, night * (view === "van" ? 1 : 0.5), { bottom: level, seed, every: view === "van" ? 130 : 420 });
      // Where one looks most.
      const sky = this.plan.high ? still : picture(this.plan.nook.half * 2 + 20, still.height, (field) => {
        const from = Math.round(this.nook.x - field.width / 2);
        for (let y = 0; y < field.height; y++) for (let x = 0; x < field.width; x++) field.cells[y * field.width + x] = still.at(from + x, y);
      });
      sunAndMoon(sky, day, view === "flat" ? Math.min(level, 96) : level);
      if (sky !== still) still.stamp(sky, Math.round(this.nook.x - sky.width / 2), 0);
      const [light, body, dim] = [mix(WHITE, hour.air, 0.1 + night * 0.7), mix(WHITE, hour.air, 0.45 + night * 0.4), mix(hour.air, hour.wash, 0.3)];
      for (let one = 0; one < width / 90; one++) cloud(still, wrap(hash(one, seed + 3) * (width + 120) + t * (1.4 + (one % 3) * 0.5), width + 120) - 60, 14 + hash(one, seed + 4) * (level - 20) * 0.45, 16 + hash(one, seed + 5) * 22, one + seed, light, body, dim);
    }
    still.stamp(far, 0, 0, { wash: hour.wash, share: hour.share * 1.05 });
    if (night > 0.1) lamps.forEach(([x, y, wide, high], one) => {
      // Somebody comes home, somebody goes to bed.
      if (hash(one, Math.floor(t / 40 + hash(one, 5) * 9)) < 0.5 * night) still.rect(x, y, wide, high, hash(one, 6) > 0.8 ? paint("#a8d8ff") : hash(one, 7) > 0.86 ? PINK : LAMP);
    });
    shade.fill(0);
    shade.stamp(near, 0, 0, { wash: NIGHT, share: this.dark(night, lamp) });
    const glows: ReadonlyArray<readonly [number, number, number, Paint]> = view === "van" ? [[330, -150, 120, LAMP], [180, -150, 90, LAMP]] : view === "garage" ? [[470, -154, 150, LAMP]] : view === "loft" ? [[210, -96, 90, LAMP], [540, -96, 90, LAMP]] : [];
    for (const [x, y, r, ink] of glows) shade.glow(this.px(x), edge + y, r, ink, (0.1 + night * 0.34) * lamp);
  }

  // ── What moves out there ────────────────────────────────────────────────

  private beyond(field: Field, t: number, day: number, dx: number, night: number, glad: number): void {
    const { level, look: { view }, seed, edge } = this;
    const { width } = field;
    const mid = this.nook.x + dx;
    const hour = hourAt(day);
    const tone = (hex: string) => mix(paint(hex), hour.wash, hour.share);
    switch (view) {
      case "flat": {
        for (const { x, y, text, ink, down } of this.signs) {
          const [sx, sy] = [x + dx, y];
          if (sx < -40 || sx > width + 10) continue;
          const bad = hash(Math.floor(t * 9), x) > 0.93;
          const lit = bad ? 0.2 : 0.45 + night * 0.55;
          const [wide, high] = down ? [7, text.length * 6 + 3] : [text.length * 4 + 3, 9];
          field.rect(sx - 2, sy - 2, wide, high, mix(NIGHT, ink, 0.12));
          letters(field, text, sx, sy, mix(NIGHT, ink, lit), 1, down);
          if (night > 0.3 && !bad) field.glow(sx + wide / 2, sy + high / 2, 15, ink, 0.34 * night);
        }
        // A train that runs between the houses, on one rail.
        const rail = level - 40;
        field.run(0, width, rail, tone("#38405c"));
        field.run(0, width, rail + 1, tone("#38405c"));
        for (let at = wrap(dx, 90); at < width; at += 90) field.rect(at, rail, 3, edge - rail, tone("#38405c"));
        const goes = wrap(t, 21);
        const way = Math.floor(t / 21) % 2 ? 1 : -1;
        const head = way > 0 ? goes * 62 - 160 : width + 160 - goes * 62;
        for (let car = 0; car < 4; car++) {
          const x = head - way * car * 34;
          field.rect(x - 16, rail - 9, 32, 9, tone("#e8ecf4"));
          field.rect(x - 16, rail - 3, 32, 2, tone("#f0506a"));
          for (let pane = 0; pane < 5; pane++) field.rect(x - 14 + pane * 6, rail - 7, 4, 3, night > 0.3 ? LAMP : tone("#4a6a94"));
        }
        // Things to eat, and things nobody can say what they are, on their way through the air.
        for (let one = 0; one < 5; one++) {
          const to = one % 2 ? 1 : -1;
          const x = wrap(hash(one, seed) * 700 + t * (13 + one * 5) * to, width + 80) - 40;
          const y = 26 + hash(one, seed + 2) * (rail - 60) + Math.sin(t * 1.3 + one) * 3;
          field.rect(x - 4, y, 9, 3, tone("#dfe4f0"));
          for (const arm of [-6, 5]) field.rect(x + arm - 2 * Math.abs(Math.sin(t * 30 + one)), y - 2, 2 + 4 * Math.abs(Math.sin(t * 30 + one)), 1, tone("#aab4c8"));
          field.rect(x - 2, y + 4, 5, 5, one % 3 ? tone("#c89858") : tone("#e06858"));
          field.put(x, y + 1, Math.floor(t * 3 + one) % 2 ? RED : GREEN);
        }
        const trip = wrap(t / 95 + hash(seed, 4), 1);
        const [bx, by] = [lerp(-90, width + 90, trip), 40 + Math.sin(t * 0.4) * 4];
        field.oval(bx, by, 42, 13, tone("#e8e4f4"));
        field.oval(bx - 4, by - 4, 32, 7, tone("#ffffff"));
        field.shape([[bx - 36, by], [bx - 50, by - 12], [bx - 46, by], [bx - 50, by + 12]], tone("#f0708c"));
        field.rect(bx - 9, by + 12, 19, 5, tone("#5a6484"));
        field.rect(bx - 25, by - 4, 53, 10, NIGHT);
        const says = "HELLO WORLD   MITT WAS HERE   ";
        const run = Math.floor(t * 9);
        for (let column = 0; column < 51; column++) {
          const at = wrap(column + run, says.length * 4);
          strip(field, says[Math.floor(at / 4)]!, at % 4, bx - 24 + column, by - 2, GOLD);
        }
        if (glad > 0) for (let burst = 0; burst < 3; burst++) sparkler(field, mid - 40 + burst * 46, 44 + (burst % 2) * 22, wrap(t * 0.8 + burst / 3, 1), burst);
        this.rain(field, t, 0, width, edge);
        return;
      }
      case "loft": {
        for (let one = 0; one < 4; one++) {
          const way = t * (0.25 + one * 0.06) + one * 1.9;
          const [x, y] = [mid + Math.sin(way) * 130 + one * 30, 24 + one * 9 + Math.sin(way * 2.1) * 7];
          for (const wing of [-1, 1]) field.line(x, y, x + wing * 4, y - 2 - Math.sin(t * 8 + one) * 2, tone("#4c5468"));
        }
        // A crane, that builds a house which never gets any higher.
        const [cx, cy] = [mid + 150, level - 44];
        for (const from of [cx, cx - 250]) {
          field.rect(from, cy, 3, 90, tone("#e8b040"));
          const arm = Math.sin(t * 0.18 + from) * 60;
          field.line(from + 1, cy, from + arm, cy - 2, tone("#e8b040"), 2);
          field.line(from + 1, cy - 9, from + arm, cy - 2, tone("#c89434"));
          field.rect(from + arm * 0.8, cy, 1, 18 + Math.sin(t * 0.4) * 8, tone("#4c5468"));
          field.rect(from + arm * 0.8 - 3, cy + 18 + Math.sin(t * 0.4) * 8, 7, 4, tone("#c8643c"));
        }
        const by = 30 + Math.sin(t * 0.3) * 5;
        const bx = wrap(t * 4 + seed * 30, width + 100) - 50;
        field.oval(bx, by, 12, 13, tone("#f0708c"));
        for (const [at, wide] of [[-6, 3], [2, 4]] as const) field.oval(bx + at, by, wide, 12, tone("#fff0d8"));
        field.rect(bx - 3, by + 17, 7, 5, tone("#a87848"));
        this.rain(field, t, 0, width, edge);
        return;
      }
      case "garage": {
        const road = level + 25;
        if (night > 0.2) for (const at of [-58, 74]) {
          field.rect(mid + at, level - 30, 2, 42, tone("#5a6074"));
          field.disc(mid + at + 1, level - 32, 3, LAMP);
          field.glow(mid + at + 1, level - 30, 34, LAMP, 0.6 * night);
        } else for (const at of [-58, 74]) {
          field.rect(mid + at, level - 30, 2, 42, tone("#5a6074"));
          field.disc(mid + at + 1, level - 32, 3, tone("#e8e4dc"));
        }
        // It waters the grass, and whoever goes by.
        if (night < 0.4) {
          const sweep = Math.sin(t * 2.2);
          for (let drop = 0; drop < 26; drop++) {
            const age = wrap(t * 1.6 + drop / 26, 1);
            field.put(mid - 22 + sweep * age * 34 + (hash(drop, 1) - 0.5) * 5, level + 6 - Math.sin(age * Math.PI) * 18, paint("#dcf4ff"));
          }
        }
        const turn = Math.floor(t / 13);
        const age = wrap(t, 13);
        const way = hash(turn, seed) > 0.5 ? 1 : -1;
        const x = mid + way * (age * 44 - 190);
        this.passer(field, Math.floor(hash(turn, seed + 1) * 6), x, road, way, t, tone, night);
        return;
      }
      case "van": {
        const roll = wrap(t * 26, 460);
        const [rx, ry] = [mid - 160 + roll, level + 22 - Math.abs(Math.sin(t * 3.4)) * 9];
        for (let twig = 0; twig < 9; twig++) {
          const at = t * 5 + twig * 0.7;
          field.line(rx + Math.cos(at) * 6, ry - 5 + Math.sin(at) * 6, rx - Math.cos(at + 1.1) * 6, ry - 5 - Math.sin(at + 1.1) * 6, tone(twig % 2 ? "#a87c48" : "#c89c60"));
        }
        if (night > 0.35) {
          // A fire, and a coyote that has something to tell the moon.
          const [fx, fy] = [mid + 44, level + 30];
          for (const [ink, wide, high] of [["#e0502c", 7, 15], ["#ffa83c", 5, 11], ["#fff0a0", 2.4, 6]] as const) for (let column = -wide; column <= wide; column++) for (let row = 0; row < high * (1 - (column / wide) ** 2) * (0.6 + noise(t * 7 + column, wide) * 0.7); row++) field.put(fx + column, fy - row, paint(ink));
          for (const lean of [-1, 1]) field.line(fx - lean * 8, fy + 2, fx + lean * 8, fy - 1, tone("#6c4430"), 2);
          field.glow(fx, fy - 5, 46, paint("#ff9a3c"), 0.55 * night);
          const [cx, cy] = [mid - 60, level - 47];
          const howls = wrap(t, 11) < 3.4;
          const hide = paint("#2c1c30");
          field.shape([[cx - 5, cy], [cx + 4, cy], [cx + 3, cy - 11], [cx - 1, cy - 11]], hide);
          field.line(cx + 1, cy - 11, cx + (howls ? 5 : 7), cy - (howls ? 20 : 13), hide, 3);
          field.shape([[cx, cy - 11], [cx + 4, cy - 12], [cx - 1, cy - 17]], hide);
          field.line(cx - 5, cy - 1, cx - 10, cy - 3 + Math.sin(t * 2) * 2, hide, 2);
          if (howls) for (let ring = 0; ring < 3; ring++) field.ring(cx + 9, cy - 24, 3 + ring * 4 + wrap(t * 8, 4), mix(NIGHT, WHITE, 0.4 - ring * 0.1));
          // And somebody up there, who is only looking for a parking place.
          const visit = wrap(t + 20, 58);
          if (visit < 17) {
            const come = ease(visit, 0, 4) - ease(visit, 13, 16);
            const [ux, uy] = [mid + 20 + Math.sin(visit) * 8 + (1 - come) * 170, 30 + (1 - come) * -30 + Math.sin(visit * 2) * 3];
            if (visit > 5 && visit < 12) for (let row = 0; row < level + 14 - uy; row++) field.run(ux - 4 - row * 0.16, ux + 4 + row * 0.16, uy + 6 + row, mix(field.at(Math.round(clamp(ux, 0, width - 1)), Math.round(uy + 6 + row)) || NIGHT, paint("#a0ffd0"), 0.4));
            if (visit > 6 && visit < 12) {
              const lift = ease(visit, 6.4, 11.6);
              const y = lerp(level + 13, uy + 12, lift);
              field.oval(ux, y - 4, 6, 3, WHITE);
              for (const spot of [-3, 1]) field.rect(ux + spot, y - 5, 3, 2, DARK);
              field.disc(ux + 7, y - 5, 2, PINK);
              for (const leg of [-4, -2, 2, 4]) field.rect(ux + leg, y - 1 + Math.sin(t * 9 + leg) * 1, 1, 3, WHITE);
            }
            field.oval(ux, uy, 9, 7, paint("#a8e8ff"));
            field.oval(ux, uy + 3, 18, 4, STEEL);
            for (let light = 0; light < 6; light++) field.rect(ux - 14 + light * 5.4, uy + 3, 2, 2, (Math.floor(t * 6) + light) % 3 ? GOLD : PINK);
          }
        } else {
          for (let one = 0; one < 3; one++) {
            const at = t * 0.4 + one * 2;
            const [x, y] = [mid + Math.cos(at) * 40 + 20, 40 + Math.sin(at) * 9 + one * 5];
            for (const wing of [-1, 1]) field.line(x, y, x + wing * 7, y - 3 + Math.sin(at * 3), tone("#4c3440"));
          }
          // Something very fast, and somebody who hasn't given up.
          const run = wrap(t, 27);
          if (run < 7) {
            const x = mid - 170 + run * 62;
            const y = level + 24;
            for (let puff = 0; puff < 6; puff++) field.disc(x - 12 - puff * 9, y - 2 - wrap(t * 5 + puff, 2), 4 - puff * 0.5, tone("#f8dcb0"));
            field.oval(x, y - 8, 7, 4, tone("#5a78b8"));
            field.line(x + 5, y - 9, x + 11, y - 17, tone("#5a78b8"), 2);
            field.disc(x + 12, y - 18, 2.4, tone("#5a78b8"));
            field.rect(x + 14, y - 18, 5, 1, tone("#f0a840"));
            for (let leg = 0; leg < 3; leg++) field.line(x, y - 5, x + Math.cos(t * 30 + leg * 2) * 7, y - 2 + Math.sin(t * 30 + leg * 2) * 3, tone("#f0a840"));
            const wx = x - 74;
            field.oval(wx, y - 9, 9, 4, tone("#a07850"));
            field.line(wx + 6, y - 10, wx + 13, y - 16, tone("#a07850"), 4);
            for (const ear of [10, 13]) field.line(wx + ear, y - 17, wx + ear - 2, y - 22, tone("#a07850"), 2);
            for (let leg = 0; leg < 4; leg++) field.line(wx - 5 + leg * 4, y - 6, wx - 5 + leg * 4 + Math.cos(t * 18 + leg * 2) * 6, y, tone("#8c6440"), 2);
          }
        }
        return;
      }
      case "cellar": {
        // One gets to know them by their shoes.
        for (let one = 0; one < 5; one++) {
          const slot = 7 + one * 1.7;
          const turn = Math.floor(t / slot + one * 0.3);
          const at = wrap(t / slot + one * 0.3, 1);
          const key = turn * 7 + one;
          const way = hash(key, 1) > 0.5 ? 1 : -1;
          const reach = 150;
          const x = this.windowAt(dx) + way * (at * 2 - 1) * reach;
          const kind = Math.floor(hash(key, 2) * 6);
          const gait = t * (7 + hash(key, 3) * 4);
          const [shoe, leg] = [paints("#c83c4c", "#2c2c38", "#e8c048", "#4a90d8", "#f4f0e8", "#7a4a2c")[kind]!, paints("#4c6490", "#3a3844", "#8c5a7c", "#f0c8a0", "#5c7c5c", "#2c2c38")[Math.floor(hash(key, 4) * 6)]!];
          if (kind === 3) {
            // Four of them at once, and a nose.
            const hide = tone("#c89c64");
            for (let foot = 0; foot < 4; foot++) field.line(x - 7 + foot * 5, level - 12, x - 7 + foot * 5 + Math.sin(gait * 1.4 + foot * 2) * 4, level, hide, 2);
            field.oval(x, level - 14, 12, 5, hide);
            field.oval(x + way * 13, level - 9, 5, 4, hide);
            field.rect(x + way * 18 - 1, level - 9, 2, 2, DARK);
            continue;
          }
          for (const side of [0, Math.PI]) {
            const step = Math.sin(gait + side) * 7;
            const up = Math.max(0, Math.cos(gait + side)) * 4;
            field.line(x, level - 30, x + step, level - 3 - up, tone(`#${(leg & 255).toString(16).padStart(2, "0")}${((leg >>> 8) & 255).toString(16).padStart(2, "0")}${((leg >>> 16) & 255).toString(16).padStart(2, "0")}`), 4);
            field.rect(x + step - (way > 0 ? 2 : 5), level - 3 - up, 8, 3, shoe);
            if (kind === 0) field.rect(x + step - way * 2, level - 1 - up, 1, 2, shoe);
          }
        }
        this.rain(field, t, 0, width, level + 1);
      }
    }
  }
  /** Where the middle of the small window is. */
  private windowAt(dx: number): number {
    const { x, half } = this.nook;
    return dx + (this.plan.high ? x - half * 0.44 : x + 34);
  }
  private rain(field: Field, t: number, from: number, to: number, foot: number): void {
    const much = this.wet(t);
    for (let drop = 0; drop < 130 * much; drop++) {
      const fast = 190 + hash(drop, 5) * 90;
      const y = wrap(hash(drop, 6) * foot + t * fast, foot);
      const x = wrap(hash(drop, 7) * (to - from) - y * 0.2, to - from) + from;
      for (let row = 0; row < 7; row++) field.tint(x - row * 0.2, y + row, paint("#cfe0ff"), 0.4);
    }
  }
  private passer(field: Field, kind: number, x: number, y: number, way: number, t: number, tone: (hex: string) => Paint, night: number): void {
    const wheels = (at: ReadonlyArray<number>, r: number) => {
      for (const dx of at) {
        field.disc(x + dx * way, y - r, r, tone("#2c2c38"));
        field.disc(x + dx * way, y - r, r * 0.4, tone("#c8ccd8"));
        field.line(x + dx * way, y - r, x + dx * way + Math.cos(t * 12) * r * 0.8, y - r + Math.sin(t * 12) * r * 0.8, tone("#8c90a0"));
      }
    };
    if (kind < 3) {
      const [paintwork, light] = [paints("#e0604c", "#4a90d8", "#f0c048")[kind]!, paints("#ff8c74", "#7cb8f4", "#ffe080")[kind]!].map((ink) => mix(ink, NIGHT, night * 0.4)) as [Paint, Paint];
      if (kind === 2) {
        // Ice cream. Everybody knows its tune.
        field.rect(x - 24, y - 27, 48, 22, tone("#fff4e8"));
        field.rect(x - 24, y - 12, 48, 6, tone("#ff9ac0"));
        field.rect(x + way * 10 - 6, y - 23, 12, 9, tone("#8cc8e8"));
        field.rect(x - way * 10 - 9, y - 23, 18, 9, tone("#5a4a5c"));
        for (let stripe = 0; stripe < 6; stripe++) field.rect(x - way * 10 - 10 + stripe * 4, y - 25, 2, 4, stripe % 2 ? tone("#ffffff") : tone("#f0506a"));
        field.shape([[x - 5, y - 35], [x + 5, y - 35], [x, y - 26]], tone("#d8a058"));
        for (const [dx, dy, ink] of [[-3, -37, "#ff9ac0"], [3, -37, "#fff0d0"], [0, -41, "#a8e8c0"]] as const) field.disc(x + dx, y + dy, 3.4, tone(ink));
      } else {
        field.rect(x - 22, y - 14, 45, 9, paintwork);
        field.shape([[x - 13, y - 14], [x + 13, y - 14], [x + 8, y - 23], [x - 8, y - 23]], paintwork);
        field.shape([[x - 10, y - 14], [x + 10, y - 14], [x + 6, y - 21], [x - 6, y - 21]], tone("#a8d4f0"));
        field.run(x - 22, x + 22, y - 14, light);
        if (kind === 0) for (const dx of [-6, 0, 6]) field.rect(x + dx - 2, y - 27, 9, 4, tone(dx ? "#b87840" : "#5aa868"));
      }
      wheels([-14, 14], 5);
      if (night > 0.3) for (let step = 0; step < 34; step++) for (let row = -step * 0.14; row <= step * 0.14; row++) field.tint(x + way * (23 + step), y - 8 + row, LAMP, 0.5 * (1 - step / 34));
      return;
    }
    if (kind === 3) {
      // Somebody on a bicycle, with something large on the back.
      wheels([-10, 10], 6);
      field.line(x - way * 10, y - 6, x, y - 14, tone("#e0604c"), 2);
      field.line(x + way * 10, y - 6, x + way * 7, y - 18, tone("#e0604c"), 2);
      field.line(x, y - 14, x + way * 8, y - 15, tone("#e0604c"), 2);
      field.line(x - way * 2, y - 16, x + way * 3, y - 27, tone("#4aa88c"), 5);
      field.disc(x + way * 5, y - 32, 4, tone("#f0c8a0"));
      field.rect(x + way * 5 - 5, y - 37, 10, 4, tone("#f4b840"));
      const pedal = t * 7;
      field.line(x - way * 2, y - 16, x + Math.cos(pedal) * 4, y - 7 + Math.sin(pedal) * 4, tone("#4c6490"), 3);
      field.rect(x - way * 17 - 7, y - 26, 14, 12, tone("#c89c60"));
      return;
    }
    if (kind === 4) {
      // A dog on a board. It is the best there is in this street.
      field.rect(x - 14, y - 6, 29, 2, tone("#f0708c"));
      wheels([-9, 9], 2);
      const hide = tone("#f0d8b0");
      for (const dx of [-7, -4, 5, 8]) field.rect(x + dx * way, y - 11, 2, 5, hide);
      field.oval(x, y - 14, 10, 5, hide);
      field.disc(x + way * 11, y - 19, 5, hide);
      field.rect(x + way * 8 - 1, y - 25 + Math.sin(t * 9), 3, 6, tone("#a87848"));
      field.rect(x + way * 15 - 1, y - 19, 3, 3, DARK);
      field.line(x - way * 9, y - 15, x - way * 15, y - 22 + Math.sin(t * 14) * 3, hide, 2);
      return;
    }
    // Ducks, one after the other. Whoever drives has to wait.
    for (let one = 0; one < 5; one++) {
      const [dx, s] = [x - way * (one * 13 - (one ? 0 : 6)), one ? 0.6 : 1.1];
      const up = Math.abs(Math.sin(t * 7 + one)) * 1.5;
      const ink = tone(one ? "#ffd84c" : "#ffffff");
      field.oval(dx, y - 6 * s - up, 8 * s, 5 * s, ink);
      field.disc(dx + way * 7 * s, y - 13 * s - up, 4 * s, ink);
      field.rect(dx + way * 12 * s - 1, y - 13 * s - up, 3, 2, tone("#f08a3c"));
      field.put(dx + way * 8 * s, y - 14 * s - up, DARK);
    }
  }

  // ── What moves in here ──────────────────────────────────────────────────

  private within(field: Field, t: number, day: number, dx: number, night: number, glad: number): void {
    const { look: { view, strip: [one, two] }, edge, nook, plan, mates, seed } = this;
    const mid = nook.x + dx;
    const at = (x: number) => Math.round(this.px(x) + dx);
    switch (view) {
      case "flat": {
        // It says so on the window, back to front for those outside.
        const [x, y] = plan.high ? [mid - nook.half + 10, 16] : [mid - 34, 26];
        const flickers = hash(Math.floor(t * 11), 3) > 0.97 ? 0.3 : 1;
        for (const [index, text] of ["HELLO", "WORLD"].entries()) {
          letters(field, text, x + index * 6, y + index * 14, mix(NIGHT, index ? BLUE : PINK, (0.6 + night * 0.4) * flickers), 2);
          if (night > 0.2) field.glow(x + 20 + index * 6, y + 5 + index * 14, 34, index ? BLUE : PINK, 0.3 * night * flickers);
        }
        return;
      }
      case "loft": {
        const floor = plan.high ? nook.foot - 2 : edge + 6;
        for (const [index, x] of (plan.high ? [330, 372] : [148, 206, 264, 520, 584, 648, 90, 30, 706]).entries()) {
          const guest = mates[index % mates.length]!;
          const busy = Math.floor(t / 7 + index * 1.7);
          const mood = hash(busy, index + seed);
          const doing = glad > 0 ? "wave" : mood > 0.84 ? "cup" : mood > 0.76 ? "phone" : mood > 0.7 ? "wave" : "type";
          const sx = at(x);
          // Whoever has something to celebrate goes round on their chair.
          person(field, guest, sx, floor - 4 - (glad > 0 ? Math.abs(Math.sin(t * 8 + index)) * 5 : 0), plan.high ? 5 : 6.4, { sits: true, doing, t: t + index, glad: glad > 0, blink: wrap(t + index, 4.3) < 0.14, look: [mood > 0.6 ? 1 : 0, 0], wash: NIGHT, share: night * 0.34 });
          const table = floor - (plan.high ? 14 : 19);
          field.rect(sx - 25, table, 50, 3, mix(paint("#e8d8b8"), NIGHT, night * 0.4));
          field.rect(sx - 25, table + 3, 50, 30, mix(paint("#a89070"), NIGHT, night * 0.4));
          field.rect(sx - 15, table - 15, 24, 14, IRON);
          field.rect(sx - 15, table - 15, 24, 1, STEEL);
          field.disc(sx - 3, table - 8, 2, SHINE);
          if (night > 0.3) field.glow(sx - 3, table - 20, 20, BLUE, 0.3 * night);
        }
        for (const x of plan.high ? [340] : [210, 540, 40]) {
          const swing = Math.sin(t * 0.7 + x) * 1.5;
          const y = plan.high ? 22 : 34;
          field.line(at(x), 0, at(x) + swing, y, DARK);
          field.shape([[at(x) + swing - 4, y], [at(x) + swing + 5, y], [at(x) + swing + 13, y + 9], [at(x) + swing - 12, y + 9]], paint("#3c8c7c"));
          field.rect(at(x) + swing - 6, y + 9, 13, 2, night > 0.1 ? WHITE : paint("#f4e8c0"));
          if (night > 0.1) field.glow(at(x) + swing, y + 12, 40, LAMP, 0.4 * night);
        }
        if (plan.high) return;
        // The dog of the house has somewhere to be, and has to go through here.
        const run = wrap(t, 24);
        if (run < 9) {
          const way = Math.floor(t / 24) % 2 ? 1 : -1;
          const x = way > 0 ? run * 78 - 60 : field.width + 60 - run * 78;
          const hop = Math.abs(Math.sin(t * 9)) * 5;
          const [hide, ear] = [paint("#e8b878"), paint("#a8703c")];
          const y = edge - 1 - hop;
          field.oval(x, y - 10, 12, 6, hide);
          field.disc(x + way * 13, y - 18, 6, hide);
          field.rect(x + way * 10 - 2, y - 24 + hop * 0.6, 4, 9, ear);
          field.rect(x + way * 18 - 1, y - 18, 3, 3, DARK);
          field.put(x + way * 14, y - 20, DARK);
          field.line(x - way * 11, y - 12, x - way * 17, y - 20 + Math.sin(t * 16) * 4, hide, 3);
          // It has a slipper. Nobody knows whose.
          field.rect(x + way * 19 - 4, y - 15, 9, 3, PINK);
        }
        return;
      }
      case "garage": {
        const x = plan.high ? at(330) : at(474);
        const swing = Math.sin(t * 0.9) * 2;
        field.line(x, 0, x + swing, 14, DARK);
        field.disc(x + swing, 17, 3.4, LAMP);
        field.glow(x + swing, 17, 26 + night * 20, LAMP, 0.3 + night * 0.34);
        if (night > 0.3) for (let fly = 0; fly < 12; fly++) {
          const way = t * (0.3 + hash(fly, 3) * 0.4) + fly * 2;
          if (Math.sin(t * 2 + fly * 1.3) < 0) continue;
          const [fx, fy] = [mid - 60 + hash(fly, 1) * 120 + Math.sin(way) * 12, nook.foot - 20 - hash(fly, 2) * 60 + Math.cos(way * 1.3) * 8];
          field.rect(fx, fy, 2, 2, paint("#e8ff8a"));
          field.glow(fx, fy, 6, paint("#d0ff70"), 0.5);
        }
        return;
      }
      case "van": {
        // A string of lights. No van is allowed out without one.
        for (let bulb = 0; bulb < 46; bulb++) {
          const x = wrap(dx, 17) + bulb * 17 - 20;
          const y = 9 + Math.abs(Math.sin((bulb * Math.PI) / 6)) * 8;
          field.rect(x - 8, y - 2, 17, 1, paint("#4c3828"));
          const on = (Math.floor(t * 1.4) + bulb) % 4 !== 0;
          field.rect(x - 1, y - 1, 3, 4, on ? [GOLD, PINK, BLUE, GREEN][bulb % 4]! : paint("#8c7868"));
          if (on && night > 0.2) field.glow(x, y + 1, 12, [GOLD, PINK, BLUE, GREEN][bulb % 4]!, 0.5 * night);
        }
        if (plan.high) return;
        // The kettle is always about to boil.
        const [kx, ky] = [at(593), edge - 31];
        const lid = wrap(t, 9) > 6 ? Math.abs(Math.sin(t * 24)) * 2 : 0;
        field.oval(kx, ky - 7, 10, 7, paint("#f4b840"));
        field.rect(kx - 9, ky - 3, 19, 4, paint("#c88c28"));
        field.oval(kx, ky - 14 - lid, 5, 2, paint("#ffd670"));
        field.ring(kx, ky - 16, 8, DARK);
        field.line(kx + 9, ky - 7, kx + 15, ky - 13, paint("#f4b840"), 3);
        for (let puff = 0; puff < 4; puff++) {
          const age = wrap(t * 0.7 + puff / 4, 1);
          for (let row = -3; row <= 3; row++) for (let column = -3; column <= 3; column++) if (row * row + column * column < 10) field.tint(kx + 17 + age * 9 + column, ky - 15 - age * 18 + row, WHITE, 0.3 * (1 - age));
        }
        return;
      }
      case "cellar": {
        const racks = plan.high ? [this.px(400) - nook.half + 6, this.px(400) + nook.half * 0.62] : [nook.x - nook.half + 4, this.px(494), this.px(662), this.px(66), this.px(728)];
        for (const [index, from] of racks.entries()) {
          const x = Math.round(from + dx);
          if (x > field.width || x < -60) continue;
          for (let y = nook.top + 33 + (plan.high ? 32 : 0), row = 0; y < edge; y += 9, row++) for (let light = 0; light < 11; light++) {
            const key = row * 13 + light + index * 90;
            const on = hash(key, Math.floor(t * (2 + hash(key, 2) * 9))) > (glad > 0 ? 0.2 : 0.5);
            field.rect(x + 7 + light * 4, y + 1, 2, 2, on ? (glad > 0 ? GREEN : [GREEN, GREEN, one, two, GOLD, RED][Math.floor(hash(key, 3) * 6)]!) : paint("#1c2030"));
          }
          field.glow(x + 28, (nook.top + edge) / 2, 60, one, 0.14);
        }
        if (plan.high) return;
        this.tank(field, at(240), edge - 12, t);
        // What it all is cooled with.
        const [fx, fy] = [at(604), edge - 24];
        field.block(fx - 26, fy - 24, 52, 50, paint("#5c6474"), paint("#8c98ac"), paint("#363c48"));
        field.disc(fx, fy, 20, DARK);
        for (let blade = 0; blade < 5; blade++) {
          const way = t * 7 + (blade * Math.PI * 2) / 5;
          field.shape([[fx, fy], [fx + Math.cos(way) * 18, fy + Math.sin(way) * 18], [fx + Math.cos(way + 0.6) * 17, fy + Math.sin(way + 0.6) * 17]], STEEL);
        }
        for (const r of [8, 14, 20]) field.ring(fx, fy, r, IRON);
        field.disc(fx, fy, 3, SHINE);
        for (let ribbon = 0; ribbon < 3; ribbon++) for (let step = 0; step < 16; step++) field.put(fx - 12 + ribbon * 12 - step, fy - 20 + ribbon * 8 + Math.sin(step / 2 - t * 14) * 2, [RED, GOLD, BLUE][ribbon]!);
      }
    }
  }
  /** Water cools, too; and as it is there anyhow, somebody lives in it. */
  private tank(field: Field, x: number, y: number, t: number): void {
    const [wide, high] = [84, 52];
    const [left, top] = [Math.round(x - wide / 2), Math.round(y - high)];
    field.rect(left - 2, top - 3, wide + 4, 5, DARK);
    field.rect(left - 2, y, wide + 4, 16, paint("#2c303c"));
    for (let row = 0; row < high; row++) for (let column = 0; column < wide; column++) field.put(left + column, top + row, row < 3 ? paint("#c8fff4") : mix(paint("#5ae0e0"), paint("#1c5c9c"), (row / high) * 0.9 + (dither(column, row) - 0.5) * 0.14));
    for (let column = 0; column < wide; column++) field.rect(left + column, y - 5 - Math.sin(column / 9) * 2, 1, 7 + Math.sin(column / 9) * 2, column % 3 ? paint("#f0c890") : paint("#d8a868"));
    for (let weed = 0; weed < 6; weed++) for (let row = 0; row < 16 + hash(weed, 2) * 18; row++) field.rect(left + 6 + weed * 14 + Math.sin(row / 5 + t * 1.6 + weed) * (row / 9), y - 6 - row, 2, 1, weed % 2 ? paint("#3cb878") : paint("#6cd88c"));
    // A castle, and a very small computer.
    field.rect(left + 52, y - 19, 15, 14, paint("#c8a8d8"));
    for (const dx of [50, 64]) {
      field.rect(left + dx, y - 25, 6, 20, paint("#d8bce8"));
      field.shape([[left + dx - 1, y - 25], [left + dx + 7, y - 25], [left + dx + 3, y - 32]], PINK);
    }
    for (let one = 0; one < 5; one++) {
      const way = t * (0.32 + hash(one, 1) * 0.3) + one * 2.1;
      const [fx, fy, to] = [x + Math.sin(way) * (wide / 2 - 11), top + 12 + one * 6 + Math.sin(way * 1.7) * 3, Math.cos(way) > 0 ? 1 : -1];
      const ink = [paint("#ff8a3c"), GOLD, PINK, paint("#8af0ff"), paint("#ff8a3c")][one]!;
      field.oval(fx, fy, 5, 3, ink);
      field.shape([[fx - to * 4, fy], [fx - to * 9, fy - 3 + Math.sin(t * 9 + one)], [fx - to * 9, fy + 4 + Math.sin(t * 9 + one)]], ink);
      field.rect(fx + to, fy - 3, 1, 6, WHITE);
      field.put(fx + to * 3, fy - 1, DARK);
    }
    for (let bubble = 0; bubble < 6; bubble++) {
      const age = wrap(t * 0.4 + bubble / 6, 1);
      field.ring(left + 58 + Math.sin(age * 9 + bubble) * 2, y - 26 - age * 20, 1 + (bubble % 2), WHITE);
    }
    for (let row = 0; row < high; row++) for (const at of [6, 9, 60]) field.tint(left + at + (high - row) * 0.3, top + row, WHITE, 0.2);
    field.glow(x, y - 26, 72, paint("#5ae0e0"), 0.3);
  }
}

/** One column of a letter, for what runs along. */
function strip(field: Field, letter: string, column: number, x: number, y: number, ink: Paint): void {
  if (column > 2) return;
  const own = (GLYPHS[letter] ??= picture(3, 5, (glyph) => letters(glyph, letter, 0, 0, 1)));
  for (let row = 0; row < 5; row++) if (own.cells[row * 3 + column]) field.put(x, y + row, ink);
}
const GLYPHS: Record<string, Field> = {};

function sparkler(field: Field, x: number, y: number, age: number, kind: number): void {
  const ink = [PINK, GOLD, BLUE][kind % 3]!;
  for (let ray = 0; ray < 14; ray++) {
    const way = (ray * Math.PI) / 7;
    const far = ease(age, 0, 0.7) * 24;
    if (age < 0.9) field.rect(x + Math.cos(way) * far, y + Math.sin(way) * far + age * age * 10, 2, 2, ray % 2 ? ink : WHITE);
  }
}
