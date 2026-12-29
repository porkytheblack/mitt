import { clamp, cloudy, dither, hash, lerp, mix, noise, paint, paints, rough, wrap, type Field, type Paint } from "./field";
import { letters } from "./letters";
import { cloud, stars, type Hour } from "./light";
import { kindAt } from "./pieces";
import { floorOf, WIDE, type Floor, type Room } from "./rooms";

// What lies between the scenes: the sky over one is under another, and under
// the last there is the sea, or the earth. Each kind is painted as a length of
// it that goes by, with things in it put there by their place's own number.

export type Stuff = "stars" | "sky" | "clouds" | "sea" | "earth" | "house" | "tunnel";

/** How much there is of each, in cells. */
export const LONG: Readonly<Record<Stuff, number>> = { stars: 460, sky: 430, clouds: 400, sea: 470, earth: 760, house: 420, tunnel: 1_250 };

/** A length of it on the screen. */
export interface Stretch {
  /** Where it begins and ends on the screen, which may be far off it: rows, or columns for a tunnel. */
  readonly from: number;
  readonly to: number;
  /** The colour of what it borders on, where that is air. */
  readonly before: Paint | undefined;
  readonly after: Paint | undefined;
  readonly t: number;
  readonly seed: number;
  readonly hour: Hour;
  /** Under water: its top is of sand, not of grass. */
  readonly sand?: boolean;
}

const INK = paint("#191226");
const WHITE = paint("#ffffff");
const WARM = paint("#ffcf7a");

/** What the air of each is like at its top and at its foot. */
export const airOf = (stuff: Stuff, hour: Hour): readonly [Paint, Paint] => {
  if (stuff === "stars") return [paint("#070921"), paint("#141640")];
  if (stuff === "sky") return [mix(hour.sky[0], paint("#0c1238"), 0.45), hour.sky[0]];
  if (stuff === "clouds") return [mix(hour.sky[0], hour.sky[1], 0.3), hour.sky[1]];
  return [paint("#35b1d0"), paint("#134b88")];
};

/** The air of a stretch, from what it borders on to what it borders on. */
function backdrop(field: Field, stuff: Stuff, { from, to, before, after, hour }: Stretch): void {
  const [top, foot] = airOf(stuff, hour);
  const end = Math.min(0.24, 70 / (to - from));
  field.sky([{ at: 0, paint: before ?? top }, { at: end, paint: top }, { at: 1 - end, paint: foot }, { at: 1, paint: after ?? foot }], from, to, 64);
}

/** Calls for everything that stands every so many cells along it and may be in sight. `near`: over 1 goes by faster than the rest. */
function each({ from, to }: Stretch, screen: number, every: number, reach: number, draw: (index: number, at: number) => void, near = 1): void {
  const middle = screen / 2;
  for (let index = 0; index * every < to - from; index++) {
    const at = middle + (from + (index + 0.5) * every - middle) * near;
    if (at > -reach && at < screen + reach) draw(index, at);
  }
}

const cloudsOf = (hour: Hour): [light: Paint, body: Paint, shade: Paint] => [mix(WHITE, hour.sky[2], 0.14 + hour.night * 0.6), mix(WHITE, hour.sky[1], 0.4 + hour.night * 0.36), mix(hour.sky[1], hour.sky[0], 0.3)];

/** A bank of cloud right across, so thick that nothing shows behind it. */
export function bank(field: Field, y: number, t: number, seed: number, [light, body, shade]: readonly [Paint, Paint, Paint], thick = 1): void {
  if (y < -70 || y > field.height + 70) return;
  const puff = (x: number, one: number) => {
    let high = 0;
    for (const [every, tall, drift] of [[46, 30, 2.4], [27, 23, -1.7], [15, 15, 1]] as const) {
      const at = (x + t * drift + one * 90) / every;
      const base = Math.floor(at);
      for (const near of [base - 1, base, base + 1]) {
        const r = (0.55 + hash(near, seed + one) * 0.5) * every * 0.62;
        const dx = (at - near - 0.5) * every;
        if (Math.abs(dx) < r) high = Math.max(high, Math.sqrt(r * r - dx * dx) + tall * 0.3 * hash(near, seed + one + 3));
      }
    }
    return high * thick;
  };
  for (let x = 0; x < field.width; x++) {
    const [up, down, front] = [puff(x, 0), puff(x, 1), puff(x + 13, 2) * 0.62];
    for (let row = -Math.round(up); row <= down; row++) {
      const share = (row + up) / (up + down + 0.01);
      const lit = row < -up + 3 || (row > -front && row < -front + 2) ? light : share < 0.42 + dither(x, Math.round(y) + row) * 0.12 ? body : share < 0.8 ? mix(body, shade, 0.55) : shade;
      field.put(x, y + row, lit);
    }
  }
}

// ── The air ──────────────────────────────────────────────────────────────

function clouds(field: Field, view: Stretch): void {
  const { hour, seed, t } = view;
  if (hour.night > 0.3) stars(field, t, hour.night * 0.8, { seed: seed + 4 });
  const inks = cloudsOf(hour);
  const { width, height } = field;
  for (const [near, size, every] of [[0.55, 20, 44], [0.8, 34, 58], [1, 48, 74]] as const) each(view, height, every, 90, (index, y) => {
    const x = wrap(hash(index, seed + size) * (width + 200) + t * (2 + near * 5), width + 200) - 100;
    const far = (1 - near) * 0.9;
    cloud(field, x, y + hash(index, size) * 30, size * (0.7 + hash(index, size + 1) * 0.7), index + size + seed, mix(inks[0], hour.sky[1], far), mix(inks[1], hour.sky[1], far), mix(inks[2], hour.sky[1], far));
  }, near);
  each(view, height, 150, 60, (index, y) => {
    const x = width * (index % 2 ? 0.2 : 0.8) + Math.sin(t * 0.3 + index) * 12;
    const what = kindAt(index, 4, seed + 60);
    if (what === 0) house(field, x, y, hour, t);
    else if (what === 1) kite(field, x, y, t, index);
    else if (what === 2) flock(field, x, y, t, hour);
    else balloon(field, x, y + Math.sin(t * 0.5 + index) * 5, index + seed, hour);
  });
}

/** Light that hangs in folds, on some nights, a long way up. */
export function aurora(field: Field, { from, to, t, seed, hour }: Stretch): void {
  if (hour.night < 0.5) return;
  const [low, mid, high] = seed % 2 ? paints("#5affb0", "#3fb0d8", "#8a5af0") : paints("#7affe0", "#5a8aff", "#e06ad0");
  for (const [fold, colour] of [[0, low!], [1, mid!], [2, high!]] as const) for (let x = 0; x < field.width; x += 1) {
    const foot = from + (to - from) * (0.42 + fold * 0.09) + Math.sin(x / 47 + t * 0.21 + fold * 2) * 26 + Math.sin(x / 19 - t * 0.33 + fold) * 9;
    const tall = 58 + noise(x / 7 + t * 0.9, seed + fold) * 74;
    const much = (hour.night - 0.4) * (0.4 + noise(x / 23 - t * 0.25, seed + 5 + fold) * 0.9);
    for (let row = Math.max(0, Math.ceil(foot - tall)); row < Math.min(field.height, foot); row++) {
      const share = (foot - row) / tall;
      const level = much * (share < 0.06 ? share * 16 : (1 - share) ** 1.6);
      if (level * 1.5 > dither(x, row)) field.tint(x, row, colour, 0.34);
    }
  }
}

/** Lamps of paper, let go somewhere down there. */
export function lanterns(field: Field, x: number, y: number, t: number, seed: number): void {
  for (let one = 0; one < 16; one++) {
    const near = 0.5 + hash(one, seed) * 0.7;
    const [lx, ly] = [x + (hash(one, seed + 1) - 0.5) * 150 + Math.sin(t * 0.5 + one) * 5, y + (hash(one, seed + 2) - 0.5) * 110 - Math.sin(t * 0.3 + one) * 4];
    const colour = one % 4 ? paint("#ffb35a") : paint("#ff8a6a");
    field.glow(lx, ly, 19 * near, colour, 0.6);
    field.rect(lx - 3 * near, ly - 4 * near, 6 * near, 8 * near, colour);
    field.rect(lx - 1, ly, 2, 3 * near, paint("#fff3c0"));
  }
}

function sky(field: Field, view: Stretch): void {
  const { hour, seed, t } = view;
  const { width, height } = field;
  stars(field, t, clamp(hour.night + 0.12), { seed: seed + 9 });
  aurora(field, view);
  // Thin and very high, combed by the wind.
  each(view, height, 26, 20, (index, y) => {
    const x = wrap(hash(index, seed) * (width + 260) + t * 3, width + 260) - 130;
    for (let row = 0; row < 7; row++) {
      const long = 34 + hash(index, row + 3) * 70;
      const start = x + hash(index, row + 11) * 46 - row * 5;
      for (let step = 0; step < long; step++) if (dither(Math.round(start + step), Math.round(y + row)) < 0.5 * Math.sin((step / long) * Math.PI)) field.tint(start + step, y + row - Math.sin(step / 24) * 2, cloudsOf(hour)[0], 0.5);
    }
  }, 0.7);
  each(view, height, 118, 110, (index, y) => {
    const side = index % 2 ? 0.2 : 0.79;
    const x = width * side + Math.sin(t * 0.21 + index * 2) * 16;
    const what = kindAt(index, 6, seed + 33);
    if (hour.night > 0.5 && what > 1 && what < 4) lanterns(field, x, y, t, index + seed);
    else if (what === 0) island(field, x, y, index + seed, t, hour);
    else if (what === 1) skyWhale(field, wrap(x + t * 7, width + 220) - 110, y, t, hour);
    else if (what === 2) flock(field, x, y, t, hour);
    else if (what === 3) banner(field, wrap(width * hash(index, 8) + t * 17, width + 260) - 60, y, t, index + seed);
    else if (what === 4) for (let one = 0; one < 5; one++) balloon(field, width * (0.1 + 0.8 * hash(index, one)), y + hash(one, index) * 70 - 30 + Math.sin(t * 0.5 + one) * 4, index * 5 + one, hour, 0.55 + hash(one, 2) * 0.5);
    else for (let one = 0; one < 4; one++) dart(field, wrap(x + one * 31 + t * (13 + one * 2), width + 60) - 30, y + one * 13 + Math.sin(t * 1.4 + one) * 5, hour);
  });
}

const FIGURES: ReadonlyArray<{ readonly dots: ReadonlyArray<readonly [number, number]>; readonly lines: ReadonlyArray<readonly [number, number]> }> = [
  // The glove, a cat, a hammer, a teapot, a fish, a boat.
  { dots: [[0, 0], [22, 0], [24, 14], [22, 30], [16, 30], [11, 30], [5, 30], [0, 30], [-2, 14], [-11, 20], [6, 13], [16, 13]], lines: [[0, 1], [1, 2], [2, 3], [8, 7], [0, 8], [8, 9], [3, 2], [4, 2], [5, 8], [6, 8]] },
  { dots: [[0, 0], [4, 8], [14, 8], [18, 0], [18, 16], [9, 22], [0, 16], [26, 34], [38, 30], [40, 16], [-2, 34]], lines: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 0], [4, 7], [7, 8], [8, 9], [6, 10], [10, 7]] },
  { dots: [[0, 0], [20, 4], [18, 14], [-2, 10], [7, 12], [2, 40]], lines: [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5]] },
  { dots: [[0, 10], [24, 10], [27, 24], [20, 32], [4, 32], [-3, 24], [12, 3], [40, 8], [-14, 14], [-13, 25]], lines: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 0], [0, 6], [6, 1], [2, 7], [0, 8], [8, 9], [9, 5]] },
  { dots: [[0, 10], [12, 0], [28, 4], [36, 11], [28, 18], [12, 20], [46, 2], [46, 21], [9, 8]], lines: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 0], [3, 6], [3, 7], [6, 7]] },
  { dots: [[0, 24], [36, 24], [28, 34], [8, 34], [17, 24], [17, -6], [34, 18], [2, 18]], lines: [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 4], [5, 7], [7, 4]] },
];

function band(field: Field, view: Stretch): void {
  backdrop(field, "stars", view);
  const { from, seed } = view;
  const { width, height } = field;
  // The great band of it, right across.
  for (let y = Math.max(0, Math.floor(from)); y < Math.min(height, view.to); y++) for (let x = 0; x < width; x++) {
    const at = y - from;
    const middle = width * 0.5 + Math.sin(at / 130 + seed) * width * 0.3 + (at - 200) * 0.3;
    const thick = 1 - Math.abs(x - middle) / 110;
    if (thick <= 0) continue;
    const much = clamp(at / 90) * clamp((view.to - y) / 90) * thick * (0.35 + cloudy(x / 30, at / 24, seed) * 0.9);
    const level = Math.floor(much * 5 + dither(x, y)) / 5;
    if (level > 0.2) field.tint(x, y, cloudy(x / 60, at / 60, seed + 2) > 0.5 ? paint("#6a4fb0") : paint("#2f6fae"), level * 0.42);
    if (hash(x, Math.floor(at)) < much * 0.05) field.tint(x, y, WHITE, 0.3 + hash(x, Math.floor(at) + 1) * 0.6);
  }
}

function heavens(field: Field, view: Stretch): void {
  const { seed, t } = view;
  const { width, height } = field;
  for (const near of [0.6, 0.85, 1.15]) each(view, height, 3, 4, (index, y) => {
    const [x, kind] = [hash(index, near * 100 + seed) * width, hash(index, near * 100 + 7)];
    const shine = 0.35 + 0.6 * Math.abs(Math.sin(t * (0.4 + kind) + index));
    field.tint(x, y, kind > 0.7 ? paint("#ffe7c2") : WHITE, shine);
    if (kind > 0.93) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) field.tint(x + dx, y + dy, WHITE, shine * 0.5);
  }, near);
  each(view, height, 84, 90, (index, y) => {
    const left = index % 2 === 0;
    const x = width * (left ? 0.13 : 0.72);
    const what = kindAt(index, 6, seed + 5);
    if (what < 2) {
      const { dots, lines } = FIGURES[kindAt(index, FIGURES.length, seed + 6)]!;
      for (const [a, b] of lines) {
        const [[ax, ay], [bx, by]] = [dots[a]!, dots[b]!];
        for (let step = 0; step <= 40; step += 2) field.tint(x + lerp(ax, bx, step / 40), y - 16 + lerp(ay, by, step / 40), paint("#a9c4ff"), 0.4);
      }
      for (const [dx, dy] of dots) {
        field.glow(x + dx, y - 16 + dy, 5, paint("#cfe0ff"), 0.6 + 0.3 * Math.sin(t * 2 + dx));
        field.put(x + dx, y - 16 + dy, WHITE);
      }
    } else if (what === 2) globe(field, x + 14, y, 13 + hash(index, 9) * 13, index + seed, t);
    else if (what === 3) angler(field, x + 10, y, t, index + seed);
    else if (what === 4) station(field, x + 12, y, t);
    else {
      // Somebody else's rubbish, turning over.
      const turn = t * 0.5 + index;
      const [dx, dy] = [Math.cos(turn), Math.sin(turn)];
      field.line(x - dx * 13, y - dy * 13, x + dx * 13, y + dy * 13, paint("#8fa4c8"), 2);
      for (const far of [-10, 10]) field.shape([[x + dx * far - dy * 6 - dx * 4, y + dy * far + dx * 6 - dy * 4], [x + dx * far + dy * 6 - dx * 4, y + dy * far - dx * 6 - dy * 4], [x + dx * far + dy * 6 + dx * 4, y + dy * far - dx * 6 + dy * 4], [x + dx * far - dy * 6 + dx * 4, y + dy * far + dx * 6 + dy * 4]], paint("#3f6fc0"));
      field.disc(x, y, 3, paint("#d9dee8"));
      if (Math.sin(t * 4) > 0.6) field.glow(x, y, 9, paint("#ff6f6f"), 0.8);
    }
  });
  // One falls, now and then.
  const falls = wrap(t + seed, 5);
  if (falls < 0.9) for (let step = 0; step < 34; step++) field.tint(width * hash(Math.floor((t + seed) / 5), 2) + falls * 120 - step, height * 0.2 + falls * 60 - step * 0.5, WHITE, 0.8 * (1 - step / 34));
}

/** Somebody on a very small moon, who fishes for stars. */
export function angler(field: Field, x: number, y: number, t: number, seed: number): void {
  field.disc(x, y + 12, 13, paint("#cfc6b4"));
  field.disc(x + 3, y + 14, 10, paint("#a59c8e"));
  for (const [dx, dy, r] of [[-6, 9, 2.4], [2, 16, 3], [6, 8, 1.6]] as const) field.disc(x + dx, y + dy, r, paint("#8a8276"));
  const coat = paints("#e8924a", "#5a5470", "#f4eee2")[seed % 3]!;
  field.oval(x - 1, y - 5, 5, 5, coat);
  field.disc(x + 2, y - 11, 4, coat);
  field.rect(x - 1, y - 17, 2, 3, coat);
  field.rect(x + 4, y - 17, 2, 3, coat);
  for (let tail = 0; tail < 9; tail++) field.rect(x - 6 - tail * 0.6, y - 2 - Math.sin(tail / 3 + t) * 3, 2, 1, coat);
  field.put(x + 4, y - 12, INK);
  field.line(x + 3, y - 6, x + 21, y - 19, paint("#c98a4a"));
  const tug = Math.max(0, Math.sin(t * 0.8 + seed)) ** 6 * 6;
  const [hx, hy] = [x + 21 + Math.sin(t * 0.7) * 2, y + 17 - tug];
  field.line(x + 21, y - 19, hx, hy, paint("#aab8dc"));
  field.glow(hx, hy + 3, 13, WARM, 0.7);
  for (let arm = 0; arm < 5; arm++) field.line(hx, hy + 3, hx + Math.cos(arm * 1.257 - 1.57 + t * 0.4) * 4, hy + 3 + Math.sin(arm * 1.257 - 1.57 + t * 0.4) * 4, paint("#ffe27a"));
}

/** A wheel in the sky where people live, turning so that they stay on its floor. */
export function station(field: Field, x: number, y: number, t: number): void {
  const [light, body, dark] = paints("#e6ecf8", "#9aa8c4", "#5a6788") as [Paint, Paint, Paint];
  for (let step = 0; step < 150; step++) {
    const angle = (step / 150) * Math.PI * 2;
    const [cx, cy] = [Math.cos(angle) * 30, Math.sin(angle) * 11];
    const near = Math.sin(angle) > 0;
    const window = wrap(Math.floor(step - t * 6), 6) < 2;
    field.rect(x + cx, y + cy - 2, 2, near ? 5 : 3, near ? body : dark);
    field.put(x + cx, y + cy - 2, near ? light : body);
    if (window) field.rect(x + cx, y + cy - (near ? 0 : 1), 1, near ? 2 : 1, WARM);
  }
  for (let spoke = 0; spoke < 4; spoke++) {
    const angle = t * 0.25 + (spoke * Math.PI) / 2;
    field.line(x, y, x + Math.cos(angle) * 28, y + Math.sin(angle) * 10, dark);
  }
  field.rect(x - 3, y - 17, 7, 30, body);
  field.rect(x - 3, y - 17, 2, 30, light);
  field.disc(x, y - 19, 4, light);
  if (Math.sin(t * 3) > 0.4) field.glow(x, y - 24, 11, paint("#7de8ff"), 0.9);
  field.glow(x, y, 40, WARM, 0.16);
}

/** A world too small to be called at, with weather of its own. */
export function globe(field: Field, x: number, y: number, r: number, seed: number, t: number): void {
  const [sea, land, air] = [paints("#2f6fc0", "#6fc06a", "#a5e4ff"), paints("#b0563a", "#e8a05a", "#ffcf9a"), paints("#5a3f9a", "#d07ae0", "#e0b0ff"), paints("#c9b48a", "#f3e6c0", "#fff6d8")][seed & 3]! as [Paint, Paint, Paint];
  field.glow(x, y, r + 8, air, 0.4);
  for (let dy = -Math.floor(r); dy <= r; dy++) {
    const half = Math.sqrt(r * r - dy * dy);
    for (let dx = -Math.floor(half); dx <= half; dx++) {
      const bent = Math.asin(clamp(dx / (half + 0.01), -1, 1)) * r;
      const colour = cloudy((bent + t * 3) / 7 + 40, dy / 6 + 40, seed) > 0.54 ? land : sea;
      const lit = clamp(0.4 + (dx * 0.7 + dy * 0.6) / r);
      field.put(x + dx, y + dy, mix(cloudy((bent + t * 5) / 9 + 80, dy / 3 + 40, seed + 1) > 0.68 ? WHITE : colour, paint("#0b0a2c"), Math.floor(lit * 4 + dither(Math.round(x + dx), Math.round(y + dy)) * 0.8) / 5));
    }
  }
}

export function balloon(field: Field, x: number, y: number, seed: number, hour: Hour, size = 1): void {
  const [one, two] = [paints("#e8604a", "#fff0cf"), paints("#4a78bf", "#ffd98a"), paints("#5a9c6c", "#fff6e0"), paints("#8a63b0", "#ffc0dc"), paints("#f0a83c", "#d8483a")][seed % 5]! as [Paint, Paint];
  const wash = (colour: Paint) => mix(colour, hour.wash, hour.share * 0.7);
  const r = 15 * size;
  for (let row = -r; row <= r * 0.95; row++) {
    const half = row < r * 0.3 ? r * Math.sqrt(Math.max(0, 1 - (row / (r + 0.5)) ** 2)) : r * 0.95 * (1 - (row - r * 0.3) / (r * 0.88));
    for (let dx = -Math.floor(half); dx <= half; dx++) field.put(x + dx, y + row, wash(mix(Math.floor((dx / (half + 0.5) + 1) * 3.5) % 2 ? two : one, INK, dx > half * 0.5 ? 0.22 : 0)));
  }
  field.line(x - r * 0.3, y + r * 0.9, x - r * 0.2, y + r * 1.4, wash(paint("#6b4a34")));
  field.line(x + r * 0.3, y + r * 0.9, x + r * 0.2, y + r * 1.4, wash(paint("#6b4a34")));
  field.rect(x - r * 0.25, y + r * 1.4, r * 0.5 + 1, r * 0.32, wash(paint("#a06a3c")));
  if (hour.night > 0.2) field.glow(x, y + r * 0.7, r * 1.3, WARM, 0.6 * hour.night);
}

export function kite(field: Field, x: number, y: number, t: number, seed: number): void {
  const lean = Math.sin(t * 1.3 + seed) * 5;
  const colours = paints("#ff6f61", "#ffd34d", "#4fc4e0", "#a58af5");
  const [a, b] = [colours[seed & 3]!, colours[(seed + 1) & 3]!];
  field.shape([[x, y - 13], [x + 9 + lean * 0.3, y], [x, y]], a);
  field.shape([[x, y - 13], [x, y], [x - 9 + lean * 0.3, y]], b);
  field.shape([[x - 9 + lean * 0.3, y], [x, y], [x + lean, y + 14]], a);
  field.shape([[x, y], [x + 9 + lean * 0.3, y], [x + lean, y + 14]], b);
  for (let bow = 0; bow < 22; bow++) {
    const [tx, ty] = [x + lean + Math.sin(bow / 3 + t * 3) * bow * 0.32, y + 14 + bow];
    field.put(tx, ty, WHITE);
    if (bow % 6 === 4) field.rect(tx - 2, ty, 5, 2, colours[(bow >> 2) & 3]!);
  }
}

export function flock(field: Field, x: number, y: number, t: number, hour: Hour): void {
  const colour = mix(paint("#fdfdff"), hour.wash, hour.share);
  for (let bird = 0; bird < 11; bird++) {
    const arm = Math.ceil(bird / 2);
    const [bx, by] = [x + arm * -9, y + arm * (bird % 2 ? 5 : -4) + Math.sin(t * 1.1 + bird) * 2];
    const flap = Math.sin(t * 8 + bird) > 0 ? -1 : 1;
    field.rect(bx - 1, by, 4, 1, colour);
    for (const wing of [1, 2, 3]) {
      field.put(bx - wing * 0.4, by + flap * wing, colour);
      field.put(bx + 1 - wing * 0.4, by + flap * wing, mix(colour, INK, 0.2));
    }
  }
}

/** Folded from somebody's notes. */
export function dart(field: Field, x: number, y: number, hour: Hour): void {
  const [light, shade] = [mix(WHITE, hour.wash, hour.share * 0.7), mix(paint("#b8c6dc"), hour.wash, hour.share * 0.7)];
  field.shape([[x + 11, y], [x - 6, y - 6], [x - 3, y]], light);
  field.shape([[x + 11, y], [x - 3, y], [x - 7, y + 5]], shade);
}

const SAYINGS = ["KEEP GOING", "NEARLY", "ALL IS WELL", "TAKE A BREAK", "HELLO DOWN THERE", "NO HURRY", "GREEN TESTS"];
export function banner(field: Field, x: number, y: number, t: number, seed: number): void {
  const text = SAYINGS[seed % SAYINGS.length]!;
  field.rect(x, y, 17, 4, paint("#e8604a"));
  field.rect(x + 6, y - 4, 7, 2, paint("#fff0cf"));
  field.rect(x + 6, y + 5, 7, 2, paint("#fff0cf"));
  field.shape([[x, y], [x - 4, y - 5], [x + 3, y]], paint("#b8402f"));
  field.rect(x + 11, y - 2, 4, 3, paint("#bfe8f5"));
  const turn = Math.sin(t * 31) * 5;
  field.line(x + 18, y + 2 - turn, x + 18, y + 2 + turn, paint("#d9dee8"));
  const long = text.length * 4 + 5;
  field.line(x - 4, y + 1, x - 13, y + 1, WHITE);
  for (let step = 0; step < long; step++) {
    const wave = Math.round(Math.sin(step / 9 - t * 5) * 1.6);
    field.rect(x - 13 - step, y - 3 + wave, 1, 9, paint("#fff6e0"));
  }
  [...text].forEach((letter, index) => {
    const step = long - 3 - index * 4;
    letters(field, letter, x - 13 - step, y - 1 + Math.round(Math.sin(step / 9 - t * 5) * 1.6), paint("#3a2b46"));
  });
}

/** Ground that lost touch with the rest, and doesn't miss it. */
export function island(field: Field, x: number, y: number, seed: number, t: number, hour: Hour): void {
  y += Math.sin(t * 0.4 + seed) * 4;
  const wash = (colour: Paint) => mix(colour, hour.wash, hour.share * 0.8);
  const half = 34 + hash(seed, 1) * 18;
  for (let dx = -half; dx <= half; dx++) {
    const deep = (1 - (dx / half) ** 2) * 34 * (0.55 + rough((dx + 200) / 9, seed) * 0.8);
    for (let row = 0; row < deep; row++) field.put(x + dx, y + row, wash(row < 3 ? (row ? paint("#6fae52") : paint("#b4e070")) : row < 8 + hash(dx, seed) * 3 ? paint("#8a5f44") : hash(dx, row) > 0.8 ? paint("#8f8aa4") : (dx + row) % 7 ? paint("#6b6684") : paint("#575272")));
  }
  // A tree, a house, and a brook that has nowhere to go but down.
  field.rect(x - 16, y - 16, 3, 17, wash(paint("#7a5236")));
  field.disc(x - 15, y - 21, 10, wash(paint("#4c8a4e")));
  field.disc(x - 18, y - 24, 6, wash(paint("#8fcb62")));
  field.rect(x + 3, y - 10, 13, 11, wash(paint("#f6e7ca")));
  for (let row = 0; row < 8; row++) field.run(x + 1 + row, x + 17 - row, y - 11 - row, wash(row % 3 ? paint("#c9543d") : paint("#a13f2e")));
  field.rect(x + 7, y - 7, 4, 4, hour.night > 0.2 ? WARM : wash(paint("#7da0c4")));
  if (hour.night > 0.2) field.glow(x + 9, y - 5, 14, WARM, 0.7);
  for (let drop = 0; drop < 74; drop++) {
    const wide = 2 + drop / 24;
    for (let dx = 0; dx < wide; dx++) if (hash(dx + Math.floor(drop - t * 34), 3) > 0.22 + drop / 110) field.tint(x + half * 0.72 + dx + drop * 0.02, y + drop, paint("#dff6ff"), 0.85 - drop / 100);
  }
}

export function skyWhale(field: Field, x: number, y: number, t: number, hour: Hour): void {
  const wash = (colour: Paint) => mix(colour, hour.sky[0], 0.18 + hour.share * 0.3);
  const [back, light, belly] = paints("#4a6aa8", "#7a9ad0", "#e6eefa").map(wash) as [Paint, Paint, Paint];
  for (let column = -60; column <= 42; column++) {
    const share = (column + 60) / 102;
    const wave = Math.sin(t * 1.2 - column / 24) * (column < 0 ? -column / 9 : 0);
    const half = 18 * Math.pow(Math.sin(Math.PI * Math.pow(share, 0.62)), 0.8) + 0.6;
    for (let row = -half; row <= half * 0.92; row++) field.put(x + column, y + Math.round(row + wave), row > half * 0.3 && column > -22 ? ((column + 90) % 4 ? belly : mix(belly, back, 0.25)) : row < -half * 0.6 ? light : back);
  }
  const tail = Math.sin(t * 1.2 + 2.5) * 6;
  for (let fluke = 0; fluke < 14; fluke++) {
    field.rect(x - 62 - fluke * 0.7, y + tail - fluke * 0.8, 5, 2, back);
    field.rect(x - 62 - fluke * 0.7, y + tail + fluke * 0.6, 5, 2, light);
  }
  for (let fin = 0; fin < 16; fin++) field.rect(x + 6 - fin * 0.9, y + 9 + fin * 0.8 + Math.sin(t * 1.2) * fin * 0.2, 7 - fin * 0.3, 1, light);
  field.rect(x + 27, y, 2, 2, INK);
  // Somebody lives up there.
  field.rect(x - 8, y - 25, 10, 8, wash(paint("#f6e7ca")));
  for (let row = 0; row < 6; row++) field.run(x - 10 + row, x + 3 - row, y - 26 - row, wash(paint("#c9543d")));
  field.rect(x - 5, y - 22, 3, 3, hour.night > 0.2 ? WARM : wash(paint("#7da0c4")));
}

/** A house on a cloud, with its washing out. */
export function house(field: Field, x: number, y: number, hour: Hour, t: number): void {
  const wash = (colour: Paint) => mix(colour, hour.wash, hour.share * 0.8);
  cloud(field, x, y + 12, 38, 7, ...cloudsOf(hour));
  field.rect(x - 12, y - 11, 18, 15, wash(paint("#ffe2c4")));
  field.rect(x + 1, y - 11, 5, 15, wash(paint("#d9b4a0")));
  for (let row = 0; row < 10; row++) field.run(x - 15 + row, x + 9 - row, y - 12 - row, wash(row % 3 ? paint("#7a63b0") : paint("#5f4a92")));
  field.rect(x - 9, y - 7, 4, 4, hour.night > 0.2 ? WARM : wash(paint("#7da0c4")));
  field.rect(x - 3, y - 5, 4, 9, wash(paint("#6b4a34")));
  if (hour.night > 0.2) field.glow(x - 7, y - 5, 15, WARM, 0.7);
  field.line(x + 6, y - 6, x + 26, y - 4, wash(paint("#5a4a5e")));
  field.rect(x + 26, y - 5, 1, 10, wash(paint("#7a5236")));
  for (let shirt = 0; shirt < 3; shirt++) field.rect(x + 9 + shirt * 6 + Math.round(Math.sin(t * 2 + shirt)), y - 5, 4, 6, wash(paints("#e8604a", "#ffffff", "#4fc4e0")[shirt]!));
}

// ── The water ────────────────────────────────────────────────────────────

const waterOf = (hour: Hour) => paints("#7fe0ea", "#2a9cc6", "#17568f").map((colour) => mix(colour, hour.wash, hour.share * 0.55)) as [Paint, Paint, Paint];
function water(field: Field, { from, to, after, hour }: Stretch): void {
  const [light, mid, low] = waterOf(hour);
  const end = Math.min(0.3, 80 / (to - from));
  field.sky([{ at: 0, paint: light }, { at: 0.26, paint: mid }, { at: 1 - end, paint: low }, { at: 1, paint: after ?? low }], from, to, 60);
}

function sea(field: Field, view: Stretch): void {
  const { from, to, t, seed, hour } = view;
  const { width, height } = field;
  const wash = (colour: Paint) => mix(colour, hour.wash, hour.share * 0.55);
  const [light, mid, low] = waterOf(hour);
  // The sun comes a long way down.
  for (let ray = 0; ray < 9; ray++) {
    const start = width * (ray * 0.13 - 0.12) + Math.sin(t * 0.17 + ray) * 14;
    const thick = 8 + hash(ray, seed) * 22;
    for (let y = Math.max(0, Math.floor(from)); y < Math.min(height, from + 330); y++) {
      const down = y - from;
      const share = 0.26 * (1 - down / 330) * (0.7 + 0.3 * Math.sin(t * 0.6 + ray * 2));
      for (let x = Math.floor(start + down * 0.4); x < start + down * 0.52 + thick; x++) if (dither(x, y) < 0.3 + share * 2) field.tint(x, y, paint("#f2fff2"), share);
    }
  }
  // Ropes of weed, up from who knows where.
  for (let index = 0; index < width / 46; index++) {
    if (hash(index, seed + 70) < 0.4) continue;
    const x = index * 46 + hash(index, seed + 71) * 30;
    const top = from + 90 + hash(index, 72) * 160;
    const green = mix(paint("#2f8a6a"), low, 0.35);
    for (let y = Math.max(0, Math.floor(top)); y < Math.min(height, to); y++) {
      const down = y - top;
      const bend = Math.sin(t * 0.7 + down / 30 + index) * Math.min(9, down / 9);
      field.rect(x + bend, y, 2, 1, green);
      if (down % 9 < 1) for (let leaf = 0; leaf < 8; leaf++) field.rect(x + bend + (Math.floor(down / 9) % 2 ? leaf : -leaf), y - leaf * 0.6, 2, 2, leaf > 4 ? mix(green, paint("#c9f0a0"), 0.3) : green);
    }
  }
  each(view, height, 84, 110, (index, y) => {
    if (index === 0) return;
    const side = index % 2 ? 1 : -1;
    const what = kindAt(index, 5, seed + 12);
    const x = side > 0 ? wrap(width * hash(index, 1) + t * 13, width + 160) - 80 : width + 80 - wrap(width * hash(index, 1) + t * 11, width + 160);
    if (what < 2) for (let fish = 0; fish < 38; fish++) {
      const [angle, far] = [hash(fish, index) * Math.PI * 2, Math.sqrt(hash(fish, index + 5))];
      const [fx, fy] = [x + Math.cos(angle) * far * 48, y + Math.sin(angle) * far * 20 + Math.sin(t * 1.2 + fish / 4) * 4];
      const body = mix(paints("#ffd34d", "#ff8a5a", "#e6f4ff")[index % 3]!, low, 0.2);
      field.rect(fx, fy, 4, 2, body);
      field.put(side > 0 ? fx - 1 : fx + 4, fy, body);
      field.put(side > 0 ? fx - 1 : fx + 4, fy + 1, body);
    } else if (what === 2) {
      // An anchor, somebody's.
      const [ax, steel] = [width * (side > 0 ? 0.82 : 0.17), mix(paint("#8a96a8"), low, 0.25)];
      for (let link = 0; y - 24 - link * 5 > from; link++) field.rect(ax - 1 + (link % 2), y - 24 - link * 5, 2, 4, steel);
      field.ring(ax, y - 19, 4, steel, 2);
      field.rect(ax - 1, y - 15, 3, 30, steel);
      field.rect(ax - 9, y - 10, 19, 3, steel);
      for (let arm = 0; arm < 14; arm++) for (const way of [-1, 1]) field.rect(ax + way * arm, y + 15 - (arm * arm) / 17, 2, 3, steel);
    } else if (what === 3) for (let one = 0; one < 4; one++) {
      const [jx, jy, r] = [width * (0.1 + 0.8 * hash(index, one + 9)), y + hash(one, index) * 60 - 30 + Math.sin(t * 0.8 + one) * 6, 6 + one * 2];
      const colour = paints("#ff9ad0", "#a8e8ff", "#d0b0ff", "#ffdca0")[one]!;
      field.glow(jx, jy, r * 2.2, colour, 0.3);
      for (let arm = 0; arm < 5; arm++) for (let row = 0; row < r * 2; row++) field.tint(jx - r * 0.7 + arm * r * 0.35 + Math.sin(t * 1.6 + row / 3 + arm) * 1.4, jy + row, colour, 0.7 - row / (r * 3));
      for (let row = 0; row < r; row++) {
        const half = r * Math.sqrt(1 - (row / r) ** 2);
        field.run(jx - half, jx + half, jy - row, mix(colour, row > r * 0.6 ? WHITE : low, 0.25));
      }
    } else {
      const skin = mix(paint("#e8a04a"), low, 0.2);
      // An octopus, out for a stroll.
      field.oval(x, y - 8, 9, 10, skin);
      for (let arm = 0; arm < 7; arm++) for (let step = 0; step < 20; step++) field.rect(x - 9 + arm * 3 + Math.sin(t * 2.4 + step / 4 + arm) * step * 0.22, y + step, step < 12 ? 2 : 1, 1, arm % 2 ? skin : mix(skin, INK, 0.2));
      for (const eye of [-4, 3]) {
        field.rect(x + eye, y - 7, 3, 3, WHITE);
        field.put(x + eye + 1, y - 6, INK);
      }
    }
  });
  for (let index = 0; index < 60; index++) {
    const near = 0.4 + hash(index, 40) * 0.8;
    const y = to - wrap(hash(index, 41) * (to - from) + t * 20 * near, to - from);
    if (y < -4 || y > height + 4 || y < from + 6) continue;
    field.ring(hash(index, 42) * width + Math.sin(t * 2 + index) * 3, y, near * 2, paint("#e2fbff"));
  }
  // The top of it, from below and from above.
  if (from > -14 && from < height + 14) for (let x = 0; x < width; x++) {
    const wave = Math.sin(x / 19 + t * 1.3) * 3 + Math.sin(x / 7 - t * 2.1) * 1.4;
    const top = Math.round(from - 5 + wave);
    for (let y = top; y < from + 9 + wave; y++) field.put(x, y, y === top ? WHITE : y < top + 3 ? wash(paint("#c9f6fa")) : dither(x, y) < 1 - (y - top) / 13 ? light : mix(light, mid, 0.4));
  }
}

// ── The earth ────────────────────────────────────────────────────────────

const LAYERS: ReadonlyArray<readonly [body: Paint, light: Paint, shade: Paint]> = [
  ["#7a5238", "#976a48", "#5e3e2c"], ["#a8703f", "#c98e55", "#7f5230"], ["#6d5a6a", "#8a7688", "#524252"], ["#b8925e", "#d8b47a", "#8f6e46"], ["#4f5a7a", "#6c7a9e", "#3a425e"], ["#8a4a44", "#ab645a", "#683530"], ["#3f3a5a", "#5a5480", "#2c2842"],
].map((hexes) => paints(...hexes) as [Paint, Paint, Paint]);
const TURF = paints("#a8d86a", "#6fae4c", "#4f8a40") as [Paint, Paint, Paint];
const SAND = paints("#f0dca0", "#d8bc7c", "#b89a62") as [Paint, Paint, Paint];
/** How wide the way down is. */
const SHAFT = 40;

function ground(field: Field, view: Stretch): void {
  const { from, to, seed, hour } = view;
  const { width, height } = field;
  const long = to - from;
  const middle = Math.round(width / 2);
  const layerAt = (x: number, down: number) => {
    const bent = down + (rough(x / 70, seed + 3) - 0.5) * 60;
    return clamp(Math.floor(bent / 105), 0, 40);
  };
  for (let y = Math.max(0, Math.floor(from) - 9); y < Math.min(height, to); y++) {
    const down = y - from;
    for (let x = 0; x < width; x++) {
      const turf = (rough(x / 13, seed + 8) - 0.5) * 11;
      if (down < turf - 2 && down < 0) continue;
      if (down < turf + 3) {
        const [blade, one, two] = view.sand ? SAND : TURF;
        field.put(x, y, mix(down < turf ? blade : hash(x, y) > 0.5 ? one : two, hour.wash, hour.share * 0.6));
        continue;
      }
      const layer = layerAt(x, down);
      const [body, light, shade] = LAYERS[(layer + seed) % LAYERS.length]!;
      const grain = hash(x, Math.floor(down));
      field.put(x, y, grain > 0.93 ? light : grain < 0.08 || layerAt(x, down + 2) !== layer ? shade : layerAt(x, down - 2) !== layer ? light : body);
    }
  }
  // Roots near the top.
  for (let root = 0; root < width / 30; root++) {
    let [x, down] = [root * 30 + hash(root, seed) * 24, 4];
    const reach = 50 + hash(root, seed + 1) * 70;
    if (from + 130 < 0) break;
    for (; down < reach; down++) {
      x += (hash(root, down + 7) - 0.5) * 2.4;
      field.rect(x, from + down, down < reach * 0.4 ? 3 : 1, 1, paint("#c49a6c"));
      if (down % 17 === 9) field.line(x, from + down, x + (hash(root, down) - 0.5) * 30, from + down + 11, paint("#a57e56"));
    }
  }
  for (let index = 2; index * 13 < long; index++) {
    const y = from + index * 13;
    if (y < -8 || y > height + 8) continue;
    for (const side of [0, 1]) {
      const x = side * (middle + SHAFT) + hash(index, side + seed) * (middle - SHAFT);
      const r = 1.5 + hash(index, side + 4) * 4;
      const [, light, shade] = LAYERS[(layerAt(Math.floor(x), index * 13) + seed + 2) % LAYERS.length]!;
      field.oval(x, y, r * 1.3, r, shade);
      field.oval(x - 0.6, y - 0.8, r * 0.9, r * 0.6, light);
    }
  }
  // The shaft, with a ladder and a lamp every so often.
  const [dark, prop, light] = paints("#1c1524", "#7a5236", "#a8784e") as [Paint, Paint, Paint];
  const [top, foot] = [Math.max(0, Math.floor(from)), Math.min(height, Math.ceil(to))];
  for (let y = top; y < foot; y++) {
    const ragged = Math.round((noise((y - from) / 9, seed) - 0.5) * 5);
    field.rect(middle - SHAFT / 2 + ragged, y, SHAFT - ragged * 2 + 2, 1, dark);
    if (Math.floor(y - from) % 4 === 0) field.rect(middle + SHAFT / 2 - 11, y, 7, 1, prop);
    field.put(middle + SHAFT / 2 - 11, y, light);
    field.put(middle + SHAFT / 2 - 5, y, light);
  }
}

function earth(field: Field, view: Stretch): void {
  const { from, t, seed } = view;
  const { width, height } = field;
  const middle = Math.round(width / 2);
  const [prop, light] = paints("#7a5236", "#a8784e") as [Paint, Paint];
  // On both sides, somebody or something.
  for (const side of [-1, 1]) each(view, height, 96, 70, (index, y) => {
    if (index === 0) return;
    const room = middle - SHAFT / 2;
    const x = middle + side * (SHAFT / 2 + room * (0.32 + hash(index, side + 30) * 0.36));
    den(field, kindAt(index * 2 + (side > 0 ? 1 : 0), 10, seed + 44), x, y + side * 14, index + seed, t);
  });
  each(view, height, 74, 60, (index, y) => {
    if (y < from + 20) return;
    field.rect(middle - SHAFT / 2 - 5, y - 2, SHAFT + 11, 4, prop);
    field.rect(middle - SHAFT / 2 - 5, y - 2, SHAFT + 11, 1, light);
    const lamp = middle - SHAFT / 2 + 5;
    field.rect(lamp, y + 2, 1, 4, INK);
    field.rect(lamp - 1, y + 6, 4, 5, paint("#ffe9a0"));
    field.glow(lamp + 1, y + 8, 44, WARM, 0.42 + 0.04 * Math.sin(t * 7 + index));
  });
}

/** A room in the ground, dug to size. */
function hollow(field: Field, x: number, y: number, rx: number, ry: number): void {
  field.oval(x, y, rx + 2, ry + 2, paint("#3a2a30"));
  field.oval(x, y, rx, ry, paint("#241a26"));
}

function den(field: Field, what: number, x: number, y: number, seed: number, t: number): void {
  const bone = paint("#f3ead6");
  if (what === 0) {
    // The mole, at home, with a book.
    hollow(field, x, y, 36, 19);
    field.rect(x - 30, y + 13, 61, 3, paint("#8a5a3a"));
    field.rect(x + 12, y - 1, 14, 14, paint("#b0463f"));
    field.oval(x + 14, y + 5, 7, 8, paint("#4a3f52"));
    field.disc(x + 11, y - 2, 5, paint("#5a4d62"));
    field.rect(x + 5, y - 2, 3, 2, paint("#ff9aa8"));
    field.rect(x + 8, y - 4, 4, 2, paint("#fff6dc"));
    field.rect(x + 1, y + 4, 7, 5, paint("#fff6dc"));
    field.rect(x + 4, y + 4, 1, 5, paint("#b0a48a"));
    field.rect(x - 14, y + 5, 12, 2, paint("#a8784e"));
    field.rect(x - 9, y + 7, 2, 6, paint("#7a5236"));
    field.rect(x - 10, y - 1, 3, 6, paint("#ffe9a0"));
    field.glow(x - 8, y + 1, 30, WARM, 0.62);
    for (let book = 0; book < 6; book++) field.rect(x - 28 + book * 3, y + 5 + (book % 2), 2, 8 - (book % 2), paints("#d8574a", "#4a86bf", "#f0c04c", "#5fa070")[book & 3]!);
  } else if (what === 1) {
    // Somebody very large, a very long time ago.
    field.oval(x - 34, y - 6, 9, 6, bone);
    field.rect(x - 45, y - 4, 13, 4, bone);
    field.disc(x - 35, y - 7, 2, paint("#5e3e2c"));
    for (let tooth = 0; tooth < 4; tooth++) field.rect(x - 44 + tooth * 3, y, 1, 2, bone);
    for (let joint = 0; joint < 20; joint++) {
      const [jx, jy] = [x - 25 + joint * 4, y - 3 - Math.sin(joint / 6) * 7];
      field.rect(jx, jy, 3, 3, bone);
      if (joint > 3 && joint < 12) for (let rib = 0; rib < 15 - Math.abs(joint - 7) * 1.6; rib++) field.put(jx + 1 - Math.sin(rib / 6) * 3, jy + 3 + rib, bone);
    }
    for (const leg of [-8, 20]) {
      field.line(x + leg, y - 2, x + leg + 4, y + 13, bone, 2);
      field.line(x + leg + 4, y + 13, x + leg - 1, y + 22, bone, 2);
      field.rect(x + leg - 5, y + 21, 7, 2, bone);
    }
  } else if (what === 2) {
    // A place where it grew undisturbed.
    hollow(field, x, y, 34, 21);
    const colours = [paints("#7de8ff", "#d6fbff", "#3f9ac0"), paints("#ff8ad8", "#ffd6f2", "#b04a90"), paints("#a5ff9a", "#e6ffe0", "#4fae5a")][seed % 3]! as [Paint, Paint, Paint];
    field.glow(x, y + 4, 44, colours[0], 0.42 + 0.1 * Math.sin(t * 1.3 + seed));
    for (let one = 0; one < 11; one++) {
      const [cx, tall, lean] = [x - 27 + one * 5.4, 8 + hash(seed, one) * 19, (hash(seed, one + 20) - 0.5) * 9];
      const foot = y + 19 - Math.abs(one - 5) * 1.6;
      field.shape([[cx - 3, foot], [cx - 2 + lean, foot - tall + 4], [cx + lean, foot - tall], [cx + 3, foot]], colours[0]);
      field.shape([[cx, foot], [cx + lean, foot - tall], [cx + 2 + lean, foot - tall + 4], [cx + 3, foot]], colours[2]);
      field.line(cx - 2, foot, cx - 1 + lean, foot - tall + 3, colours[1]);
    }
  } else if (what === 3) {
    // Ants, and what they are at.
    for (const [dx, dy, r] of [[-26, -10, 9], [4, -13, 11], [28, 2, 9], [-14, 13, 12], [16, 19, 7]] as const) {
      field.line(x, y, x + dx, y + dy, paint("#241a26"), 5);
      field.oval(x + dx, y + dy, r, r * 0.66, paint("#241a26"));
    }
    for (let one = 0; one < 5; one++) field.disc(x - 18 + one * 3, y + 16, 1.6, paint("#fff6dc"));
    for (const [dx, colour] of [[24, "#8fd06a"], [29, "#e8604a"], [33, "#f0c04c"]] as const) field.rect(x + dx, y + 3, 3, 3, paint(colour));
    for (let ant = 0; ant < 16; ant++) {
      const spot = [[-26, -10], [4, -13], [28, 2], [-14, 13], [16, 19]][Math.floor(hash(ant, seed) * 5)]!;
      const go = Math.abs(wrap(t * 0.22 + hash(ant, 3), 2) - 1);
      const [ax, ay] = [x + spot[0]! * go, y + spot[1]! * go + 1];
      field.rect(ax, ay, 3, 1, paint("#e08a4a"));
      if (ant % 3 === 0) field.rect(ax, ay - 2, 2, 2, paint("#a8e070"));
    }
  } else if (what === 4) {
    // The small railway, on its own time.
    field.rect(x - 60, y - 11, 121, 25, paint("#3a2a30"));
    field.rect(x - 60, y - 9, 121, 21, paint("#1c1524"));
    field.rect(x - 60, y + 9, 121, 1, paint("#a9b6c6"));
    const head = wrap(t * 34 + seed * 40, 260) - 130;
    for (let coach = 0; coach < 3; coach++) for (let dx = 0; dx < 24; dx++) {
      const at = head - coach * 26 + dx;
      if (at < -60 || at > 60) continue;
      field.rect(x + at, y - 4, 1, 12, paints("#e8604a", "#f0b83c", "#4a8ac0")[coach]!);
      if (dx % 6 > 1) field.rect(x + at, y - 2, 1, 5, paint("#ffe9a0"));
      if (dx === 5 || dx === 18) field.rect(x + at, y + 7, 2, 2, INK);
    }
    for (const lamp of [-40, 0, 40]) field.glow(x + lamp, y - 7, 15, WARM, 0.5);
  } else if (what === 5) {
    // What somebody buried, and a map would show.
    hollow(field, x, y, 20, 13);
    field.rect(x - 10, y - 1, 20, 11, paint("#8a5a34"));
    field.rect(x - 10, y - 8 - Math.round(Math.max(0, Math.sin(t * 0.7 + seed)) * 3), 20, 5, paint("#a87242"));
    field.rect(x - 2, y - 1, 4, 5, paint("#ffd34d"));
    for (let coin = 0; coin < 9; coin++) field.rect(x - 8 + coin * 2, y - 3 + (coin % 3), 2, 1, coin % 2 ? paint("#ffe27a") : paint("#f0b83c"));
    field.glow(x, y - 3, 24, paint("#ffd34d"), 0.5);
  } else if (what === 6) {
    // Warm down here.
    hollow(field, x, y, 32, 15);
    for (let dx = -28; dx <= 28; dx++) {
      const top = y + 4 + Math.sin(dx / 5 + t * 1.5) * 1.3;
      for (let row = Math.round(top); row < y + 14 * Math.sqrt(Math.max(0, 1 - (dx / 31) ** 2)); row++) field.put(x + dx, row, row < top + 2 ? paint("#fff0a0") : noise(dx / 4 + t, row) > 0.5 ? paint("#ff9a3c") : paint("#e8502c"));
    }
    field.glow(x, y + 5, 48, paint("#ff7a3c"), 0.6 + 0.08 * Math.sin(t * 3));
    for (let one = 0; one < 4; one++) {
      const age = wrap(t * 0.6 + one / 4, 1);
      field.disc(x - 18 + one * 12, y + 4 - age * 12, 1.6 * (1 - age), paint("#ffcf6a"));
    }
  } else if (what === 7) {
    // Rabbits. There are always more.
    hollow(field, x, y, 33, 16);
    for (let one = 0; one < 5; one++) {
      const [rx, coat] = [x - 25 + one * 12, paints("#d9b48a", "#fff6ea", "#a08a80")[(one + seed) % 3]!];
      const hop = Math.max(0, Math.sin(t * 2.2 + one * 1.7)) > 0.8 ? 3 : 0;
      field.oval(rx, y + 9 - hop, 5, 4, coat);
      field.disc(rx + 4, y + 4 - hop, 3, coat);
      field.rect(rx + 3, y - 3 - hop, 1, 5, coat);
      field.rect(rx + 6, y - 3 - hop, 1, 5, coat);
      field.put(rx + 6, y + 4 - hop, INK);
      field.rect(rx - 6, y + 7 - hop, 2, 2, WHITE);
    }
    field.rect(x + 22, y - 6, 2, 4, paint("#ffe9a0"));
    field.glow(x + 23, y - 4, 26, WARM, 0.6);
  } else if (what === 8) {
    // Pipes of the works: it can't be far now.
    const [brass, bright, shade] = paints("#c98f3e", "#ffd98a", "#7a5020") as [Paint, Paint, Paint];
    for (const [dy, thick] of [[-14, 7], [2, 10]] as const) {
      field.rect(x - 52, y + dy, 104, thick, brass);
      field.rect(x - 52, y + dy + 1, 104, 1, bright);
      field.rect(x - 52, y + dy + thick - 2, 104, 2, shade);
      for (let ring = -46; ring < 50; ring += 24) field.rect(x + ring, y + dy - 1, 5, thick + 2, shade);
    }
    field.disc(x, y - 1, 7, shade);
    field.disc(x, y - 1, 5, paint("#fff6dc"));
    const angle = Math.sin(t * 1.7 + seed) * 1.2 - Math.PI / 2;
    field.line(x, y - 1, x + Math.cos(angle) * 4, y - 1 + Math.sin(angle) * 4, paint("#d8402f"));
    const puff = wrap(t * 0.8 + seed, 2);
    if (puff < 1) for (let one = 0; one < 5; one++) field.disc(x + 28 + one * 3 * puff, y - 17 - puff * 12 - one, 3 * (1 - puff) + 1, paint("#efe6ee"));
  } else {
    // A gallery of what used to swim here.
    for (let one = 0; one < 3; one++) {
      const [ax, r] = [x - 24 + one * 23, 7 + hash(seed, one) * 5];
      for (let turn = 0; turn < 70; turn++) {
        const share = turn / 70;
        const angle = share * Math.PI * 5 + one;
        field.rect(ax + Math.cos(angle) * r * share, y + Math.sin(angle) * r * share, 2, 2, turn % 6 ? bone : paint("#b8a88a"));
      }
    }
  }
}

// ── A house, from the inside ─────────────────────────────────────────────

const LOW: ReadonlyArray<Room> = ["bakery", "flats", "greenhouse", "cats", "tea", "bath", "music", "laundry", "lab", "arcade", "stars", "theatre", "pool", "woods", "post", "ghosts", "beach", "skaters"];
const kept = new Map<number, Floor>();
/** A room, made once and kept as long as it may still be in sight. */
function roomOf(place: number, seed: number): Floor {
  const key = seed * 1_000 + place;
  let room = kept.get(key);
  if (!room) {
    kept.set(key, (room = floorOf(LOW[kindAt(place, LOW.length, seed)]!, key)));
    if (kept.size > 90) kept.delete(kept.keys().next().value!);
  }
  return room;
}

function storeys(field: Field, view: Stretch): void {
  const { from, to, t, seed, hour } = view;
  const { width, height } = field;
  const middle = Math.round(width / 2);
  const half = SHAFT / 2 + 3;
  const [beam, light, shade] = paints("#4a3a5a", "#7d6890", "#30243e") as [Paint, Paint, Paint];
  const tall = 36;
  const dark = { wash: hour.wash, share: hour.share * 0.35 };
  const [top, foot] = [Math.max(0, Math.floor(from) - 3), Math.min(height, Math.ceil(to))];
  for (let y = top; y < foot; y++) field.rect(0, y, width, 1, beam);
  for (let floor = 0; floor * tall < to - from; floor++) {
    const y = Math.round(from + floor * tall);
    if (y < -tall || y > height) continue;
    for (const side of [-1, 1]) for (let column = 0; column * WIDE < middle; column++) {
      const room = roomOf((floor * Math.ceil(middle / WIDE) + column) * 2 + (side > 0 ? 1 : 0), seed);
      const x = side > 0 ? middle + half + column * (WIDE - 2) : middle - half - (column + 1) * (WIDE - 2);
      field.stamp(room.field, x, y + 3, dark);
      for (const [lx, ly, r, colour] of room.lamps) field.glow(x + lx, y + 3 + ly, r, colour, 0.3 + 0.03 * Math.sin(t * 5 + lx));
    }
    field.rect(0, y, width, 3, beam);
    field.rect(0, y, width, 1, light);
  }
  // The well of the stairs, or of the lift.
  for (let y = top; y < foot; y++) {
    field.rect(middle - half, y, half * 2 + 1, 1, shade);
    field.put(middle - half, y, light);
    field.put(middle + half, y, light);
    if (Math.floor(y - from) % 9 === 0) field.rect(middle - half + 1, y, half * 2 - 1, 1, mix(shade, beam, 0.5));
  }
  for (let floor = 0; floor * tall < to - from; floor++) {
    const y = Math.round(from + floor * tall);
    for (const side of [-1, 1]) field.rect(middle + side * (half - 3) - 1, y + 9, 3, 3, paint("#ffe9a0"));
    field.glow(middle, y + 10, 24, WARM, 0.35);
  }
  // Its roof, where it has one in sight.
  if (from > -12 && from < height) {
    field.rect(0, from - 5, width, 6, shade);
    field.rect(0, from - 6, width, 2, light);
  }
}

// ── A tunnel ─────────────────────────────────────────────────────────────

const CAVE = paints("#5a4a62", "#83708a", "#3c3046", "#241c30") as [Paint, Paint, Paint, Paint];
const roofOf = (at: number, road: number, seed: number) => Math.max(20, road - 118) + (rough(at / 40, seed) - 0.5) * 44 + (hash(Math.floor(at / 9), seed + 1) > 0.82 ? (1 - Math.abs((at % 9) - 4) / 5) * 22 : 0);

/** Along rather than down: `from` and `to` are columns. The road is on row `road`. The rock of it, with the hollow left clear. */
export function rockOf(field: Field, { from, to, seed }: Stretch, road: number): void {
  const [rock, light, shade] = CAVE;
  for (let x = Math.max(0, Math.floor(from)); x < Math.min(field.width, to); x++) {
    const at = x - from;
    const top = roofOf(at, road, seed);
    const floor = road + 2 + (rough(at / 15, seed + 2) - 0.5) * 3;
    for (let y = 0; y < field.height; y++) {
      if (y >= top && y <= floor) continue;
      const deep = y < top ? top - y : y - floor;
      // Blocks of it, each with a lit edge.
      const bed = Math.floor((y + rough(at / 50, seed + 3) * 26) / 15);
      const along = at + hash(bed, seed) * 60;
      const block = Math.floor(along / 34);
      const edge = along % 34 < 1.4 || (y + rough(at / 50, seed + 3) * 26) % 15 < 1.2;
      const tone = hash(block, bed);
      const grain = hash(at, y);
      field.put(x, y, deep < 2 ? light : edge ? shade : grain > 0.95 ? light : mix(tone > 0.6 ? mix(rock, light, 0.16) : tone < 0.3 ? mix(rock, shade, 0.4) : rock, shade, clamp(deep / 130) * 0.6));
    }
  }
}

export function tunnel(field: Field, view: Stretch, road: number): void {
  const { from, to, t, seed } = view;
  const { width, height } = field;
  const [, , shade, back] = CAVE;
  const high = Math.max(20, road - 118);
  const roof = (at: number) => roofOf(at, road, seed);
  const [near, mid] = [mix(shade, back, 0.35), mix(shade, back, 0.3)];
  for (let x = Math.max(0, Math.floor(from)); x < Math.min(width, to); x++) {
    // The far wall goes by more slowly.
    const far = x - from + (from - width / 2) * -0.35 + 4_000;
    const wall = noise(far / 23, seed + 9) * 26 + noise(far / 7, seed + 10) * 7;
    const [up, down] = [high + 8 + wall, road - 12 - wall * 0.6];
    for (let y = 0; y < height; y++) field.cells[y * width + x] = y < up ? near : y > down ? mid : back;
  }
  // What is in the wall: water, lights that grow, bats, and drawings by somebody with four fingers.
  for (let index = 0; index * 150 < to - from; index++) {
    const x = from + index * 150 + 90;
    if (x < -90 || x > width + 90) continue;
    const what = kindAt(index, 6, seed + 14);
    const y = road;
    if (what === 0) {
      for (let row = high; row < y; row++) for (let dx = -6; dx < 7; dx++) if (hash(dx, Math.floor(row - t * 60)) > 0.36) field.tint(x + dx, row, paint("#bfeaff"), 0.55);
      field.oval(x, y, 18, 3, paint("#7ac8e8"));
      field.glow(x, y - 8, 34, paint("#7ac8e8"), 0.36);
    } else if (what === 1) for (let one = 0; one < 9; one++) {
      const [cx, tall] = [x - 40 + one * 10, 7 + hash(index, one) * 24];
      const colour = paints("#7de8ff", "#ff8ad8", "#a5ff9a")[one % 3]!;
      field.rect(cx, y - tall, 3, tall, paint("#cdbce6"));
      field.oval(cx + 1, y - tall, 5 + tall * 0.14, 3 + tall * 0.08, colour);
      field.glow(cx + 1, y - tall, 20, colour, 0.4 + 0.1 * Math.sin(t * 2 + one));
    } else if (what === 2) for (let bat = 0; bat < 7; bat++) {
      const [bx, by] = [x + Math.sin(t * 1.4 + bat * 2) * 40, high + 34 + Math.sin(t * 2.3 + bat) * 16];
      const flap = Math.sin(t * 15 + bat) > 0 ? -2 : 1;
      field.rect(bx, by, 3, 2, INK);
      field.line(bx, by, bx - 5, by + flap, INK);
      field.line(bx + 2, by, bx + 7, by + flap, INK);
      field.put(bx + 1, by, paint("#ff7a6a"));
    } else if (what === 3) {
      // Drawn long ago: a glove, a hunt for a very large bug.
      const red = paint("#c9714a");
      field.rect(x - 40, y - 52, 12, 8, red);
      for (let finger = 0; finger < 4; finger++) field.rect(x - 40 + finger * 3, y - 44, 2, 7, red);
      field.line(x - 27, y - 48, x - 12, y - 56, red);
      field.oval(x + 16, y - 48, 15, 8, red);
      for (let leg = 0; leg < 6; leg++) field.line(x + 4 + leg * 5, y - 42, x + 1 + leg * 6, y - 33, red);
      field.line(x + 30, y - 52, x + 38, y - 60, red);
      field.line(x + 30, y - 50, x + 41, y - 54, red);
      field.glow(x, y - 48, 54, WARM, 0.3);
    } else if (what === 4) for (let one = 0; one < 8; one++) {
      const [cx, tall, lean] = [x - 34 + one * 9, 12 + hash(index, one + 30) * 32, (hash(index, one + 50) - 0.5) * 14];
      field.shape([[cx - 4, y + 2], [cx + lean, y - tall], [cx + 4, y + 2]], paint("#9a7af0"));
      field.shape([[cx, y + 2], [cx + lean, y - tall], [cx + 4, y + 2]], paint("#6a4ac0"));
      field.glow(cx + lean, y - tall * 0.6, 17, paint("#b79aff"), 0.36);
    } else {
      // Asleep till spring.
      const breath = Math.sin(t * 1.1) * 1.5;
      field.oval(x, y - 9, 24, 12 + breath, paint("#7a5240"));
      field.disc(x - 20, y - 7, 8, paint("#8a6048"));
      field.disc(x - 25, y - 14, 3, paint("#8a6048"));
      field.rect(x - 28, y - 6, 4, 3, INK);
      field.rect(x - 21, y - 8, 4, 1, INK);
      letters(field, "Z", x - 22 + Math.sin(t) * 3, y - 32 - wrap(t * 5, 12), paint("#e6dcf5"));
    }
  }
  for (let index = 0; index * 104 < to - from; index++) {
    const x = from + index * 104 + 30;
    if (x < -60 || x > width + 60) continue;
    const top = roof(index * 104 + 30);
    field.rect(x, top, 1, 9, INK);
    field.rect(x - 2, top + 9, 5, 5, paint("#ffe9a0"));
    field.glow(x, top + 13, 58, WARM, 0.44);
    field.glow(x, road, 34, WARM, 0.24, 0.3);
  }
}

/** The mouth of a tunnel, where it gives on to something: `side` is the way the rock is. */
export function mouth(field: Field, x: number, seed: number, side: -1 | 1): void {
  const [rock, light, shade] = paints("#5a4a62", "#83708a", "#3c3046") as [Paint, Paint, Paint];
  for (let y = 0; y < field.height; y++) {
    const out = 5 + rough(y / 26, seed) * 22;
    for (let step = -4; step < out; step++) field.put(x - side * step, y, step > out - 2 ? light : noise(step / 4 + y / 6, seed) > 0.66 ? shade : rock);
  }
}

type Draw = (field: Field, view: Stretch) => void;
/** What each is painted by: first what of it never moves, which is painted once and kept, and then the rest. */
export const PAINTERS: Readonly<Record<Exclude<Stuff, "tunnel">, { readonly still?: Draw; readonly live: Draw }>> = {
  stars: { still: band, live: heavens },
  sky: { still: (field, view) => backdrop(field, "sky", view), live: sky },
  clouds: { still: (field, view) => backdrop(field, "clouds", view), live: clouds },
  sea: { still: water, live: sea },
  earth: { still: ground, live: earth },
  house: { live: storeys },
};

/** Clouds over where a scene begins or ends, so that it isn't seen to. */
export const seam = (field: Field, y: number, { t, seed, hour }: Stretch): void => bank(field, y, t, seed, cloudsOf(hour), 1.25);
