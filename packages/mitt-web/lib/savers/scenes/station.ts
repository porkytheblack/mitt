import { clamp, dither, Field, hash, lerp, mix, noise, paint, paints, picture, wrap, type Paint } from "../field";
import { letters } from "../letters";
import type { Spot } from "../worker";
import { guestOf, person, type Odd } from "./guests";

// The station one floats beside: its hull, which is the bench one works at,
// its wings, its windows with those behind them, and every tool there is.
// Places are measured from the edge of the hull, down towards oneself.

export const PLACE = {
  valve: [126, 34],
  leak: [190, 40],
  box: [392, 48],
  ports: [530, 40],
  bulb: [590, -30],
  array: [690, 46],
  drill: [250, 44],
  wrench: [276, 44],
  tape: [227, 74],
  cloth: [280, 80],
  spare: [469, 26],
  camera: [317, 26],
} as const satisfies Readonly<Record<string, Spot>>;
/** How large the opening of the box is, from its middle. */
export const BOX = { wide: 54, high: 32 } as const;
export const BOLTS: ReadonlyArray<Spot> = [[-46, -25], [46, -25], [46, 25], [-46, 25]];
export const PORTS: ReadonlyArray<Spot> = [[-26, -12], [0, -12], [26, -12], [-26, 14], [0, 14], [26, 14]];

const FROM = -130;
const TO = 860;
const UP = 6;
const WHITE = paint("#ffffff");
const DARK = paint("#15141f");
const [HULL, HULL_LIT, HULL_DIM, HULL_DARK] = paints("#dcdde8", "#f6f6fb", "#b6b8c9", "#83869b") as [Paint, Paint, Paint, Paint];
const [STEEL, STEEL_LIT, STEEL_DIM] = paints("#9aa3b4", "#d4dbe6", "#646c7e") as [Paint, Paint, Paint];
const [GOLD, GOLD_LIT, GOLD_DIM] = paints("#e0a23a", "#ffdf8a", "#a86c1e") as [Paint, Paint, Paint];
const [YELLOW, YELLOW_DIM] = paints("#ffcf3a", "#c8922a") as [Paint, Paint];
const [RED, ORANGE] = paints("#e0483c", "#f08a3c") as [Paint, Paint];
export const GOOD = paint("#6cf09a");
export const BAD = paint("#ff5a4a");
export const NIGHT = paint("#0a1030");

export interface Lit {
  /** What lies over all of it, and how much of that. */
  readonly wash: Paint;
  readonly share: number;
}
export interface Outside extends Lit {
  readonly t: number;
  readonly cam: number;
  /** How dark it is, 0 to 1. */
  readonly night: number;
  readonly steps: number;
  readonly edits: number;
  /** How far the last piece of the wing is unfolded. */
  readonly unfolds: number;
  /** Where the arm reaches for, on the screen; without it, it does as it likes. */
  readonly reach?: Spot;
  /** Somebody at the window waves. */
  readonly waves: boolean;
}

export class Station {
  private readonly bench: Field;
  private readonly washed = new Map<number, Field>();
  private readonly pane = new Field(42, 42);
  private readonly crew: ReadonlyArray<{ readonly seed: number; readonly odd?: Odd }>;

  constructor(
    height: number,
    private readonly edge: number,
    private readonly seed: number,
  ) {
    this.bench = picture(TO - FROM, UP + height - edge + 40, (field) => this.build(field));
    this.crew = [{ seed: seed * 7 + 1 }, { seed: seed * 7 + 2, ...(hash(seed, 44) > 0.5 ? { odd: "cat" as const } : { odd: "alien" as const }) }];
  }

  // ── What one works at ───────────────────────────────────────────────────

  private build(field: Field): void {
    const { seed } = this;
    const at = (x: number) => x - FROM;
    const y = (down: number) => down + UP;
    const deep = field.height;
    // Sheets of it, quilted, each with its own seams.
    for (let x = FROM, sheet = 0; x < TO; sheet++) {
      const wide = 58 + Math.floor(hash(sheet, seed) * 34);
      const plain = hash(sheet, seed + 1) > 0.62;
      const tone = mix(HULL, hash(sheet, 5) > 0.5 ? HULL_DIM : HULL_LIT, hash(sheet, 6) * 0.35);
      field.rect(at(x), y(0), wide, deep, tone);
      if (!plain) for (let row = 6; row < deep; row += 13) for (let column = 6; column < wide; column += 13) {
        // A stitch, and what it pulls in.
        field.put(at(x) + column, y(row), HULL_DARK);
        for (const [dx, dy, much] of [[1, 1, 0.4], [-1, 1, 0.4], [1, -1, 0.2], [-1, -1, 0.2], [2, 2, 0.25], [-2, 2, 0.25]] as const) field.tint(at(x) + column + dx, y(row) + dy, HULL_DARK, much);
        field.tint(at(x) + column + 6, y(row) + 5, HULL_LIT, 0.6);
        field.tint(at(x) + column + 7, y(row) + 6, HULL_LIT, 0.4);
      }
      else for (let rivet = 5; rivet < wide - 3; rivet += 9) for (const row of [10, 86]) {
        field.put(at(x) + rivet, y(row), HULL_DARK);
        field.put(at(x) + rivet - 1, y(row) - 1, HULL_LIT);
      }
      field.rect(at(x), y(0), 1, deep, HULL_LIT);
      field.rect(at(x) + wide - 1, y(0), 1, deep, HULL_DARK);
      x += wide;
    }
    // Foil, wherever something gets hot.
    for (const [x, down, wide, high] of [[60, 58, 156, 200], [610, 0, 168, 104]] as const) for (let row = 0; row < high; row++) for (let column = 0; column < wide; column++) {
      const fold = noise((column + row * 0.6) / 6, seed + (row >> 3)) + noise((column - row) / 11, 7) * 0.7;
      const colour = fold > 1.06 ? GOLD_LIT : fold > 0.6 ? GOLD : GOLD_DIM;
      field.put(at(x) + column, y(down) + row, column < 1 || row < 1 ? GOLD_LIT : column === wide - 1 ? GOLD_DIM : colour);
    }
    // Its far edge is round, and there is a stripe along it.
    for (let row = 0; row < 5; row++) for (let x = 0; x < field.width; x++) if (row < 2 || dither(x, row) > row / 6) field.put(x, y(row), row === 0 ? WHITE : mix(field.at(x, y(row)), HULL_LIT, 0.7));
    field.rect(0, y(5), field.width, 2, ORANGE);
    field.rect(0, 0, field.width, UP, 0);
    for (let x = 0; x < field.width; x += 47) field.rect(x, UP - 2, 12, 2, HULL_DIM);

    // Things that are written on it.
    const sign = (text: string, x: number, down: number, colour = HULL_DARK, size = 1) => letters(field, text, at(x), y(down), colour, size);
    sign("MITT-1", 558, 84, mix(HULL_DARK, DARK, 0.3), 2);
    sign("NO STEP", 340, 90);
    sign("THIS SIDE UP", 20, 16);
    sign("PLEASE WIPE YOUR FEET", 440, 90);
    sign("COOLANT", 86, 14);
    sign("TOOLS", 220, 14);
    sign("SPARES", 457, 8);
    field.shape([[at(8), y(22)], [at(12), y(15)], [at(16), y(22)]], RED);
    for (let bit = 0; bit < 10; bit++) field.rect(at(-90 + (bit * 37) % 90), y(30 + bit * 9), 3, 2, HULL_DIM);

    // The plate the tools are on, with the outline of each.
    field.block(at(214), y(22), 86, 74, STEEL_DIM, STEEL, DARK);
    field.rect(at(217), y(25), 80, 68, paint("#3a4050"));
    for (const [kind, spot] of [["drill", PLACE.drill], ["wrench", PLACE.wrench], ["tape", PLACE.tape], ["cloth", PLACE.cloth]] as const) {
      const shade = new Field(60, 70);
      gear(shade, kind, 30, 35);
      for (let row = 0; row < 70; row++) for (let column = 0; column < 60; column++) if (shade.at(column, row)) field.put(at(spot[0]) + column - 30, y(spot[1]) + row - 35, paint("#262b38"));
    }

    // The pipe with the wheel on it.
    for (const [row, colour] of [STEEL_LIT, WHITE, STEEL_LIT, STEEL, STEEL, STEEL, STEEL_DIM, STEEL_DIM].entries()) field.rect(at(40), y(30) + row, 162, 1, colour);
    for (const x of [60, 100, 152, 196]) field.block(at(x), y(28), 6, 12, STEEL, STEEL_LIT, STEEL_DIM);
    field.disc(at(203), y(34), 7, STEEL_DIM);
    field.disc(at(203), y(34), 5, STEEL);

    // The opening of the box, and the frame round it.
    const [bx, by] = PLACE.box;
    const { wide, high } = BOX;
    for (let row = -high - 5; row < high + 5; row++) for (let column = -wide - 5; column < wide + 5; column++) {
      const inside = Math.abs(row) < high && Math.abs(column) < wide;
      if (inside) continue;
      field.put(at(bx) + column, y(by) + row, wrap(column + row, 12) < 6 ? YELLOW : paint("#2a2830"));
    }
    field.rect(at(bx - wide), y(by - high), wide * 2, high * 2, paint("#171a26"));
    for (let slot = 0; slot < 3; slot++) {
      const x = at(bx - 34 + slot * 34) - 13;
      field.block(x, y(by - 26), 27, 52, paint("#0c0e16"), paint("#2c3244"), paint("#04050a"));
      field.rect(x + 11, y(by - 26), 5, 3, GOLD_DIM);
    }
    // Sockets.
    const [px, py] = PLACE.ports;
    field.block(at(px - 42), y(py - 26), 84, 54, paint("#4a5266"), STEEL, DARK);
    for (const [dx, dy] of PORTS) {
      field.disc(at(px + dx), y(py + dy), 8, STEEL_DIM);
      field.disc(at(px + dx), y(py + dy), 6, DARK);
      field.disc(at(px + dx), y(py + dy), 4, paint("#2a3044"));
    }
    // The foot of the lamp.
    field.block(at(PLACE.bulb[0] - 10), y(2), 21, 10, STEEL, STEEL_LIT, STEEL_DIM);
    this.below(field, at, y, sign);
    // What one holds on to.
    for (let x = -120; x < TO; x += 74) {
      field.block(at(x), y(98), 8, 12, STEEL, STEEL_LIT, STEEL_DIM);
      field.rect(at(x + 2), y(112), 78, 2, HULL_DIM);
    }
    for (const [row, colour] of [paint("#fff0a8"), YELLOW, YELLOW, YELLOW, YELLOW_DIM, YELLOW_DIM].entries()) field.rect(0, y(101) + row, field.width, 1, colour);
  }

  /** Further down, where only a tall picture shows it. */
  private below(field: Field, at: (x: number) => number, y: (down: number) => number, sign: (text: string, x: number, down: number, colour?: Paint, size?: number) => void): void {
    if (field.height < y(170)) return;
    // Lines that carry something from one end to the other.
    for (const [down, ink, lit] of [[126, "#c8503c", "#f08a70"], [131, "#3a62c8", "#7a9af0"], [136, "#e0a23a", "#ffdf8a"]] as const) {
      field.rect(0, y(down), field.width, 3, paint(ink));
      field.rect(0, y(down), field.width, 1, paint(lit));
    }
    for (let x = -120; x < TO; x += 61) field.block(at(x), y(123), 7, 19, STEEL, STEEL_LIT, STEEL_DIM);
    // The way in, for the time after work.
    const [hx, hy] = [at(420), y(202)];
    field.disc(hx, hy, 48, HULL_DARK);
    field.disc(hx, hy, 46, HULL_LIT);
    field.disc(hx, hy, 41, HULL_DARK);
    field.disc(hx, hy, 39, HULL);
    for (let bolt = 0; bolt < 16; bolt++) field.disc(hx + Math.cos(bolt * 0.3927) * 43.5, hy + Math.sin(bolt * 0.3927) * 43.5, 1.6, STEEL_DIM);
    field.disc(hx, hy - 8, 15, STEEL_DIM);
    field.disc(hx, hy - 8, 13, paint("#f0c078"));
    field.disc(hx - 5, hy - 13, 3, WHITE);
    field.block(hx - 24, hy + 14, 49, 6, YELLOW, paint("#fff0a8"), YELLOW_DIM);
    sign("WELCOME BACK", 397, 232);
    // How long somebody has been up here.
    for (let tally = 0; tally < 23; tally++) {
      const x = at(250) + tally * 3 + Math.floor(tally / 5) * 4;
      if (tally % 5 === 4) field.line(x - 13, y(166), x - 1, y(156), paint("#5a5e74"));
      else field.rect(x, y(156), 1, 11, paint("#5a5e74"));
    }
    sign("DAYS WITHOUT", 250, 176);
    sign("LOSING A WRENCH: 0", 250, 184);
    // A patch, and one or two stickers.
    field.disc(at(170), y(184), 22, paint("#2a3a7a"));
    field.ring(at(170), y(184), 21, GOLD, 2);
    field.shape([[at(170), y(168)], [at(180), y(196)], [at(170), y(190)], [at(160), y(196)]], WHITE);
    field.disc(at(158), y(176), 2, GOLD_LIT);
    field.disc(at(182), y(180), 1.5, GOLD_LIT);
    for (const [x, down, colour, text] of [[508, 158, "#e0483c", "FRAGILE"], [566, 190, "#3ab060", "HI MUM"], [330, 214, "#8a5ad0", "I <3 GIT"]] as const) {
      field.block(at(x), y(down), text.length * 4 + 7, 13, paint(colour), mix(paint(colour), WHITE, 0.4), mix(paint(colour), DARK, 0.3));
      sign(text, x + 4, down + 4, WHITE);
    }
    // Slots that let the warmth out.
    for (let slot = 0; slot < 9; slot++) {
      field.rect(at(620) + slot * 12, y(150), 7, 56, HULL_DARK);
      field.rect(at(620) + slot * 12, y(150), 2, 56, paint("#5a5e74"));
    }
  }

  /** `left` is the place at the left of the picture, `lean` how far it is moved up. */
  hull(field: Field, left: number, lean: number, wash: Paint, share: number): void {
    const level = Math.round(share * 12);
    let still = level === 0 ? this.bench : this.washed.get(level);
    if (!still) {
      still = picture(this.bench.width, this.bench.height, (into) => into.stamp(this.bench, 0, 0, { wash, share: level / 12 }));
      if (this.washed.size > 5) this.washed.clear();
      this.washed.set(level, still);
    }
    field.stamp(still, FROM - left, this.edge - UP - lean);
  }

  // ── What is behind it ───────────────────────────────────────────────────

  behind(field: Field, out: Outside): void {
    const { t, cam, wash, share, night, steps, edits, unfolds } = out;
    const { edge, seed } = this;
    const tone = (colour: Paint) => (share > 0 ? mix(colour, wash, share) : colour);
    const at = (x: number) => field.width / 2 + (x - cam) * 0.52;
    const beam = edge - 27;

    // The wings: a piece more for every file that was changed.
    const gleam = wrap(t / 17, 1);
    for (const [which, root, way] of [[0, 160, -1], [1, 236, 1]] as const) {
      const x = at(root);
      field.line(x, beam, x + way * 14, 8, tone(STEEL_DIM), 3);
      field.line(x - 1, beam, x + way * 14 - 1, 8, tone(STEEL_LIT));
      const pieces = Math.min(7, 2 + ((edits + (which ? 0 : 1)) >> 1) % 6 + (edits > 11 ? 1 : 0));
      const long = 21;
      for (let piece = 0; piece < pieces; piece++) {
        const last = piece === pieces - 1 && edits % 2 === which ? unfolds : 1;
        const [near, far] = [piece / 7, (piece + last) / 7];
        const top = (part: number) => lerp(beam - 6, 6, part);
        const mid = (part: number) => lerp(x, x + way * 14, part);
        for (const side of [-1, 1]) {
          const corner = (part: number, out2: number): Spot => [mid(part) + side * (3 + out2 * (long + 26 * 1)), top(part) + side * out2 * 5];
          const [a, b, c, d] = [corner(near, 0.06), corner(near, 0.94), corner(far, 0.94), corner(far, 0.06)];
          if (Math.max(a[0], b[0]) < 0 || Math.min(a[0], b[0]) > field.width) continue;
          field.shape([a, b, c, d], tone(paint("#7a4a1c")));
          const cells = 5;
          for (let cell = 0; cell < cells; cell++) {
            const [from, to] = [cell / cells + 0.02, (cell + 1) / cells - 0.02];
            const blue = wrap((cell + piece * 1.6) / 11 + side * 0.12 - gleam, 1);
            const colour = night > 0.6 ? paint("#26305c") : blue < 0.1 ? paint("#ffe9b0") : blue < 0.22 ? paint("#8a9af0") : (cell + piece) % 2 ? paint("#3a4aa8") : paint("#33409a");
            field.shape([corner(lerp(near, far, 0.08), from), corner(lerp(near, far, 0.08), to), corner(lerp(near, far, 0.92), to), corner(lerp(near, far, 0.92), from)], tone(colour));
          }
        }
      }
      field.disc(x + way * 14, 7, 2, tone(STEEL_LIT));
      if (wrap(t, 1.6) < 0.2) field.glow(x + way * 14, 7, 7, RED, 0.9);
    }

    // A dish that listens.
    {
      const [x, y] = [at(330), beam - 14];
      const turn = Math.sin(t / 9 + seed);
      field.line(x, beam, x, y, tone(STEEL_DIM), 3);
      field.oval(x + turn * 5, y - 7, 15 - Math.abs(turn) * 5, 11, tone(HULL_DIM));
      field.oval(x + turn * 6.5, y - 8, 13 - Math.abs(turn) * 5, 9, tone(HULL_LIT));
      field.line(x + turn * 6, y - 8, x + turn * 17, y - 14, tone(STEEL_DIM));
      field.disc(x + turn * 17, y - 14, 1.6, RED);
    }

    // The part they live in, with a ship at its door.
    {
      const x = at(560);
      const [top, foot] = [beam - 58, beam + 14];
      for (let y = top; y < foot; y++) {
        const round = (y - top) / (foot - top);
        const lit = Math.sin(round * Math.PI);
        const colour = round < 0.24 ? HULL_LIT : round < 0.62 ? HULL : round < 0.84 ? HULL_DIM : HULL_DARK;
        const less = Math.round((1 - lit) * 7);
        field.run(x - 6 + less, x + 164, y, tone(dither(x, y) > 0.94 ? HULL_DIM : colour));
      }
      for (const seam of [0, 48, 100, 152]) field.rect(x + seam, top + 2, 2, foot - top - 3, tone(HULL_DARK));
      field.rect(x + 104, top + 9, 44, 26, tone(HULL_LIT));
      letters(field, "MITT", x + 110, top + 12, tone(paint("#3a62c8")), 2);
      field.rect(x + 104, top + 26, 44, 3, tone(ORANGE));
      field.rect(x + 104, top + 30, 44, 2, tone(paint("#3a62c8")));
      for (const [index, wx] of [24, 74].entries()) this.window(field, x + wx, top + 33, index, out);
      // The rail along it.
      field.line(x + 4, foot - 9, x + 150, foot - 9, tone(YELLOW), 2);
      // Whoever came to stay: a small ship, nose down.
      const [sx, sy] = [x + 28, top - 2];
      field.shape([[sx - 13, sy], [sx + 13, sy], [sx + 20, sy - 25], [sx - 20, sy - 25]], tone(paint("#54586a")));
      field.shape([[sx - 13, sy], [sx - 4, sy], [sx - 8, sy - 25], [sx - 20, sy - 25]], tone(HULL_LIT));
      field.rect(sx - 20, sy - 46, 41, 21, tone(HULL_DIM));
      field.rect(sx - 20, sy - 46, 13, 21, tone(HULL_LIT));
      field.rect(sx + 14, sy - 46, 7, 21, tone(HULL_DARK));
      field.rect(sx - 9, sy, 19, 4, tone(STEEL_DIM));
      field.disc(sx - 2, sy - 13, 4, tone(DARK));
      field.disc(sx - 2, sy - 13, 3, mix(paint("#ffe29a"), wash, share * 0.2));
      for (const side of [-1, 1]) field.shape([[sx + side * 21, sy - 42], [sx + side * 50, sy - 47], [sx + side * 50, sy - 33], [sx + side * 21, sy - 30]], tone(paint("#33409a")));
    }

    // The beam that carries it all, and a lamp on it for every step.
    const drift = -Math.round((cam * 0.52) % 24);
    for (let x = drift - 24; x < field.width + 24; x += 24) {
      field.line(x, beam, x + 12, beam + 13, tone(STEEL_DIM));
      field.line(x + 12, beam + 13, x + 24, beam, tone(STEEL_DIM));
      field.line(x + 1, beam, x + 13, beam + 13, tone(STEEL));
    }
    for (const [row, colour] of [[0, STEEL_LIT], [1, STEEL], [2, STEEL_DIM], [12, STEEL], [13, STEEL_DIM]] as const) field.rect(0, beam + row, field.width, 1, tone(colour));
    const lamps = 40;
    for (let lamp = 0; lamp < lamps; lamp++) {
      const x = Math.round(at(382 + (lamp - lamps / 2) * 23));
      if (x < -4 || x > field.width + 4) continue;
      const lit = steps > 0 && wrap(lamp - 12, lamps) <= (steps - 1) % lamps;
      const newest = lit && wrap(lamp - 12, lamps) === (steps - 1) % lamps;
      field.rect(x - 1, beam - 3, 3, 3, lit ? (newest ? paint("#fff6c8") : GOOD) : tone(paint("#3c4658")));
      if (lit) field.glow(x, beam - 2, newest ? 10 + Math.sin(t * 4) * 2 : 5, newest ? paint("#fff0a0") : GOOD, 0.5);
    }

    this.arm(field, out, at(470), beam + 2, tone);
  }

  /** Round, and behind it is somebody. */
  private window(field: Field, x: number, y: number, which: number, { t, wash, share, waves, night }: Outside): void {
    const { pane, seed } = this;
    const { seed: who, odd } = this.crew[which]!;
    pane.fill(paint("#f0c078"));
    pane.rect(0, 26, 42, 16, paint("#c88a4a"));
    for (let shelf = 0; shelf < 3; shelf++) pane.block(4 + shelf * 13, 4, 10, 9, paints("#e8e2d4", "#7ab0c8", "#e07a5a")[shelf]!, WHITE, paint("#8a6a4a"));
    // Nobody stands in there: they go up and down.
    const up = Math.sin(t * 0.7 + which * 2) * 4;
    const upside = which === 1 && Math.sin(t / 13 + seed) > 0.6;
    const guest = guestOf(who, odd);
    const from = pane;
    const inside = new Field(42, 42);
    person(inside, guest, 21 + Math.sin(t / 5 + which) * 6, 62 + up, 4.6, { t, turn: Math.sin(t / 6 + which) > 0.4 ? 1 : Math.sin(t / 6 + which) < -0.4 ? -1 : 0, doing: waves ? "wave" : which ? "cup" : "read", glad: waves, blink: wrap(t + which, 3.7) < 0.13 });
    for (let row = 0; row < 42; row++) for (let column = 0; column < 42; column++) {
      const colour = inside.at(column, upside ? 41 - row : row);
      if (colour) from.put(column, row, colour);
    }
    // A drop of tea has got away.
    for (let drop = 0; drop < 3; drop++) from.disc(8 + wrap(t * (2 + drop) + drop * 14, 30), 12 + drop * 7 + Math.sin(t + drop) * 3, 1.3, paint("#c8702c"));
    field.disc(x, y, 18, mix(HULL_DARK, wash, share));
    field.disc(x, y, 16.6, mix(STEEL_LIT, wash, share));
    for (let row = -14; row <= 14; row++) for (let column = -14; column <= 14; column++) if (row * row + column * column < 205) field.put(x + column, y + row, mix(pane.at(21 + column, 21 + row), wash, share * 0.25));
    field.line(x - 9, y - 4, x - 4, y - 9, mix(WHITE, paint("#f0c078"), 0.3));
    for (let bolt = 0; bolt < 8; bolt++) field.put(x + Math.round(Math.cos(bolt * 0.785) * 16), y + Math.round(Math.sin(bolt * 0.785) * 16), mix(HULL_DARK, wash, share));
    if (night > 0.4) field.glow(x, y, 32, paint("#ffcf7a"), 0.4 * night);
  }

  /** The arm: two bones, and a hand with three fingers that means well. */
  private arm(field: Field, { t, reach }: Outside, x: number, y: number, tone: (colour: Paint) => Paint): void {
    const [tx, ty] = reach ?? [x + 64 + Math.sin(t / 5) * 42, y - 70 + Math.cos(t / 3.7) * 18];
    const long = 66;
    const far = clamp(Math.hypot(tx - x, ty - y), 12, long * 2 - 2);
    const way = Math.atan2(ty - y, tx - x);
    const bend = Math.acos(far / (2 * long));
    const [ex, ey] = [x + Math.cos(way - bend) * long, y + Math.sin(way - bend) * long];
    const [hx, hy] = [x + Math.cos(way) * far, y + Math.sin(way) * far];
    const bone = (x0: number, y0: number, x1: number, y1: number, thick: number) => {
      field.line(x0, y0, x1, y1, tone(HULL_DARK), thick + 2);
      field.line(x0, y0 - 1, x1, y1 - 1, tone(HULL), thick);
      field.line(x0, y0 - 2, x1, y1 - 2, tone(HULL_LIT), Math.max(1, thick - 3));
      const [mx, my] = [lerp(x0, x1, 0.5), lerp(y0, y1, 0.5)];
      field.disc(mx, my - 1, thick / 2 + 0.4, tone(ORANGE));
    };
    bone(ex, ey, hx, hy, 4);
    bone(x, y, ex, ey, 5);
    for (const [jx, jy, r] of [[x, y, 7], [ex, ey, 5], [hx, hy, 4]] as const) {
      field.disc(jx, jy, r, tone(STEEL_DIM));
      field.disc(jx - 1, jy - 1, r - 2, tone(STEEL_LIT));
    }
    const shut = reach ? 0.2 : 0.5 + Math.sin(t * 1.3) * 0.3;
    for (const finger of [-1, 0, 1]) {
      const angle = way + finger * (0.4 + shut * 0.5);
      field.line(hx + Math.cos(angle) * 3, hy + Math.sin(angle) * 3, hx + Math.cos(angle) * 10, hy + Math.sin(angle) * 10, tone(STEEL_LIT), 2);
    }
  }
}

// ── The tools ───────────────────────────────────────────────────────────────

export type Gear = "drill" | "wrench" | "tape" | "cloth" | "camera";
/** At x, y is what it is held by. */
export function gear(field: Field, kind: Gear, x: number, y: number, t = 0, runs = false): void {
  x = Math.round(x);
  y = Math.round(y);
  switch (kind) {
    case "drill": {
      // Seen along it: its grip under the hand, its nose ahead.
      const shake = runs ? Math.round(Math.sin(t * 70)) : 0;
      field.block(x - 8 + shake, y - 20, 17, 27, paint("#f0c030"), paint("#ffe680"), paint("#b88a1c"));
      field.rect(x - 8 + shake, y - 6, 17, 5, paint("#3a3f4e"));
      field.block(x - 5 + shake, y + 5, 11, 22, paint("#3a3f4e"), paint("#5c6478"), DARK);
      field.block(x - 8 + shake, y + 25, 17, 7, paint("#3a3f4e"), paint("#5c6478"), DARK);
      field.block(x - 5 + shake, y - 26, 11, 7, STEEL_DIM, STEEL_LIT, DARK);
      field.rect(x - 1 + shake, y - 36, 3, 10, runs && Math.floor(t * 30) % 2 ? STEEL_LIT : STEEL);
      field.rect(x - 3 + shake, y - 16, 7, 5, paint("#1c2030"));
      field.rect(x - 2 + shake, y - 15, runs ? 5 : 2, 3, runs ? GOOD : ORANGE);
      return;
    }
    case "wrench": {
      field.rect(x - 2, y - 24, 5, 44, STEEL);
      field.rect(x - 2, y - 24, 1, 44, STEEL_LIT);
      field.rect(x + 2, y - 24, 1, 44, STEEL_DIM);
      field.disc(x, y - 27, 7, STEEL);
      field.disc(x - 1, y - 28, 5, STEEL_LIT);
      field.rect(x - 2, y - 36, 5, 11, 0);
      for (let row = 0; row < 11; row++) field.rect(x - 2, y - 36 + row, 5, 1, field.at(x - 9, y - 30) || DARK);
      field.rect(x - 2, y + 4, 5, 14, RED);
      field.rect(x - 2, y + 4, 1, 14, paint("#ff8a7a"));
      return;
    }
    case "tape": {
      field.oval(x, y, 11, 11, paint("#8a909e"));
      field.oval(x - 1, y - 1, 9, 9, paint("#c3cad6"));
      field.oval(x, y, 5, 5, paint("#8a5a34"));
      field.oval(x, y, 3.4, 3.4, DARK);
      field.rect(x + 7, y + 6, 9, 5, paint("#c3cad6"));
      return;
    }
    case "cloth": {
      for (let row = 0; row < 17; row++) {
        const sway = Math.sin(t * 3 + row / 3) * 1.4;
        field.run(x - 12 + sway, x + 11 + sway, y - 8 + row, row % 5 === 2 ? paint("#ffffff") : paint("#5ab0e0"));
        field.put(x - 12 + sway, y - 8 + row, paint("#3a7aa8"));
      }
      return;
    }
    case "camera": {
      field.block(x - 15, y - 9, 30, 20, paint("#2a2e3c"), paint("#565e74"), DARK);
      field.rect(x - 15, y - 5, 30, 4, paint("#c86a3c"));
      field.block(x - 6, y - 13, 12, 4, paint("#565e74"), STEEL_LIT, DARK);
      field.rect(x + 8, y - 11, 5, 2, RED);
      field.rect(x - 11, y + 1, 22, 9, runs ? WHITE : paint("#2a5a9a"));
      if (!runs) field.oval(x, y + 9, 12, 5, paint("#4a9ad0"));
      field.rect(x - 15, y + 11, 30, 1, DARK);
      return;
    }
  }
}

/** One of the boards out of the box. `burnt`: that was the trouble. */
export function card(field: Field, x: number, y: number, burnt: boolean, t: number, tone = (colour: Paint) => colour): void {
  x = Math.round(x);
  y = Math.round(y);
  field.block(x - 12, y - 24, 25, 49, tone(burnt ? paint("#4a4038") : paint("#2f8a5a")), tone(burnt ? paint("#6a5a4a") : paint("#6cc890")), tone(paint("#1c3a2c")));
  field.rect(x - 9, y + 25, 19, 3, tone(GOLD));
  for (let chip = 0; chip < 3; chip++) field.block(x - 8, y - 18 + chip * 13, 10, 8, tone(DARK), tone(paint("#3a3f4e")), tone(DARK));
  for (let track = 0; track < 4; track++) field.line(x + 4 + track * 2, y - 19 + track * 3, x + 4 + track * 2, y + 14 + track * 2, tone(burnt ? paint("#6a4a30") : paint("#8ae0a8")));
  field.block(x - 12, y - 28, 25, 5, tone(paint("#c3cad6")), tone(WHITE), tone(STEEL_DIM));
  if (burnt) {
    field.disc(x + 1, y - 2, 7, tone(paint("#17130f")));
    field.disc(x - 2, y + 1, 4, tone(paint("#2a2018")));
    if (Math.sin(t * 21) > 0.2) field.put(x + 3, y - 4, ORANGE);
  } else for (let lamp = 0; lamp < 3; lamp++) field.rect(x + 7, y - 16 + lamp * 6, 2, 2, Math.floor(t * 3 + lamp) % 3 ? GOOD : WHITE);
}

export function bulb(field: Field, x: number, y: number, glows: number, broken = false): void {
  field.disc(x, y - 7, 7, broken ? paint("#6a6a72") : mix(paint("#d8e0ea"), paint("#fff2b0"), glows));
  field.disc(x - 2, y - 9, 2, broken ? paint("#9a9aa2") : WHITE);
  if (broken) field.line(x - 3, y - 5, x + 3, y - 10, DARK);
  else field.line(x - 2, y - 5, x + 2, y - 8, glows > 0.3 ? paint("#ff9a3c") : STEEL_DIM);
  field.rect(x - 4, y, 9, 7, STEEL);
  for (let row = 0; row < 3; row++) field.rect(x - 4, y + 1 + row * 2, 9, 1, STEEL_DIM);
  if (glows > 0.05) field.glow(x, y - 7, 60 * glows, paint("#ffe9a8"), 0.55);
}

/** What floats by out there. Nobody can say how it came to be here. */
export type Stray = "duck" | "teapot" | "sandwich" | "cube" | "banana" | "bottle" | "donut" | "sock" | "plant" | "cassette";
export const STRAYS: ReadonlyArray<Stray> = ["duck", "teapot", "sandwich", "cube", "banana", "bottle", "donut", "sock", "plant", "cassette"];
export function stray(field: Field, kind: Stray, cx: number, cy: number, turn: number, size = 1): void {
  const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
  const at = (x: number, y: number): Spot => [cx + (x * cos - y * sin) * size, cy + (x * sin + y * cos) * size];
  const oval = (x: number, y: number, r: number, colour: Paint) => field.disc(...at(x, y), r * size, colour);
  const shape = (colour: Paint, ...corners: ReadonlyArray<Spot>) => field.shape(corners.map(([x, y]) => at(x, y)), colour);
  const line = (a: Spot, b: Spot, colour: Paint, thick = 1) => field.line(...at(...a), ...at(...b), colour, Math.max(1, Math.round(thick * size)));
  switch (kind) {
    case "duck":
      shape(paint("#f8d040"), [-10, 0], [-13, -5], [-6, -2], [4, -3], [9, 2], [7, 8], [-5, 9]);
      oval(-1, 4, 6, paint("#f8d040"));
      oval(5, -6, 5.4, paint("#ffe070"));
      shape(paint("#f0803c"), [9, -7], [15, -5], [9, -3]);
      oval(6, -8, 1.2, DARK);
      shape(paint("#d8a828"), [-5, 1], [3, 1], [0, 6]);
      return;
    case "teapot":
      oval(0, 1, 9, paint("#f4f0ea"));
      oval(-2, -1, 6, WHITE);
      line([8, 1], [15, -6], paint("#f4f0ea"), 3);
      line([-8, -3], [-13, 0], paint("#4a7ac8"), 2);
      line([-13, 0], [-8, 5], paint("#4a7ac8"), 2);
      line([-6, -8], [6, -8], paint("#4a7ac8"), 2);
      oval(0, -11, 2, paint("#4a7ac8"));
      oval(1, 3, 2.4, paint("#4a7ac8"));
      return;
    case "sandwich":
      shape(paint("#e8c080"), [-12, 6], [12, 6], [0, -9]);
      shape(paint("#f8e8c0"), [-9, 4], [9, 4], [0, -7]);
      line([-12, 7], [12, 7], paint("#6cc04a"), 2);
      line([-11, 9], [11, 9], paint("#f0705a"), 2);
      line([-12, 11], [12, 11], paint("#d8a860"), 2);
      return;
    case "cube":
      for (let row = 0; row < 3; row++) for (let column = 0; column < 3; column++) shape(paints("#e0483c", "#3a8ae0", "#f8d040", "#3ab060", "#ffffff", "#f08a3c")[(row * 5 + column * 2) % 6]!, [-9 + column * 6, -9 + row * 6], [-4 + column * 6, -9 + row * 6], [-4 + column * 6, -4 + row * 6], [-9 + column * 6, -4 + row * 6]);
      return;
    case "banana":
      line([-10, -5], [-5, 3], paint("#f8d040"), 4);
      line([-5, 3], [4, 5], paint("#f8d040"), 5);
      line([4, 5], [11, 0], paint("#e8b830"), 3);
      line([-10, -7], [-10, -5], paint("#7a5a2c"), 2);
      return;
    case "bottle":
      shape(paint("#58a878"), [-10, -5], [6, -5], [6, 5], [-10, 5]);
      shape(paint("#a8e0b8"), [-10, -5], [6, -5], [6, -3], [-10, -3]);
      line([6, 0], [13, 0], paint("#58a878"), 4);
      line([13, 0], [16, 0], paint("#c8925a"), 3);
      shape(paint("#fff4d8"), [-7, -2], [3, -2], [3, 3], [-7, 3]);
      return;
    case "donut":
      oval(0, 0, 10, paint("#d89a54"));
      oval(0, -1, 8.6, paint("#f07aa8"));
      oval(0, 0, 3, paint("#a86a34"));
      oval(0, 0, 2.2, DARK);
      for (let bit = 0; bit < 8; bit++) line([Math.cos(bit * 0.8) * 6, Math.sin(bit * 0.8) * 6], [Math.cos(bit * 0.8 + 0.2) * 6.5, Math.sin(bit * 0.8 + 0.2) * 6.5], paints("#ffffff", "#ffe070", "#8ae0f0")[bit % 3]!);
      return;
    case "sock":
      line([-2, -10], [-2, 2], paint("#e0483c"), 7);
      line([-2, 3], [7, 6], paint("#e0483c"), 7);
      line([-5, -8], [2, -8], WHITE, 2);
      line([-5, -3], [2, -3], WHITE, 2);
      return;
    case "plant":
      shape(paint("#c8683c"), [-7, 2], [7, 2], [5, 11], [-5, 11]);
      for (const leaf of [-1, -0.4, 0.3, 0.9]) line([0, 2], [leaf * 10, -9 + Math.abs(leaf) * 4], paint("#4aa850"), 3);
      oval(0, -9, 3, paint("#f07aa8"));
      return;
    case "cassette":
      shape(paint("#3a3f4e"), [-12, -8], [12, -8], [12, 8], [-12, 8]);
      shape(paint("#f0c878"), [-10, -6], [10, -6], [10, 1], [-10, 1]);
      oval(-4, -1, 2.4, WHITE);
      oval(4, -1, 2.4, WHITE);
      line([-6, 6], [6, 6], paint("#8a909e"), 2);
      return;
  }
}
