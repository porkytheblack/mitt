import { clamp, dither, ease, Field, hash, lerp, mix, paint, paints, picture, wrap, type Paint } from "../field";
import { letters } from "../letters";
import type { Spot } from "../worker";
import type { Look, Pane, Plan } from "./den";

// What lies about on the desk of somebody who writes programs, and what
// crawls out of them.

const WHITE = paint("#ffffff");
const DARK = paint("#1a1826");
const [STEEL, IRON, SHINE] = paints("#8c98ac", "#5a6478", "#c8d2e0") as [Paint, Paint, Paint];
const [CASE, CASE_LIT, CASE_DIM] = paints("#2c2e3c", "#4a4e62", "#181a24") as [Paint, Paint, Paint];
const [RED, GOLD, GREEN, BLUE, PINK] = paints("#f0506a", "#ffd34d", "#5ae08c", "#5aa8f0", "#ff6ac0") as [Paint, Paint, Paint, Paint, Paint];
const CARDS = paints("#e0b47c", "#c4935c", "#9c7040") as [Paint, Paint, Paint];

/** How much of the desk is drawn beside what is in sight, and above its edge. */
const [FROM, TO, UP] = [-60, 860, 4];

export class Table {
  private readonly still: Field;

  constructor(height: number, edge: number, plan: Plan, { view, desk: [lit, body, grain], strip }: Look, seed: number) {
    this.still = picture(TO - FROM, UP + height - edge + 30, (field) => {
      const { width } = field;
      const metal = view === "cellar";
      for (let y = UP; y < field.height; y++) for (let x = 0; x < width; x++) {
        const down = y - UP;
        const wave = down * 1.1 + Math.sin(x / 90 + seed) * 5 + Math.sin(x / 31 + down / 9) * 1.4;
        const ring = wave - Math.floor(wave / 13) * 13;
        field.cells[y * width + x] = down < 2 ? lit : down === 2 ? mix(lit, body, 0.5) : metal ? (dither(x, y) > 0.9 ? grain : body) : ring < 1 ? grain : ring < 2.4 && dither(x, y) > 0.6 ? grain : body;
      }
      const at = ([x, y]: Spot): Spot => [Math.round(x - FROM), Math.round(y + UP)];
      const shadow = (x: number, y: number, rx: number, ry: number, share = 0.26) => {
        const [px, py] = at([x, y]);
        for (let row = -ry; row <= ry; row++) for (let column = -rx; column <= rx; column++) if ((column / rx) ** 2 + (row / ry) ** 2 < 1) field.tint(px + column, py + row, DARK, share);
      };
      // Something for the wrists: large, dark, and with a seam round it.
      {
        const [x, y] = at(plan.keys);
        const [left, right] = [x - 92, at(plan.mouse)[0] + 40];
        const [mat, seam] = [mix(strip[1], DARK, 0.78), mix(strip[0], DARK, 0.2)];
        field.shape([[left + 8, y - 44], [right - 8, y - 44], [right + 4, y + 24], [left - 4, y + 24]], seam);
        field.shape([[left + 9, y - 43], [right - 9, y - 43], [right + 2, y + 23], [left - 2, y + 23]], mat);
        for (let line = 0; line < 5; line++) for (let step = 0; step < right - left - 20; step += 2) field.put(left + 12 + step, y - 34 + line * 13 + Math.sin(step / 24 + line) * 4, mix(mat, strip[line % 2]!, 0.2));
      }
      // What the robot stands on: here it is let out, and here it comes home.
      {
        const [x, y] = at(plan.bot);
        shadow(plan.bot[0] + 2, plan.bot[1] + 3, 33, 9);
        field.oval(x, y + 2, 32, 8, CASE_DIM);
        field.oval(x, y, 32, 8, CASE_LIT);
        field.oval(x, y, 29, 6.6, CASE);
        for (let mark = 0; mark < 16; mark++) {
          const way = (mark * Math.PI) / 8;
          field.rect(x + Math.cos(way) * 30 - 1, y + Math.sin(way) * 7.4, 2, 1, mark % 2 ? GOLD : CASE_DIM);
        }
        // A cable from there to where it gets its ideas from.
        const [mx, my] = at([plan.main.x + 14, 4]);
        for (let step = 0; step <= 90; step++) {
          const share = step / 90;
          field.rect(lerp(x - 30, mx, share), lerp(y + 1, my, share) + Math.sin(share * Math.PI) * 9, 2, 2, share % 0.1 < 0.05 ? mix(strip[0], DARK, 0.2) : mix(strip[0], DARK, 0.4));
        }
      }
      for (const [dx, dy, rx, ry] of [[plan.main.x, 5, 40, 7], [plan.small.x, 4, plan.high ? 0 : 20, 5], [plan.mug[0] + 3, plan.mug[1], 19, 6], [plan.duck[0] + 2, plan.duck[1], 15, 5], [plan.jar[0] + 3, plan.jar[1], 18, 6]] as const) if (rx) shadow(dx, dy, rx, ry);
      // A mat under the mug, which is a disk nobody can read any more.
      {
        const [x, y] = at(plan.mug);
        field.shape([[x - 15, y - 7], [x + 14, y - 7], [x + 18, y + 5], [x - 19, y + 5]], mix(BLUE, DARK, 0.4));
        field.shape([[x - 8, y - 7], [x + 7, y - 7], [x + 8, y - 3], [x - 9, y - 3]], SHINE);
      }
      // Notes, for whatever has to be thought of.
      {
        const [x, y] = at(plan.pad);
        for (let sheet = 0; sheet < 5; sheet++) field.shape([[x - 13, y - 17 - sheet], [x + 11, y - 17 - sheet], [x + 13, y - sheet], [x - 15, y - sheet]], sheet % 2 ? paint("#d8b83c") : paint("#ffe06a"));
        field.line(x + 18, y - 14, x + 30, y - 2, RED, 3);
        field.line(x + 28, y - 4, x + 32, y, DARK, 2);
      }
    });
  }

  paint(field: Field, cam: number, edge: number, wash: Paint, share: number): void {
    field.stamp(this.still, FROM - cam, edge - UP, share > 0.01 ? { wash, share } : {});
  }
}

// ── The screens ───────────────────────────────────────────────────────────

const RIM = 4;
/** What a screen looks like from the front, with this on it. `foot` is where its lower rim ends. */
export function screen(field: Field, x: number, foot: number, { wide, high }: Pane, shows: Field, desk: number, arm: boolean): void {
  const [left, top] = [Math.round(x - wide / 2), Math.round(foot - RIM - high)];
  if (arm) {
    field.rect(x - 3, foot - 8, 6, Math.max(0, desk - foot + 8), IRON);
    field.rect(x - 3, foot - 8, 2, Math.max(0, desk - foot + 8), STEEL);
  } else {
    field.rect(x - 11, foot - 2, 22, desk - foot, IRON);
    field.rect(x - 11, foot - 2, 3, desk - foot, STEEL);
  }
  field.oval(x, desk, arm ? 17 : 36, arm ? 4 : 6, CASE_DIM);
  field.oval(x, desk - 2, arm ? 17 : 36, arm ? 4 : 6, IRON);
  field.oval(x - 4, desk - 3, arm ? 10 : 24, arm ? 2 : 3, STEEL);
  field.rect(left - RIM, top - RIM + 1, wide + RIM * 2, high + RIM * 2 - 2, CASE);
  field.rect(left - RIM + 1, top - RIM, wide + RIM * 2 - 2, high + RIM * 2, CASE);
  field.run(left - RIM + 1, left + wide + RIM - 2, top - RIM, CASE_LIT);
  field.rect(left - RIM, top - RIM + 1, 1, high + RIM * 2 - 2, CASE_LIT);
  field.run(left - RIM + 1, left + wide + RIM - 2, top + high + RIM - 1, CASE_DIM);
  for (let row = 0; row < high; row++) {
    const y = top + row;
    if (y < 0 || y >= field.height) continue;
    const [a, b] = [Math.max(0, -left), Math.min(wide, field.width - left)];
    if (b > a) field.cells.set(shows.cells.subarray(row * shows.width + a, row * shows.width + b), y * field.width + left + a);
  }
  // It isn't quite clean.
  for (let row = 0; row < high * 0.8; row++) for (const [at, thick] of [[0.74, 12], [0.86, 4]] as const) for (let column = 0; column < thick; column++) {
    const cx = wide * at - row * 0.55 + column;
    if (cx >= 0 && cx < wide) field.tint(left + cx, top + row, WHITE, 0.035);
  }
  field.put(x, top - 2, DARK);
  field.rect(left + wide - 5, top + high + 1, 2, 1, GREEN);
}

/** The light round the screens, on whatever is behind them: worked out once, and only its colour goes on. */
export class Halo {
  private readonly much: Uint8Array;
  private readonly left: number;
  private readonly top: number;
  private readonly wide: number;
  private readonly high: number;

  constructor(panes: ReadonlyArray<Pane>) {
    const reach = 34;
    this.left = Math.min(...panes.map(({ x, wide }) => x - wide / 2)) - reach;
    this.top = Math.min(...panes.map(({ foot, high }) => foot - high)) - reach;
    this.wide = Math.ceil(Math.max(...panes.map(({ x, wide }) => x + wide / 2)) + reach - this.left);
    this.high = Math.ceil(Math.max(...panes.map(({ foot }) => foot)) + reach - this.top);
    this.much = new Uint8Array(this.wide * this.high);
    for (let y = 0; y < this.high; y++) for (let x = 0; x < this.wide; x++) {
      const near = Math.min(...panes.map((pane) => {
        const [dx, dy] = [Math.max(0, Math.abs(x + this.left - pane.x) - pane.wide / 2), Math.max(0, Math.abs(y + this.top - pane.foot + pane.high / 2) - pane.high / 2)];
        return dx || dy ? Math.hypot(dx, dy) : 99;
      }));
      const share = clamp(1 - near / reach);
      this.much[y * this.wide + x] = Math.floor(share * share * 5 + dither(x, y));
    }
  }

  paint(field: Field, dx: number, edge: number, [one, two]: readonly [Paint, Paint], strength: number, t: number): void {
    const [left, top] = [Math.round(this.left + dx), Math.round(edge + this.top)];
    for (let x = Math.max(0, -left); x < Math.min(this.wide, field.width - left); x++) {
      const ink = mix(one, two, 0.5 + 0.5 * Math.sin(x / 38 - t * 1.4));
      for (let y = Math.max(0, -top); y < Math.min(this.high, edge - top); y++) {
        const much = this.much[y * this.wide + x]!;
        if (!much) continue;
        const at = (top + y) * field.width + left + x;
        field.cells[at] = mix(field.cells[at]!, ink, (much / 5) * strength);
      }
    }
  }
}

// ── The keys ──────────────────────────────────────────────────────────────

const ROWS = ["1234567890-=", "QWERTYUIOP[]", "ASDFGHJKL;'/", "ZXCVBNM,.<>?"] as const;
const PITCH = 8;
const halfAt = (row: number): number => 63 + row * 2;
/** Where a key is, from the middle of all of them. The last row has only the long one, and there is one to send it off with. */
export function keyOf(letter: string): Spot {
  if (letter === " ") return [-6, 6];
  if (letter === "\n") return [64, -10];
  const other: Readonly<Record<string, string>> = { "(": "9", ")": "0", "{": "[", "}": "]", ":": ";", "!": "1", "%": "5", "#": "3", "*": "8", "&": "7", "+": "=", _: "-" };
  const key = other[letter] ?? letter;
  const row = Math.max(0, ROWS.findIndex((keys) => keys.includes(key)));
  const at = Math.max(0, ROWS[row]!.indexOf(key));
  return [lerp(-halfAt(row) + 9, halfAt(row) - 13, at / 11) + row * 1.5 - 3, -28 + row * PITCH];
}
/** Which colour the light under them has. */
const hue = (at: number): Paint => {
  const tones = [PINK, GOLD, GREEN, BLUE, PINK];
  const share = wrap(at, 1) * 4;
  return mix(tones[Math.floor(share)]!, tones[Math.floor(share) + 1]!, share % 1);
};
export interface Pressed {
  readonly letter: string;
  readonly since: number;
}
export type Caps = readonly [lit: Paint, body: Paint, dim: Paint, special: Paint];
export const CAPS: ReadonlyArray<Caps> = [
  paints("#f8f4ec", "#dcd6cc", "#a8a298", "#f08a5c"),
  paints("#5c6078", "#40445a", "#2a2c3c", "#5ad0c0"),
  paints("#ffd0dc", "#f0a8bc", "#c07c94", "#8c7cff"),
  paints("#a8dcd0", "#78bcac", "#508c80", "#ffd34d"),
  paints("#e8dcb8", "#ccbc90", "#9c8c64", "#c84a4c"),
] as unknown as ReadonlyArray<Caps>;

export function keyboard(field: Field, x: number, y: number, [lit, body, dim, special]: Caps, pressed: ReadonlyArray<Pressed>, t: number): void {
  const corners = (grow: number, down: number): Spot[] => [[x - 66 - grow, y - 34 - grow + down], [x + 66 + grow, y - 34 - grow + down], [x + 74 + grow, y + 12 + grow + down], [x - 74 - grow, y + 12 + grow + down]];
  field.shape(corners(2, 5), DARK);
  field.shape(corners(2, 2), CASE_DIM);
  field.shape(corners(2, 0), CASE_LIT);
  field.shape(corners(1, 0), CASE);
  const cap = (left: number, top: number, wide: number, ink: Paint, glow: number, at: number) => {
    field.rect(left - 1, top + 5, wide + 1, 2, hue(at + t * 0.12));
    const down = glow > 0 ? 1 : 0;
    const face = glow > 0 ? mix(ink, hue(at + t * 0.12), glow * 0.7) : ink;
    field.rect(left, top + down, wide, 6, dim);
    field.rect(left, top + down, wide, 5, face);
    field.rect(left, top + down, wide - 1, 1, glow > 0 ? WHITE : ink === body ? lit : mix(ink, WHITE, 0.4));
  };
  // A key that was hit still glows, and so do those round it: it goes outwards from there.
  const glowAt = (kx: number, ky: number): number => {
    let much = 0;
    for (const { letter, since } of pressed) {
      const [px, py] = keyOf(letter);
      const far = Math.hypot(kx - px, (ky - py) * 1.4);
      const age = t - since;
      if (far < 4 && age < 0.12) much = 1;
      const ring = Math.abs(far - age * 110);
      if (ring < 7 && age < 0.5) much = Math.max(much, (1 - age * 2) * 0.8);
    }
    return much;
  };
  for (let row = 0; row < 4; row++) {
    const half = halfAt(row);
    const [from, to] = [-half + 1, half - 1];
    const many = 13;
    for (let one = 0; one < many; one++) {
      const [a, b] = [Math.round(lerp(from, to, one / many)), Math.round(lerp(from, to, (one + 1) / many)) - 1];
      const ky = -28 + row * PITCH;
      cap(x + a, y + ky - 4, b - a, one === 0 || one === many - 1 ? special : body, glowAt((a + b) / 2, ky), (a + 80) / 160);
    }
  }
  for (const [a, b, ink] of [[-70, -55, special], [-53, -41, body], [-39, 27, body], [29, 41, body], [43, 55, body], [57, 70, special]] as const) cap(x + a, y + 4, b - a, ink, glowAt((a + b) / 2, 6) * (b - a > 40 ? 0.8 : 1), (a + 80) / 160);
}

/** Its nose is up there. `click`: how far down its button is. */
export function mouse(field: Field, x: number, y: number, click: number, strip: Paint): void {
  field.oval(x + 1, y + 2, 11, 15, DARK);
  field.oval(x, y, 11, 15, paint("#d8dce8"));
  field.oval(x - 1, y - 1, 9, 13, WHITE);
  field.rect(x, y - 14 + click, 1, 12, paint("#a4a8bc"));
  field.run(x - 9, x + 9, y - 2, paint("#a4a8bc"));
  field.rect(x - 1, y - 11 + click, 3, 6, DARK);
  field.rect(x - 1, y - 10 + click, 3, 3, strip);
}

// ── What else stands there ────────────────────────────────────────────────

export function mug(field: Field, x: number, y: number, full: number, kind: number, size = 1): void {
  const s = size;
  const [lit, body, dim] = [paints("#ff8c74", "#e0584c", "#a83a34"), paints("#7cc4f4", "#4a90d8", "#30649c"), paints("#ffffff", "#ece8e0", "#bcb4a8"), paints("#b49cf4", "#8a6ae0", "#5c44a4")][wrap(kind, 4)]! as [Paint, Paint, Paint];
  for (const [r, ink] of [[8, dim], [7, body]] as const) field.ring(x + 14 * s, y - 13 * s, r * s, ink, Math.ceil(2 * s));
  field.rect(x - 14 * s, y - 25 * s, 28 * s, 24 * s, body);
  field.oval(x, y - 2 * s, 14 * s, 4 * s, body);
  field.rect(x - 14 * s, y - 25 * s, 3 * s, 23 * s, lit);
  field.rect(x + 9 * s, y - 25 * s, 5 * s, 23 * s, dim);
  field.oval(x, y - 25 * s, 14 * s, 4.4 * s, lit);
  field.oval(x, y - 24.6 * s, 12 * s, 3.4 * s, dim);
  if (full > 0.06) {
    field.oval(x, y - (22.6 + full * 1.6) * s, (10.6 + full) * s, 2.8 * s, paint("#4a2a1c"));
    field.oval(x - 3 * s, y - (23.2 + full * 1.6) * s, 5 * s, 1 * s, paint("#8c5a3c"));
  }
  const ink = wrap(kind, 4) === 2 ? DARK : WHITE;
  const text = ["</>", "1UP", "404", "ZZZ"][wrap(kind, 4)]!;
  letters(field, text, Math.round(x - 6 * s) - 1, Math.round(y - 15 * s), ink);
}

/** It knows no language, and so it understands everything. */
export function rubber(field: Field, x: number, y: number, size: number, squeezed: number, look: number): void {
  const s = size;
  const [lit, body, dim] = paints("#fff09c", "#ffd23c", "#dc9c1c") as [Paint, Paint, Paint];
  const [wide, high] = [1 + squeezed * 0.24, 1 - squeezed * 0.26];
  field.oval(x + 1, y - 8 * s * high, 15 * s * wide, 9 * s * high, dim);
  field.oval(x, y - 9 * s * high, 15 * s * wide, 8.6 * s * high, body);
  field.shape([[x + 11 * s, y - 11 * s * high], [x + 19 * s * wide, y - 19 * s * high], [x + 15 * s, y - 6 * s * high]], body);
  field.oval(x + 3 * s, y - 9 * s * high, 7 * s * wide, 4.4 * s * high, dim);
  field.oval(x + 2 * s, y - 10 * s * high, 6.6 * s * wide, 4 * s * high, lit);
  const [hx, hy] = [x - 6 * s, y - 23 * s * high];
  field.disc(hx + 0.6, hy + 0.6, 9 * s, dim);
  field.disc(hx, hy, 8.6 * s, body);
  field.oval(hx - 2 * s, hy - 4 * s, 4 * s, 2.4 * s, lit);
  field.shape([[hx - 6 * s, hy - 1 * s], [hx - 6 * s, hy + 4 * s], [hx - 14 * s, hy + (2 + squeezed * 2) * s]], paint("#f0803c"));
  field.disc(hx - 2 * s + look, hy - 2 * s, 1.7 * s, DARK);
  field.rect(hx - 3 * s + look, hy - 3 * s, Math.max(1, s), Math.max(1, s), WHITE);
}

/** Six legs, and always in a hurry. `x`, `y` is its middle. */
export function bug(field: Field, x: number, y: number, t: number, { kind = 0, size: s = 1, way = 1, runs = true, wings = false }: { kind?: number; size?: number; way?: number; runs?: boolean; wings?: boolean } = {}): void {
  const [lit, body, dim] = BUGS[wrap(kind, BUGS.length)]!;
  const step = runs ? t * 26 : 0;
  for (const side of [-1, 1]) for (let leg = 0; leg < 3; leg++) {
    const at = (leg - 1) * 3.4 * s;
    const swing = Math.sin(step + leg * 2 + (side > 0 ? Math.PI : 0)) * 2 * s;
    field.line(x + at, y, x + at + swing * way, y + side * 5.4 * s, DARK, s > 1.4 ? 2 : 1);
  }
  for (const side of [-1, 1]) field.line(x + way * 6 * s, y, x + way * 10 * s, y + side * (2.6 + Math.sin(t * 9) * 0.6) * s, DARK);
  if (wings) for (const side of [-1, 1]) field.oval(x - way * 2 * s, y + side * 4 * s, 5 * s, Math.max(1, Math.abs(Math.sin(t * 40)) * 3.6 * s), paint("#e8f4ff"));
  field.oval(x, y, 7 * s, 4.4 * s, dim);
  field.oval(x, y - 0.4 * s, 6.4 * s, 3.8 * s, body);
  field.oval(x - 1 * s, y - 1.6 * s, 3.4 * s, 1.4 * s, lit);
  field.disc(x + way * 6 * s, y, 2.4 * s, DARK);
  field.run(x - 6 * s, x + 5 * s, y, dim);
  for (const [dx, dy] of [[-3, -2], [1, -2.4], [-3, 2], [1, 2.2]] as const) field.rect(x + dx * s * way, y + dy * s, Math.max(1, s), Math.max(1, s), DARK);
  for (const side of [-1, 1]) field.put(x + way * 7 * s, y + side * 1.2 * s, WHITE);
}
export const BUGS: ReadonlyArray<readonly [Paint, Paint, Paint]> = [
  paints("#ff9a8c", "#e8443c", "#a02828"), paints("#b0f07c", "#5cc048", "#34803a"), paints("#d8b0ff", "#9a5ce8", "#643ca8"), paints("#8ce8ff", "#38a8e0", "#24709c"), paints("#ffe08a", "#f0a430", "#a86c1c"),
] as unknown as ReadonlyArray<readonly [Paint, Paint, Paint]>;

/** Those that were caught. They have all they need, and it isn't for long. */
export function jar(field: Field, x: number, y: number, held: ReadonlyArray<number>, t: number, night: number, open: number, size = 1): void {
  const s = size;
  const [wide, high] = [15 * s, 34 * s];
  for (let row = 0; row < high; row++) {
    const half = row > high - 5 * s ? wide - (row - (high - 5 * s)) * 0.7 : row < 3 ? wide - 2 + row * 0.6 : wide;
    for (let column = -Math.floor(half); column <= half; column++) field.tint(x + column, y - row, paint("#d8f4ff"), Math.abs(column) > half - 2 ? 0.6 : 0.2);
  }
  // Some earth, a twig, and a leaf.
  field.oval(x, y - 3 * s, wide - 2, 3 * s, paint("#7c5438"));
  field.line(x - 8 * s, y - 4 * s, x + 6 * s, y - 24 * s, paint("#8c6440"), 2);
  field.line(x + 1 * s, y - 17 * s, x + 9 * s, y - 20 * s, paint("#8c6440"));
  field.oval(x + 9 * s, y - 21 * s, 4 * s, 2 * s, paint("#6cc060"));
  field.oval(x - 5 * s, y - 14 * s, 3.4 * s, 1.7 * s, paint("#5cae54"));
  held.forEach((kind, index) => {
    const way = t * (0.5 + hash(index, 3) * 0.5) + index * 2.3;
    const flies = Math.sin(t * 0.7 + index * 1.7) > 0.3;
    const [bx, by] = [x + Math.sin(way) * 9 * s, y - (flies ? 14 + Math.sin(way * 1.4) * 9 : 5 + (index % 2) * 2) * s];
    if (night > 0.3) field.glow(bx, by, 13, BUGS[wrap(kind, BUGS.length)]![0], night * 0.6);
    bug(field, bx, by, t, { kind, size: 0.62 * s, way: Math.cos(way) > 0 ? 1 : -1, wings: flies });
  });
  for (let row = 4; row < high - 6; row++) field.tint(x - wide + 4, y - row, WHITE, 0.7);
  for (let row = 8; row < high * 0.5; row++) field.tint(x - wide + 6, y - row, WHITE, 0.4);
  field.run(x - wide + 2, x + wide - 2, y, paint("#a8c8d8"));
  const lift = open * 13;
  field.rect(x - 11 * s + open * 8, y - high - 5 * s - lift, 22 * s, 6 * s, GOLD);
  field.rect(x - 11 * s + open * 8, y - high - 5 * s - lift, 22 * s, 1, WHITE);
  for (let hole = 0; hole < 4; hole++) field.rect(x - 8 * s + open * 8 + hole * 5 * s, y - high - 2 * s - lift, 2, 1, paint("#a87c1c"));
}

const NOTES: ReadonlyArray<readonly [string, string]> = [["TEA", "NOW"], ["CALL", "MUM"], ["42", "?"], ["DONT", "DO X"], ["FEED", "CAT"], ["BE", "NICE"], ["GO", "OUT"], ["ASK", "DUCK"], ["SLEP", "!!"], ["IT", "RUNS"], ["NO", "FRI"], ["BUY", "NUTS"]];
export function sticky(field: Field, x: number, y: number, which: number, lift: number): void {
  const ink = paints("#ffe06a", "#ff9ac0", "#a8e89c", "#9cd8ff")[wrap(which, 4)]!;
  field.rect(x - 9, y - 1, 19, 18, mix(ink, DARK, 0.4));
  field.rect(x - 10, y - 2, 19, 17 - lift, ink);
  field.rect(x - 10, y - 2, 19, 2, mix(ink, DARK, 0.12));
  if (lift) field.shape([[x - 10, y + 15 - lift], [x + 9, y + 15 - lift], [x + 9, y + 12 - lift * 2], [x - 8, y + 12 - lift * 2]], mix(ink, WHITE, 0.4));
  NOTES[wrap(which, NOTES.length)]!.forEach((text, row) => letters(field, text, x - 8, y + 2 + row * 6, mix(ink, DARK, 0.8)));
}

/** Whatever came in it: whoever has a cat has a box for it. `front` is what is before the cat. */
export function crate(field: Field, x: number, y: number, front: boolean): void {
  const [lit, body, dim] = CARDS;
  if (!front) {
    field.rect(x - 25, y - 23, 51, 22, dim);
    field.shape([[x - 25, y - 23], [x - 1, y - 23], [x - 8, y - 31], [x - 35, y - 30]], mix(body, dim, 0.4));
    field.shape([[x + 26, y - 23], [x + 1, y - 23], [x + 9, y - 30], [x + 36, y - 31]], mix(body, dim, 0.5));
    return;
  }
  field.rect(x - 26, y - 17, 53, 18, body);
  field.rect(x - 26, y - 17, 53, 2, lit);
  field.rect(x + 23, y - 17, 4, 18, dim);
  field.rect(x - 3, y - 17, 6, 18, mix(body, lit, 0.7));
  letters(field, "PARTS", x - 23, y - 9, dim);
  field.art(["..#..", ".###.", "#.#.#", "..#..", "..#.."], x + 10, y - 11, { "#": dim });
}

/** What a robot goes out into the world in. `shut`: how far its lid is down, `bow`: how much of a ribbon there is. */
export function parcel(field: Field, x: number, y: number, shut: number, bow: number, front: boolean): void {
  const [lit, body, dim] = CARDS;
  const [wide, high] = [27, 30];
  if (!front) {
    field.rect(x - wide, y - high - 6, wide * 2, high, dim);
    if (shut < 1) for (const side of [-1, 1]) field.shape([[x + side * wide, y - high - 6], [x + side * 2, y - high - 6], [x + side * lerp(12, 2, shut), y - high - lerp(16, 6, shut)], [x + side * lerp(wide + 12, wide, shut), y - high - lerp(15, 6, shut)]], mix(body, dim, 0.4));
    return;
  }
  field.rect(x - wide - 1, y - high, wide * 2 + 2, high + 1, body);
  field.rect(x - wide - 1, y - high, 3, high + 1, lit);
  field.rect(x + wide - 3, y - high, 4, high + 1, dim);
  if (shut > 0) {
    const top = y - high - 6 * shut;
    field.shape([[x - wide, y - high], [x + wide, y - high], [x + wide - 3, top], [x - wide + 3, top]], lit);
    field.run(x - wide + 3, x + wide - 3, top, mix(lit, WHITE, 0.4));
  }
  field.rect(x - 19, y - 13, 15, 9, WHITE);
  field.rect(x - 17, y - 11, 8, 1, DARK);
  field.rect(x - 17, y - 9, 11, 1, DARK);
  field.rect(x - 17, y - 7, 6, 1, DARK);
  if (bow > 0) {
    const down = Math.round((high + 6) * clamp(bow * 1.6));
    field.rect(x + 5, y - high - 6, 6, down, RED);
    field.rect(x + 5, y - high - 6, 2, down, mix(RED, WHITE, 0.4));
    if (bow > 0.5) {
      const s = clamp((bow - 0.5) * 2);
      for (const side of [-1, 1]) {
        field.oval(x + 8 + side * 8 * s, y - high - 10, 7 * s, 4.4 * s, RED);
        field.oval(x + 8 + side * 8 * s, y - high - 10, 4 * s, 2 * s, mix(RED, DARK, 0.4));
      }
      field.disc(x + 8, y - high - 9, 3 * s, mix(RED, WHITE, 0.3));
    }
  }
}

export function drone(field: Field, x: number, y: number, t: number): void {
  for (const side of [-1, 1]) {
    field.line(x, y, x + side * 25, y - 5, IRON, 3);
    field.rect(x + side * 25 - 2, y - 11, 5, 8, STEEL);
    const half = 17 * Math.abs(Math.cos(t * 33 + side));
    for (let column = -17; column <= 17; column++) field.tint(x + side * 25 + column, y - 12, WHITE, 0.4);
    field.rect(x + side * 25 - half, y - 13, half * 2 + 1, 2, SHINE);
    // It holds on to it.
    field.line(x + side * 9, y + 4, x + side * 15, y + 14, STEEL, 2);
    field.line(x + side * 15, y + 14, x + side * 11, y + 19, STEEL, 2);
  }
  field.block(x - 13, y - 7, 27, 13, WHITE, WHITE, paint("#b8c0d0"));
  field.rect(x - 10, y - 4, 21, 6, DARK);
  for (const side of [-1, 1]) field.rect(x + side * 5 - 1, y - 3, 3, 4, wrap(t, 3.1) < 0.12 ? DARK : BLUE);
  field.put(x, y - 9, Math.floor(t * 4) % 2 ? RED : GREEN);
}

/** What one thinks when one has asked the duck: at first only that something is wrong. */
export function thought(field: Field, x: number, y: number, share: number): void {
  const grown = ease(share, 0, 0.16) - ease(share, 0.92, 1);
  if (grown < 0.1) return;
  for (const [dx, dy, r] of [[-14, 25, 2], [-11, 18, 3]] as const) field.disc(x + dx, y + dy, r * grown, WHITE);
  for (const [dx, dy, rx, ry] of [[0, 0, 19, 12], [-13, 3, 10, 8], [13, 3, 10, 8], [-6, -7, 11, 8], [8, -6, 10, 8]] as const) field.oval(x + dx, y + dy, rx * grown, ry * grown, WHITE);
  if (grown < 0.9) return;
  if (share < 0.55) {
    // It goes round and round.
    const dots = 1 + (Math.floor(share * 14) % 3);
    if (share < 0.3) letters(field, "?", x - 4, y - 7, BLUE, 3);
    else for (let dot = 0; dot < dots; dot++) field.disc(x - 9 + dot * 9, y, 2.4, IRON);
    return;
  }
  field.disc(x, y - 3, 6, GOLD);
  field.disc(x - 2, y - 5, 2, WHITE);
  field.rect(x - 2, y + 3, 5, 4, STEEL);
  for (let ray = 0; ray < 7; ray++) {
    const way = Math.PI + (ray * Math.PI) / 6;
    field.line(x + Math.cos(way) * 9, y - 3 + Math.sin(way) * 9, x + Math.cos(way) * 12, y - 3 + Math.sin(way) * 12, GOLD);
  }
}
