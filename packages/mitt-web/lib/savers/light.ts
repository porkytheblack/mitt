import { clamp, ease, hash, lerp, mix, paint, wrap, type Field, type Paint, type Stop } from "./field";

// A day over a landscape: what the sky and the air look like at each hour,
// where the sun and the moon stand, and how dark it is.

export interface Hour {
  readonly sky: readonly [Paint, Paint, Paint];
  /** What the distance fades into. */
  readonly air: Paint;
  /** What lies over everything near, and how much of it. */
  readonly wash: Paint;
  readonly share: number;
  /** 0 by day, 1 at night: how far the lamps are on. */
  readonly night: number;
}

const HOURS: ReadonlyArray<readonly [at: number, hour: Hour]> = (
  [
    [0, "#1b2350", "#8a4f7d", "#f7a37b", "#c98a93", "#3a2c5c", 0.34, 0.7],
    [0.07, "#4f7fc4", "#f0b9a2", "#ffe2a8", "#eec3ae", "#8c5a68", 0.14, 0.1],
    [0.18, "#4b94e0", "#8cc3f0", "#d9eefb", "#bcdcf2", "#ffffff", 0, 0],
    [0.4, "#3f86dc", "#86bdf2", "#e2f0f4", "#c4dff0", "#fff3d0", 0.05, 0],
    [0.52, "#5a7fc8", "#f3bd84", "#ffdf9a", "#f0c79c", "#c8743a", 0.16, 0],
    [0.6, "#3c3a78", "#d8567a", "#ff9d5c", "#c96a78", "#5a2a5e", 0.32, 0.55],
    [0.67, "#151a46", "#3d3a7c", "#a4577f", "#4c4279", "#1b1a4a", 0.5, 1],
    [0.76, "#080d2a", "#121b48", "#27366f", "#1d2959", "#0a1034", 0.58, 1],
    [0.92, "#0a0f2f", "#182253", "#3a3f78", "#232e62", "#0d1238", 0.56, 1],
    [1, "#1b2350", "#8a4f7d", "#f7a37b", "#c98a93", "#3a2c5c", 0.34, 0.7],
  ] as const
).map(([at, top, mid, low, air, wash, share, night]) => [at, { sky: [paint(top), paint(mid), paint(low)], air: paint(air), wash: paint(wash), share, night }] as const);

/** The hour at this part of the day: 0 is dawn, a little under a half late afternoon. */
export function hourAt(day: number): Hour {
  const at = ((day % 1) + 1) % 1;
  const next = Math.max(1, HOURS.findIndex(([from]) => from > at));
  const [[a, one], [b, two]] = [HOURS[next - 1]!, HOURS[next]!];
  return betweenHours(one, two, ease(at, a, b));
}

export function betweenHours(one: Hour, two: Hour, share: number): Hour {
  const both = (pick: (hour: Hour) => Paint) => mix(pick(one), pick(two), share);
  return {
    sky: [both((hour) => hour.sky[0]), both((hour) => hour.sky[1]), both((hour) => hour.sky[2])],
    air: both((hour) => hour.air),
    wash: both((hour) => hour.wash),
    share: lerp(one.share, two.share, share),
    night: lerp(one.night, two.night, share),
  };
}

export const stopsOf = ({ sky: [top, mid, low] }: Hour, middle = 0.62): Stop[] => [{ at: 0, paint: top }, { at: middle, paint: mid }, { at: 1, paint: low }];

const STAR = [paint("#ffffff"), paint("#cfe0ff"), paint("#ffe7c2"), paint("#a9b6e8")];

/** Stars down to a row, each with its own twinkle. */
export function stars(field: Field, t: number, much: number, { bottom = field.height, seed = 0, every = 330, drift = 0 }: { bottom?: number; seed?: number; every?: number; drift?: number } = {}): void {
  if (much <= 0) return;
  const count = (field.width * bottom) / every;
  for (let index = 0; index < count; index++) {
    const x = Math.floor((((hash(index, seed) + drift * (0.4 + hash(index, seed + 5))) % 1) + 1) % 1 * field.width);
    const y = Math.floor(hash(index, seed + 1) * bottom);
    const kind = hash(index, seed + 2);
    const shine = clamp(much * (1.15 - (y / bottom) * 0.5)) * (0.55 + 0.45 * Math.sin(t * (0.6 + kind * 2.2) + index));
    if (shine < 0.12) continue;
    const colour = STAR[index & 3]!;
    field.tint(x, y, colour, shine);
    if (kind > 0.965) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) field.tint(x + dx, y + dy, colour, shine * 0.55);
  }
}

const SUN = [paint("#fffbe0"), paint("#ffe9a0"), paint("#ffc25a")];
const MOON = [paint("#fdf6dc"), paint("#ddd2b4"), paint("#c3b795")];

/** The sun by day and the moon by night, each on its way over. `turned`: so many cells to the right, for who looks another way. */
export function sunAndMoon(field: Field, day: number, horizon: number, turned = 0): { x: number; y: number; day: boolean } {
  const at = ((day % 1) + 1) % 1;
  const isDay = at < 0.63;
  const way = isDay ? (at + 0.03) / 0.66 : (at - 0.63) / 0.4;
  const x = turned ? wrap(field.width * (0.28 + way * 0.84) + turned, field.width * 1.4) - field.width * 0.2 : field.width * (0.08 + way * 0.84);
  const y = horizon - Math.sin(way * Math.PI) * horizon * 0.8 + 8;
  if (isDay) {
    field.glow(x, y, 74, SUN[1]!, 0.5);
    field.disc(x, y, 12, SUN[1]!);
    field.disc(x, y, 10, SUN[0]!);
  } else {
    field.glow(x, y, 54, MOON[0]!, 0.24);
    field.disc(x, y, 10, MOON[0]!);
    field.disc(x + 3, y - 3, 2, MOON[1]!);
    field.disc(x - 4, y + 2, 2.4, MOON[1]!);
    field.disc(x + 2, y + 5, 1.2, MOON[2]!);
    field.disc(x - 2, y - 5, 1, MOON[2]!);
  }
  return { x, y, day: isDay };
}

/** One cloud, lit from above. Its shape is its number's. */
export function cloud(field: Field, x: number, y: number, size: number, seed: number, light: Paint, body: Paint, shade: Paint): void {
  const puffs = 5 + Math.floor(hash(seed, 1) * 4);
  const puff = Array.from({ length: puffs }, (_, index) => {
    const along = (index / (puffs - 1)) * 2 - 1;
    return [x + along * size, y - (1 - along * along) * size * 0.26 * (0.7 + hash(seed, index + 9) * 0.7), size * (0.2 + 0.17 * (1 - Math.abs(along)) + hash(seed, index + 3) * 0.1)] as const;
  });
  const flat = y + size * 0.13;
  const draw = (dx: number, dy: number, shrink: number, colour: Paint) => {
    for (const [px, py, r] of puff) for (let row = -Math.floor(r); row <= r; row++) {
      const at = Math.round(py + dy + row);
      if (at > flat) break;
      const half = Math.sqrt(Math.max(0, r * r - row * row)) * shrink;
      field.run(px + dx - half, px + dx + half, at, colour);
    }
  };
  draw(0, 0, 1, shade);
  draw(0, -Math.max(1, size * 0.05), 0.96, body);
  draw(-size * 0.03, -Math.max(2, size * 0.12), 0.8, light);
}
