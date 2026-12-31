import { paint, paints, wrap, type Field, type Paint } from "../field";

// A cat, wherever there is somebody at work. It comes when it likes.

export type Coat = "ginger" | "smoke" | "soot" | "cream";
const COATS: Readonly<Record<Coat, readonly [fur: Paint, stripe: Paint, belly: Paint]>> = {
  ginger: paints("#e09a4a", "#b86c2c", "#fff0d8") as [Paint, Paint, Paint],
  smoke: paints("#8f98a8", "#646c7e", "#e8ecf2") as [Paint, Paint, Paint],
  soot: paints("#3c3844", "#26232e", "#f4f0ec") as [Paint, Paint, Paint],
  cream: paints("#eadcc4", "#c4a884", "#ffffff") as [Paint, Paint, Paint],
};
const WHITE = paint("#ffffff");
const DARK = paint("#1c1420");
const [EYES, NOSE] = paints("#a8d860", "#e0607a") as [Paint, Paint];

export interface Mood {
  /** Where it goes, and 0 when it stays. */
  readonly way?: -1 | 0 | 1;
  readonly pleased?: boolean;
  /** It lies there, rolled up. */
  readonly asleep?: boolean;
  readonly coat?: Coat;
  readonly size?: number;
  /** Where it looks, while it sits. */
  readonly look?: readonly [number, number];
  /** It puts a paw out, this far to this side. */
  readonly paw?: number;
}

/** Its feet are at x, y. */
export function moggy(field: Field, x: number, y: number, t: number, { way = 0, pleased = false, asleep = false, coat = "ginger", size: s = 1, look = [0, 0], paw = 0 }: Mood = {}): void {
  const [fur, stripe, belly] = COATS[coat];
  const box = (left: number, top: number, wide: number, high: number, colour: Paint) => field.rect(left, top, Math.max(1, Math.round(wide * s)), Math.max(1, Math.round(high * s)), colour);
  const ear = (hx: number, hy: number, side: number, up = 0) => {
    field.shape([[hx + side * 9 * s, hy - 3 * s], [hx + side * 8 * s, hy - (13 + up) * s], [hx + side * s, hy - 7 * s]], fur);
    if (s > 1.3) field.shape([[hx + side * 7.6 * s, hy - 5 * s], [hx + side * 7.2 * s, hy - (10.6 + up) * s], [hx + side * 3.4 * s, hy - 7 * s]], NOSE);
  };
  const tail = (from: number, dir: number) => {
    const steps = Math.round(18 * s);
    for (let step = 0; step < steps; step++) {
      const at = step / s;
      field.disc(from + dir * at * 0.9 * s, y - (5 + at * 1.1 + Math.sin(t * 2.2 + at / 5) * at * 0.16) * s, 1.8 * s, at % 6 < 2 ? stripe : fur);
    }
  };
  const head = (hx: number, hy: number) => {
    for (const side of [-1, 1]) ear(hx, hy, side);
    field.oval(hx, hy, 10 * s, 8.4 * s, fur);
    for (const mark of [-3, 0, 3]) box(hx + mark * s, hy - 8 * s, 1, 4, stripe);
    field.oval(hx, hy + 3.4 * s, 5 * s, 3.4 * s, belly);
    const shut = pleased || wrap(t, 4.1) < 0.14;
    for (const side of [-1, 1]) {
      const ex = hx + side * 5 * s;
      if (shut) field.line(ex - s, hy - s, ex + s, hy - (pleased ? 2 : 1) * s, DARK, Math.round(s));
      else {
        box(ex - 1.4 * s, hy - 2 * s, 3, 3, EYES);
        box(ex - 0.4 * s + look[0] * s, hy - 2 * s + look[1], 1, 3, DARK);
      }
    }
    box(hx - s, hy + s, 2, 1, NOSE);
    for (const side of [-1, 1]) for (const whisker of [2, 4]) field.line(hx + side * 6 * s, hy + whisker * s, hx + side * 13 * s, hy + (whisker - 1) * s, WHITE);
  };
  if (asleep) {
    const breath = Math.sin(t * 1.5) * 0.7;
    field.oval(x, y - 8 * s, 19 * s, (8.5 + breath) * s, fur);
    for (const mark of [-7, -1, 5]) field.line(x + mark * s, y - (15.6 + breath) * s, x + (mark - 2) * s, y - 10 * s, stripe, Math.round(2 * s));
    // Its tail goes round all of it.
    for (let step = 0; step < 26 * s; step++) field.disc(x + 17 * s - step * 1.25, y - 3 * s + Math.sin(step / 8 / s) * 1.4 * s, 2 * s, (step / s) % 7 < 2 ? stripe : fur);
    const [hx, hy] = [x - 12 * s, y - 9 * s];
    for (const side of [-1, 1]) ear(hx, hy, side * 0.86, wrap(t, 6) < 0.2 && side > 0 ? 2 : -1);
    field.oval(hx, hy, 9 * s, 7 * s, fur);
    field.oval(hx, hy + 3 * s, 4.4 * s, 2.8 * s, belly);
    for (const side of [-1, 1]) field.line(hx + (side * 5 - 1.4) * s, hy, hx + (side * 5 + 1.4) * s, hy, DARK, Math.round(s));
    box(hx - s, hy + s, 2, 1, NOSE);
    return;
  }
  if (way) {
    tail(x - way * 15 * s, -way);
    for (const [index, leg] of [-12, -7, 7, 12].entries()) box(x + (leg + Math.sin(t * 11 + index * 1.7) * 3) * s, y - 8 * s, 3, 8, index % 2 ? fur : stripe);
    field.oval(x, y - 13 * s, 17 * s, 7 * s, fur);
    for (const mark of [-8, -2, 4]) box(x + mark * s, y - 19 * s, 2, 7, stripe);
    head(x + way * 17 * s, y - 21 * s);
    return;
  }
  tail(x + 11 * s, 1);
  field.oval(x, y - 10 * s, 12 * s, 12 * s, fur);
  field.oval(x, y - 7 * s, 6 * s, 8 * s, belly);
  for (const mark of [-10, 8]) box(x + mark * s, y - 13 * s, 3, 1, stripe);
  for (const foot of [-5, 3]) if (!paw || foot > 0 !== paw > 0) box(x + foot * s, y - 3 * s, 4, 3, belly);
  if (paw) {
    const [px, py] = [x + Math.sign(paw) * (8 + Math.abs(paw) * 16) * s, y - (5 + Math.abs(paw) * 4) * s];
    field.line(x + Math.sign(paw) * 6 * s, y - 9 * s, px, py, fur, Math.round(5 * s));
    field.disc(px, py, 2.8 * s, belly);
  }
  head(x + (pleased ? Math.sin(t * 3) * 1.5 * s : 0), y - 27 * s);
}
