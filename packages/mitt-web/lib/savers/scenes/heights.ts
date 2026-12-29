import { aurora, balloon, banner, dart, flock, globe, angler, house, island, kite, lanterns, skyWhale, station, type Stretch } from "../between";
import { dither, hash, mix, paint, paints, wrap, type Field, type Paint } from "../field";
import { cloud, type Hour } from "../light";
import type { Noise } from "../noises";

// What there is at each height as the tower goes up. The sky over the clouds
// is not the end of it: after the stars come a sea that hangs in the air, more
// islands, another storm. Which of them is next was never the same yet.

export interface Aloft {
  readonly t: number;
  readonly seed: number;
  readonly hour: Hour;
}
export interface Zone {
  readonly id: string;
  /** What the air there is tinted with, and how much. */
  readonly tint: Paint;
  readonly share: number;
  /** How far the stars are out, whatever the hour. */
  readonly stars: number;
  /** Whether clouds go by there. */
  readonly clouds: number;
  readonly noise: Noise;
  /** What there is so many times on the way through, and how near it is. */
  readonly things: ReadonlyArray<{ readonly near: number; readonly draw: (field: Field, x: number, y: number, aloft: Aloft) => void }>;
  /** What fills all of it, from one row to another. */
  readonly all?: (field: Field, from: number, to: number, aloft: Aloft) => void;
}
const INK = paint("#1c1a30");

/** It goes from one side of the sky to the other. */
const across = (field: Field, t: number, seed: number, speed: number): number => {
  const span = field.width + 260;
  const gone = wrap(hash(seed, 31) * span + t * speed, span) - 130;
  return hash(seed, 32) > 0.5 ? gone : field.width - gone;
};
const beside = (field: Field, seed: number): number => field.width * (hash(seed, 33) > 0.5 ? 0.1 + hash(seed, 34) * 0.16 : 0.78 + hash(seed, 34) * 0.16);

const storm = (field: Field, from: number, to: number, { t, seed }: Aloft): void => {
  const [low, high] = [Math.max(0, Math.round(from)), Math.min(field.height, Math.round(to))];
  if (high <= low) return;
  const flash = wrap(t + seed, 9.7);
  const lit = flash < 0.12 || (flash > 0.22 && flash < 0.3);
  if (flash < 0.34) {
    let x = field.width * (hash(Math.floor((t + seed) / 9.7), 4) * 0.8 + 0.1);
    for (let y = low; y < high; y++) {
      x += (hash(y >> 2, Math.floor((t + seed) / 9.7)) - 0.5) * 5;
      field.rect(x, y, 2, 1, paint("#ffffff"));
      if (y % 6 === 0) field.glow(x, y, 15, paint("#d0c8ff"), 0.4);
    }
  }
  if (lit) for (let y = low; y < high; y++) for (let x = y & 1; x < field.width; x += 2) field.tint(x, y, paint("#d0c8ff"), 0.4);
  for (let drop = 0; drop < field.width / 3; drop++) {
    const y = low + wrap(hash(drop, 1) * 400 + t * 230, Math.max(1, high - low));
    const x = wrap(hash(drop, 2) * field.width - y * 0.3, field.width);
    for (let step = 0; step < 7; step++) if (y + step < high) field.tint(x - step * 0.3, y + step, paint("#c9d8ff"), 0.4);
  }
};
const thunderhead = (field: Field, x: number, y: number, { t, seed }: Aloft): void => cloud(field, across(field, t, seed, 5), y, 60 + hash(seed, 3) * 30, seed, paint("#8a86ac"), paint("#5a567c"), paint("#38345a"));

/** A sea, up here. It keeps itself to itself. */
const sea = (field: Field, from: number, to: number, { t, hour }: Aloft): void => {
  const [light, mid, deep] = paints("#a5f0f4", "#3fb0d8", "#1f78b8").map((colour) => mix(colour, hour.wash, hour.share * 0.5)) as [Paint, Paint, Paint];
  for (let x = 0; x < field.width; x++) {
    const up = from + 14 + Math.sin(x / 23 + t * 0.7) * 5 + Math.sin(x / 9 - t * 1.1) * 2;
    const down = to - 16 + Math.sin(x / 31 - t * 0.5) * 7 - Math.max(0, Math.sin(x / 13 + 2)) * 5;
    for (let y = Math.max(0, Math.floor(up)); y < Math.min(field.height, down); y++) {
      const share = (y - from) / (to - from);
      field.put(x, y, y - up < 2 || down - y < 3 ? light : mix(dither(x, y) < 1 - share * 1.6 ? light : mid, dither(x, y) < share * 1.4 - 0.4 ? deep : mid, 0.6));
    }
    // It drips a little.
    if (hash(x, 5) > 0.95) {
      const y = down + wrap(t * 60 + x * 7, 130);
      field.rect(x, y, 1, 4, light);
    }
  }
};
const shoal = (field: Field, _x: number, y: number, { t, seed }: Aloft): void => {
  const x = across(field, t, seed, 13);
  const way = hash(seed, 32) > 0.5 ? 1 : -1;
  const [body, light] = [paints("#ff9a4a", "#ffc98a"), paints("#ffd34d", "#fff0a8"), paints("#ff7ab0", "#ffc0dc"), paints("#f4f8ff", "#ffffff")][Math.floor(hash(seed, 6) * 4)]! as [Paint, Paint];
  for (let fish = 0; fish < 15; fish++) {
    const [fx, fy] = [x + (hash(fish, seed) - 0.5) * 84, y + (hash(fish, seed + 1) - 0.5) * 38 + Math.sin(t * 1.4 + fish) * 3];
    field.oval(fx, fy, 4, 2, body);
    field.rect(fx - 2, fy - 1, 4, 1, light);
    field.rect(fx - way * 6, fy - 2 + (Math.sin(t * 9 + fish) > 0 ? 1 : 0), 2, 4, body);
    field.put(fx + way * 3, fy - 1, INK);
  }
};
const jelly = (field: Field, _x: number, y: number, { t, seed }: Aloft): void => {
  const x = beside(field, seed) + Math.sin(t * 0.3 + seed) * 14;
  const colour = paints("#ff8ad0", "#ffe08a", "#c9a0ff")[Math.floor(hash(seed, 7) * 3)]!;
  const push = 1 + Math.sin(t * 1.5 + seed) * 0.13;
  field.glow(x, y, 34, colour, 0.4);
  for (let arm = 0; arm < 6; arm++) for (let row = 0; row < 32; row++) field.tint(x - 9 + arm * 3.6 + Math.sin(t * 1.7 + row / 4 + arm) * (1 + row / 9), y + row, colour, 0.8 - row / 44);
  for (let row = 0; row < 12; row++) field.run(x - 13 * push * Math.sqrt(1 - (row / 13) ** 2), x + 13 * push * Math.sqrt(1 - (row / 13) ** 2), y - row, row > 7 ? mix(colour, paint("#ffffff"), 0.6) : colour);
};

/** Storks, who have been here longer than the tower. */
const nest = (field: Field, _x: number, y: number, { t, seed, hour }: Aloft): void => {
  const x = beside(field, seed);
  const ink = (hex: string) => mix(paint(hex), hour.wash, hour.share * 0.7);
  for (let row = 0; row < field.height - y; row++) field.rect(x - 2 + Math.sin((row + seed) / 40) * 3, y + row, 5, 1, row % 9 ? ink("#7a5a44") : ink("#a07a5a"));
  for (let twig = 0; twig < 44; twig++) field.line(x - 20 + hash(twig, 1) * 34, y - hash(twig, 2) * 9, x - 14 + hash(twig, 3) * 34, y - hash(twig, 4) * 9, twig % 3 ? ink("#8a6a44") : ink("#c9a26a"));
  const clack = Math.sin(t * 0.7 + seed) > 0.5 ? Math.sin(t * 14) * 2 : 0;
  field.oval(x - 4, y - 17, 8, 5, ink("#ffffff"));
  field.rect(x - 13, y - 18, 8, 3, INK);
  field.line(x + 3, y - 19, x + 6, y - 32, ink("#ffffff"), 3);
  field.disc(x + 7, y - 33, 3, ink("#ffffff"));
  field.line(x + 9, y - 33 - clack * 0.4, x + 19, y - 32 - clack, ink("#ff7a3c"), 2);
  if (clack) field.line(x + 9, y - 31, x + 19, y - 29 + clack * 0.4, ink("#ff7a3c"));
  field.put(x + 8, y - 34, INK);
  for (const leg of [-6, -2]) field.rect(x + leg, y - 13, 1, 6, ink("#ff7a3c"));
  for (let chick = 0; chick < 3; chick++) {
    field.disc(x - 14 + chick * 13, y - 9 - Math.abs(Math.sin(t * 2 + chick)) * 2, 3, ink("#d9d6d0"));
    field.rect(x - 12 + chick * 13, y - 11 - Math.abs(Math.sin(t * 2 + chick)) * 2, 3, 2, ink("#e8a03c"));
  }
};

const moon = (field: Field, _x: number, y: number, { t, seed }: Aloft): void => {
  const x = beside(field, seed);
  const r = 27 + hash(seed, 8) * 12;
  field.glow(x, y, r * 2, paint("#fff6d8"), 0.3);
  field.disc(x, y, r, paint("#d9d2c2"));
  field.disc(x - 4, y - 4, r * 0.83, paint("#f2ecdc"));
  for (let hole = 0; hole < 9; hole++) field.disc(x + (hash(hole, seed) - 0.5) * r * 1.3, y + (hash(hole, seed + 2) - 0.5) * r * 1.2, 1 + hash(hole, 3) * 3.4, paint("#c9c0ae"));
  // Washing day there too.
  field.line(x - r * 0.5, y - r - 6, x + r * 0.5, y - r - 6, INK);
  for (const post of [-0.5, 0.5]) field.rect(x + r * post, y - r - 7, 1, 11, INK);
  for (let sock = 0; sock < 4; sock++) field.rect(x - r * 0.4 + sock * r * 0.24, y - r - 5 + Math.sin(t + sock) * 0.6, 4, 6, paints("#e8604a", "#ffd34d", "#5f9fd0", "#ffffff")[sock]!);
};
const saucer = (field: Field, _x: number, y: number, { t, seed }: Aloft): void => {
  const x = across(field, t, seed, 15);
  field.oval(x, y - 3, 6, 5, paint("#bff5ff"));
  field.oval(x, y - 3, 2, 3, paint("#7ddf8a"));
  field.oval(x, y + 1, 14, 3, paint("#9aa3c4"));
  field.oval(x, y, 12, 1.4, paint("#dfe5fa"));
  for (let lamp = 0; lamp < 6; lamp++) field.put(x - 10 + lamp * 4, y + 2, (lamp + Math.floor(t * 5)) % 3 ? paint("#ffd34d") : paint("#ff6f61"));
  if (Math.sin(t * 0.5 + seed) > 0.3) for (let row = 0; row < 44; row++) for (let dx = -row * 0.3; dx <= row * 0.3; dx++) if (dither(Math.round(x + dx), Math.round(y + row)) < 0.5) field.tint(x + dx, y + 4 + row, paint("#fff6a8"), 0.4 * (1 - row / 44));
};
const airship = (field: Field, _x: number, y: number, { t, seed, hour }: Aloft): void => {
  const x = across(field, t, seed, 7);
  const way = hash(seed, 32) > 0.5 ? 1 : -1;
  const wash = (colour: Paint) => mix(colour, hour.wash, hour.share * 0.7);
  const trim = wash(paints("#e8604a", "#3f8a9a", "#8a5ab0")[Math.floor(hash(seed, 9) * 3)]!);
  for (let row = -11; row <= 11; row++) {
    const half = 34 * Math.sqrt(1 - (row * row) / 125);
    field.run(x - half, x + half, y + row, wash(row < -6 ? paint("#fff0cf") : row < 1 ? paint("#f0b84a") : row < 6 ? paint("#d8904a") : paint("#a8643c")));
  }
  field.run(x - 34, x + 34, y, trim);
  field.shape([[x - way * 26, y - 2], [x - way * 42, y - 13], [x - way * 42, y + 13]], trim);
  field.rect(x - 11, y + 12, 22, 6, wash(paint("#6f4a34")));
  for (let pane = 0; pane < 5; pane++) field.rect(x - 9 + pane * 4, y + 13, 2, 3, paint("#ffe8a8"));
  const turn = Math.sin(t * 30) * 5;
  field.line(x - way * 14, y + 15 - turn, x - way * 14, y + 15 + turn, wash(INK));
};
/** Geese on the way to somewhere, each with a suitcase. */
const geese = (field: Field, _x: number, y: number, { t, seed, hour }: Aloft): void => {
  const x = across(field, t, seed, 17);
  const way = hash(seed, 32) > 0.5 ? 1 : -1;
  const wash = (hex: string) => mix(paint(hex), hour.wash, hour.share * 0.7);
  for (let goose = 0; goose < 7; goose++) {
    const arm = Math.ceil(goose / 2);
    const [gx, gy] = [x - way * arm * 15, y + arm * (goose % 2 ? 9 : -8) + Math.sin(t * 2 + goose) * 2];
    const flap = Math.sin(t * 8 + goose) * 6;
    field.oval(gx, gy, 5, 2, wash("#f4f0ea"));
    field.line(gx + way * 4, gy - 1, gx + way * 10, gy - 3, wash("#f4f0ea"));
    field.put(gx + way * 11, gy - 3, wash("#ff8a3c"));
    field.line(gx, gy - 1, gx - way * 4, gy - flap, wash("#c9c4c0"), 2);
    field.rect(gx, gy + 3, 1, 3, INK);
    field.rect(gx - 2, gy + 6, 5, 4, wash(["#c9504a", "#8a5a34", "#4a78bf"][goose % 3]!));
  }
};

const drift = (near: number, draw: (field: Field, x: number, y: number, t: number, aloft: Aloft) => void, speed = 6): Zone["things"][number] => ({ near, draw: (field, _x, y, aloft) => draw(field, across(field, aloft.t, aloft.seed, speed), y, aloft.t, aloft) });
const stand = (near: number, draw: (field: Field, x: number, y: number, aloft: Aloft) => void): Zone["things"][number] => ({ near, draw: (field, _x, y, aloft) => draw(field, beside(field, aloft.seed), y, aloft) });
const whole = (from: number, to: number, { t, seed, hour }: Aloft): Stretch => ({ from, to, before: undefined, after: undefined, t, seed, hour });

const zone = (id: string, tint: string, share: number, stars: number, clouds: number, noise: Noise, things: Zone["things"], all?: Zone["all"]): Zone => ({ id, tint: paint(tint), share, stars, clouds, noise, things, ...(all ? { all } : {}) });
export const ZONES: ReadonlyArray<Zone> = [
  zone("clouds", "#ffffff", 0, 0, 1, "bird", [{ near: 0.5, draw: airship }, drift(0.6, (field, x, y, t, { hour }) => flock(field, x, y, t, hour), 14), stand(0.7, (field, x, y, { t, hour }) => house(field, x, y, hour, t)), { near: 0.5, draw: geese }]),
  zone("islands", "#ffd8b0", 0.12, 0, 0.6, "gull", [stand(0.6, (field, x, y, { t, seed, hour }) => island(field, x, y, seed, t, hour)), stand(0.45, (field, x, y, { t, seed, hour }) => island(field, x, y, seed + 5, t, hour)), { near: 0.8, draw: nest }, stand(0.7, (field, x, y, { t, seed, hour }) => island(field, x, y, seed + 9, t, hour)), drift(0.5, (field, x, y, t, { seed }) => banner(field, x, y, t, seed), 12)]),
  zone("kites", "#a8e8ff", 0.14, 0, 0.8, "chime", [stand(0.7, (field, x, y, { t, seed }) => kite(field, x, y, t, seed)), drift(0.5, (field, x, y, _t, { seed, hour }) => balloon(field, x, y, seed, hour, 1.4)), stand(0.6, (field, x, y, { t, seed }) => kite(field, x, y, t, seed + 3)), drift(0.6, (field, x, y, _t, { hour }) => dart(field, x, y, hour), 21), drift(0.7, (field, x, y, _t, { seed, hour }) => balloon(field, x, y, seed + 4, hour, 2)), drift(0.5, (field, x, y, _t, { hour }) => dart(field, x, y, hour), 26)]),
  zone("storm", "#2f2c4c", 0.72, 0, 0.3, "thunder", [{ near: 0.5, draw: thunderhead }, { near: 0.65, draw: thunderhead }, { near: 0.45, draw: thunderhead }, stand(0.7, (field, x, y, { t, seed }) => kite(field, x, y, t, seed)), { near: 0.8, draw: thunderhead }], storm),
  zone("lanterns", "#141a4a", 0.74, 1, 0.1, "chime", [stand(0.5, (field, x, y, { t, seed }) => lanterns(field, x, y, t, seed)), drift(0.6, (field, x, y, t, { seed }) => lanterns(field, x, y, t, seed), 4), stand(0.8, (field, x, y, { t, seed }) => lanterns(field, x, y, t, seed + 2)), { near: 0.5, draw: geese }], (field, from, to, aloft) => aurora(field, whole(from, to, { ...aloft, hour: { ...aloft.hour, night: 1 } }))),
  zone("stars", "#070a22", 0.92, 1, 0, "comet", [{ near: 0.3, draw: moon }, drift(0.5, (field, x, y, t) => station(field, x, y, t), 8), { near: 0.6, draw: saucer }, stand(0.5, (field, x, y, { t, seed }) => angler(field, x, y, t, seed)), stand(0.35, (field, x, y, { t, seed }) => globe(field, x, y, 13 + hash(seed, 3) * 12, seed, t))]),
  zone("sea", "#5fc0e0", 0.3, 0, 0, "bubble", [{ near: 0.8, draw: shoal }, { near: 0.8, draw: jelly }, drift(0.8, (field, x, y, t, { hour }) => skyWhale(field, x, y, t, hour), 10), { near: 0.8, draw: shoal }, { near: 0.8, draw: jelly }, { near: 0.8, draw: shoal }], sea),
  zone("whales", "#c8a0e8", 0.2, 0.2, 0.7, "whale", [drift(0.5, (field, x, y, t, { hour }) => skyWhale(field, x, y, t, hour), 8), { near: 0.8, draw: nest }, drift(0.7, (field, x, y, t, { hour }) => skyWhale(field, x, y, t, hour), 11), { near: 0.5, draw: airship }]),
];
