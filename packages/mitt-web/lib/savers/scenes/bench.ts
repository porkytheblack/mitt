import { clamp, dither, Field, hash, mix, paint, paints, picture, type Paint } from "../field";
import type { Spot } from "../worker";
import { FISH, NORI, NORI_LIT, PLATES, RICE, RICE_DIM, RICE_LIT, slab, WASABI, type Fish } from "./fare";

// The counter a sushi chef works at, and all that stands on it. Places are
// measured from its far edge, down towards oneself; the belt runs before it.

/** Where things stand. */
export const BENCH = {
  board: [400, 86],
  plate: [400, 78],
  /** What is cut lies here meanwhile, and what was cut off it there. */
  cut: [372, 74],
  cuts: [438, 60],
  water: [318, 92],
  tub: [252, 56],
  nori: [336, 26],
  roe: [372, 22],
  sticks: [408, 20],
  wasabi: [440, 24],
  soy: [462, 34],
  cat: [492, 24],
  knife: [490, 104],
  torch: [522, 96],
  case: [588, 40],
  mat: [572, 104],
  stack: [184, 48],
  pot: [672, 98],
  tree: [122, 62],
  cups: [246, 27],
  stone: [196, 100],
} as const satisfies Readonly<Record<string, Spot>>;
/** The counter from the left to the right. */
export const FROM = 30;
export const TO = 780;
/** How far things stand up over its edge, and where it ends on one's own side. */
const UP = 60;
const DEEP = 122;

const WHITE = paint("#ffffff");
const DARK = paint("#221a20");
const [PALE, PALE_LIT, PALE_DIM, GRAIN] = paints("#e6c898", "#f6e0b8", "#b8925c", "#d8b680") as [Paint, Paint, Paint, Paint];
const [ICE, ICE_LIT, ICE_DIM] = paints("#dceef6", "#ffffff", "#a8c8d8") as [Paint, Paint, Paint];

/** Where in the case each of them lies: four behind and three before. */
export const lies = (fish: Fish): Spot => {
  const index = FISH.indexOf(fish);
  return index < 4 ? [BENCH.case[0] - 50 + index * 33, BENCH.case[1] - 18] : [BENCH.case[0] - 34 + (index - 4) * 33, BENCH.case[1] + 3];
};

export class Bench {
  private readonly still: Field;
  private readonly washed = new Map<number, Field>();

  constructor(
    height: number,
    private readonly edge: number,
    /** What is on the front of it, for the shop it is in today. */
    private readonly front: readonly [Paint, Paint],
    seed: number,
  ) {
    this.still = picture(TO - FROM, UP + Math.max(DEEP + 4, height - edge + 30), (field) => this.build(field, seed));
  }

  private build(field: Field, seed: number): void {
    const at = ([x, y]: Spot): Spot => [x - FROM, y + UP];
    const { width, height } = field;
    const [panel, line] = this.front;
    for (let y = UP; y < height; y++) for (let x = 0; x < width; x++) {
      const down = y - UP;
      let colour: Paint;
      if (down >= DEEP) colour = down < DEEP + 6 ? (down === DEEP ? PALE_LIT : PALE_DIM) : (x + 20) % 34 < 1 ? line : dither(x, y) > 0.9 ? line : panel;
      else {
        // One long piece of light wood, with its grain along it.
        const wave = down * 1.5 + Math.sin(x / 90 + seed) * 5 + Math.sin(x / 31 + down / 9) * 1.2;
        const ring = wave - Math.floor(wave / 9) * 9;
        colour = down < 2 ? PALE_LIT : ring < 0.9 ? GRAIN : ring < 2.2 && dither(x, y) > 0.6 ? GRAIN : hash(Math.floor(x / 9), y) > 0.985 ? PALE_LIT : PALE;
      }
      field.cells[y * width + x] = colour;
    }
    this.under(field);
    const shadow = (x: number, y: number, rx: number, ry: number) => {
      const [px, py] = at([x, y]);
      for (let row = -ry; row <= ry; row++) for (let column = -rx; column <= rx; column++) if ((column / rx) ** 2 + (row / ry) ** 2 < 1) field.tint(px + column, py + row, DARK, 0.2);
    };

    // The board, thick and well used.
    {
      const [x, y] = at(BENCH.board);
      shadow(400, 98, 84, 9);
      field.shape([[x - 68, y - 42], [x + 68, y - 42], [x + 78, y + 8], [x - 78, y + 8]], paint("#f4dcae"));
      field.rect(x - 78, y + 8, 157, 6, paint("#c89c62"));
      field.rect(x - 78, y + 8, 157, 1, paint("#fff0d0"));
      field.line(x - 68, y - 42, x - 78, y + 8, paint("#fff0d0"));
      field.run(x - 68, x + 68, y - 42, paint("#fff4da"));
      for (let one = 0; one < 34; one++) {
        const [cx, cy] = [x - 60 + hash(one, seed) * 120, y - 38 + hash(one, seed + 1) * 40];
        field.line(cx, cy, cx + 5 + hash(one, seed + 2) * 13, cy + (hash(one, seed + 3) - 0.5) * 5, paint("#e2c48e"));
      }
    }
    // Rice, in its tub, under a damp cloth where nobody needs it.
    {
      const [x, y] = at(BENCH.tub);
      shadow(252, 78, 60, 10);
      for (let row = 0; row < 26; row++) for (let column = -54; column <= 54; column++) {
        const round = Math.sqrt(1 - (column / 54) ** 2) * 17;
        const py = y + row + round;
        field.put(x + column, py, row === 6 || row === 7 || row === 18 || row === 19 ? paint("#c88a3c") : Math.round(column + 60) % 9 < 1 ? PALE_DIM : column < -34 ? PALE_LIT : column > 38 ? PALE_DIM : paint("#dcb87e"));
      }
      field.oval(x, y, 54, 17, PALE_LIT);
      field.oval(x, y + 1, 50, 15, PALE_DIM);
      field.oval(x, y + 3, 48, 12.6, RICE_DIM);
      for (let one = 0; one < 700; one++) {
        const [way, far] = [hash(one, 21) * Math.PI * 2, Math.sqrt(hash(one, 22))];
        const [gx, gy] = [Math.cos(way) * far * 46, Math.sin(way) * far * 11];
        field.rect(x + gx, y + 2 + gy - (1 - far) * 7, one % 3 ? 2 : 1, 1, one % 4 ? RICE : RICE_LIT);
      }
      field.shape([[x - 52, y - 8], [x - 16, y - 19], [x - 4, y - 8], [x - 30, y + 9], [x - 55, y + 8]], paint("#f8f8f4"));
      for (const [ax, ay, bx, by] of [[-46, -8, -28, 6], [-34, -13, -16, 0]] as const) field.line(x + ax, y + ay, x + bx, y + by, paint("#ccd8dc"));
      field.line(x + 10, y + 2, x + 42, y - 24, paint("#8a6236"), 4);
      field.line(x + 10, y + 1, x + 42, y - 25, paint("#e0b878"), 2);
      field.oval(x + 6, y + 4, 9, 5, paint("#e0b878"));
    }
    // Water, for the fingers.
    {
      const [x, y] = at(BENCH.water);
      shadow(318, 101, 15, 4);
      field.oval(x, y + 5, 13, 6, paint("#3c5c7c"));
      field.oval(x, y, 15, 6, paint("#5a82a8"));
      field.oval(x, y, 12.6, 4.4, paint("#bfe4f0"));
      field.oval(x - 3, y - 1, 5, 1.4, WHITE);
    }
    // Leaves of the sea, in a box with a lid that leans on it.
    {
      const [x, y] = at(BENCH.nori);
      shadow(336, 36, 25, 5);
      field.rect(x - 20, y - 10, 40, 20, paint("#8c3228"));
      field.rect(x - 20, y - 10, 40, 1, paint("#d86a54"));
      field.rect(x - 20, y + 8, 40, 3, paint("#6a221c"));
      field.shape([[x - 17, y - 14], [x + 17, y - 14], [x + 18, y + 4], [x - 18, y + 4]], NORI);
      for (const leaf of [-11, -8, -5]) field.run(x - 17, x + 17, y + leaf, NORI_LIT);
    }
    // What goes on top and inside: beads, and long pieces of green.
    {
      const [x, y] = at(BENCH.roe);
      shadow(372, 31, 17, 4);
      field.oval(x, y + 5, 13, 6, paint("#b4bcc4"));
      field.oval(x, y, 15, 6.4, paint("#f0f4f8"));
      field.oval(x, y, 13, 5, paint("#c8421c"));
      for (let bead = 0; bead < 46; bead++) {
        const [way, far] = [hash(bead, 31) * Math.PI * 2, Math.sqrt(hash(bead, 32))];
        const [bx, by] = [x + Math.cos(way) * far * 11, y - 1 + Math.sin(way) * far * 3.8];
        field.disc(bx, by, 1.4, paint("#ff6a2c"));
        field.put(bx - 0.6, by - 0.6, paint("#ffd0a8"));
      }
      const [sx, sy] = at(BENCH.sticks);
      shadow(408, 29, 17, 4);
      field.oval(sx, sy + 4, 15, 6, paint("#b4bcc4"));
      field.oval(sx, sy, 16, 6, paint("#f0f4f8"));
      for (let one = 0; one < 7; one++) field.line(sx - 11 + one * 3, sy + 3, sx - 8 + one * 3, sy - 6, one % 2 ? paint("#5aa04a") : paint("#a4dc80"), 2);
    }
    {
      const [x, y] = at(BENCH.wasabi);
      shadow(440, 31, 13, 3);
      field.oval(x, y + 3, 12, 5, DARK);
      field.oval(x, y + 1, 12, 5, paint("#3c3844"));
      field.oval(x - 1, y - 2, 6, 4, WASABI);
      field.oval(x - 2, y - 4, 3, 2, paint("#cce89a"));
      // Soy, and ginger.
      const [px, py] = at(BENCH.soy);
      shadow(462, 42, 11, 3);
      field.oval(px, py + 3, 9, 5, paint("#7a2c24"));
      field.oval(px, py - 1, 10, 4.4, paint("#a84434"));
      field.oval(px, py - 1, 8, 3.2, paint("#2c1410"));
      field.run(px - 5, px - 1, py - 2, paint("#8a5040"));
    }
    // The stone for the knives.
    {
      const [x, y] = at(BENCH.stone);
      shadow(196, 109, 38, 4);
      field.rect(x - 34, y - 8, 68, 9, paint("#a8a090"));
      field.rect(x - 34, y - 8, 68, 1, paint("#d8d0c0"));
      field.rect(x - 34, y + 1, 68, 5, paint("#c47c4c"));
      field.rect(x - 38, y + 6, 76, 3, paint("#8a6236"));
    }
    // A very small tree, older than the shop.
    {
      const [x, y] = at(BENCH.tree);
      shadow(122, 70, 28, 5);
      field.shape([[x - 22, y - 6], [x + 22, y - 6], [x + 17, y + 6], [x - 17, y + 6]], paint("#3c6a8c"));
      field.rect(x - 24, y - 8, 48, 4, paint("#5a8cb0"));
      field.oval(x, y - 8, 19, 3, paint("#5aa04a"));
      const [bark, bright] = paints("#6a4632", "#9a6c4c") as [Paint, Paint];
      for (const [ax, ay, bx, by, thick] of [[0, -8, -7, -20, 6], [-7, -20, 6, -31, 5], [6, -31, 0, -42, 3], [-5, -18, -20, -26, 3], [6, -30, 21, -33, 3]] as const) {
        field.line(x + ax, y + ay, x + bx, y + by, bark, thick);
        field.line(x + ax - 1, y + ay, x + bx - 1, y + by, bright);
      }
      for (const [cx, cy, rx] of [[-22, -28, 13], [22, -35, 13], [0, -45, 16], [-6, -51, 10]] as const) {
        field.oval(x + cx, y + cy + 2, rx, 5, paint("#2c5a3c"));
        field.oval(x + cx, y + cy, rx, 5, paint("#46844c"));
        field.oval(x + cx - 2, y + cy - 2, rx * 0.7, 2.4, paint("#76b468"));
      }
    }
    // Cups, plates by what they cost, and where the mat lies.
    {
      const [x, y] = at(BENCH.cups);
      for (const [dx, dy] of [[-13, 0], [0, 0], [13, 0], [-7, -13], [7, -13]] as const) {
        field.rect(x + dx - 6, y + dy - 12, 12, 13, paint("#5a7a6a"));
        field.rect(x + dx - 6, y + dy - 12, 3, 13, paint("#8aa898"));
        field.oval(x + dx, y + dy - 12, 6, 2, paint("#a8c4b4"));
      }
      const [sx, sy] = at(BENCH.stack);
      shadow(184, 50, 30, 6);
      for (let one = 0; one < 9; one++) {
        const ink = PLATES[(one * 3 + seed) % PLATES.length]!;
        field.oval(sx, sy - one * 4 + 2, 25, 6, mix(ink, DARK, 0.4));
        field.oval(sx, sy - one * 4, 25, 5.6, ink);
        field.oval(sx, sy - one * 4 - 0.6, 21, 4.4, mix(ink, WHITE, 0.8));
      }
      const [mx, my] = at(BENCH.mat);
      shadow(572, 106, 48, 4);
      for (let row = 0; row < 11; row++) field.run(mx - 44, mx + 44, my - 10 + row, row % 3 === 0 ? paint("#a08a50") : row < 4 ? paint("#f0dca4") : paint("#d4bc7c"));
      for (const cord of [-27, 0, 27]) field.rect(mx + cord, my - 10, 1, 11, WHITE);
    }
    // The case for the fish: ice, and under its glass all there is today.
    {
      const [x, y] = at(BENCH.case);
      shadow(588, 58, 82, 8);
      field.rect(x - 76, y - 38, 152, 52, paint("#6a7c8c"));
      field.rect(x - 73, y - 36, 146, 44, ICE);
      for (let one = 0; one < 420; one++) {
        const [cx, cy] = [x - 73 + hash(one, 41) * 143, y - 36 + hash(one, 42) * 42];
        field.rect(cx, cy, 2 + hash(one, 43) * 3, 2, one % 3 ? ICE_LIT : ICE_DIM);
      }
      for (const [index, fish] of FISH.entries()) {
        const [fx, fy] = at(lies(fish));
        for (const leaf of [-13, -5, 4, 12]) field.shape([[fx + leaf - 3, fy + 3], [fx + leaf + 3, fy + 3], [fx + leaf + (index % 2 ? 2 : -2), fy - 3]], paint("#6ab04c"));
        slab(field, fx, fy, fish, 0.62);
      }
      field.rect(x - 76, y + 8, 152, 10, paint("#c3ccd4"));
      field.rect(x - 76, y + 8, 152, 1, WHITE);
      field.rect(x - 76, y + 17, 152, 2, paint("#7a8a98"));
    }
  }

  /** What is kept under it, for whoever sees that far down. */
  private under(field: Field): void {
    const top = UP + DEEP + 16;
    if (top + 60 > field.height) return;
    const [panel, line] = this.front;
    const dark = mix(line, DARK, 0.62);
    for (let bay = 0; bay * 118 < field.width; bay++) {
      const x = 8 + bay * 118;
      for (const [row, y] of [top, top + 62].entries()) {
        if (y + 52 > field.height) continue;
        field.rect(x, y, 102, 50, dark);
        field.rect(x, y, 102, 6, mix(dark, DARK, 0.4));
        field.rect(x, y + 50, 102, 4, mix(panel, WHITE, 0.3));
        const kind = (bay * 2 + row) % 6;
        const foot = y + 50;
        if (kind === 0) {
          // Sacks of rice.
          for (const [dx, tone] of [[8, "#ecdcb8"], [54, "#e0cca0"]] as const) {
            field.shape([[x + dx, foot], [x + dx + 40, foot], [x + dx + 37, foot - 32], [x + dx + 24, foot - 36], [x + dx + 28, foot - 42], [x + dx + 12, foot - 42], [x + dx + 16, foot - 36], [x + dx + 3, foot - 32]], paint(tone));
            field.rect(x + dx + 14, foot - 37, 12, 2, paint("#c8403c"));
            for (const [gx, gy] of [[14, 18], [20, 22], [26, 17], [19, 14]] as const) field.oval(x + dx + gx, foot - gy, 2.4, 1.6, paint("#a88a54"));
          }
        } else if (kind === 1) for (let pile = 0; pile < 3; pile++) for (let bowl = 0; bowl < 3 + (pile % 2) * 2; bowl++) {
          const ink = PLATES[(pile * 2 + bay) % PLATES.length]!;
          field.oval(x + 19 + pile * 32, foot - 5 - bowl * 6, 13, 5, mix(ink, DARK, 0.25));
          field.oval(x + 19 + pile * 32, foot - 7 - bowl * 6, 13, 3.4, mix(ink, WHITE, 0.55));
        }
        else if (kind === 2) for (let bottle = 0; bottle < 6; bottle++) {
          const bx = x + 8 + bottle * 16;
          const ink = paints("#5a2c20", "#3c5a34", "#e8dcc4")[bottle % 3]!;
          field.rect(bx, foot - 28, 11, 28, ink);
          field.rect(bx, foot - 28, 3, 28, mix(ink, WHITE, 0.3));
          field.rect(bx + 3, foot - 37, 5, 9, ink);
          field.rect(bx + 2, foot - 39, 7, 3, paint("#c8403c"));
          field.rect(bx + 1, foot - 20, 9, 11, paint("#f8f0dc"));
        }
        else if (kind === 3) {
          // Tomorrow's, and it isn't pleased.
          field.rect(x + 14, foot - 26, 74, 26, paint("#7fb0c8"));
          field.rect(x + 14, foot - 26, 74, 3, paint("#c8e4f0"));
          for (let one = 0; one < 30; one++) field.rect(x + 17 + hash(one, 5) * 66, foot - 30 + hash(one, 6) * 8, 4, 3, one % 2 ? ICE_LIT : ICE_DIM);
          field.shape([[x + 30, foot - 26], [x + 28, foot - 40], [x + 20, foot - 47], [x + 34, foot - 44], [x + 46, foot - 47], [x + 38, foot - 38], [x + 42, foot - 26]], paint("#5a7ca0"));
          field.oval(x + 68, foot - 30, 10, 8, paint("#7a9cc0"));
          field.disc(x + 66, foot - 33, 2.4, WHITE);
          field.rect(x + 66, foot - 33, 1, 1, DARK);
        } else if (kind === 4) {
          for (let sheet = 0; sheet < 7; sheet++) field.rect(x + 10, foot - 4 - sheet * 4, 40, 3, sheet % 2 ? paint("#f4f4ee") : paint("#8fb8d8"));
          for (let roll = 0; roll < 3; roll++) {
            field.disc(x + 66 + roll * 11, foot - 6, 5.4, paint("#d4bc7c"));
            field.ring(x + 66 + roll * 11, foot - 6, 3, paint("#a08a50"));
          }
          field.disc(x + 72, foot - 15, 5.4, paint("#d4bc7c"));
          field.ring(x + 72, foot - 15, 3, paint("#a08a50"));
        } else {
          field.oval(x + 34, foot - 16, 20, 16, paint("#5c6474"));
          field.oval(x + 32, foot - 18, 17, 13, paint("#8a94a6"));
          field.rect(x + 18, foot - 34, 32, 4, paint("#5c6474"));
          field.disc(x + 34, foot - 37, 3, DARK);
          field.rect(x + 66, foot - 34, 24, 34, paint("#c8403c"));
          field.rect(x + 66, foot - 34, 24, 3, paint("#f08a78"));
          field.oval(x + 78, foot - 17, 7, 4, paint("#fff4e0"));
        }
      }
    }
  }

  paint(field: Field, left: number, down: number, wash: Paint, share: number): void {
    const key = Math.round(clamp(share) * 10);
    let still = this.washed.get(key);
    if (!still) {
      if (this.washed.size > 2) this.washed.clear();
      still = key ? picture(this.still.width, this.still.height, (copy) => copy.stamp(this.still, 0, 0, { wash, share: key / 10 })) : this.still;
      this.washed.set(key, still);
    }
    field.stamp(still, FROM - left, this.edge - UP + down);
  }
}

/** The pane over the fish. `up`: how far it is pushed open. */
export function pane(field: Field, x: number, y: number, up: number): void {
  const top = Math.round(y - 40 - up * 10);
  const tall = Math.round(50 * (1 - up * 0.72));
  for (let row = 0; row < tall; row++) for (let column = -74; column <= 74; column++) {
    const rim = row === 0 || row === tall - 1 || Math.abs(column) > 72;
    const gleam = (column + row * 0.7 + 200) % 58 < 7;
    if (rim) field.tint(x + column, top + row, WHITE, 0.6);
    else if (gleam) field.tint(x + column, top + row, WHITE, 0.26);
    else if (dither(Math.round(x + column), top + row) > 0.7) field.tint(x + column, top + row, paint("#c8ecf8"), 0.16);
  }
}

/** The cat that calls them in. `waves`: how its paw stands, -1 to 1. `glad`: something came in just now. */
export function lucky(field: Field, x: number, y: number, waves: number, glad: number): void {
  const [fur, dim, ear, gold] = [paint("#fffaf0"), paint("#dcd2c0"), paint("#f08a8a"), paint("#f0b838")];
  if (glad > 0) field.glow(x, y - 18, 34, gold, glad * 0.8);
  field.oval(x, y + 1, 15, 4, paint("#c8403c"));
  field.oval(x, y - 9, 12.6, 11, dim);
  field.oval(x - 1, y - 10, 11.6, 10.4, fur);
  field.oval(x, y - 25, 12, 9.4, dim);
  field.oval(x - 1, y - 26, 11.4, 8.8, fur);
  for (const side of [-1, 1]) {
    field.shape([[x + side * 10.6, y - 29], [x + side * 9.4, y - 38], [x + side * 3, y - 33]], fur);
    field.shape([[x + side * 9.2, y - 31], [x + side * 8.6, y - 35.4], [x + side * 5, y - 32.6]], ear);
    if (glad > 0.1) field.rect(x + side * 4.6 - 1.4, y - 27, 3, 2, DARK);
    else {
      field.line(x + side * 4.6 - 2, y - 26, x + side * 4.6, y - 28, DARK);
      field.line(x + side * 4.6, y - 28, x + side * 4.6 + 2, y - 26, DARK);
    }
    for (const row of [-23, -21]) field.line(x + side * 7, y + row, x + side * 11, y + row - 1, dim);
  }
  field.rect(x - 1, y - 24, 2, 1, ear);
  field.line(x - 2, y - 22, x, y - 23, DARK);
  field.line(x, y - 23, x + 2, y - 22, DARK);
  field.rect(x - 9, y - 18, 18, 3, paint("#c8403c"));
  field.disc(x, y - 15, 2.6, gold);
  // A coin in the one paw, and the other never keeps still.
  field.oval(x - 3, y - 6, 5.6, 7, gold);
  field.oval(x - 3, y - 6, 4, 5.4, paint("#ffdc7c"));
  field.rect(x - 4, y - 9, 2, 6, gold);
  field.oval(x - 9, y - 6, 3.6, 3, fur);
  const [px, py] = [x + 15 + waves * 1.5, y - 33 + Math.abs(waves) * 3 + waves * 3];
  field.line(x + 10, y - 13, px, py, dim, 7);
  field.line(x + 9, y - 13, px - 1, py, fur, 5);
  field.disc(px, py - 1, 4.4, fur);
  field.rect(px - 2, py - 1, 4, 2, ear);
}

/** What the plates go round on, from the side one works at. `went`: how far it is by now. */
export function belt(field: Field, y: number, left: number, went: number, trim: Paint, dim: Paint): void {
  const { width } = field;
  // Where their own things stand, behind it.
  field.rect(0, y - 40, width, 13, mix(PALE, DARK, 0.06));
  field.rect(0, y - 40, width, 2, PALE_LIT);
  field.rect(0, y - 28, width, 2, PALE_DIM);
  field.rect(0, y - 26, width, 24, paint("#3c3e4a"));
  field.rect(0, y - 26, width, 2, paint("#262832"));
  // Scales that lie over each other.
  for (let link = -1; link < width / 26 + 2; link++) {
    const x = link * 26 - ((((left + went) % 26) + 26) % 26);
    for (let row = 0; row < 20; row++) {
      const bend = Math.sin(((row + 0.5) / 20) * Math.PI) * 6;
      field.put(x + bend, y - 23 + row, paint("#22242e"));
      field.put(x + bend + 1, y - 23 + row, paint("#60646f"));
      field.put(x + bend + 2, y - 23 + row, paint("#4c505c"));
    }
  }
  field.rect(0, y - 3, width, 5, trim);
  field.rect(0, y - 3, width, 1, mix(trim, WHITE, 0.5));
  field.rect(0, y + 1, width, 2, dim);
}
