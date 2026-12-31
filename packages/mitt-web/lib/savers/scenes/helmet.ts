import { dither, paints, type Field, type Paint } from "../field";
import { letters } from "../letters";

// The glass one looks through where there is no air: the rim of it, the light
// that lies on it, one's own breath, and what the suit has to say.

const [EDGE, RIM, RIM_DIM, INK] = paints("#6a7084", "#2a2d3c", "#1a1c28", "#0b0c14") as [Paint, Paint, Paint, Paint];
const [SIGN, WARN, EMPTY, MIST, WHITE] = paints("#8ff0ff", "#ffb46a", "#2c4a5c", "#dfeaf8", "#ffffff") as [Paint, Paint, Paint, Paint, Paint];

const [GLASS, SHINE] = paints("#5f94c8", "#bfe8ff") as [Paint, Paint];

export interface Worn {
  readonly t: number;
  /** How far it is on: one takes it off to go elsewhere. */
  readonly on: number;
  /** How much of one's breath is on the glass, 0 to 1. */
  readonly fog: number;
  /** How much air is left, 0 to 1. */
  readonly air: number;
  /** What is told on the left and on the right. */
  readonly left: string;
  readonly right: string;
  /** How fast one's heart beats, in a second. */
  readonly heart: number;
  /** Somebody speaks. */
  readonly talks: boolean;
}

/** How far to each side of the middle one sees in this row. */
function reach(y: number, { width, height }: Field, loose: number): number {
  const wide = width > height;
  const [a, b] = [width * (wide ? 0.515 : 0.56) * loose, height * (wide ? 0.6 : 0.535) * loose];
  const down = Math.abs((y - height * (wide ? 0.5 : 0.49)) / b);
  return down >= 1 ? -1 : a * (1 - down ** 3.4) ** (1 / 3.4);
}

export function helmet(field: Field, { t, on, fog, air, left, right, heart, talks }: Worn): void {
  if (on <= 0.02) return;
  const loose = 1 + (1 - on) * 0.75;
  const { width, height } = field;
  const middle = width / 2;
  // The glass: light from above lies on it, and breath at the foot of it.
  for (let y = 0; y < height; y++) {
    const half = reach(y, field, loose);
    if (half <= 0) continue;
    const share = y / height;
    if (share > 0.62 && fog > 0.02) {
      const much = (share - 0.62) * 2.6 * fog;
      for (let x = 0; x < width; x++) {
        const side = Math.abs(x - middle) / half;
        const here = much * (0.25 + side * side * 0.9);
        if (here > dither(x, y) * 0.9) field.tint(x, y, MIST, 0.2);
      }
    }
    for (const [from, long, strong] of [[0.86, 0.035, 0.26], [0.79, 0.012, 0.16]] as const) if (share > 0.16 && share < 0.44) {
      const x = middle - half * from;
      for (let step = 0; step < width * long; step++) field.tint(x + step, y, WHITE, strong * (1 - Math.abs(share - 0.3) / 0.14));
    }
  }
  for (let y = 0; y < height; y++) {
    const half = reach(y, field, loose);
    const [l, r] = half < 0 ? [middle, middle] : [Math.round(middle - half), Math.round(middle + half)];
    if (half < 0) field.run(0, width - 1, y, RIM_DIM);
    else {
      field.run(0, l - 1, y, RIM_DIM);
      field.run(r, width - 1, y, INK);
      for (const [far, colour] of [[1, EDGE], [2, EDGE], [3, RIM], [4, RIM], [5, RIM], [6, INK]] as const) {
        field.put(l - far, y, colour);
        field.put(r - 1 + far, y, far < 3 ? RIM : far < 6 ? RIM_DIM : INK);
      }
    }
  }
  if (on < 0.98) return;
  // What the suit says, in light on the glass.
  const wide = width > height;
  const top = Math.round(height * (wide ? 0.07 : 0.045));
  const [x0, x1] = [Math.round(width * (wide ? 0.13 : 0.16)), Math.round(width * (wide ? 0.87 : 0.84))];
  const sign = (text: string, x: number, y: number, colour = SIGN) => letters(field, text, x, y, colour);
  sign("AIR", x0, top);
  for (let bar = 0; bar < 12; bar++) field.rect(x0 + 15 + bar * 3, top, 2, 5, bar < Math.ceil(air * 12) ? (air < 0.3 ? WARN : SIGN) : EMPTY);
  sign(left, x0, top + 8);
  sign(right, x1 - right.length * 4, top + 8);
  // Its heart goes on and on.
  for (let step = 0; step < 34; step++) {
    const beat = (((t - (33 - step) * 0.045) * heart) % 1 + 1) % 1;
    const up = beat < 0.06 ? 1 : beat < 0.12 ? -4 : beat < 0.18 ? 3 : beat > 0.3 && beat < 0.42 ? -1 : 0;
    field.rect(x1 - 34 + step, top + 3 + up, 1, Math.abs(up) > 2 ? 2 : 1, step > 30 ? WHITE : SIGN);
  }
  if (talks) for (let bar = 0; bar < 9; bar++) {
    const tall = 1 + Math.round(Math.abs(Math.sin(t * 13 + bar * 1.9) * Math.sin(t * 5 + bar)) * 6);
    field.rect(middle - 13 + bar * 3, top + 3 - tall / 2, 2, tall, SIGN);
  }
}

/** For the glove, out there by itself: round, and a little too large. */
export function bubble(field: Field, x: number, y: number): void {
  field.ring(x, y, 23, GLASS, 1);
  for (let row = -21; row <= 21; row++) for (let column = -21; column <= 21; column++) {
    const far = row * row + column * column;
    if (far > 324 && far < 506) field.tint(x + column, y + row, SHINE, row < 0 ? 0.16 : 0.3);
  }
  field.line(x - 16, y - 9, x - 9, y - 16, WHITE, 2);
  field.put(x + 15, y + 12, WHITE);
}
