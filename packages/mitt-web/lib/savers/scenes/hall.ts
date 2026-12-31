import { clamp, dither, Field, hash, mix, noise, paint, paints, picture, rough, wrap, type Paint } from "../field";
import { letters } from "../letters";
import { hourAt, stars, stopsOf, sunAndMoon } from "../light";


// Where the belt goes round: the same counter every day, and every day
// something else behind those who sit at it. One day that is a garden, and
// one day the sea, from below.

export type View = "garden" | "snow" | "sea" | "alley" | "train" | "harbour";
interface Look {
  readonly view: View;
  /** The posts and beams, and the wall under the window. */
  readonly wood: readonly [lit: Paint, body: Paint, dim: Paint];
  readonly wall: readonly [Paint, Paint];
  /** What hangs over it, and the lamps. */
  readonly cloth: Paint;
  readonly lamp: Paint;
}
const look = (view: View, wood: readonly string[], wall: readonly string[], cloth: string, lamp: string): Look => ({ view, wood: paints(...wood) as unknown as Look["wood"], wall: paints(...wall) as unknown as Look["wall"], cloth: paint(cloth), lamp: paint(lamp) });
export const HALLS: ReadonlyArray<Look> = [
  look("garden", ["#e8c89c", "#cfa878", "#9c7850"], ["#f0e4cc", "#d8c8a8"], "#34508c", "#fff0d0"),
  look("sea", ["#8ab4b8", "#5f8f98", "#3c6670"], ["#2c5a68", "#224852"], "#e8f0ec", "#a8f0e8"),
  look("alley", ["#6a4a3c", "#4c342c", "#30201c"], ["#5c3a34", "#48302c"], "#c8403c", "#ff6a4a"),
  look("snow", ["#a87850", "#845a3a", "#5c3e28"], ["#e8dccc", "#cdbca4"], "#7a3450", "#ffd890"),
  look("train", ["#c8ccd4", "#a0a6b4", "#707888"], ["#3f7a5c", "#306048"], "#e8b43c", "#fff4d8"),
  look("harbour", ["#f4f4f0", "#d8dcdc", "#a4b0b8"], ["#4a88b0", "#386c90"], "#3c8a9c", "#fff0d0"),
];

const WHITE = paint("#ffffff");
const DARK = paint("#1c1622");
const NIGHT = paint("#121a40");
const [PINK, PINK_LIT, PINK_DIM] = paints("#f8b4c8", "#ffe0ea", "#dc8aa8") as [Paint, Paint, Paint];

export class Hall {
  readonly look: Look;
  private readonly frame: Field;
  private readonly far: Field;
  /** From where to where one sees out. */
  readonly top: number;
  readonly sill: number;
  private readonly level: number;

  constructor(
    private readonly width: number,
    private readonly height: number,
    readonly edge: number,
    private readonly margin: number,
    private readonly seed: number,
    readonly index: number,
  ) {
    this.look = HALLS[index]!;
    this.sill = edge - 38;
    this.top = this.sill - (height > width ? 156 : Math.min(108, edge - 56));
    this.level = Math.round(this.sill - (this.look.view === "sea" ? 0 : 34));
    this.far = picture(width + margin * 2, this.sill + 2, (field) => this.build(field));
    this.frame = picture(width + margin * 2, height, (field) => this.join(field));
  }

  // ── What is outside, as far as it keeps still ───────────────────────────

  private build(field: Field): void {
    const { level, sill, top, seed } = this;
    const { width } = field;
    const ridge = (base: number, high: number, long: number, colour: Paint, lit: Paint, which: number) => {
      for (let x = 0; x < width; x++) {
        const y = base - high * rough(x / long, which + seed);
        for (let row = Math.floor(y); row < base; row++) field.put(x, row, row < y + 2 ? lit : colour);
      }
    };
    const peak = (x: number, high: number, half: number) => {
      for (let row = 0; row < high; row++) {
        const share = row / high;
        const wide = half * (0.09 + 0.91 * share ** 1.35);
        const snow = 0.36 + Math.sin(row) * 0.03;
        for (let column = -Math.floor(wide); column <= wide; column++) {
          const zig = share < snow + (hash(Math.floor((column + 200) / 5), 3) - 0.5) * 0.2;
          field.put(x + column, level - high + row, zig ? (column > wide * 0.2 ? paint("#c8d8f0") : WHITE) : column > wide * 0.2 ? paint("#6a80b0") : paint("#8aa0cc"));
        }
      }
    };
    switch (this.look.view) {
      case "garden": {
        peak(width * 0.62, 62, 130);
        ridge(level, 20, 34, paint("#7aa878"), paint("#98c090"), 1);
        // A pond, with a bridge that one could go over.
        for (let y = level; y < sill + 2; y++) for (let x = 0; x < width; x++) field.put(x, y, dither(x, y) > 0.7 + Math.sin(x / 9 + y) * 0.2 ? paint("#8ac8d4") : paint("#5fa8bc"));
        const bridge = width * 0.42;
        for (let x = -54; x <= 54; x++) {
          const y = level + 14 - Math.cos((x / 54) * 1.4) * 22 + 4;
          field.rect(bridge + x, y, 1, 4, paint("#d0442c"));
          field.rect(bridge + x, y - 11, 1, 2, paint("#e8644a"));
          if (x % 12 === 0) field.rect(bridge + x, y - 11, 2, 12, paint("#a8301c"));
        }
        for (const at of [0.08, 0.26, 0.55, 0.83, 0.97]) this.cherry(field, width * at, level + 12 + hash(at * 100, 2) * 12, 1 + hash(at * 100, 3) * 0.4);
        return;
      }
      case "snow": {
        ridge(level, 66, 46, paint("#b8cce4"), WHITE, 3);
        ridge(level + 4, 30, 30, paint("#dce8f4"), WHITE, 5);
        for (let tree = 0; tree < 17; tree++) {
          const [x, foot, tall] = [hash(tree, 7) * width, level + 2 + hash(tree, 8) * 10, 20 + hash(tree, 9) * 26];
          field.rect(x - 1, foot - 4, 3, 5, paint("#4a3428"));
          for (let tier = 0; tier < 4; tier++) {
            const y = foot - 3 - tier * tall * 0.2;
            const half = tall * 0.32 * (1 - tier * 0.2);
            field.shape([[x - half, y], [x + half, y], [x, y - tall * 0.4]], paint("#2f5a50"));
            field.shape([[x - half * 0.8, y - 1], [x - half * 0.1, y - 1], [x, y - tall * 0.4]], paint("#eef6fc"));
          }
        }
        for (let y = level + 6; y < sill + 2; y++) field.run(0, width, y, paint("#f0f6fc"));
        // Water that is warm, whatever the weather.
        const spring = width * 0.5;
        field.oval(spring, sill - 6, 116, 15, paint("#7a7468"));
        field.oval(spring, sill - 5, 109, 12, paint("#4c98a8"));
        field.oval(spring - 8, sill - 7, 90, 7, paint("#74bcc4"));
        for (let stone = 0; stone < 26; stone++) {
          const way = (stone / 26) * Math.PI * 2;
          field.oval(spring + Math.cos(way) * 114, sill - 6 + Math.sin(way) * 14, 8 + hash(stone, 4) * 5, 5, stone % 3 ? paint("#8a8478") : paint("#6a645c"));
          if (Math.sin(way) < 0.2) field.oval(spring + Math.cos(way) * 114, sill - 9 + Math.sin(way) * 14, 6 + hash(stone, 4) * 4, 2, WHITE);
        }
        return;
      }
      case "sea": {
        for (let y = 0; y < sill + 2; y++) for (let x = 0; x < width; x++) {
          const down = (y - top) / (sill - top);
          field.put(x, y, mix(paint("#3aa8c8"), paint("#0f3a68"), clamp(Math.floor((down + (dither(x, y) - 0.5) * 0.12) * 12) / 12)));
        }
        ridge(sill + 2, 40, 40, paint("#164a72"), paint("#1c5a84"), 4);
        ridge(sill + 2, 18, 26, paint("#c8b088"), paint("#e8d4a8"), 6);
        for (let one = 0; one < 34; one++) {
          const [x, foot, tall] = [hash(one, 11) * width, sill - hash(one, 12) * 8, 10 + hash(one, 13) * 20];
          const [ink, lit] = [paints("#e86a7a", "#f0a04a", "#c06ad0", "#f0d060", "#6ad0a8")[one % 5]!, paints("#ffa8b0", "#ffd090", "#e4a4f0", "#fff0a0", "#a8f4d4")[one % 5]!];
          if (one % 3 === 0) for (let arm = -2; arm <= 2; arm++) field.line(x, foot, x + arm * tall * 0.3, foot - tall * (1 - Math.abs(arm) * 0.16), arm < 0 ? lit : ink, 3);
          else if (one % 3 === 1) {
            field.oval(x, foot - 4, tall * 0.5, tall * 0.36, ink);
            for (let fold = 0; fold < 4; fold++) field.line(x - tall * 0.3 + fold * tall * 0.2, foot - 2, x - tall * 0.2 + fold * tall * 0.16, foot - 6, lit);
          } else for (let tube = 0; tube < 3; tube++) {
            field.rect(x + tube * 6, foot - tall * (0.5 + tube * 0.16), 5, tall * (0.5 + tube * 0.16), ink);
            field.oval(x + tube * 6 + 2, foot - tall * (0.5 + tube * 0.16), 3, 1.6, lit);
          }
        }
        return;
      }
      case "alley": {
        for (let y = top; y < sill + 2; y++) field.run(0, width, y, y < level + 18 ? paint("#2a2440") : paint("#1c1a30"));
        for (let house = 0, x = -10; x < width; house++) {
          const [wide, tall] = [46 + hash(house, 21) * 40, 60 + hash(house, 22) * 50];
          const [body, lit] = [paints("#3c3454", "#4a3a4c", "#343e5c", "#40304a")[house % 4]!, paints("#50466c", "#5e4a60", "#465274", "#54405e")[house % 4]!];
          field.rect(x, level + 18 - tall, wide - 2, tall, body);
          field.rect(x, level + 18 - tall, 2, tall, lit);
          for (let row = level + 24 - tall; row < level - 12; row += 13) for (let column = 7; column < wide - 12; column += 14) field.rect(x + column, row, 8, 7, hash(row, column + house) > 0.45 ? paint("#ffd88a") : paint("#242038"));
          // Every one of them has something open.
          field.rect(x + 5, level - 6, wide - 12, 24, paint("#ffb860"));
          field.rect(x + 5, level - 6, wide - 12, 5, paints("#d84a3c", "#3c7ac0", "#4aa06a", "#e0a030")[(house + 1) % 4]!);
          for (let flap = 0; flap < (wide - 12) / 8; flap++) field.rect(x + 5 + flap * 8, level - 1, 7, 7, paints("#d84a3c", "#3c7ac0", "#4aa06a", "#e0a030")[(house + 1) % 4]!);
          x += wide;
        }
        return;
      }
      case "harbour": {
        ridge(level, 26, 60, paint("#7a9cb8"), paint("#9cbcd0"), 2);
        for (let y = level; y < sill + 2; y++) for (let x = 0; x < width; x++) field.put(x, y, dither(x + Math.floor(Math.sin(y) * 9), y) > 0.78 ? paint("#7ec4dc") : paint("#3f94bc"));
        const light = width * 0.8;
        field.shape([[light - 26, level + 6], [light + 30, level + 6], [light + 16, level - 6], [light - 12, level - 6]], paint("#6a6a64"));
        field.shape([[light - 7, level - 4], [light + 9, level - 4], [light + 6, level - 52], [light - 4, level - 52]], WHITE);
        for (const row of [14, 32]) field.rect(light - 6, level - row, 13, 8, paint("#e05040"));
        field.rect(light - 6, level - 60, 13, 8, paint("#40586c"));
        field.shape([[light - 7, level - 60], [light + 8, level - 60], [light, level - 68]], paint("#e05040"));
        return;
      }
      case "train":
        // All of this goes by, and is painted as it does.
        return;
    }
  }
  private cherry(field: Field, x: number, foot: number, s: number): void {
    const [bark, bright] = paints("#5a3c34", "#7a5648") as [Paint, Paint];
    field.line(x, foot, x + 3 * s, foot - 26 * s, bark, 5);
    field.line(x + 2, foot - 16 * s, x - 14 * s, foot - 34 * s, bark, 3);
    field.line(x + 3 * s, foot - 24 * s, x + 18 * s, foot - 38 * s, bark, 3);
    field.line(x - 1, foot, x + 2 * s, foot - 26 * s, bright);
    for (let puff = 0; puff < 26; puff++) {
      const way = hash(puff, 31 + Math.floor(x)) * Math.PI * 2;
      const far = Math.sqrt(hash(puff, 32 + Math.floor(x)));
      const [px, py] = [x + 2 * s + Math.cos(way) * far * 28 * s, foot - 40 * s + Math.sin(way) * far * 14 * s];
      field.oval(px, py + 1, 8 * s, 5.4 * s, PINK_DIM);
      field.oval(px, py, 7.4 * s, 4.8 * s, PINK);
      field.oval(px - 2 * s, py - 2 * s, 3.4 * s, 1.8 * s, PINK_LIT);
    }
  }

  /** The house round it. Where one sees out there is nothing in this picture. */
  private join(field: Field): void {
    const { top, sill, height } = this;
    const { wood: [lit, body, dim], wall: [plain, shade], view } = this.look;
    const { width } = field;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (y >= top && y < sill) continue;
      let colour: Paint;
      if (y < top) {
        // Boards over one's head.
        const row = Math.floor((top - y) / 17);
        colour = wrap(top - y, 17) < 1 ? dim : hash(Math.floor(x / 47) + row * 31, row) > 0.5 && dither(x, y) > 0.6 ? lit : body;
      } else if (y < this.edge + 34) colour = wrap(x, 24) < 1 ? shade : dither(x, y) > 0.86 - (y - sill) * 0.004 ? shade : plain;
      else colour = wrap(x + (Math.floor((y - this.edge - 34) / 24) % 2) * 40, 80) < 1 || wrap(y - this.edge - 34, 24) < 1 ? paint("#2c2430") : mix(paint("#4a3c44"), DARK, clamp((y - this.edge - 34) / (height - this.edge)) * 0.5);
      field.cells[y * width + x] = colour;
    }
    // The beam over the window, with what there is to eat written on it.
    field.rect(0, top - 6, width, 9, body);
    field.rect(0, top - 6, width, 1, lit);
    field.rect(0, top + 2, width, 2, dim);
    field.rect(0, sill - 3, width, 7, body);
    field.rect(0, sill - 3, width, 1, lit);
    field.rect(0, sill + 3, width, 2, dim);
    const mid = width / 2;
    for (const post of [-2, -1, 0, 1, 2, 3]) {
      const x = mid - 78 + post * 156;
      field.rect(x - 4, 0, 9, sill + 6, body);
      field.rect(x - 4, 0, 2, sill + 6, lit);
      field.rect(x + 4, 0, 1, sill + 6, dim);
    }
    if (view === "train") for (let bay = -2; bay < 4; bay++) for (let y = top; y < top + 10; y++) for (let x = 0; x < 10; x++) for (const side of [0, 1]) if (Math.hypot(10 - x, 10 - (y - top)) > 10) field.put(side ? mid - 78 + bay * 156 + 151 - x : mid - 73 + bay * 156 + x, y, body);
    if (top < 60) return;
    // Under a high ceiling there is room for bottles, and for a fish.
    for (const shelf of [Math.round(top * 0.42), Math.round(top * 0.78)]) {
      field.rect(0, shelf, width, 4, dim);
      field.rect(0, shelf, width, 1, lit);
      for (let bottle = 0, x = 8; x < width; bottle++, x += 13 + hash(bottle, shelf) * 7) {
        if (Math.abs(wrap(x - mid + 78, 156)) < 14) continue;
        const [tall, ink] = [18 + hash(bottle, shelf + 1) * 9, paints("#3c6a4a", "#5a3a2c", "#e8e0d0", "#4a6a9a", "#a83c3c", "#c8a04a")[Math.floor(hash(bottle, shelf + 2) * 6)]!];
        field.rect(x - 4, shelf - tall * 0.7, 9, tall * 0.7, ink);
        field.rect(x - 4, shelf - tall * 0.7, 2, tall * 0.7, mix(ink, WHITE, 0.4));
        field.rect(x - 1, shelf - tall, 3, tall * 0.34, mix(ink, DARK, 0.2));
        field.rect(x - 3, shelf - tall * 0.5, 7, 6, paint("#f8f0dc"));
        field.rect(x - 1, shelf - tall * 0.5 + 2, 3, 2, paint("#c8403c"));
      }
    }
  }

  // ── And what doesn't ────────────────────────────────────────────────────

  paint(field: Field, { t, side, day, much }: { t: number; side: number; day: number; /** How much of a storm there is of whatever falls there. */ much: number }): void {
    const { width, margin, top, sill, level, frame, far } = this;
    const { view, lamp, cloth } = this.look;
    const hour = hourAt(day);
    const left = Math.round(margin + side);
    const night = hour.night;
    const wash = { wash: NIGHT, share: view === "alley" ? 0 : night * 0.62 };
    if (view !== "sea") {
      field.sky(stopsOf(hour), top - 30, level + 6);
      stars(field, t, night, { bottom: level - 6, seed: 3 });
      sunAndMoon(field, day, level + 4);
    }
    if (view === "train") this.ride(field, t, night);
    else field.stamp(far, -left, 0, wash);
    const mid = width / 2 - side;
    switch (view) {
      case "garden": {
        // Those who live in the pond, and one who would like to eat them.
        for (let carp = 0; carp < 5; carp++) {
          const way = t * (0.16 + carp * 0.02) + carp * 1.9;
          const [x, y] = [mid + Math.sin(way) * 170 + carp * 20 - 40, level + 14 + Math.sin(way * 2.3) * 7 + carp * 2];
          const to = Math.cos(way) > 0 ? 1 : -1;
          field.oval(x, y, 7, 2.6, carp % 2 ? paint("#f0703c") : WHITE);
          field.oval(x + to * 2, y - 1, 2.6, 1.4, carp % 2 ? WHITE : paint("#e8502c"));
          field.shape([[x - to * 6, y], [x - to * 12, y - 3], [x - to * 12, y + 3]], paint("#ffc8a0"));
        }
        const hx = mid + 118;
        const bends = wrap(t, 14) < 2 ? Math.sin((wrap(t, 14) / 2) * Math.PI) : 0;
        field.line(hx, level + 24, hx, level + 8, paint("#4a4a58"), 1);
        field.line(hx + 4, level + 22, hx + 4, level + 8, paint("#4a4a58"), 1);
        field.oval(hx, level + 2, 10, 5, WHITE);
        field.line(hx + 7, level, hx + 13 + bends * 4, level - 14 + bends * 16, WHITE, 3);
        field.disc(hx + 14 + bends * 4, level - 15 + bends * 18, 2.6, WHITE);
        field.line(hx + 16 + bends * 4, level - 15 + bends * 18, hx + 26 + bends * 2, level - 13 + bends * 26, paint("#f0a83c"), 2);
        this.falls(field, t, 60 + much * 90, (x, y, one) => field.rect(x, y, one % 2 ? 2 : 1, 1, one % 3 ? PINK : PINK_LIT), 16);
        break;
      }
      case "snow": {
        for (let bather = 0; bather < 3; bather++) this.monkey(field, mid - 48 + bather * 46 + Math.sin(t * 0.3 + bather) * 4, sill - 10 + Math.sin(t * 1.1 + bather * 2), t, bather);
        for (let puff = 0; puff < 16; puff++) {
          const age = wrap(t * 0.13 + puff / 16, 1);
          const [x, y, r] = [mid - 90 + wrap(puff * 47, 180) + Math.sin(t * 0.5 + puff) * 8, sill - 10 - age * 54, 5 + age * 12];
          for (let row = -r; row <= r; row++) for (let column = -r; column <= r; column++) if (column * column + row * row < r * r && dither(Math.round(x + column), Math.round(y + row)) > 0.45 + age * 0.5) field.tint(x + column, y + row, WHITE, 0.5);
        }
        this.falls(field, t, 90 + much * 140, (x, y, one) => field.rect(x, y, one % 4 ? 1 : 2, one % 4 ? 1 : 2, WHITE), 22);
        break;
      }
      case "sea":
        this.under(field, t, mid, night);
        break;
      case "alley": {
        for (let sign = 0; sign < 7; sign++) {
          const x = mid - 260 + sign * 84 + hash(sign, 41) * 20;
          const on = hash(sign, Math.floor(t * 2)) > 0.04 && !(sign === 3 && Math.sin(t * 23) > 0.7 && wrap(t, 9) < 2);
          const ink = paints("#ff5a8a", "#5ae0ff", "#ffd04a", "#8aff9a", "#ff8a4a", "#c08aff", "#ff5a5a")[sign]!;
          const colour = on ? ink : mix(ink, DARK, 0.6);
          const y = top + 34 + hash(sign, 42) * 16;
          field.rect(x - 9, y, 18, 32, DARK);
          for (const [bx, by, w, h] of [[-9, 0, 18, 1], [-9, 31, 18, 1], [-9, 0, 1, 32], [8, 0, 1, 32]] as const) field.rect(x + bx, y + by, w, h, colour);
          if (sign % 3 === 0) letters(field, ["TEA", "BAR", "ICE"][sign / 3]!, Math.round(x) - 1, y + 6, colour, 1, true);
          else if (sign % 3 === 1) {
            field.oval(x - 1, y + 15, 5, 3, colour);
            field.shape([[x + 3, y + 15], [x + 7, y + 11], [x + 7, y + 19]], colour);
          } else {
            field.ring(x, y + 13, 5, colour);
            field.line(x, y + 18, x, y + 26, colour);
          }
          if (on) field.glow(x, y + 16, 34, ink, 0.4);
          // And once more, in the wet street.
          if (on) for (let row = 0; row < 16; row++) if (dither(x, row + Math.floor(t * 6)) > 0.3) field.run(x - 6 + Math.sin(row + t * 4) * 3, x + 6 + Math.sin(row + t * 4) * 3, level + 20 + row, mix(ink, DARK, 0.45 + row * 0.03));
        }
        for (let one = 0; one < 5; one++) {
          const way = one % 2 ? 1 : -1;
          const x = wrap(way * t * (13 + one * 2) + one * 170, width + 160) - 80;
          const step = Math.sin(t * 7 + one);
          const y = level + 32;
          const ink = paints("#e8a83c", "#e0607a", "#6ab0e0", "#8ad08a", "#e8e4f0")[one]!;
          field.line(x, y - 14, x + step * 4, y, DARK, 2);
          field.line(x, y - 14, x - step * 4, y, DARK, 2);
          field.rect(x - 4, y - 28, 9, 16, paint("#3c3850"));
          field.shape([[x - 16, y - 29], [x + 16, y - 29], [x + 8, y - 40], [x - 8, y - 40]], ink);
          field.line(x, y - 42, x, y - 20, DARK);
          for (const rib of [-8, 0, 8]) field.line(x + rib, y - 29, x + rib * 0.4, y - 40, mix(ink, DARK, 0.3));
        }
        if (much > 0.02) this.falls(field, t, 80 + much * 160, (x, y) => field.line(x, y, x - 1, y + 5, paint("#9ab8e8")), 210);
        break;
      }
      case "harbour": {
        for (let row = level + 3; row < sill; row += 5) for (let dash = 0; dash < 9; dash++) {
          const x = wrap(dash * 71 + row * 13 + Math.sin(t * 0.8 + row) * 9 - side, width + 40) - 20;
          field.run(x, x + 7 + (row - level) * 0.3, row, paint("#c8ecf4"));
        }
        for (let ship = 0; ship < 3; ship++) {
          const x = wrap(t * (4 + ship * 2) * (ship % 2 ? -1 : 1) + ship * 260, width + 300) - 150;
          const y = level + 6 + ship * 9 + Math.sin(t * 1.3 + ship) * 1.4;
          const to = ship % 2 ? -1 : 1;
          const s = 1 + ship * 0.34;
          field.shape([[x - 22 * s, y - 5 * s], [x + 22 * s, y - 5 * s], [x + (14 + to * 2) * s, y + 3 * s], [x - (14 - to * 2) * s, y + 3 * s]], paints("#e05040", "#3a6a9c", "#e8b440")[ship]!);
          field.rect(x - 22 * s, y - 6 * s, 44 * s, 2, WHITE);
          field.rect(x - to * 8 * s - 6 * s, y - 15 * s, 12 * s, 9 * s, WHITE);
          field.rect(x - to * 8 * s - 4 * s, y - 13 * s, 3 * s, 3 * s, night > 0.4 ? paint("#ffd870") : paint("#5a8aac"));
          field.rect(x - to * 8 * s + 1 * s, y - 13 * s, 3 * s, 3 * s, night > 0.4 ? paint("#ffd870") : paint("#5a8aac"));
          field.line(x + to * 8 * s, y - 5 * s, x + to * 8 * s, y - 26 * s, paint("#5a4a44"));
          field.line(x + to * 8 * s, y - 25 * s, x + to * 20 * s, y - 6 * s, paint("#5a4a44"));
        }
        for (let gull = 0; gull < 6; gull++) {
          const [x, y] = [wrap(t * (17 + gull * 3) + gull * 110, width + 80) - 40, top + 34 + gull * 7 + Math.sin(t * 0.9 + gull * 2) * 8];
          const flap = Math.sin(t * 7 + gull * 2) * 3;
          field.line(x - 6, y - flap, x, y, WHITE);
          field.line(x, y, x + 6, y - flap, WHITE);
        }
        const lx = Math.round(-left + far.width * 0.8);
        if (night > 0.3) {
          field.glow(lx, level - 56, 20, paint("#fff0b0"), night);
          const way = t * 0.8;
          for (let step = 8; step < 260; step++) for (let wide = -step * 0.06; wide < step * 0.06; wide++) field.tint(lx + Math.cos(way) * step, level - 56 + wide + Math.abs(Math.sin(way)) * step * 0.04, paint("#fff0b0"), 0.24 * night * (1 - step / 260));
        }
        break;
      }
      case "train":
        break;
    }
    field.stamp(frame, -left, 0, night > 0 ? { wash: NIGHT, share: night * 0.34 } : {});

    // What hangs over the window: a word on five pieces of cloth, over and over.
    const pale = view === "sea" || view === "train";
    for (let piece = -10; piece < 15; piece++) {
      const x = mid - 78 + piece * 31 + 2;
      if (x < -40 || x > width + 10) continue;
      const swing = Math.sin(t * 1.2 + piece * 0.9) * 1.6 + noise(t / 3, piece) * 2 * much;
      const deep = 21;
      for (let row = 0; row < deep; row++) field.run(x + (swing * row) / deep, x + 28 + (swing * row) / deep, top + 3 + row, mix(row > deep - 3 ? mix(cloth, DARK, 0.25) : cloth, NIGHT, night * 0.3));
      letters(field, "SUSHI"[wrap(piece, 5)]!, Math.round(x + 9 + swing * 0.6), top + 7, pale ? paint("#2c4a6a") : WHITE, 3);
    }
    for (const at of [-2, -1, 0, 1, 2, 3]) {
      const x = mid - 78 + at * 156;
      const y = top + 36;
      const sway = Math.sin(t * 0.9 + at) * 2;
      field.line(x, top + 3, x + sway * 0.5, y - 12, DARK);
      if (night > 0.1) field.glow(x + sway, y, 46, lamp, night * 0.75);
      field.oval(x + sway, y, 11, 13, mix(lamp, DARK, 0.22));
      field.oval(x + sway - 1, y, 9.6, 12.4, lamp);
      for (let rib = -9; rib <= 9; rib += 4) field.run(x + sway - 9, x + sway + 8, y + rib, mix(lamp, DARK, 0.14));
      field.rect(x + sway - 5, y - 14, 11, 3, DARK);
      field.rect(x + sway - 5, y + 12, 11, 3, DARK);
      field.rect(x + sway, y + 15, 1, 5, paint("#c8403c"));
      // A fish on it.
      field.oval(x + sway - 1, y, 5, 2.6, paint("#c8403c"));
      field.shape([[x + sway + 3, y], [x + sway + 7, y - 3], [x + sway + 7, y + 3]], paint("#c8403c"));
    }
  }

  private falls(field: Field, t: number, many: number, draw: (x: number, y: number, one: number) => void, fast: number): void {
    const { width, top, sill } = this;
    for (let one = 0; one < many; one++) {
      const down = wrap(hash(one, 51) * (sill - top) + t * fast * (0.7 + hash(one, 52) * 0.6), sill - top);
      draw(wrap(hash(one, 53) * width + Math.sin(t * 0.8 + one) * (fast < 100 ? 7 : 0) + down * (fast < 100 ? 0.4 : -0.2), width), top + down, one);
    }
  }

  private monkey(field: Field, x: number, y: number, t: number, which: number): void {
    const [fur, face] = paints("#a8906c", "#e88a7a") as [Paint, Paint];
    field.oval(x, y + 6, 13, 5, paint("#a4dce0"));
    field.oval(x, y + 2, 9, 7, fur);
    field.oval(x, y - 8, 8.6, 8, fur);
    field.oval(x, y - 6.6, 6, 5.4, face);
    // It has never been so well.
    const shut = wrap(t + which * 2, 7) > 1.4;
    for (const side of [-1, 1]) {
      if (shut) field.line(x + side * 3 - 1, y - 8, x + side * 3 + 1, y - 8, DARK);
      else field.rect(x + side * 3 - 0.5, y - 9, 1, 2, DARK);
      field.oval(x + side * 8.6, y - 8, 1.8, 2.2, face);
    }
    field.rect(x - 1, y - 4, 2, 1, DARK);
    if (which !== 1) {
      field.rect(x - 6, y - 17, 12, 3, WHITE);
      field.rect(x - 4, y - 19, 8, 2, paint("#dce8f4"));
    } else field.oval(x, y - 17, 3, 2.6, paint("#f0a03c"));
  }

  /** From below: all of them look in, and nobody knows what they think of it. */
  private under(field: Field, t: number, mid: number, night: number): void {
    const { top, sill, width, seed } = this;
    for (let ray = 0; ray < 6; ray++) {
      const x = mid - 200 + ray * 80 + Math.sin(t * 0.2 + ray) * 20;
      for (let row = 0; row < sill - top; row += 1) for (let wide = 0; wide < 10 + row * 0.12; wide++) if (dither(Math.round(x + wide - row * 0.4), top + row) > 0.55 + row / 260) field.tint(x + wide - row * 0.4, top + row, paint("#bff4ff"), 0.22 * (1 - night));
    }
    for (let blade = 0; blade < 22; blade++) {
      const x = mid - 330 + blade * 31 + hash(blade, 61) * 14;
      const tall = 26 + hash(blade, 62) * 46;
      let [px, py] = [x, sill];
      for (let step = 1; step <= 8; step++) {
        const [nx, ny] = [x + Math.sin(t * 0.9 + step * 0.5 + blade) * step * 1.3, sill - (tall * step) / 8];
        field.line(px, py, nx, ny, blade % 2 ? paint("#3c9a6a") : paint("#2c7a58"), 3);
        [px, py] = [nx, ny];
      }
    }
    const swim = (x: number, y: number, to: number, s: number, ink: Paint, lit: Paint, stripe?: Paint) => {
      field.shape([[x - to * 7 * s, y], [x - to * 14 * s, y - 5 * s + Math.sin(t * 9 + x) * s], [x - to * 14 * s, y + 5 * s + Math.sin(t * 9 + x) * s]], ink);
      field.oval(x, y, 9 * s, 5 * s, ink);
      field.oval(x - to * s, y - 2 * s, 6 * s, 1.8 * s, lit);
      if (stripe) for (const at of [-2, 3]) field.rect(x + at * s, y - 4 * s, Math.max(1, 1.6 * s), 8 * s, stripe);
      field.disc(x + to * 5 * s, y - s, Math.max(0.6, 1.3 * s), WHITE);
      field.put(x + to * 5.4 * s, y - s, DARK);
    };
    for (let school = 0; school < 3; school++) for (let one = 0; one < 9; one++) {
      const to = school % 2 ? -1 : 1;
      const x = wrap(to * t * (14 + school * 5) + school * 190 + hash(one, 63 + school) * 56, width + 160) - 80;
      const y = top + 34 + school * 17 + hash(one, 66 + school) * 20 + Math.sin(t * 1.4 + one) * 2;
      field.oval(x, y, 3.4, 1.4, paints("#ffd860", "#c8f0ff", "#ff9a7a")[school]!);
      field.rect(x - to * 5, y - 1, 2, 3, paints("#ffd860", "#c8f0ff", "#ff9a7a")[school]!);
    }
    // Two that are curious, and one large and slow.
    for (let one = 0; one < 3; one++) {
      const way = t * (0.13 + one * 0.03) + one * 2.2 + seed;
      const inks = [paints("#ff8a3c", "#ffc890", "#ffffff"), paints("#5a7af0", "#a0b4ff", "#ffe060"), paints("#e85a8a", "#ffa8c4", "#fff0f4")][one]!;
      swim(mid + Math.sin(way) * 190, top + 54 + one * 12 + Math.sin(way * 2.7) * 14, Math.cos(way) > 0 ? 1 : -1, 1.3 + one * 0.3, inks[0]!, inks[1]!, inks[2]);
    }
    const tx = wrap(t * 9 + 40, width + 420) - 180;
    const ty = top + 46 + Math.sin(t * 0.5) * 10;
    const row = Math.sin(t * 1.3) * 9;
    field.line(tx + 14, ty + 4, tx + 26, ty + 16 + row, paint("#6a9a5a"), 6);
    field.line(tx - 14, ty + 4, tx - 26, ty + 10 - row * 0.6, paint("#6a9a5a"), 5);
    field.oval(tx, ty, 25, 13, paint("#4a6a3c"));
    field.oval(tx - 2, ty - 3, 21, 8.6, paint("#7a9a50"));
    for (let plate = 0; plate < 5; plate++) field.ring(tx - 14 + plate * 7, ty - 3 + (plate % 2) * 2, 3.6, paint("#4a6a3c"));
    field.oval(tx + 30, ty - 2, 7, 5, paint("#8ab878"));
    field.put(tx + 33, ty - 3, DARK);
    for (let bubble = 0; bubble < 18; bubble++) {
      const age = wrap(t * 0.16 + hash(bubble, 71), 1);
      field.ring(wrap(hash(bubble, 72) * width - mid, width) + Math.sin(t * 2 + bubble) * 3, sill - age * (sill - top), 1.4 + hash(bubble, 73) * 2, paint("#c8f4ff"));
    }
    if (night > 0.02) {
      for (let y = top; y < sill; y++) for (let x = 0; x < width; x++) field.tint(x, y, paint("#071c40"), night * 0.5);
      for (let one = 0; one < 5; one++) {
        const [x, y] = [mid - 180 + one * 86 + Math.sin(t * 0.3 + one) * 20, top + 40 + one * 9 + Math.sin(t * 0.7 + one * 2) * 14];
        const ink = paints("#8ae8ff", "#ffa8e8", "#c0a8ff", "#a8ffd0", "#ffe0a0")[one]!;
        field.glow(x, y, 22, ink, night * 0.8);
        for (let r = -5; r <= 0; r++) field.run(x - Math.sqrt(Math.max(0, 30 - r * r)), x + Math.sqrt(Math.max(0, 30 - r * r)), y + r, ink);
        for (const arm of [-3, 0, 3]) for (let step = 0; step < 14; step++) field.tint(x + arm + Math.sin(t * 2 + step / 3 + arm) * 2, y + step, ink, 0.8 - step * 0.05);
      }
    }
  }

  /** Fields, woods and villages, and one mountain that stays. */
  private ride(field: Field, t: number, night: number): void {
    const { width, level, sill, top } = this;
    const tone = (hex: string) => mix(paint(hex), NIGHT, night * 0.62);
    const px = width * 0.64 - wrap(t * 0.5, 1200) * 0.16;
    const high = 58;
    const [snow, cold, rock, dim] = ["#ffffff", "#c8d8f0", "#8aa0cc", "#6a80b0"].map(tone) as [Paint, Paint, Paint, Paint];
    for (let row = 0; row < high; row++) {
      const share = row / high;
      const wide = 120 * (0.09 + 0.91 * share ** 1.35);
      field.run(px - wide, px + wide, level - high + row, share < 0.36 ? snow : rock);
      field.run(px + wide * 0.2, px + wide, level - high + row, share < 0.36 ? cold : dim);
    }
    for (const [pace, base, tall, long, hex, lit, which] of [[5, 0, 22, 44, "#8ab094", "#a4c4a8", 1], [13, 6, 17, 30, "#5f9462", "#7cb074", 2]] as const) {
      const [ink, edge] = [tone(hex), tone(lit)];
      for (let x = 0; x < width; x++) {
        const y = Math.round(level + base - tall * rough((x + t * pace) / long, which));
        field.rect(x, y, 1, level + base - y + 1, ink);
        field.put(x, y, edge);
      }
    }
    // Rice, in rows.
    for (let y = level + 6; y < sill; y++) {
      const near = (y - level - 6) / (sill - level - 6);
      const pace = 26 + near * 70;
      for (let x = 0; x < width; x++) {
        const at = wrap(x + t * pace, 150 + near * 90);
        const wet = at < 74 + near * 40;
        field.cells[y * field.width + x] = wet ? (wrap(at, 6 + near * 5) < 1.4 ? PADDY[0] : PADDY[1]) : wrap(at + y * 3, 9) < 3 ? PADDY[2] : PADDY[3];
      }
    }
    if (night > 0) for (let y = level + 6; y < sill; y++) for (let x = 0; x < width; x++) field.tint(x, y, NIGHT, night * 0.62);
    for (let house = 0; house < 5; house++) {
      const x = wrap(house * 190 + hash(house, 81) * 80 - t * 30, 950) - 60;
      const y = level + 11;
      if (x > width + 40) continue;
      field.rect(x - 13, y - 12, 27, 12, tone("#f0e4cc"));
      field.shape([[x - 19, y - 11], [x + 19, y - 11], [x + 11, y - 21], [x - 11, y - 21]], tone(["#5a6a8c", "#8c4a40", "#4a5a58"][house % 3]!));
      field.rect(x - 7, y - 8, 5, 5, night > 0.3 ? paint("#ffd870") : tone("#6a90a8"));
      field.rect(x + 3, y - 8, 5, 5, night > 0.3 ? paint("#ffd870") : tone("#6a90a8"));
    }
    for (let pole = 0; pole < 3; pole++) {
      const x = wrap(pole * 230 - t * 160, 690) - 60;
      field.rect(x, top, 4, sill - top, tone("#4a4248"));
      field.rect(x - 14, top + 40, 32, 3, tone("#4a4248"));
      field.rect(x, top, 1, sill - top, tone("#7a7078"));
    }
    for (const wire of [41, 47]) for (let x = 0; x < width; x++) field.put(x, top + wire + Math.sin((wrap(x + t * 160, 230) / 230) * Math.PI) * 9, tone("#4a4248"));
  }
}
const PADDY = paints("#8ad07a", "#7ab8c8", "#5a9a50", "#78b860") as [Paint, Paint, Paint, Paint];
