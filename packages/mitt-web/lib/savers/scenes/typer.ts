import { dither, mix, paint, paints, picture, type Field, type Paint } from "../field";
import { letters } from "../letters";
import type { Spot } from "../worker";

// A typewriter, seen by whoever sits at it. Every letter has its key, and its
// own arm that flies up to the paper; the paper goes along to the left under
// it, until the bell rings.

/** So many letters go on a line. */
export const LINE = 17;
const ROWS = ["QWERTYUIOP", "ASDFGHJKL'", "ZXCVBNM,.:"] as const;
const APART = 13.4;

/** Where a letter's key is, from the middle of the foot of the machine. */
export function keyOf(letter: string): Spot {
  for (const [row, keys] of ROWS.entries()) {
    const at = keys.indexOf(letter);
    if (at >= 0) return [(at - 4.5) * APART + (row - 1) * 4, -36 + row * 11.5];
  }
  return [0, -1];
}

/** What it is painted with: the body, its light, its shade, and what the keys are like. */
export type Coat = readonly [body: Paint, lit: Paint, dim: Paint, key: Paint, letter: Paint];
const coat = (...hexes: readonly string[]) => paints(...hexes) as unknown as Coat;
export const COATS: ReadonlyArray<Coat> = [
  coat("#3f7a72", "#74b0a4", "#27524e", "#fff8ec", "#2a2030"),
  coat("#b83a3c", "#e8705c", "#7a2228", "#2a2030", "#fff8ec"),
  coat("#34343e", "#62626e", "#1e1e26", "#f4ecd8", "#2a2030"),
  coat("#5a80b4", "#94b8e0", "#3a5684", "#fff8ec", "#2a2030"),
  coat("#e8d4a8", "#fff4d8", "#b49a6c", "#7a4a34", "#fff4d8"),
  coat("#d88aa0", "#f8bccc", "#a45c74", "#fff8ec", "#5a2c3c"),
];

export interface Typing {
  /** What is written on the sheet, the last line being written; without a sheet there is none. */
  readonly lines: ReadonlyArray<string> | undefined;
  /** How far the carriage is to the right of its middle. */
  readonly along: number;
  /** How far the sheet is in: 1 as it should be, more as it is pulled out. */
  readonly up: number;
  /** The key that is down, and how far. */
  readonly key?: string;
  readonly down: number;
  /** How far the lever is pushed. */
  readonly lever: number;
  /** How far the sheet has still to go to its next line: 1 is all of one. */
  readonly roll?: number;
}

/** Where the lever is at the left end of the carriage, from the middle of the foot. */
export const leverOf = (along: number): Spot => [along - 84, -78];

/** Its foot is at x, y. */
export function typer(field: Field, x: number, y: number, [body, lit, dim, key, letter]: Coat, { lines, along, up, key: pressed, down, lever, roll = 0 }: Typing): void {
  const DARK = paint("#1c1622");
  const [steel, shine, low] = paints("#b4bcc8", "#f0f4f8", "#6c7484") as [Paint, Paint, Paint];
  x = Math.round(x);
  y = Math.round(y);
  const cx = Math.round(x + along);

  // Its shadow, and the sheet, which comes up behind the roller.
  for (let row = 0; row < 7; row++) for (let column = -96; column <= 96; column++) if (Math.abs(column) < 96 - row * 2) field.tint(x + column, y + row, DARK, 0.24);
  if (lines) {
    const [leaf, edge, ink] = paints("#fdf8ec", "#d8ccb4", "#2c3a68") as [Paint, Paint, Paint];
    const tall = Math.round(54 * up);
    const top = y - 66 - tall;
    field.rect(cx - 39, top, 78, tall + 6, leaf);
    field.rect(cx - 39, top, 78, 1, edge);
    field.rect(cx - 39, top, 1, tall, paint("#ffffff"));
    field.rect(cx + 38, top, 1, tall, edge);
    const rest = lines.slice(-Math.ceil((tall - 2) / 7));
    for (const [index, line] of rest.entries()) {
      const ly = y - 66 - 11 - (rest.length - 1 - index) * 7 + Math.round(roll * 7);
      if (ly > top + 1) letters(field, line, cx - 34, ly, ink);
    }
  }

  // The carriage: the roller, a knob at each end, and what holds the sheet to it.
  field.rect(cx - 74, y - 71, 148, 12, DARK);
  field.rect(cx - 74, y - 70, 148, 3, paint("#5a5868"));
  field.rect(cx - 74, y - 61, 148, 2, paint("#0f0c14"));
  for (const side of [-1, 1]) {
    field.rect(cx + side * 78 - 5, y - 73, 10, 15, dim);
    field.rect(cx + side * 78 - 5, y - 73, 10, 3, lit);
    for (let groove = 0; groove < 3; groove++) field.rect(cx + side * 78 - 4 + groove * 3, y - 70, 1, 11, body);
  }
  field.rect(cx - 74, y - 59, 148, 5, steel);
  field.rect(cx - 74, y - 59, 148, 1, shine);
  for (let mark = 0; mark < 24; mark++) field.rect(cx - 70 + mark * 6, y - 57, 1, mark % 4 ? 1 : 2, low);
  if (lines) for (const roll of [-26, 26]) {
    field.rect(cx + roll - 4, y - 72, 8, 4, steel);
    field.rect(cx + roll - 4, y - 72, 8, 1, shine);
  }
  const [lx, ly] = [cx - 80, y - 72];
  field.line(lx, ly, lx - 9 + lever * 13, ly - 13 + lever * 4, low, 5);
  field.line(lx, ly - 1, lx - 9 + lever * 13, ly - 14 + lever * 4, shine, 3);
  field.disc(lx - 9 + lever * 13, ly - 14 + lever * 4, 3, steel);

  field.stamp(machine([body, lit, dim, key, letter]), x - 92, y - 58);
  if (!pressed) return;
  if (pressed === " ") {
    field.rect(x - 40, y - 4, 80, 2, mix(dim, DARK, 0.45));
    field.rect(x - 40, y - 2, 80, 5, key);
    return;
  }
  const [kx, ky] = keyOf(pressed);
  if (down > 0.4) {
    field.line(x + kx * 0.34, y - 46, x, y - 65, shine, 2);
    field.rect(x - 2, y - 68, 5, 4, steel);
  }
  if (down < 0.2) return;
  const [px, py] = [Math.round(x + kx), Math.round(y + ky)];
  field.oval(px, py, 6.4, 5.4, mix(dim, DARK, 0.45));
  button(field, px, py + Math.round(down * 3), pressed, key, letter);
}

function button(field: Field, x: number, y: number, name: string, key: Paint, letter: Paint): void {
  field.oval(x, y + 1, 5.6, 4.8, paint("#1c1622"));
  field.oval(x, y, 5.6, 4.6, paint("#b4bcc8"));
  field.oval(x, y, 4.6, 3.8, key);
  letters(field, name, x - 1, y - 2, letter);
}

const MADE = new Map<Paint, Field>();
/** All of it that keeps still, with its foot at 92, 58. */
function machine([body, lit, dim, key, letter]: Coat): Field {
  const was = MADE.get(body);
  if (was) return was;
  const DARK = paint("#1c1622");
  const [steel, low] = paints("#b4bcc8", "#6c7484") as [Paint, Paint];
  const made = picture(185, 64, (field) => {
    const [x, y] = [92, 58];
    // The body, wide at its foot, with the arms of the letters in a half round.
    field.shape([[x - 66, y - 56], [x + 66, y - 56], [x + 76, y - 40], [x + 90, y + 4], [x - 90, y + 4], [x - 76, y - 40]], dim);
    field.shape([[x - 64, y - 55], [x + 64, y - 55], [x + 73, y - 41], [x + 86, y + 1], [x - 86, y + 1], [x - 73, y - 41]], body);
    field.shape([[x - 64, y - 55], [x + 64, y - 55], [x + 65, y - 53], [x - 65, y - 53]], lit);
    field.line(x - 73, y - 41, x - 86, y + 1, lit, 2);
    field.line(x + 73, y - 41, x + 86, y + 1, dim, 2);
    for (let row = 0; row < 12; row++) {
      const half = 32 * Math.sqrt(1 - (row / 12) ** 2);
      for (let column = -Math.floor(half); column <= half; column++) field.put(x + column, y - 55 + row, row < 1 ? paint("#0f0c14") : Math.round((Math.atan2(row + 3, column) / Math.PI) * 40) % 2 ? low : DARK);
    }
    // What it is called.
    field.rect(x - 17, y - 43, 35, 1, lit);
    for (const side of [-1, 1]) {
      field.disc(x + side * 50, y - 48, 4, DARK);
      field.disc(x + side * 50, y - 48, 2.6, side < 0 ? paint("#c23c3c") : steel);
    }
    // The keys, on a dark ground.
    field.shape([[x - 70, y - 42], [x + 70, y - 42], [x + 79, y - 2], [x - 79, y - 2]], mix(dim, DARK, 0.45));
    for (const [row, keys] of ROWS.entries()) for (const [index, name] of [...keys].entries()) {
      const [px, py] = [Math.round(x + (index - 4.5) * APART + (row - 1) * 4), Math.round(y - 36 + row * 11.5)];
      field.rect(px - 1, py + 3, 3, 5, low);
      button(field, px, py, name, key, letter);
    }
    field.rect(x - 40, y - 3, 80, 6, DARK);
    field.rect(x - 40, y - 4, 80, 5, key);
    field.rect(x - 40, y - 4, 80, 1, paint("#ffffff"));
  });
  MADE.set(body, made);
  return made;
}

/** Words on lines that are no longer than one of the machine's. */
export function wrapped(text: string, long = LINE): string[] {
  const lines: string[] = [];
  for (const word of text.split(" ")) {
    const last = lines[lines.length - 1];
    if (last !== undefined && last.length + 1 + word.length <= long) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

/** A sheet that lies on the desk. `s`: how much of it is written, `marks`: how much of that is corrected. */
export function leaf(field: Field, x: number, y: number, written = 1, marks = 0): void {
  const [white, edge, ink, red] = paints("#fdf8ec", "#d0c4ac", "#8a8ca8", "#d83a3c") as [Paint, Paint, Paint, Paint];
  field.shape([[x - 25, y - 34], [x + 21, y - 34], [x + 27, y], [x - 29, y]], edge);
  field.shape([[x - 25, y - 35], [x + 21, y - 35], [x + 27, y - 1], [x - 29, y - 1]], white);
  for (let line = 0; line < 8; line++) {
    if (line / 8 >= written) break;
    const at = y - 31 + line * 3.6;
    const half = 21 + line * 0.5;
    for (let column = -half; column < half * (line % 3 === 2 ? 0.2 : 0.86); column++) if (dither(Math.round(column) + line * 5, line) > 0.28) field.put(x - 2 + column, at, ink);
  }
  if (marks <= 0) return;
  const strokes: ReadonlyArray<readonly [number, number, number, number]> = [[-20, -27, 8, -28], [-20, -23, 14, -21], [10, -33, 20, -26], [-10, -16, 0, -8], [0, -8, 17, -22]];
  for (const [index, [ax, ay, bx, by]] of strokes.entries()) {
    const share = Math.min(1, Math.max(0, marks * strokes.length - index));
    if (share > 0) field.line(x + ax, y + ay, x + ax + (bx - ax) * share, y + ay + (by - ay) * share, red, index > 2 ? 2 : 1);
  }
}
