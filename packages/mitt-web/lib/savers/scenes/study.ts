import { clamp, dither, ease, Field, hash, lerp, mix, noise, paint, paints, picture, rough, wrap, type Paint } from "../field";
import { cloud, hourAt, stars, stopsOf, sunAndMoon } from "../light";
import type { Spot } from "../worker";
import { fireworks, landmark } from "./roofs";

// Where the writer lives: a fire, a window, and a shelf for what is finished.
// There are six such rooms, and one is written in for a day. What is outside
// has nothing to do with the story, and gets into it all the same.

export type View = "garret" | "light" | "cabin" | "garden" | "canal" | "clouds";
type Pattern = "stripes" | "boards" | "logs" | "flowers" | "tiles" | "ribs";
interface Look {
  readonly view: View;
  readonly pattern: Pattern;
  readonly wall: readonly [Paint, Paint, Paint];
  /** Of what the window, the shelf and the mantel are. */
  readonly wood: readonly [lit: Paint, body: Paint, dim: Paint];
  readonly cloth: readonly [Paint, Paint];
  readonly stone: readonly [Paint, Paint, Paint];
  /** The desk itself. */
  readonly desk: readonly [lit: Paint, body: Paint, grain: Paint, dim: Paint];
}
const look = (view: View, pattern: Pattern, wall: string[], wood: string[], cloth: string[], stone: string[], desk: string[]): Look =>
  ({ view, pattern, wall: paints(...wall), wood: paints(...wood), cloth: paints(...cloth), stone: paints(...stone), desk: paints(...desk) }) as unknown as Look;
export const LOOKS: ReadonlyArray<Look> = [
  look("garret", "stripes", ["#5c6c94", "#6a7ba4", "#4c5a80"], ["#f4ead8", "#dccdb4", "#a89678"], ["#c84a4c", "#982f3a"], ["#e4dccc", "#c8bcaa", "#988c7c"], ["#b87c4c", "#8f5a34", "#7c4a2a", "#5c341e"]),
  look("cabin", "logs", ["#b47c48", "#cc9860", "#7e5230"], ["#d8a868", "#b07c44", "#7a5028"], ["#c23c3c", "#f4ead8"], ["#9a968e", "#7a766e", "#54504a"], ["#d4a060", "#b27c42", "#9c6a36", "#74491f"]),
  look("light", "boards", ["#e4ecec", "#f6fafa", "#bccccf"], ["#7cb0bc", "#4e8898", "#2f6070"], ["#34588c", "#f4f4f0"], ["#c45c4c", "#a4463a", "#74302a"], ["#c8a478", "#a88050", "#946c40", "#6c4c2c"]),
  look("garden", "flowers", ["#7a9c84", "#8cb094", "#c8dcb0"], ["#fff8ec", "#ecdfc8", "#b8a68c"], ["#f0c4cc", "#dc98a8"], ["#d8a478", "#b88458", "#8c5c3c"], ["#e0b480", "#c4935c", "#ae7e4a", "#84592f"]),
  look("canal", "tiles", ["#4a5c50", "#566a5c", "#3a4a40"], ["#a8683c", "#824a28", "#582e18"], ["#e8b44c", "#c08c30"], ["#e8ecf4", "#c8d0e0", "#7c94c4"], ["#a86640", "#7e4428", "#6c3820", "#482012"]),
  look("clouds", "ribs", ["#a4553c", "#b8684a", "#7c3a2a"], ["#f0c868", "#c8963c", "#8c6424"], ["#3c6a7c", "#28505f"], ["#d8a850", "#a87830", "#6c4a1c"], ["#9c5a38", "#744024", "#62341c", "#40200f"]),
];

const WHITE = paint("#ffffff");
const DARK = paint("#1c1622");
const NIGHT = paint("#141a42");
const LAMP = paint("#ffd98a");
const EMBER = paint("#ff9a3c");

/** Where everything stands, from the back edge of the desk: beside one another where it is wide, one under the other where it is high. */
export interface Plan {
  readonly high: boolean;
  readonly type: Spot;
  readonly book: Spot;
  /** From where to where finished books stand, and on what row. */
  readonly shelf: readonly [from: number, to: number, y: number];
  readonly window: { readonly x: number; readonly half: number; readonly top: number; readonly sill: number };
  readonly fire: Spot | undefined;
  readonly clock: Spot;
  readonly lamp: Spot;
  /** Where the cat is, when it isn't needed. */
  readonly cat: Spot;
  readonly blank: Spot;
  readonly pile: Spot;
  readonly cup: Spot;
  readonly pot: Spot;
  readonly pens: Spot;
  readonly bin: Spot;
}
export function planOf(width: number, height: number, edge: number): Plan {
  const deep = height - edge;
  if (width > height) {
    const top = -Math.min(edge - 10, 146);
    return {
      high: false, type: [330, 80], book: [540, 2], shelf: [456, 628, -108], window: { x: 332, half: 91, top, sill: -Math.min(30, Math.round(edge * 0.3)) }, fire: [178, -4], clock: [178, -80], lamp: [438, 6], cat: [274, -30],
      blank: [478, 80], pile: [574, 88], cup: [204, 88], pot: [196, 44], pens: [628, 58], bin: [184, -14],
    };
  }
  const y = deep - 56;
  const half = Math.min(width * 0.43, 100);
  const sill = -98;
  return {
    high: true, type: [400, y], book: [400, Math.min(y - 150, 26)], shelf: [400 - half + 6, 400 + 24, sill], window: { x: 400, half, top: -Math.min(edge - 14, 260), sill }, fire: undefined, clock: [400 - half + 4, -54], lamp: [400 + width * 0.37, -62],
    cat: [400 + half - 34, sill], blank: [400 - width * 0.36, y - 84], pile: [400 + width * 0.36, y - 84], cup: [400 - width * 0.37, deep - 12], pot: [400 - width * 0.36, y - 84 + 6], pens: [400 + width * 0.4, deep - 14], bin: [400 - width * 0.7, 30],
  };
}

export class Study {
  readonly look: Look;
  private readonly frame: Field;
  /** What the desk stands before, for when it isn't there. */
  private readonly foot: Field;
  private readonly far: Field;
  /** What one sees through the window, and nothing beside it. */
  private readonly view: Field;
  private readonly top: number;
  private readonly sill: number;
  /** Where the sky ends. */
  private readonly level: number;
  private readonly mark: number;
  private heaven: Field | undefined;
  /** Behind which there may be light at night. */
  private readonly lamps: [x: number, y: number, wide: number, high: number][] = [];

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
    this.top = edge + plan.window.top;
    this.sill = edge + plan.window.sill;
    this.level = this.sill - (this.look.view === "clouds" ? 20 : this.look.view === "light" ? 34 : 30);
    this.mark = Math.floor(hash(seed, 71) * 5);
    this.view = new Field(Math.ceil(plan.window.half) * 2 + 9, this.sill + 2);
    this.far = picture(width + margin * 2, this.sill + 2, (field) => this.build(field));
    this.frame = picture(width + margin * 2, Math.min(height, edge + 4), (field) => this.join(field));
    this.foot = picture(width + margin * 2, Math.max(1, height - edge - 4), (field) => this.floor(field));
  }

  /** Where something in the room is in its picture. */
  private px(x: number): number {
    return this.width / 2 + this.margin + x - this.home;
  }

  // ── What is outside, as far as it keeps still ───────────────────────────

  private build(field: Field): void {
    const { level, sill, seed } = this;
    const { width } = field;
    const mid = this.px(this.plan.window.x);
    const ridge = (base: number, high: number, long: number, colour: Paint, lit: Paint, which: number) => {
      for (let x = 0; x < width; x++) {
        const y = base - high * rough(x / long, which + seed);
        for (let row = Math.floor(y); row < sill + 2; row++) field.put(x, row, row < y + 2 ? lit : colour);
      }
    };
    switch (this.look.view) {
      case "garret": {
        // Roofs behind roofs. Under each of them there is somebody.
        for (let layer = 0; layer < 3; layer++) {
          const [wall, lit, roof, rim] = [paints("#8fa4c8", "#a4b8d8", "#7088b4", "#9cb0d4"), paints("#d8c8b4", "#ecdfcc", "#6c7ca0", "#94a4c4"), paints("#c4a890", "#dcc4ac", "#4c5a80", "#7484ac")][layer]! as [Paint, Paint, Paint, Paint];
          const base = level + 6 + layer * 17;
          for (let house = -1; house < width / 30 + 1; house++) {
            const key = house + layer * 50 + seed;
            const [x, wide, tall] = [house * 30 + layer * 11, 27 + hash(key, 2) * 12, 15 + hash(key, 3) * (layer ? 13 : 30)];
            field.rect(x, base - tall, wide, tall + 40, wall);
            field.rect(x, base - tall, 2, tall + 40, lit);
            const peak = 8 + hash(key, 4) * 7;
            field.shape([[x - 2, base - tall], [x + wide + 1, base - tall], [x + wide - 4, base - tall - peak], [x + 3, base - tall - peak]], roof);
            field.run(x + 3, x + wide - 4, base - tall - peak, rim);
            field.run(x - 2, x + wide + 1, base - tall, rim);
            const pots = 1 + Math.floor(hash(key, 5) * 3);
            field.rect(x + 6 + hash(key, 6) * 8, base - tall - peak - 7, pots * 4 + 1, 8, paint(layer ? "#a86450" : "#8898bc"));
            for (let pot = 0; pot < pots; pot++) field.rect(x + 7 + Math.floor(hash(key, 6) * 8) + pot * 4, base - tall - peak - 10, 2, 3, paint(layer ? "#d08860" : "#9cacd0"));
            if (layer) {
              for (let row = 0; row < (tall + 10) / 9; row++) for (let one = 0; one < wide / 9 - 1; one++) {
                field.rect(x + 5 + one * 9, base - tall + 4 + row * 9, 4, 6, mix(roof, DARK, 0.2));
                if (row < 2) this.lamps.push([x + 5 + one * 9, Math.round(base - tall) + 4 + row * 9, 4, 6]);
              }
              if (hash(key, 7) > 0.4) {
                field.rect(x + 11, base - tall - peak + 2, 8, peak - 2, wall);
                field.shape([[x + 9, base - tall - peak + 3], [x + 21, base - tall - peak + 3], [x + 15, base - tall - peak - 3]], rim);
                field.rect(x + 13, base - tall - peak + 4, 4, peak - 5, mix(roof, DARK, 0.2));
              }
            }
          }
        }
        return;
      }
      case "light": {
        // A rock, and what stands on it.
        const x = mid + 44;
        field.shape([[x - 42, sill], [x + 60, sill], [x + 40, sill - 25], [x + 16, sill - 38], [x - 14, sill - 36], [x - 30, sill - 18]], paint("#5c5a68"));
        field.shape([[x - 42, sill], [x - 6, sill], [x + 2, sill - 37], [x - 14, sill - 36], [x - 30, sill - 18]], paint("#86849a"));
        field.shape([[x - 16, sill - 36], [x + 18, sill - 38], [x + 34, sill - 30], [x - 22, sill - 30]], paint("#6a9a5c"));
        for (let row = 0; row < 44; row++) {
          const half = 6 + (row / 44) * 3.4;
          const band = Math.floor(row / 9) % 2;
          for (let column = -Math.floor(half); column <= half; column++) field.put(x + column, sill - 80 + row, column > half * 0.35 ? (band ? paint("#a83038") : paint("#c4ccd4")) : band ? paint("#d84a48") : WHITE);
        }
        field.rect(x - 9, sill - 82, 19, 3, DARK);
        field.rect(x - 5, sill - 91, 11, 9, paint("#4a5468"));
        field.rect(x - 4, sill - 90, 9, 8, paint("#fff0b0"));
        field.shape([[x - 7, sill - 91], [x + 7, sill - 91], [x, sill - 98]], paint("#c23c3c"));
        // A house beside it, with one window.
        field.rect(x + 15, sill - 47, 20, 13, paint("#f4f0e4"));
        field.shape([[x + 12, sill - 46], [x + 38, sill - 46], [x + 31, sill - 55], [x + 19, sill - 55]], paint("#4a688c"));
        field.rect(x + 22, sill - 43, 5, 5, paint("#4a688c"));
        ridge(level + 1, 9, 60, paint("#8cacc0"), paint("#a0bccc"), 5);
        for (let column = 0; column < width; column++) for (let row = level + 1; row < sill + 2; row++) if (field.at(column, row) === paint("#8cacc0") || field.at(column, row) === paint("#a0bccc")) field.cells[row * width + column] = 0;
        return;
      }
      case "cabin": {
        for (const [at, high, half] of [[0.24, 58, 74], [0.6, 74, 92], [0.88, 50, 66]] as const) {
          const x = width * at;
          for (let row = 0; row < high; row++) {
            const share = row / high;
            const wide = half * share + Math.sin(row * 0.9) * 1.6;
            for (let column = -Math.floor(wide); column <= wide; column++) {
              const snow = share < 0.44 + (hash(Math.floor((column + 200) / 4), 9) - 0.5) * 0.24;
              field.put(x + column, level - high + row, snow ? (column > wide * 0.12 ? paint("#c4d6f0") : WHITE) : column > wide * 0.12 ? paint("#5e7298") : paint("#7e92b8"));
            }
          }
        }
        ridge(level + 3, 15, 22, paint("#6c8ca0"), paint("#c8dcec"), 3);
        for (let y = level + 2; y < sill + 2; y++) field.run(0, width, y, paint("#f0f6fd"));
        // A lake, frozen, with a hole for whoever fishes.
        field.oval(mid - 18, sill - 12, 74, 11, paint("#a8cce4"));
        field.oval(mid - 22, sill - 13, 64, 8, paint("#c4e0f2"));
        for (let line = 0; line < 9; line++) field.line(mid - 70 + hash(line, 4) * 100, sill - 17 + hash(line, 5) * 10, mid - 60 + hash(line, 4) * 100, sill - 18 + hash(line, 6) * 10, WHITE);
        for (let tree = 0; tree < 26; tree++) {
          const near = tree > 16;
          const x = hash(tree, 7 + seed) * width;
          if (near && Math.abs(x - mid + 18) < 82) continue;
          const [foot, tall] = [near ? sill + 2 - hash(tree, 8) * 6 : level + 6 + hash(tree, 8) * 6, near ? 44 + hash(tree, 9) * 30 : 17 + hash(tree, 9) * 14];
          field.rect(x - 1, foot - 5, near ? 4 : 2, 6, paint("#5a4030"));
          for (let tier = 0; tier < 4; tier++) {
            const [y, half] = [foot - 4 - tier * tall * 0.2, tall * 0.3 * (1 - tier * 0.2)];
            field.shape([[x - half, y], [x + half, y], [x, y - tall * 0.4]], paint(near ? "#2c5850" : "#487470"));
            field.shape([[x - half * 0.9, y - 1], [x - half * 0.05, y - 1], [x, y - tall * 0.4]], paint("#e8f4fc"));
          }
        }
        return;
      }
      case "garden": {
        ridge(level + 2, 26, 50, paint("#8cb8a4"), paint("#a8ccb4"), 1);
        ridge(level + 7, 14, 28, paint("#6ca870"), paint("#88c084"), 2);
        for (let y = level + 6; y < sill + 2; y++) for (let x = 0; x < width; x++) field.put(x, y, dither(x, y) > 0.8 ? paint("#94cc74") : paint("#7cbc64"));
        // A wall of old stone with a gate, and a path to it.
        for (let x = 0; x < width; x++) for (let y = level + 2; y < level + 14; y++) field.put(x, y, (y - level) % 4 === 0 || (x + Math.floor((y - level) / 4) * 5) % 11 === 0 ? paint("#a09484") : paint("#c8bca4"));
        field.run(0, width, level + 1, paint("#e4dac4"));
        field.rect(mid - 11, level - 1, 22, 15, paint("#4a8a7c"));
        for (let bar = 0; bar < 5; bar++) field.rect(mid - 9 + bar * 4, level - 4 + Math.abs(bar - 2), 2, 17, paint("#e8f4ec"));
        field.shape([[mid - 8, level + 14], [mid + 9, level + 14], [mid + 40, sill + 2], [mid - 30, sill + 2]], paint("#e8d4a8"));
        for (let stone = 0; stone < 26; stone++) field.rect(mid - 24 + hash(stone, 12) * 54, level + 16 + hash(stone, 13) * (sill - level - 16), 3, 1, paint("#c8b088"));
        for (let one = 0; one < 150; one++) {
          const [x, y] = [hash(one, 14) * width, level + 15 + hash(one, 15) * (sill - level - 13)];
          if (Math.abs(x - mid) < 12 + (y - level - 14) * 1.2) continue;
          field.rect(x, y, 1, 4, paint("#4a9450"));
          field.rect(x - 1, y - 2, 3, 3, paints("#f8f4ec", "#f0708c", "#ffd34d", "#b088e0", "#f0a04c")[one % 5]!);
          field.put(x, y - 1, paint("#fff0a0"));
        }
        for (const [at, s, tone] of [[-78, 1.2, 0], [72, 1, 1], [-140, 1, 1], [150, 1.2, 0]] as const) this.blossom(field, mid + at, level + 26, s, tone);
        return;
      }
      case "canal": {
        const quay = level + 9;
        for (let house = -1; house < width / 24 + 1; house++) {
          const key = house + seed * 3;
          const [x, tall] = [house * 24, 48 + hash(key, 2) * 26];
          const [wall, lit, trim] = [paints("#a84c40", "#c8685a", "#fff4e4"), paints("#4c5c74", "#687a94", "#f4f0e8"), paints("#d8a85c", "#f0c880", "#fffaf0"), paints("#5c8074", "#789c8e", "#f4f0e8"), paints("#7c4a54", "#9c6470", "#fff0dc")][kindOf(key)]! as [Paint, Paint, Paint];
          field.rect(x, quay - tall, 23, tall, wall);
          field.rect(x, quay - tall, 2, tall, lit);
          // Each has its own gable.
          const gable = Math.floor(hash(key, 4) * 3);
          if (gable === 0) for (let step = 0; step < 4; step++) {
            field.rect(x + step * 3, quay - tall - step * 4 - 4, 23 - step * 6, 5, wall);
            field.rect(x + step * 3, quay - tall - step * 4 - 5, 23 - step * 6, 1, trim);
          } else if (gable === 1) {
            field.shape([[x, quay - tall], [x + 22, quay - tall], [x + 11, quay - tall - 17]], wall);
            for (const side of [0, 22]) field.line(x + side, quay - tall, x + 11, quay - tall - 17, trim);
          } else {
            field.oval(x + 11, quay - tall, 11, 9, wall);
            field.rect(x + 6, quay - tall - 14, 11, 9, wall);
            field.rect(x + 4, quay - tall - 15, 15, 2, trim);
            field.rect(x, quay - tall, 23, 1, trim);
          }
          for (let row = 0; row < tall / 13 - 1; row++) for (const column of [4, 14]) {
            field.rect(x + column - 1, quay - tall + 5 + row * 13, 7, 9, trim);
            field.rect(x + column, quay - tall + 6 + row * 13, 5, 7, paint("#2c3444"));
            this.lamps.push([x + column, Math.round(quay - tall) + 6 + row * 13, 5, 7]);
          }
          field.rect(x + 9, quay - 10, 6, 10, paints("#2c5a4c", "#c84a3c", "#2c4470")[wrap(key, 3)]!);
        }
        field.rect(0, quay, width, 5, paint("#8c8078"));
        field.run(0, width, quay, paint("#c4b8ac"));
        for (let tree = 0; tree < width / 62; tree++) {
          const x = tree * 62 + 20;
          field.rect(x - 1, quay - 24, 3, 24, paint("#5a4234"));
          for (const [dx, dy, r] of [[-6, -28, 8], [6, -29, 8], [0, -36, 9]] as const) field.disc(x + dx, quay + dy, r, paint("#5c8c4c"));
          field.oval(x - 3, quay - 39, 6, 4, paint("#88b464"));
        }
        return;
      }
      case "clouds":
    }
  }
  private blossom(field: Field, x: number, y: number, s: number, tone: number): void {
    const [body, lit, dim] = (tone ? paints("#fff4f0", "#ffffff", "#e4d0dc") : paints("#f4a8c0", "#ffd0de", "#d07c9c")) as [Paint, Paint, Paint];
    field.line(x, y, x + 2, y - 24 * s, paint("#6a4a40"), 4);
    for (const side of [-1, 1]) field.line(x + 1, y - 16 * s, x + side * 14 * s, y - 32 * s, paint("#6a4a40"), 2);
    for (const [ink, lift, shrink] of [[dim, 0, 1], [body, 2, 0.94], [lit, 5, 0.6]] as const) for (const [dx, dy, r] of [[-15, -32, 11], [14, -33, 12], [0, -42, 13], [-3, -29, 10]] as const) field.oval(x + dx * s, y + dy * s - lift, r * s * shrink, r * 0.8 * s * shrink, ink);
    for (let one = 0; one < 30; one++) field.put(x + (hash(one, 2) - 0.5) * 50 * s, y - (24 + hash(one, 3) * 28) * s, one % 2 ? lit : dim);
  }

  // ── The room ────────────────────────────────────────────────────────────

  private join(field: Field): void {
    const { look: { pattern, wall, wood, cloth, stone }, edge, top, sill, plan } = this;
    const { width, height } = field;
    const [lit, body, dim] = wood;
    const wx = Math.round(this.px(plan.window.x));
    const { half } = plan.window;
    const panel = edge - 26;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const at = x + 4_000 - Math.round(this.px(400));
      let colour = wall[0];
      if (pattern === "stripes") colour = at % 24 < 11 ? wall[0] : at % 24 === 16 ? wall[2] : wall[1];
      else if (pattern === "boards") colour = y % 13 === 0 ? wall[2] : y % 13 === 1 ? wall[1] : wall[0];
      else if (pattern === "logs") {
        const row = y % 19;
        colour = row < 2 ? wall[2] : row < 6 ? wall[1] : row > 15 ? mix(wall[0], wall[2], 0.5) : dither(Math.floor(at / 7), y) > 0.9 ? wall[2] : wall[0];
      } else if (pattern === "flowers") {
        const [fx, fy] = [wrap(at + (Math.floor(y / 18) % 2) * 11, 22) - 11, wrap(y, 18) - 9];
        const far = Math.abs(fx) + Math.abs(fy);
        colour = far < 2 ? paint("#f8e4a0") : far < 4 && (Math.abs(fx) < 1 || Math.abs(fy) < 1 || far < 3) ? wall[2] : fx === 0 && fy > 3 ? wall[1] : wall[0];
      } else if (pattern === "tiles") colour = (at + y) % 26 === 0 || (at - y + 8_000) % 26 === 0 ? wall[1] : wall[0];
      else colour = at % 46 < 5 ? (at % 46 === 0 ? wood[0] : at % 46 === 4 ? wood[2] : wood[1]) : y % 11 === 0 && at % 46 === 14 ? wood[1] : wall[0];
      if (y >= panel) colour = y === panel ? lit : y < panel + 3 ? body : at % 30 < 2 ? dim : body;
      field.cells[y * width + x] = colour;
    }
    if (pattern === "ribs") for (let x = 0; x < width; x++) for (const row of [0, 1, 2]) field.put(x, 3 + row, wood[row]!);

    // The window: seen through, with bars, and curtains at its sides.
    const [left, right] = [Math.round(wx - half), Math.round(wx + half)];
    if (plan.window.half > 0) {
      field.rect(left - 6, top - 6, right - left + 13, sill - top + 9, body);
      field.rect(left - 6, top - 6, right - left + 13, 2, lit);
      field.rect(left - 6, top - 6, 2, sill - top + 9, lit);
      field.rect(right + 5, top - 6, 2, sill - top + 9, dim);
      const round = pattern === "ribs";
      const mid = (top + sill) / 2;
      for (let y = top; y < sill; y++) for (let x = left; x <= right; x++) {
        if (round && ((x - wx) / half) ** 4 + ((y - mid) / ((sill - top) / 2)) ** 4 > 1) continue;
        field.cells[y * width + x] = 0;
      }
      if (round) for (let bolt = 0; bolt < 22; bolt++) {
        const way = (bolt / 22) * Math.PI * 2;
        const [cx, cy] = [Math.cos(way), Math.sin(way)];
        field.disc(wx + Math.sign(cx) * Math.sqrt(Math.abs(cx)) * (half - 1), mid + Math.sign(cy) * Math.sqrt(Math.abs(cy)) * ((sill - top) / 2 - 1), 1.7, lit);
      }
      for (const share of [1 / 3, 2 / 3]) {
        const x = Math.round(left + (right - left) * share);
        field.rect(x - 1, top, 3, sill - top, body);
        field.rect(x - 1, top, 1, sill - top, lit);
      }
      const bar = Math.round(top + (sill - top) * 0.36);
      field.rect(left, bar, right - left, 3, body);
      field.rect(left, bar, right - left, 1, lit);
      field.rect(left - 12, sill, right - left + 25, 5, body);
      field.rect(left - 12, sill, right - left + 25, 2, lit);
      field.rect(left - 12, sill + 5, right - left + 25, 2, dim);
      if (pattern !== "ribs") {
        field.rect(left - 26, top - 9, right - left + 53, 3, dim);
        field.rect(left - 26, top - 9, right - left + 53, 1, lit);
        for (const [side, at] of [[-1, left], [1, right]] as const) {
          for (let row = 0; row < sill - top + 14; row++) {
            const share = row / (sill - top + 14);
            // Tied back at two thirds.
            const wide = share < 0.66 ? lerp(29, 13, ease(share, 0, 0.66)) : lerp(13, 20, ease(share, 0.66, 1));
            for (let column = 0; column < wide; column++) {
              const fold = Math.sin((column / wide) * 13 + row * 0.02);
              const check = pattern === "logs" && (Math.floor(row / 5) + Math.floor(column / 5)) % 2 === 0;
              field.put(at + side * (15 - column), top - 7 + row, check ? cloth[1] : fold > 0.7 ? mix(cloth[0], WHITE, 0.16) : fold < -0.5 ? mix(cloth[0], cloth[1], pattern === "logs" || pattern === "boards" ? 0.14 : 1) : pattern === "boards" && column % 8 < 2 ? cloth[1] : cloth[0]);
            }
          }
          field.rect(at + side * 8 - 7, top - 7 + (sill - top + 14) * 0.66 - 1, 15, 3, paint("#ffd34d"));
        }
      }
    }

    // A shelf for what is done, or else the sill has to do.
    if (!plan.high) {
      const [from, to] = [this.px(plan.shelf[0]), this.px(plan.shelf[1])];
      const y = edge + plan.shelf[2];
      field.rect(from - 6, y + 4, to - from + 12, 3, mix(wall[0], DARK, 0.4));
      field.rect(from - 6, y, to - from + 12, 5, body);
      field.rect(from - 6, y, to - from + 12, 1, lit);
      for (const at of [from + 10, to - 14]) field.shape([[at, y + 5], [at + 5, y + 5], [at + 5, y + 8], [at + 1, y + 14], [at, y + 14]], dim);
      this.further(field);
    }
    if (plan.fire) this.hearth(field, this.px(plan.fire[0]), edge + plan.fire[1], stone);
  }
  /** Boards, a rug, and before the fire a stone. */
  private floor(field: Field): void {
    const { look: { wood: [lit, body, dim], cloth, desk, stone }, plan } = this;
    const { width, height } = field;
    const skirt = Math.min(24, Math.round(height * 0.24));
    const mid = this.px(400);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const at = x + 4_000 - Math.round(this.px(400));
      if (y < skirt) {
        field.cells[y * width + x] = y > skirt - 8 ? (y === skirt - 7 ? lit : dim) : at % 30 < 2 ? dim : body;
        continue;
      }
      // The boards run away from one.
      const near = (y - skirt) / Math.max(1, height - skirt);
      const across = (x - mid) / (0.62 + near * 0.6);
      const board = Math.floor(across / 26);
      const edge = across - board * 26;
      field.cells[y * width + x] = edge < 1 ? desk[3] : hash(board, 3) > 0.5 ? desk[1] : hash(Math.floor(edge / 3) + board * 9, Math.floor(y / 9)) > 0.86 ? desk[2] : mix(desk[1], desk[2], 0.5);
    }
    const [ry, high] = [skirt + (height - skirt) * 0.52, (height - skirt) * 0.34];
    for (const [grow, ink] of [[1, cloth[1]], [0.93, cloth[0]], [0.7, cloth[1]], [0.64, cloth[0]], [0.3, cloth[1]]] as const) field.oval(mid + 30, ry, 150 * grow, high * grow, ink);
    if (!plan.fire) return;
    const x = Math.round(this.px(plan.fire[0]));
    field.rect(x - 44, 0, 89, skirt, stone[1]);
    field.rect(x - 28, 0, 57, skirt - 8, paint("#2c1a18"));
    field.rect(x - 56, skirt - 6, 113, 14, stone[2]);
    field.rect(x - 56, skirt - 6, 113, 10, stone[0]);
  }
  /** Where only a wide screen looks: a case of books on the one side, a door on the other. */
  private further(field: Field): void {
    const { look: { wood: [lit, body, dim], cloth }, edge } = this;
    const x = this.px(666);
    field.rect(x, edge - 152, 120, 156, dim);
    for (let row = 0; row < 5; row++) {
      const y = edge - 122 + row * 31;
      let at = x + 5;
      for (let book = 0; at < x + 110; book++) {
        const key = row * 40 + book + this.index * 300;
        const [wide, tall] = [4 + Math.floor(hash(key, 1) * 6), 17 + hash(key, 2) * 9];
        if (hash(key, 5) > 0.08) {
          const ink = paints("#a8443c", "#3c6a8c", "#5a8450", "#c89a40", "#6a4a7c", "#d8ccb0", "#34404c")[Math.floor(hash(key, 3) * 7)]!;
          field.rect(at, y - tall, wide, tall, ink);
          field.rect(at, y - tall, 1, tall, mix(ink, WHITE, 0.3));
          field.rect(at, y - tall + 4, wide, 1, LAMP);
        }
        at += wide + 1;
      }
      field.rect(x, y, 120, 4, body);
      field.rect(x, y, 120, 1, lit);
    }
    field.rect(x, edge - 152, 4, 156, body);
    field.rect(x, edge - 152, 1, 156, lit);
    const door = this.px(66);
    field.rect(door - 30, edge - 130, 62, 134, body);
    field.rect(door - 30, edge - 130, 2, 134, lit);
    field.rect(door - 24, edge - 124, 50, 128, dim);
    field.rect(door - 22, edge - 122, 46, 126, mix(cloth[0], dim, 0.5));
    for (const [dx, dy, wide, high] of [[-17, -114, 36, 46], [-17, -60, 36, 60]] as const) field.block(door + dx, edge + dy, wide, high, mix(cloth[0], dim, 0.4), mix(cloth[0], WHITE, 0.14), mix(cloth[0], DARK, 0.4));
    field.disc(door + 18, edge - 62, 2.6, LAMP);
  }
  private hearth(field: Field, x: number, y: number, [lit, body, dim]: readonly [Paint, Paint, Paint]): void {
    x = Math.round(x);
    const { look: { wood }, seed } = this;
    // The chimney goes up the wall.
    field.rect(x - 42, 0, 85, y - 76, body);
    field.rect(x - 42, 0, 1, y - 76, lit);
    field.rect(x + 42, 0, 1, y - 76, dim);
    for (let row = 0; row < (y - 76) / 9; row++) for (let one = -1; one < 7; one++) {
      const from = Math.max(x - 41, x - 41 + one * 14 + (row % 2) * 7);
      const to = Math.min(x + 41, x - 41 + one * 14 + (row % 2) * 7 + 13);
      if (to > from && hash(row * 9 + one, seed) > 0.35) field.rect(from, row * 9, to - from, 8, mix(body, hash(row, one) > 0.5 ? lit : dim, 0.3));
    }
    field.rect(x - 44, y - 72, 89, 78, body);
    for (let row = 0; row < 9; row++) for (let one = 0; one < 7; one++) {
      const from = x - 44 + one * 14 - (row % 2) * 7;
      field.rect(Math.max(x - 44, from), y - 72 + row * 9, Math.min(13, from + 13 - x + 44), 8, mix(body, hash(row * 7 + one, 3) > 0.5 ? lit : dim, 0.36));
    }
    // Where the fire is. It is black there from all the others.
    field.oval(x, y - 44, 31, 15, dim);
    field.rect(x - 31, y - 44, 63, 50, dim);
    for (let row = 0; row < 56; row++) {
      const half = row < 12 ? 27 * Math.sqrt(1 - (1 - row / 12) ** 2) : 27;
      field.run(x - half, x + half, y - 54 + row, row < 30 ? paint("#1e1418") : paint("#2c1a18"));
    }
    field.rect(x - 52, y - 79, 105, 8, wood[1]);
    field.rect(x - 52, y - 79, 105, 2, wood[0]);
    field.rect(x - 48, y - 71, 97, 2, wood[2]);
    // On the chimney hangs what it caught, or says it did.
    if (y < 130) return;
    field.oval(x, y - 122, 26, 13, wood[1]);
    field.oval(x, y - 123, 24, 11, mix(wood[0], WHITE, 0.3));
    field.oval(x + 1, y - 122, 15, 6, paint("#6a9ab0"));
    field.oval(x, y - 124, 11, 2, paint("#b8dce4"));
    field.shape([[x - 12, y - 122], [x - 20, y - 128], [x - 20, y - 116]], paint("#6a9ab0"));
    field.rect(x + 9, y - 124, 2, 2, DARK);
  }

  // ── Time ────────────────────────────────────────────────────────────────

  /** `side`: how far to the right one looks; `fire`: how much of it there is, `burst`: how long ago somebody threw something into it. */
  paint(field: Field, t: number, day: number, side: number, { fire, burst, party = 0, caller, bare = false }: { fire: number; burst: number; party?: number; caller?: Caller; /** The desk isn't before it. */ bare?: boolean }): void {
    const { margin, edge, top, sill, plan } = this;
    const hour = hourAt(day);
    const left = Math.round(margin + side);
    const mid = this.px(plan.window.x) - left;
    const { view } = this;
    const middle = (view.width - 1) / 2;
    this.outside(view, t, day, side, middle, party);
    if (caller) this.knocks(view, middle + plan.window.half * 0.52, sill, t, caller, hour.night);
    const from = Math.round(mid - middle);
    const [a, b] = [Math.max(0, -from), Math.min(view.width, field.width - from)];
    if (b > a) for (let y = Math.max(0, top); y < sill; y++) field.cells.set(view.cells.subarray(y * view.width + a, y * view.width + b), y * field.width + from + a);
    // The glass itself, a little.
    for (const at of [-0.62, 0.1]) for (let row = 0; row < (sill - top) * 0.7; row++) for (let wide = 0; wide < 7; wide++) field.tint(mid + at * plan.window.half + wide * 2 - row * 0.5 + 20, top + row, WHITE, 0.07 * (1 - hour.night * 0.6));
    field.stamp(this.frame, -left, 0, hour.night > 0.01 ? { wash: NIGHT, share: hour.night * 0.42 } : {});
    if (bare) field.stamp(this.foot, -left, this.frame.height, hour.night > 0.01 ? { wash: NIGHT, share: hour.night * 0.42 } : {});
    if (plan.fire) this.burning(field, this.px(plan.fire[0]) - left, edge + plan.fire[1], t, fire, burst, hour.night);
    this.clock(field, this.px(plan.clock[0]) - left, edge + plan.clock[1], t, day);
  }
  /** How much it rains there. */
  wet(t: number): number {
    return this.look.view === "garret" || this.look.view === "canal" ? ease(noise(t / 50, this.seed + this.index), 0.46, 0.6) : 0;
  }

  /** Once upon a midnight, and quite often in the afternoon. */
  private knocks(field: Field, x: number, y: number, t: number, { since, odd }: Caller, night: number): void {
    const [comes, goes] = [1 - ease(since, 0, 1.2), ease(since, 10, 11.4)];
    const off = comes + goes;
    const [bx, by] = [Math.round(x + comes * 90 + goes * 110), Math.round(y - Math.sin(off * Math.PI * 0.5) * 60)];
    const [body, lit, dim] = (odd ? paints("#a07c58", "#dcc4a0", "#705238") : paints("#2c2c3c", "#5c5c80", "#181822")) as [Paint, Paint, Paint];
    const flaps = off > 0.02;
    const taps = !flaps && wrap(since, 3.2) < 1 ? Math.max(0, Math.sin(wrap(since, 3.2) * Math.PI * 6)) : 0;
    if (night > 0.2) field.glow(bx, by - 12, 26, LAMP, night * 0.3);
    if (flaps) for (const side of [-1, 1]) field.shape([[bx, by - 14], [bx + side * 22, by - 20 - Math.sin(t * 22) * 11], [bx + side * 13, by - 9]], side < 0 ? lit : body);
    field.oval(bx, by - 9, 8, 9, body);
    field.oval(bx + 2, by - 8, 5, 7, odd ? lit : dim);
    if (!flaps) field.shape([[bx + 4, by - 8], [bx + 12, by + 1], [bx + 5, by - 1]], dim);
    const hx = bx - 2 - Math.round(taps * 4);
    field.disc(hx, by - 21, odd ? 8 : 6.4, body);
    if (odd) for (const side of [-1, 1]) {
      field.disc(hx + side * 3.4, by - 22, 3.4, lit);
      field.disc(hx + side * 3.4, by - 22, 1.6, wrap(t, 4) < 0.15 ? lit : DARK);
      field.shape([[hx + side * 7, by - 25], [hx + side * 8, by - 32], [hx + side * 2, by - 28]], body);
    } else {
      field.disc(hx - 2, by - 23, 1.4, wrap(t, 4) < 0.15 ? body : WHITE);
      field.put(hx - 3, by - 23, DARK);
      field.run(hx - 3, hx + 3, by - 27, lit);
    }
    field.shape(odd ? [[hx - 2, by - 20], [hx + 2, by - 20], [hx, by - 16]] : [[hx - 5, by - 23], [hx - 5, by - 18], [hx - 13, by - 19]], paint(odd ? "#f0a83c" : "#6c6c88"));
    // It has a letter. There are always corrections in it.
    if (odd) {
      field.rect(hx - 6, by - 16, 12, 8, WHITE);
      field.line(hx - 6, by - 16, hx, by - 12, EMBER);
      field.line(hx + 5, by - 16, hx, by - 12, EMBER);
    }
    for (const side of [-2, 2]) if (!flaps) field.rect(bx + side, by - 1, 1, 2, EMBER);
  }

  private burning(field: Field, x: number, y: number, t: number, fire: number, burst: number, night: number): void {
    const flare = burst < 1.6 ? Math.sin((burst / 1.6) * Math.PI) : 0;
    const much = fire + flare * 0.7;
    // Logs, and what glows under them.
    for (let ember = 0; ember < 26; ember++) {
      const glow = 0.5 + 0.5 * Math.sin(t * (1 + hash(ember, 3) * 2) + ember);
      field.rect(x - 22 + hash(ember, 4) * 43, y - 2 - hash(ember, 5) * 3, 3, 2, mix(paint("#7a2414"), EMBER, glow));
    }
    for (const [ax, ay, bx, by] of [[-20, -4, 14, -8], [-13, -9, 21, -3], [-10, -12, 12, -13]] as const) {
      field.line(x + ax, y + ay, x + bx, y + by, paint("#4a2c1e"), 6);
      field.line(x + ax, y + ay - 2, x + bx, y + by - 2, paint("#7a4a2c"), 1);
      field.disc(x + bx, y + by, 3, paint("#c88a50"));
    }
    for (const [layer, hex] of ["#e0502c", "#f48a30", "#ffc84c", "#fff2b0"].entries()) {
      const ink = paint(hex);
      const wide = 21 - layer * 4.6;
      for (let column = -Math.floor(wide); column <= wide; column++) {
        const round = Math.sqrt(1 - (column / wide) ** 2);
        const lick = 0.45 + 0.55 * noise(column / 5.2 + layer * 7, Math.floor(t * 9 + layer)) * 0.7 + 0.3 * noise(column / 4 - t * 2, layer + 9);
        const tall = Math.min(48, (38 - layer * 8.5) * round * lick * much);
        const lean = Math.sin(t * 2.2) * 2;
        for (let row = 0; row < tall; row++) if (row < tall - 4 || dither(column + 64, Math.floor(row + t * 24)) > 0.4) field.put(x + column + (lean * row) / 30, y - 6 - row, ink);
      }
    }
    for (let spark = 0; spark < 7 + flare * 16; spark++) {
      const age = wrap(t * (0.5 + hash(spark, 6) * 0.5) + hash(spark, 7), 1);
      field.tint(x - 16 + hash(spark, 8) * 32 + Math.sin(t * 3 + spark) * 3, y - 10 - age * 40, paint("#ffe08a"), 1 - age);
    }
    const beat = 0.9 + noise(t * 7, 4) * 0.2;
    field.glow(x, y - 20, 120 + flare * 60, EMBER, (0.16 + night * 0.3 + flare * 0.3) * beat * fire);
    field.glow(x, y - 16, 44, LAMP, 0.4 * beat * fire);
  }

  private clock(field: Field, x: number, y: number, t: number, day: number): void {
    x = Math.round(x);
    if (x < -20 || x > field.width + 20) return;
    const { look: { wood: [lit, body, dim] } } = this;
    const at = (day % 1) * Math.PI * 4 + Math.PI * 0.9;
    if (this.plan.fire) {
      // It stands there between a jar and a ship.
      field.oval(x, y - 13, 14, 13, dim);
      field.rect(x - 14, y - 13, 29, 14, dim);
      field.oval(x, y - 13, 12, 11, body);
      field.rect(x - 15, y - 1, 31, 3, lit);
      field.disc(x, y - 12, 9, paint("#fff8e4"));
      field.shape([[x - 41, y + 1], [x - 29, y + 1], [x - 27, y - 12], [x - 31, y - 17], [x - 39, y - 17], [x - 43, y - 12]], paint("#4c84a4"));
      field.rect(x - 41, y - 12, 2, 9, paint("#a4d0e4"));
      for (const [index, stem] of [-6, 0, 5].entries()) {
        field.line(x - 35, y - 17, x - 35 + stem, y - 27 - index * 2, paint("#5a9450"));
        field.disc(x - 35 + stem, y - 28 - index * 2, 3, paints("#f0708c", "#fff0e4", "#f0b04c")[index]!);
      }
      field.shape([[x + 24, y - 6], [x + 46, y - 6], [x + 42, y], [x + 28, y]], paint("#7a4a2c"));
      field.rect(x + 34, y - 24, 1, 18, DARK);
      field.shape([[x + 36, y - 23], [x + 44, y - 9], [x + 36, y - 9]], paint("#fff8ec"));
      field.shape([[x + 33, y - 20], [x + 25, y - 9], [x + 33, y - 9]], paint("#e8d8c0"));
    } else {
      field.disc(x, y - 12, 11, dim);
      field.disc(x, y - 12, 9.4, paint("#fff8e4"));
    }
    for (let hour = 0; hour < 12; hour++) field.put(x + Math.round(Math.sin(hour * 0.5236) * 7.4), y - 12 - Math.round(Math.cos(hour * 0.5236) * 7.4), dim);
    field.line(x, y - 12, x + Math.sin(at) * 4, y - 12 - Math.cos(at) * 4, DARK, 2);
    field.line(x, y - 12, x + Math.sin(at * 12) * 7, y - 12 - Math.cos(at * 12) * 7, DARK);
    field.line(x, y - 12, x + Math.sin(Math.floor(t) * 0.1047) * 7, y - 12 - Math.cos(Math.floor(t) * 0.1047) * 7, paint("#e0503c"));
  }

  private outside(field: Field, t: number, day: number, side: number, mid: number, party: number): void {
    const { top, sill, level, seed, look: { view } } = this;
    const hour = hourAt(day);
    const { night } = hour;
    const { width } = field;
    const [from, to] = [0, width];
    // It is further off, and so goes along less.
    const far = Math.round(side * 0.5);
    field.sky(stopsOf(hour), top, Math.max(top + 10, level + 8), 20);
    for (let y = Math.max(top + 10, level + 8); y < sill + 2; y++) field.run(0, width, y, hour.sky[2]);
    const heaven = this.heaven ??= new Field(width, Math.min(sill + 2 - top, Math.max(8, level - top + 14)));
    heaven.cells.set(field.cells.subarray(top * width, top * width + heaven.cells.length));
    stars(heaven, t, night * (view === "garret" ? 0.6 : 1), { seed, every: 170 });
    sunAndMoon(heaven, day, level - top + 6);
    field.cells.set(heaven.cells, top * width);
    const [light, body, shade] = [mix(WHITE, hour.air, 0.1 + night * 0.7), mix(WHITE, hour.air, 0.45 + night * 0.4), mix(hour.air, hour.wash, 0.3)];
    const washed = { wash: hour.wash, share: hour.share * (view === "cabin" ? 0.9 : 1.05) };
    const tone = (hex: string) => mix(paint(hex), hour.wash, washed.share);
    if (view === "clouds") return this.aloft(field, t, mid, night, tone, [light, body, shade]);
    for (let one = 0; one < 5; one++) {
      const x = mid - 170 + wrap(hash(one, seed + 3) * 340 + t * (1.6 + one * 0.5) - far, 340);
      if (view !== "garret" || one > 1) cloud(field, x, top + 8 + hash(one, seed + 4) * (level - top) * 0.45, 16 + hash(one, seed + 5) * 20, one + seed, light, body, shade);
    }
    if (view === "cabin" && night > 0.3) for (let x = from; x < to; x++) {
      // Whatever it is, it is green.
      const y = top + 26 + Math.sin(x / 31 + t * 0.2) * 10 + Math.sin(x / 13 - t * 0.33) * 4;
      const tall = 22 + noise(x / 9 + t * 0.5, 3) * 24;
      for (let row = 0; row < tall; row++) field.tint(x, y - row, row > tall * 0.55 ? paint("#8a6af0") : paint("#5af0a8"), (night - 0.3) * 0.6 * (1 - row / tall) * (0.5 + noise(x / 5 + t, 5) * 0.5));
    }
    if (view === "garret") {
      landmark(field, this.mark, mid + (hash(seed, 12) - 0.5) * 100 - far, level + 14, t, mix(hour.air, paint("#5a6a94"), 0.5));
      if (party > 0) fireworks(field, t, seed, level, party);
    }
    if (view === "light") this.sea(field, t, mid, night, tone, from, to, hour.sky[2]);
    field.stamp(this.far, Math.round(mid - this.px(this.plan.window.x)) - far, 0, washed);

    // What there is of it that doesn't keep still.
    if (view === "garret") {
      this.lit(field, t, night, mid, far);
      for (let one = 0; one < 5; one++) for (let puff = 0; puff < 5; puff++) {
        const age = wrap(t * 0.12 + puff / 5 + hash(one, 4), 1);
        const [x, y, r] = [mid - 96 + one * 47 - far + age * 15 + Math.sin(t + puff) * 2, level - 8 + (one % 2) * 12 - age * 30, 2 + age * 5];
        for (let row = -r; row <= r; row++) for (let column = -r; column <= r; column++) if (column * column + row * row < r * r) field.tint(x + column, y + row, light, 0.3 * (1 - age));
      }
      // They walk up and down on the ledge, and talk about bread.
      for (let one = 0; one < 4; one++) {
        const x = mid - 70 + one * 42 + Math.sin(t * 0.3 + one * 2) * 14;
        const to = Math.cos(t * 0.3 + one * 2) > 0 ? 1 : -1;
        const peck = Math.sin(t * 1.1 + one * 3) > 0.6 ? 3 : 0;
        const [grey, neck] = [tone("#8a90a8"), tone("#5a9a94")];
        field.oval(x, sill - 5, 6, 4, grey);
        field.line(x - to * 4, sill - 5, x - to * 9, sill - 4, grey, 2);
        field.rect(x + to * 4 - 1, sill - 10 + peck, 3, 5, neck);
        field.disc(x + to * 5, sill - 11 + peck * 1.6, 2.4, grey);
        field.put(x + to * 6, sill - 12 + Math.round(peck * 1.6), paint("#f08a3c"));
        field.put(x + to * 8, sill - 11 + Math.round(peck * 1.6), DARK);
        field.rect(x - 1, sill - 2, 1, 2, paint("#e0705c"));
        field.rect(x + 2, sill - 2, 1, 2, paint("#e0705c"));
      }
    } else if (view === "light") {
      const [lx, ly] = [mid + 44 - far, sill - 86];
      if (night > 0.05) {
        const way = t * 0.7;
        const across = Math.cos(way);
        const reach = 190 * Math.abs(across);
        for (let step = 6; step < reach; step++) for (let row = -step * 0.1 - 1; row <= step * 0.1 + 1; row++) field.tint(lx + Math.sign(across) * step, ly + row, paint("#fff4c0"), night * 0.42 * (1 - step / 210));
        field.glow(lx, ly, 26, LAMP, night * (0.6 + 0.4 * (1 - Math.abs(across))));
      }
      for (let one = 0; one < 5; one++) {
        const way = t * (0.24 + one * 0.05) + one * 1.7;
        const [x, y, flap] = [mid + Math.sin(way) * 96, top + 34 + one * 7 + Math.sin(way * 2.3) * 9, Math.sin(t * 7 + one) * 2.4];
        for (const wing of [-1, 1]) field.line(x, y, x + wing * 5, y - 2 - flap, tone("#ffffff"), 1);
      }
      if (night > 0.2) field.rect(mid + 44 - far + 22, sill - 43, 5, 5, LAMP);
    } else if (view === "cabin") {
      // Somebody goes round and round on the ice, every day, for as long as there is light.
      const way = t * 0.7;
      const [sx, sy] = [mid - 18 - far + Math.sin(way) * 44, sill - 12 + Math.sin(way * 2) * 5];
      field.rect(sx - 1, sy - 7, 3, 5, tone("#d8443c"));
      field.disc(sx, sy - 9, 2, tone("#f4c8a0"));
      field.rect(sx - 2, sy - 12, 4, 2, tone("#3c6ab0"));
      field.line(sx, sy - 2, sx - Math.cos(way) * 4, sy + 1, DARK);
      field.line(sx - Math.cos(way) * 2, sy - 6, sx - Math.cos(way) * 6, sy - 5, tone("#d8443c"));
      const passes = wrap(t, 74);
      if (passes < 26) {
        const x = mid + 110 - passes * 9;
        const [hide, pale] = [tone("#9a6a44"), tone("#e8d0b0")];
        const go = Math.sin(t * 6);
        for (const [dx, lift] of [[-7, go], [-4, -go], [5, go], [8, -go]] as const) field.line(x + dx, sill - 12, x + dx + lift * 2, sill - 2, hide, 2);
        field.oval(x, sill - 14, 11, 5, hide);
        field.line(x - 9, sill - 16, x - 14, sill - 25, hide, 4);
        field.oval(x - 16, sill - 27, 5, 3, hide);
        for (const horn of [-3, 1]) for (const [bx, by] of [[-3, -8], [2, -10], [5, -6]] as const) field.line(x - 14 + horn, sill - 29, x - 14 + horn + bx, sill - 29 + by, pale);
        field.rect(x + 9, sill - 18, 3, 3, pale);
      }
      for (let flake = 0; flake < 90; flake++) {
        const fast = 14 + hash(flake, 31) * 20;
        const y = top + wrap(hash(flake, 32) * 300 + t * fast, sill - top);
        const x = from + wrap(hash(flake, 33) * 400 + Math.sin(t * 0.7 + flake) * 9 + t * 5, to - from);
        field.rect(x, y, flake % 4 ? 1 : 2, flake % 4 ? 1 : 2, tone("#ffffff"));
      }
    } else if (view === "garden") {
      for (let one = 0; one < 5; one++) {
        const [x, y] = [mid + Math.sin(t * 0.5 + one * 2.4) * 74 + Math.sin(t * 2.1 + one) * 6, sill - 16 - one * 7 + Math.sin(t * 1.7 + one * 3) * 9];
        const open = Math.abs(Math.sin(t * 11 + one)) * 3 + 1;
        const ink = tone(["#fff4a0", "#f08a4c", "#a8c8ff", "#ffffff", "#f0a0c8"][one]!);
        if (night < 0.5) for (const wing of [-1, 1]) field.rect(x + (wing < 0 ? -open : 1), y - 1, open, 3, ink);
        else field.glow(x, y, 9, paint("#d8ff8a"), 0.5 + Math.sin(t * 3 + one * 2) * 0.4);
      }
      const goes = wrap(t, 58);
      const hx = mid - 100 + goes * 8;
      if (goes < 26) {
        field.oval(hx, sill - 6, 9, 6.4, tone("#7a5a44"));
        for (let spine = 0; spine < 9; spine++) field.line(hx - 6 + spine * 1.6, sill - 9, hx - 9 + spine * 1.7, sill - 14 + Math.abs(spine - 4) * 0.5, tone(spine % 2 ? "#c4a488" : "#5a4030"));
        field.shape([[hx + 6, sill - 9], [hx + 14, sill - 4], [hx + 6, sill - 1]], tone("#d8b48c"));
        field.rect(hx + 13, sill - 5, 2, 2, DARK);
        field.put(hx + 9, sill - 6, DARK);
      }
      for (let one = 0; one < 34; one++) {
        const y = top + wrap(hash(one, 34) * 300 + t * (9 + hash(one, 35) * 9), sill - top);
        field.rect(from + wrap(hash(one, 36) * 400 + Math.sin(t * 0.9 + one) * 12 + t * 7, to - from), y, 2, 1, tone(one % 3 ? "#ffd0de" : "#ffffff"));
      }
    } else if (view === "canal") this.water(field, t, mid, night, tone, from, to, far);
    const wet = this.wet(t);
    if (wet > 0) this.rain(field, t, wet, from, to, tone("#b0c8dc"));
  }

  /** One after the other they are lit, and one after the other put out. In some of them somebody dances. */
  private lit(field: Field, t: number, night: number, mid: number, far: number): void {
    if (night < 0.05) return;
    for (const [index, [x, y, wide, high]] of this.lamps.entries()) {
      if (hash(index, 23) * 0.9 + noise(t / 40 + index * 3, 5) * 0.5 > night * 0.95) continue;
      const at = x + Math.round(mid - this.px(this.plan.window.x)) - far;
      field.rect(at, y, wide, high, index % 7 ? LAMP : paint("#ffc07a"));
      if (index % 11 === 0) field.rect(at + 1 + Math.round(Math.sin(t * 3 + index)), y + 2, 2, high - 2, paint("#7a4440"));
    }
  }

  private sea(field: Field, t: number, mid: number, night: number, tone: (hex: string) => Paint, from: number, to: number, sky: Paint): void {
    const { level, sill } = this;
    const [deep, wave, foam] = [tone("#2c7a9c"), tone("#4c9cb8"), tone("#e8f8fc")];
    for (let y = level + 1; y < sill; y++) {
      const near = (y - level) / (sill - level);
      for (let x = from; x < to; x++) {
        const swell = Math.sin((x - mid) / (5 + near * 22) + Math.sin(y * 1.7 + t * 0.4) * 2 + t * (0.6 + near));
        field.cells[y * field.width + x] = swell > 0.93 - near * 0.12 ? foam : swell > 0.35 ? wave : mix(deep, sky, (1 - near) * 0.3);
      }
    }
    for (let one = 0; one < 2; one++) {
      const x = mid - 130 + wrap(t * (3 + one * 1.4) + one * 140, 260);
      const y = level + 5 + one * 5 + Math.sin(t * 1.3 + one) * 0.8;
      const s = 0.7 + one * 0.4;
      field.shape([[x - 9 * s, y - 3 * s], [x + 9 * s, y - 3 * s], [x + 6 * s, y], [x - 6 * s, y]], tone("#7a4430"));
      field.shape([[x + 1, y - 21 * s], [x + 1, y - 4 * s], [x + 9 * s, y - 4 * s]], tone("#ffffff"));
      field.shape([[x - 1, y - 18 * s], [x - 1, y - 4 * s], [x - 7 * s, y - 4 * s]], tone(one ? "#e8604c" : "#f0c860"));
      if (night > 0.4) field.glow(x, y - 6, 9, LAMP, night * 0.7);
    }
    // Now and then something breathes out there.
    const comes = wrap(t, 47);
    if (comes < 8) {
      const x = mid - 48 + comes * 3;
      const up = Math.sin((comes / 8) * Math.PI);
      const y = level + 21;
      for (let column = -13; column <= 13; column++) for (let row = 0; row < up * 9 * Math.sqrt(1 - (column / 13) ** 2); row++) field.put(x + column, y - row, tone("#34506c"));
      if (comes > 2.4 && comes < 5) for (let drop = 0; drop < 22; drop++) {
        const age = wrap(t * 1.6 + drop / 22, 1);
        field.put(x + 6 + (drop % 2 ? 1 : -1) * age * 6, y - 9 - Math.sin(age * Math.PI * 0.8) * 13, foam);
      }
    }
  }

  private water(field: Field, t: number, mid: number, night: number, tone: (hex: string) => Paint, from: number, to: number, far: number): void {
    const { level, sill, width } = this;
    const quay = level + 14;
    // Every window has somebody up late behind it, and the water has all of them twice.
    this.lit(field, t, night, mid, far);
    for (let y = quay; y < sill; y++) {
      const mirror = quay - (y - quay) * 2 - 1;
      const shift = Math.sin(y * 1.4 + t * 2.2) * (1 + (y - quay) * 0.12);
      for (let x = from; x < to; x++) {
        const one = field.at(clamp(Math.round(x + shift), 0, width - 1), mirror);
        const light = Math.sin(x / 11 + y * 0.9 + t * 1.3) > 0.9;
        field.cells[y * field.width + x] = mix(one, light ? tone("#b8dcd8") : tone("#2c5c5c"), light ? 0.5 : 0.46);
      }
    }
    for (let one = 0; one < 2; one++) {
      const to = one ? -1 : 1;
      const x = mid - to * 170 + to * wrap(t * (11 - one * 3) + one * 190, 400);
      const y = quay + 9 + one * 6 + Math.sin(t * 1.4 + one) * 0.6;
      field.shape([[x - 27, y - 5], [x + 27, y - 5], [x + 22, y + 2], [x - 22, y + 2]], tone(one ? "#2c5a4c" : "#a83c34"));
      field.run(x - 27, x + 27, y - 5, tone("#f4ead0"));
      field.rect(x - 15, y - 13, 26, 8, tone(one ? "#e8d8b0" : "#f0e4cc"));
      field.rect(x - 17, y - 14, 30, 2, tone("#5a4038"));
      for (const pane of [-11, -3, 5]) field.rect(x + pane, y - 11, 4, 4, night > 0.3 ? LAMP : tone("#6a94a8"));
      // Tulips on the roof, and somebody at the helm.
      for (let bloom = 0; bloom < 6; bloom++) {
        field.rect(x - 13 + bloom * 4, y - 17, 1, 3, tone("#4a9450"));
        field.rect(x - 14 + bloom * 4, y - 19, 3, 2, tone(["#f0506c", "#ffd34d", "#f8f4ec"][(bloom + one) % 3]!));
      }
      field.rect(x - to * 20, y - 12, 4, 7, tone("#3c5a8c"));
      field.disc(x - to * 20 + 2, y - 14, 2.4, tone("#f4c8a0"));
      if (night > 0.3) field.glow(x + to * 24, y - 8, 14, LAMP, night * 0.8);
      field.tint(x - to * 30, y + 2, WHITE, 0.6);
    }
    const bx = mid - 130 + wrap(t * 16, 330);
    const by = level + 9;
    for (const wheel of [-4, 4]) field.ring(bx + wheel, by - 3, 3, tone("#2a2430"));
    field.line(bx - 4, by - 3, bx + 1, by - 7, tone("#e8b43c"));
    field.line(bx + 1, by - 7, bx + 4, by - 3, tone("#e8b43c"));
    field.rect(bx - 1, by - 13, 3, 6, tone("#d84a6a"));
    field.disc(bx + 1, by - 15, 2, tone("#f4c8a0"));
  }
  /** It falls outside, and what of it hits the glass takes its time. */
  private rain(field: Field, t: number, much: number, from: number, to: number, ink: Paint): void {
    const { top, sill } = this;
    for (let drop = 0; drop < 70 * much; drop++) {
      const y = top + wrap(hash(drop, 44) * 300 + t * 260, sill - top);
      const x = from + wrap(hash(drop, 45) * 400 - y * 0.2, to - from);
      for (let row = 0; row < 7; row++) field.tint(x - row * 0.2, y + row, ink, 0.55);
    }
    for (let drop = 0; drop < 34 * much; drop++) {
      const age = wrap(t * (0.05 + hash(drop, 46) * 0.1) + hash(drop, 47), 1);
      const x = from + hash(drop, 48) * (to - from) + Math.sin(age * 20 + drop) * 1.4;
      const y = top + (age * 1.3 - 0.1 + Math.floor(age * 9) * 0.02) * (sill - top);
      field.rect(x, y, 2, 3, mix(ink, WHITE, 0.5));
      for (let row = 1; row < 13; row++) field.tint(x + 0.5, y - row, WHITE, 0.24 * (1 - row / 13));
    }
  }

  /** Over them, for a day: the study of whoever could never decide where to live. */
  private aloft(field: Field, t: number, mid: number, night: number, tone: (hex: string) => Paint, [light, body, shade]: readonly [Paint, Paint, Paint]): void {
    const { level, sill, top, seed } = this;
    const deck = (y: number, size: number, pace: number, which: number, mixes: number) => {
      for (let one = 0; one < 9; one++) {
        const x = mid - 190 + wrap(one * 44 + hash(one, which) * 20 - t * pace, 396);
        cloud(field, x, y + hash(one, which + 1) * 6, size * (0.8 + hash(one, which + 2) * 0.5), one * 7 + which, mix(light, shade, mixes), mix(body, shade, mixes), shade);
      }
    };
    deck(level - 12, 15, 3, 60, 0.5);
    // An island, that has come loose from somewhere.
    const ix = mid - 170 + wrap(200 - t * 2.4, 380);
    const iy = level - 34 + Math.sin(t * 0.4) * 3;
    field.shape([[ix - 26, iy], [ix + 26, iy], [ix + 10, iy + 15], [ix + 2, iy + 25], [ix - 12, iy + 13]], tone("#8a6a54"));
    field.shape([[ix - 26, iy], [ix - 4, iy], [ix + 2, iy + 25], [ix - 12, iy + 13]], tone("#a88870"));
    field.oval(ix, iy, 27, 4, tone("#7cc060"));
    field.rect(ix - 12, iy - 13, 13, 12, tone("#fff4e0"));
    field.shape([[ix - 15, iy - 12], [ix + 4, iy - 12], [ix - 5, iy - 21]], tone("#d8583c"));
    field.rect(ix - 7, iy - 7, 4, 6, night > 0.3 ? LAMP : tone("#6a8ca8"));
    field.rect(ix + 12, iy - 12, 2, 11, tone("#7a5238"));
    field.disc(ix + 13, iy - 14, 6, tone("#58a850"));
    for (let row = 0; row < 26; row++) field.tint(ix + 20 + Math.sin(row + t * 8) * 0.6, iy + 2 + row, tone("#c8f0ff"), 0.8 - row / 34);
    deck(level + 2, 22, 7, 70, 0.25);
    // A whale, with a village on it. They get along.
    const goes = wrap(t * 7 + hash(seed, 9) * 300, 620);
    const x = mid - 200 + goes;
    if (goes < 420) {
      const y = level - 22 + Math.sin(t * 0.6) * 6;
      const [skin, belly, dark] = [tone("#4c7aa8"), tone("#cfe4f0"), tone("#345a84")];
      const tail = Math.sin(t * 1.4) * 5;
      field.line(x - 34, y, x - 58, y - 4 + tail, skin, 8);
      field.shape([[x - 56, y - 4 + tail], [x - 72, y - 14 + tail * 1.6], [x - 66, y - 2 + tail], [x - 72, y + 8 + tail * 1.6]], dark);
      field.oval(x, y, 41, 15, skin);
      field.oval(x + 8, y + 7, 31, 7.6, belly);
      for (let fold = 0; fold < 4; fold++) field.run(x + 2, x + 34, y + 5 + fold * 2.4, mix(belly, skin, 0.35));
      field.oval(x - 4, y - 7, 26, 5, mix(skin, WHITE, 0.2));
      field.shape([[x + 2, y + 9], [x + 14, y + 9], [x - 4, y + 21 + Math.sin(t * 1.4) * 4]], dark);
      field.disc(x + 28, y + 1, 1.8, DARK);
      for (const [dx, tall, hex] of [[-16, 8, "#e87c58"], [-6, 11, "#f0c860"], [5, 8, "#f4f0e4"], [13, 7, "#8cc0a0"]] as const) {
        field.rect(x + dx, y - 13 - tall, 8, tall + 1, tone(hex));
        field.shape([[x + dx - 1, y - 13 - tall], [x + dx + 9, y - 13 - tall], [x + dx + 4, y - 18 - tall]], tone("#7a4a4c"));
        field.rect(x + dx + 3, y - 10 - tall, 2, 3, night > 0.3 ? LAMP : tone("#4a5a74"));
      }
    }
    for (let one = 0; one < 3; one++) {
      const bx = mid + 190 - wrap(t * (4 + one) + one * 130, 390);
      const by = top + 26 + one * 13 + Math.sin(t * 0.5 + one * 2) * 5;
      const ink = ["#e8584c", "#f0b43c", "#5a9ad0"][one]!;
      field.oval(bx, by, 7, 8, tone(ink));
      field.oval(bx, by, 2.4, 8, tone("#fff4e0"));
      field.rect(bx - 2, by + 11, 5, 4, tone("#8a5c38"));
      for (const line of [-4, 4]) field.line(bx + line, by + 6, bx + line * 0.4, by + 11, tone("#5a4038"));
      if (night > 0.2) field.glow(bx, by + 4, 14, EMBER, night * (0.4 + 0.3 * Math.sin(t * 5 + one)));
    }
    deck(sill - 4, 30, 15, 80, 0);
  }
}
/** Somebody on the ledge, for so long now. */
export interface Caller {
  readonly since: number;
  readonly odd: boolean;
}
const kindOf = (key: number): number => Math.floor(hash(key, 9) * 5);
