import { aurora, balloon as balloonOf, skyWhale } from "../between";
import { clamp, dither, Field, hash, lerp, mix, noise, paint, paints, wrap, type Paint } from "../field";
import { cloud, hourAt, stars, stopsOf, sunAndMoon, type Hour } from "../light";
import { KIND, type Ground, type Land } from "./ground";
import { Drawn, thing } from "./things";

// What is to be seen from an airplane. The land is painted from the nearest on:
// for every column of the screen a line is followed over it, and whatever is
// higher than all before it is seen. Then comes what flies, the furthest first.

/** How far one sees, in places. */
export const FAR = 560;
/** How far off the tops of the land are kept, for what is behind them. */
const BANDS = [55, 90, 140, 200, 280, 380, FAR] as const;

const drawn = new Drawn();
const NOON = hourAt(0.25);

const CLOUD = thing(1, 2.4, (a) => cloud(a.field, a.x, a.h * 0.84, a.h * 0.88, a.seed * 13 + 4, paint("#ffffff"), paint("#eef1fb"), paint("#c6cfe6")));
const BALLOON = thing(1, 0.78, (a) => {
  balloonOf(a.field, Math.round(a.x), a.h / 2.8, a.seed, NOON, a.h / 2.8 / 15);
  a.lamp(0, 0.35, "#ffb84d", 0.06);
});
/** Somebody else who is out in the air, seen from behind. */
const FRIEND = thing(1, 3.2, (a) => {
  const [body, light, shade] = a.one(0, [["#e8604a", "#ff9a7c", "#a83c38"], ["#4a90c4", "#8cc4e8", "#2f6088"], ["#f0b84c", "#ffe08a", "#b07c2c"]] as const);
  a.box(-1.5, 0.78, 1.5, 0.86, body);
  a.box(-1.5, 0.84, 1.5, 0.87, light);
  a.box(-1.36, 0.3, 1.36, 0.38, body);
  a.box(-1.36, 0.36, 1.36, 0.39, light);
  for (const x of [-1.1, -0.45, 0.45, 1.1]) a.line(x, 0.36, x, 0.8, "#6b4a34", 0.03);
  a.line(-1.1, 0.36, -0.45, 0.8, "#dfe6ee", 0.01);
  a.line(1.1, 0.36, 0.45, 0.8, "#dfe6ee", 0.01);
  a.oval(0, 0.46, 0.22, 0.24, shade);
  a.oval(-0.02, 0.48, 0.19, 0.21, body);
  a.box(-0.5, 0.5, 0.5, 0.55, light);
  a.box(-0.025, 0.5, 0.025, 0.82, shade);
  a.oval(0, 0.72, 0.1, 0.1, "#c8864c");
  a.box(-0.1, 0.72, 0.1, 0.77, "#33303c");
  a.line(0.08, 0.66, 0.5, 0.72, "#ffffff", 0.05);
  a.oval(-0.34, 0.1, 0.08, 0.1, "#33303c");
  a.oval(0.34, 0.1, 0.08, 0.1, "#33303c");
  a.line(-0.34, 0.12, -0.12, 0.3, "#6b4a34", 0.03);
  a.line(0.34, 0.12, 0.12, 0.3, "#6b4a34", 0.03);
  a.lamp(-1.48, 0.82, "#ff5c5c", 0.05);
  a.lamp(1.48, 0.82, "#7af09a", 0.05);
});

/** Something in the air: where it is, in places, and how high. */
export interface Flyer {
  readonly kind: "balloon" | "geese" | "darts" | "whale" | "friend" | "ring" | "lantern" | "cloud";
  readonly seed: number;
  x: number;
  y: number;
  h: number;
  /** How long it has been there, in seconds. */
  age: number;
  /** That one has been through it, or past it. */
  done?: boolean;
}

export interface Flight {
  readonly ground: Ground;
  /** Where the plane is, how high, and which way it heads: 0 is straight on. */
  readonly x: number;
  readonly y: number;
  readonly high: number;
  readonly lean: number;
  /** How far it leans over, in radians, and how steeply it goes up. */
  readonly roll: number;
  readonly climb: number;
  readonly t: number;
  readonly day: number;
  readonly hour: Hour;
  readonly seed: number;
  readonly land: Land;
  /** How much of its own comes down in this land. */
  readonly falls: number;
  readonly flyers: ReadonlyArray<Flyer>;
}

/** So far apart are the places where a cloud may be. */
const PUFF = 132;
/** Where the clouds are, about: over the land. */
const LOFT = [66, 118] as const;

/** The cloud in this square of the sky, if there is one. */
function puffAt(cx: number, cy: number, seed: number): { x: number; y: number; h: number; tall: number; seed: number } | undefined {
  if (hash(cx * 31 + seed, cy) > 0.62) return undefined;
  return {
    x: (cx + 0.15 + hash(cx, cy * 7 + seed) * 0.7) * PUFF,
    y: (cy + 0.15 + hash(cx + 9, cy * 7 + seed) * 0.7) * PUFF,
    h: lerp(LOFT[0], LOFT[1], hash(cx + 5, cy * 5 + seed) ** 1.4),
    tall: 21 + hash(cx + 3, cy * 3 + seed) ** 2 * 34,
    seed: Math.floor(hash(cx, cy + seed) * 8),
  };
}
/** How tall the clouds are that stand in the way. */
const OWN = 52;
/** How deep in a cloud one is there, 0 to 1. */
export function inCloud(x: number, y: number, high: number, seed: number, flyers: ReadonlyArray<Flyer>): number {
  let most = 0;
  const into = (puff: { readonly x: number; readonly y: number; readonly h: number }, tall: number) => {
    most = Math.max(most, 1 - Math.hypot((x - puff.x) / tall, (y - puff.y) / (tall * 0.6), (high - puff.h) / (tall * 0.45)));
  };
  for (const one of flyers) if (one.kind === "cloud") into(one, OWN);
  for (let cy = Math.floor(y / PUFF) - 1; cy <= Math.floor(y / PUFF) + 1; cy++) for (let cx = Math.floor(x / PUFF) - 1; cx <= Math.floor(x / PUFF) + 1; cx++) {
    const puff = puffAt(cx, cy, seed);
    if (puff) into(puff, puff.tall);
  }
  return clamp(most * 1.7);
}

export class Aloft {
  private readonly low: Int16Array;
  private readonly over: Float32Array;
  private readonly tops: ReadonlyArray<Int16Array>;
  horizon = 0;
  private slope = 0;

  constructor(
    width: number,
    private readonly focal: number,
    private readonly mid: number,
    private readonly level: number,
  ) {
    this.low = new Int16Array(width);
    this.over = new Float32Array(width);
    this.tops = BANDS.map(() => new Int16Array(width));
  }
  /** How far one sees to the side, beside how far ahead. */
  get wide(): number {
    return Math.max(this.mid, this.low.length - this.mid) / this.focal;
  }

  /** Where something in the air is on the screen. */
  private spot(now: Flight, x: number, y: number, h: number): { x: number; y: number; s: number; far: number } {
    const [dx, dy] = [x - now.x, y - now.y];
    const [cos, sin] = [Math.cos(now.lean), Math.sin(now.lean)];
    const far = dx * sin + dy * cos;
    const s = this.focal / Math.max(0.5, far);
    const sx = this.mid + (dx * cos - dy * sin) * s;
    return { x: sx, y: this.horizon + (sx - this.mid) * this.slope + (now.high - h) * s, s, far };
  }
  private light({ hour }: Flight, far: number, air: Paint, own = 0): { wash: Paint; share: number } {
    const thick = Math.min(1, (far / (FAR * 0.94)) ** 1.7);
    const near = hour.share * (1 - own);
    const share = 1 - (1 - near) * (1 - thick);
    return { wash: share > 0 ? mix(hour.wash, air, thick / share) : air, share };
  }

  paint(field: Field, now: Flight, bottom = field.height): void {
    const { hour, land } = now;
    drawn.tick();
    this.slope = Math.tan(now.roll);
    this.horizon = this.level + now.climb * this.focal * 0.7;
    const air = mix(hour.air, mix(land.haze, hour.wash, hour.share), 0.45);
    this.sky(field, now, air, bottom);
    this.earth(field, now, air, bottom);
    this.shade(field, now, bottom);
    this.fly(field, now, air, bottom);
    this.fall(field, now, bottom);
  }

  /** The sky leans the other way when the plane leans over. */
  private sky(field: Field, now: Flight, air: Paint, bottom: number): void {
    const { hour, t, seed, day, lean } = now;
    const { width } = field;
    const { horizon, slope, mid } = this;
    const stops = [...stopsOf(hour, 0.6).slice(0, 2), { at: 0.82, paint: mix(hour.sky[2], air, 0.35) }, { at: 0.94, paint: mix(hour.sky[2], air, 0.8) }, { at: 1, paint: air }];
    const bands = 30;
    const ramp = Array.from({ length: bands + 2 }, (_, band) => {
      const at = Math.min(1, band / bands);
      const next = Math.max(1, stops.findIndex((stop) => stop.at >= at));
      const [a, b] = [stops[next - 1]!, stops[next]!];
      return mix(a.paint, b.paint, (at - a.at) / Math.max(0.0001, b.at - a.at));
    });
    // The top of it is as high over the horizon as it is on flat ground.
    const deep = Math.max(40, this.level * 1.1);
    const foot = Math.min(bottom, Math.ceil(horizon + Math.abs(slope) * Math.max(mid, width - mid)) + 24);
    for (let y = 0; y < foot; y++) {
      const row = y * width;
      let level = ((y - horizon + deep + mid * slope) / deep) * bands;
      const step = (-slope / deep) * bands;
      for (let x = 0; x < width; x++, level += step) {
        const at = level < 0 ? 0 : level > bands ? bands : level;
        const base = at | 0;
        field.cells[row + x] = ramp[at - base > dither(x, y) ? base + 1 : base]!;
      }
    }
    for (let y = foot; y < bottom; y++) field.run(0, width, y, air);
    const pan = -lean * this.focal;
    stars(field, t, hour.night, { bottom: Math.max(1, Math.round(horizon)), seed, drift: (pan / width) * 0.6, every: 240 });
    if (now.land.id === "ice" && hour.night > 0.5) aurora(field, { from: 0, to: horizon * 0.9, t, seed, hour } as Parameters<typeof aurora>[1]);
    sunAndMoon(field, day, horizon, pan * 0.5 || 0.01);
    // One falls, now and then.
    const turn = Math.floor(t / 11);
    const into = t - turn * 11;
    if (hour.night > 0.5 && into < 0.9 && hash(turn, seed) > 0.4) {
      const [x, y] = [width * (0.1 + hash(turn, seed + 1) * 0.7) + into * 90, horizon * (0.1 + hash(turn, seed + 2) * 0.3) + into * 34];
      for (let step = 0; step < 26; step++) field.tint(x - step * 1.8, y - step * 0.7, paint("#fff8e0"), (1 - step / 26) * (1 - into));
    }
  }

  private earth(field: Field, now: Flight, air: Paint, bottom: number): void {
    const { ground: { high: heights, ink: inks }, high, lean, hour, t } = now;
    const { focal, mid, low, over, slope, horizon, tops } = this;
    const { width, cells } = field;
    for (let x = 0; x < width; x++) over[x] = horizon + (x + 0.5 - mid) * slope;
    low.fill(Math.min(bottom, field.height));
    const [cos, sin] = [Math.cos(lean), Math.sin(lean)];
    // Always above 0, so that a place is found by its lowest bits alone.
    const [px, py] = [wrap(now.x, 1024) + 2048, wrap(now.y, 1024) + 2048];
    const tick = Math.floor(t * 5);
    const glint = mix(hour.sky[2], paint("#ffffff"), 0.5);
    const shine = mix(hour.sky[1], hour.sky[2], 0.5);
    const [lamp, cold] = paints("#ffd07a", "#cfe8ff") as [Paint, Paint];
    const dark = mix(paint("#3c4a68"), hour.wash, hour.share * 0.8);
    const { night } = hour;
    let z = clamp((20 * focal) / Math.max(30, bottom - horizon + Math.abs(slope) * mid), 7, 60);
    let band = 0;
    while (z < FAR) {
      const scale = focal / z;
      const { wash, share } = this.light(now, z, air);
      const thick = Math.min(1, (z / FAR) ** 1.7);
      const wet = clamp(0.05 + z / 760);
      const side = (0.5 - mid) / scale;
      let [wx, wy] = [px + sin * z + cos * side, py + cos * z - sin * side];
      const [dx, dy] = [cos / scale, -sin / scale];
      for (let x = 0; x < width; x++, wx += dx, wy += dy) {
        const index = ((wy & 1023) << 10) | (wx & 1023);
        const sy = over[x]! + (high - heights[index]! * 0.5) * scale;
        const to = low[x]!;
        if (sy >= to) continue;
        const from = sy <= 0 ? 0 : Math.ceil(sy);
        if (from >= to) continue;
        low[x] = from;
        const ink = inks[index]!;
        const kind = ink >>> 24;
        let colour: Paint;
        if (kind === KIND.plain) colour = share > 0 ? mix(ink, wash, share) : ink;
        else if (kind === KIND.water) colour = z < 330 && ((Math.imul(index, 2_654_435) >>> 9) + tick) % 61 === 0 ? mix(glint, wash, share * 0.6) : mix(mix(ink, shine, wet), wash, share);
        else if (kind === KIND.lamp) colour = mix(mix(ink, wash, share), mix(index & 3 ? lamp : cold, air, thick * 0.7), night);
        else if (kind === KIND.fire) colour = mix((Math.imul(index, 40_503) >>> 5) % 23 === tick % 23 ? glint : ink, air, thick * 0.75);
        else if (kind === KIND.blink) colour = (index + (tick >> 1)) % 5 < 3 ? mix(ink, air, thick * 0.6) : mix(ink, wash, Math.max(share, 0.6));
        else {
          // A house front: its windows are as far apart as it is near.
          const plain = mix(ink, wash, share);
          const pane = mix(dark, mix(lamp, air, thick * 0.6), night);
          const every = Math.max(2, Math.round(scale * 1.3));
          const foot = Math.round(sy);
          for (let y = from, at = from * width + x; y < to; y++, at += width) cells[at] = to - from > 2 && (y - foot) % every === (every >> 1) && (Math.imul(index + ((y - foot) / every | 0) * 77, 2_654_435) >>> 12) % 5 > (night > 0.5 ? 1 : 2) ? pane : plain;
          continue;
        }
        for (let y = from, at = from * width + x; y < to; y++, at += width) cells[at] = colour;
      }
      while (band < BANDS.length && z > BANDS[band]!) tops[band++]!.set(low);
      z += Math.max(0.7, z / 96);
    }
    while (band < BANDS.length) tops[band++]!.set(low);
  }

  /** The plane's own shadow goes ahead of it over the land. */
  private shade(field: Field, now: Flight, bottom: number): void {
    const far = 74;
    const [x, y] = [now.x + Math.sin(now.lean) * far - Math.cos(now.lean) * 15, now.y + Math.cos(now.lean) * far];
    const at = this.spot(now, x, y, now.ground.at(x, y));
    if (at.y > bottom + 6 || now.hour.night > 0.4) return;
    const u = at.s;
    const dim = (dx: number, dy: number, wide: number, high: number) => {
      for (let row = 0; row < high; row++) for (let column = 0; column < wide; column++) {
        const [px, py] = [Math.round(at.x + dx + column), Math.round(at.y + dy + row)];
        if (px >= 0 && px < field.width && py < bottom && py >= this.tops[0]![px]!) field.tint(px, py, paint("#1b1a3c"), 0.34);
      }
    };
    dim(-4.2 * u, -0.5 * u, 8.4 * u, 1.1 * u);
    dim(-0.5 * u, -2 * u, 1 * u, 1.5 * u);
    dim(-0.5 * u, 0.6 * u, 1 * u, 1.9 * u);
    dim(-1.5 * u, 2.1 * u, 3 * u, 0.6 * u);
  }

  private before(far: number): Int16Array {
    let band = 0;
    while (band < BANDS.length - 1 && BANDS[band]! < far) band++;
    return this.tops[band]!;
  }

  private fly(field: Field, now: Flight, air: Paint, bottom: number): void {
    const { hour, seed } = now;
    const items: { readonly far: number; readonly draw: () => void }[] = [];
    const [cx, cy] = [Math.floor(now.x / PUFF), Math.floor(now.y / PUFF)];
    const reach = Math.ceil(FAR / PUFF);
    const puffs = now.flyers.filter(({ kind }) => kind === "cloud").map((one) => ({ ...one, tall: OWN }));
    for (let row = -1; row <= reach; row++) for (let column = -reach; column <= reach; column++) {
      const puff = puffAt(cx + column, cy + row, seed);
      if (puff) puffs.push({ ...puff, kind: "cloud", age: 0 });
    }
    for (const puff of puffs) {
      const at = this.spot(now, puff.x, puff.y, puff.h);
      if (at.far < 9 || at.far > FAR * 0.97) continue;
      const wide = puff.tall * 2.4 * at.s;
      if (at.x + wide / 2 < 0 || at.x - wide / 2 > field.width) continue;
      items.push({ far: at.far, draw: () => {
        const { wash, share } = this.light(now, at.far, air);
        const pink = mix(wash, hour.sky[2], 0.3 * (1 - share));
        drawn.plant(field, CLOUD, at.x, at.y + puff.tall * at.s * 0.3, puff.tall * at.s, puff.seed, { wash: pink, share: Math.min(0.97, share * 0.9 + 0.05), before: this.before(at.far), clip: bottom, much: clamp((at.far - 9) / 30) * clamp((FAR - at.far) / 130) });
      } });
    }
    for (const flyer of now.flyers) {
      if (flyer.kind === "cloud") continue;
      const at = this.spot(now, flyer.x, flyer.y, flyer.h);
      if (at.far < 5 || at.far > FAR * 0.95) continue;
      items.push({ far: at.far, draw: () => this.flyer(field, now, flyer, at, air, bottom) });
    }
    items.sort((a, b) => b.far - a.far);
    for (const { draw } of items) draw();
  }

  private flyer(field: Field, now: Flight, { kind, seed, age, done }: Flyer, { x, y, s, far }: { x: number; y: number; s: number; far: number }, air: Paint, bottom: number): void {
    const { hour, t } = now;
    const seen = { ...this.light(now, far, air), before: this.before(far), clip: bottom, night: hour.night };
    const tone = (colour: string) => mix(paint(colour), seen.wash, seen.share);
    const hidden = y >= Math.min(bottom, seen.before[clamp(Math.round(x), 0, field.width - 1)]!);
    switch (kind) {
      case "balloon":
        return drawn.plant(field, BALLOON, x, y, 15 * s, seed, { ...seen, much: clamp(age) });
      case "friend":
        return drawn.plant(field, FRIEND, x, y + Math.sin(t * 1.3 + seed) * s, 6 * s, seed, seen);
      case "lantern": {
        if (hidden) return;
        const r = Math.max(1, 1.5 * s);
        field.glow(x, y, r * 5, paint("#ffb35a"), 0.6);
        field.rect(x - r, y - r * 1.3, r * 2, r * 2.6, paint(seed % 3 ? "#ffb35a" : "#ff8a6a"));
        field.rect(x - r * 0.4, y + r * 0.3, Math.max(1, r * 0.8), r, paint("#fff3c0"));
        return;
      }
      case "geese": {
        if (hidden) return;
        for (let bird = 8; bird >= 0; bird--) {
          const arm = Math.ceil(bird / 2) * (bird % 2 ? 1 : -1);
          const near = s * (1 + Math.abs(arm) * 0.06);
          const [bx, by] = [x + arm * 5.2 * near, y + Math.abs(arm) * 1.5 * near + Math.sin(t * 1.2 + bird) * near * 0.6];
          const flap = Math.sin(t * 7 + bird * 0.7);
          const [body, dark] = [tone("#f4f0ea"), tone("#5a5468")];
          for (const side of [-1, 1] as const) {
            field.line(bx, by, bx + side * 1.3 * near, by - flap * 0.7 * near, body, Math.max(1, Math.round(near * 0.42)));
            field.line(bx + side * 1.3 * near, by - flap * 0.7 * near, bx + side * 2.6 * near, by - flap * 1.7 * near, dark, Math.max(1, Math.round(near * 0.3)));
          }
          field.oval(bx, by, Math.max(1, 0.55 * near), Math.max(1, 0.5 * near), body);
          field.line(bx, by, bx, by - 1.1 * near, dark, Math.max(1, Math.round(near * 0.2)));
        }
        return;
      }
      case "darts": {
        if (hidden) return;
        for (let one = 0; one < 6; one++) {
          const [px, py] = [x + (hash(one, seed) - 0.5) * 34 * s + Math.sin(t * 1.4 + one) * 3 * s, y + (hash(one, seed + 1) - 0.5) * 20 * s + Math.sin(t * 2.1 + one * 2) * 2 * s];
          const u = s * (0.9 + hash(one, seed + 2) * 0.5);
          const bank = Math.cos(t * 1.4 + one) * 0.35;
          field.shape([[px, py + 0.5 * u], [px - 2.6 * u, py - bank * 2.6 * u - 0.6 * u], [px - 0.2 * u, py - 0.3 * u]], tone("#dfe8f6"));
          field.shape([[px, py + 0.5 * u], [px + 2.6 * u, py + bank * 2.6 * u - 0.6 * u], [px + 0.2 * u, py - 0.3 * u]], tone("#ffffff"));
          field.shape([[px - 0.35 * u, py - 0.3 * u], [px + 0.35 * u, py - 0.3 * u], [px, py + 1.3 * u]], tone("#b4c2da"));
        }
        return;
      }
      case "whale":
        if (!hidden) skyWhale(field, x, y, t, { ...hour, share: Math.max(hour.share, seen.share * 0.7) });
        return;
      case "ring": {
        // Of small stars: they ring as one goes through.
        if (done) return;
        const r = 9 * s;
        if (r > field.width) return;
        const many = Math.min(40, Math.max(8, Math.round(r * 0.9)));
        const size = Math.max(1, Math.round(s * 0.55));
        for (let one = 0; one < many; one++) {
          const angle = (one / many) * Math.PI * 2 + t * 0.7;
          const [px, py] = [x + Math.cos(angle) * r, y + Math.sin(angle) * r];
          if (py >= Math.min(bottom, seen.before[clamp(Math.round(px), 0, field.width - 1)]!)) continue;
          const bright = Math.sin(t * 5 + one * 1.7) > 0;
          field.rect(px - size / 2, py - size / 2, size, size, bright ? paint("#fff8d8") : paint("#ffcf5c"));
          if (size > 1 && bright) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) field.rect(px - size / 2 + dx * size, py - size / 2 + dy * size, size, size, mix(paint("#ffcf5c"), air, 0.15));
          if (hour.night > 0.4 && one % 3 === 0) field.glow(px, py, 4 + size * 2, paint("#ffdf8a"), 0.5);
        }
        return;
      }
      case "cloud":
        return;
    }
  }

  /** What there is in the air of this land. */
  private fall(field: Field, now: Flight, bottom: number): void {
    const { land, falls, t, hour, x, y } = now;
    if (!land.falls || falls < 0.05) return;
    const [inks, many, size, down] = { snow: [paints("#ffffff", "#e6effc"), 130, 0.05, 1.4], leaves: [paints("#f0a03c", "#d8503a", "#f4c84c"), 44, 0.1, 0.6], sparks: [paints("#ff9a4c", "#ffd05a"), 60, 0.05, -1.6], threads: [paints("#e8604a", "#ffcf5c", "#4a90c4", "#f08ab0"), 30, 0.09, 0.3] }[land.falls] as [Paint[], number, number, number];
    const depth = 24;
    for (let index = 0; index < many * falls; index++) {
      const far = wrap(hash(index, 1) * depth - (y + x) * 1.2, depth) + 1.4;
      const s = this.focal / far;
      const px = this.mid + (wrap(hash(index, 2) * 26 + Math.sin(t + index) * 0.6, 26) - 13) * s;
      const py = this.horizon + (px - this.mid) * this.slope + (wrap(hash(index, 3) * 18 + t * down, 18) - 9) * s;
      if (px < 0 || px >= field.width || py < 0 || py >= bottom) continue;
      const colour = mix(inks[index % inks.length]!, hour.wash, land.falls === "sparks" ? 0 : hour.share * 0.6);
      const wide = clamp(size * s * 1.4, 1, 6);
      if (land.falls === "threads") for (let step = 0; step < wide * 3; step++) field.put(px + step, py + Math.sin(step / 2 + t * 3 + index) * wide * 0.5, colour);
      else field.rect(px, py, wide, land.falls === "leaves" ? Math.max(1, wide * Math.abs(Math.sin(t * 4 + index))) : wide, colour);
      if (land.falls === "sparks" && index % 3 === 0) field.glow(px, py, 3 + wide * 2, colour, 0.5);
    }
  }
}

/** Where the plane flies: which way it heads so far along, in radians. */
export const headingAt = (way: number, seed: number): number => (noise(way / 520, seed + 3) - 0.5) * 1.15 + (noise(way / 190, seed + 4) - 0.5) * 0.42;
