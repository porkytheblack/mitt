import { balloon, banner, flock, kite, skyWhale } from "../between";
import { clamp, dither, Field, hash, lerp, mix, noise, paint, paints, picture, wrap, type Paint } from "../field";
import { letters } from "../letters";
import { betweenHours, stars, stopsOf, sunAndMoon, cloud, type Hour } from "../light";
import { Pieces } from "../pieces";
import { BEAT, FAR, farPiece, HALF, LANE, LONG, type Country, type Falls, type Road } from "./roads";
import { Drawn, stretch, THINGS, VEHICLES, type Thing, type ThingId } from "./things";

// What is to be seen from the seat of a car: the road ahead, or, in a mirror,
// the road behind. The road is looked at every few metres, further apart the
// further off; whatever stands beside it is painted from the furthest to the
// nearest, and what is behind a hill isn't painted at all.

/** How high one sits, in metres. */
const EYES = 1.25;
/** Where the walls and the roof of a tunnel are. */
const BORE = { half: 5.3, wall: 2.8, top: 6.6 } as const;
/** How deep under the road the water is. */
const DEEP = { coast: 9, bridge: 24 } as const;
/** How far one sees. */
const REACH = 430;

export interface Vehicle {
  readonly comes: boolean;
  readonly kind: number;
  readonly seed: number;
  z: number;
  /** How fast it goes, in metres a second: below 0 towards you. */
  readonly speed: number;
  passed: boolean;
}
export interface Sign {
  readonly z: number;
  readonly text: string;
  readonly kind: "mile" | "sight" | "welcome";
}
/** Somebody on their way over the road. */
export interface Crossing {
  readonly z: number;
  readonly kind: "ducks" | "sheep" | "hedgehog" | "weed";
  /** How far they have got, in metres from the right verge. */
  far: number;
}

/** Everything a picture of the road needs to know. */
export interface Drive {
  readonly road: Road;
  /** How far along it, and how far to the right of its middle. */
  readonly z: number;
  readonly x: number;
  /** Which way the car points, in radians: only for what is far off. */
  readonly heading: number;
  readonly t: number;
  readonly day: number;
  readonly hour: Hour;
  /** How wet it is, and how much of its own comes down in this country, 0 to 1. */
  readonly wet: number;
  readonly falls: number;
  readonly seed: number;
  readonly vehicles: ReadonlyArray<Vehicle>;
  readonly signs: ReadonlyArray<Sign>;
  readonly crossing: Crossing | undefined;
  /** The steam train beside the road: where its front is, if there is one. */
  readonly train: { readonly z: number; readonly side: -1 | 1 } | undefined;
}

interface Spot {
  readonly d: number;
  /** Where the middle of the road is there, in cells, and how many of them a metre is. */
  readonly x: number;
  readonly y: number;
  readonly s: number;
  /** Below this row a nearer hill is in front of it. */
  readonly clip: number;
}
interface Item {
  readonly d: number;
  readonly draw: () => void;
}

const drawn = new Drawn();

const boards = new Map<string, Field>();
/** A road sign, as large as what it says. */
function board(text: string, kind: Sign["kind"] | "neon", tint = 0): Field {
  const key = `${kind} ${tint} ${text}`;
  let made = boards.get(key);
  if (made) return made;
  if (kind === "neon") {
    const [body, light] = [paints("#2a1c44", "#3a1430", "#10304a", "#33260f")[tint & 3]!, paints("#8af0ff", "#ff7ab0", "#a5ff9a", "#ffd34d")[tint & 3]!];
    made = picture(9, text.length * 6 + 5, (field) => {
      field.block(0, 0, 9, field.height, body, light, light);
      letters(field, text, 3, 3, light, 1, true);
    });
  } else {
    const [body, edge] = { mile: paints("#2f7a54", "#ffffff"), sight: paints("#7a4a34", "#fff0d8"), welcome: paints("#2f5fa8", "#ffffff") }[kind] as [Paint, Paint];
    made = picture(text.length * 4 + 7, 13, (field) => {
      field.rect(1, 0, field.width - 2, 13, edge);
      field.rect(0, 1, field.width, 11, edge);
      field.rect(1, 1, field.width - 2, 11, body);
      letters(field, text, 4, 4, edge);
    });
  }
  if (boards.size > 90) boards.clear();
  boards.set(key, made);
  return made;
}

const HOUSES = [
  paints("#c98a6c", "#a86c56", "#7e4e46"), paints("#8fa0b8", "#74869f", "#54647e"), paints("#d8c4a4", "#b8a284", "#8c7862"), paints("#9a7aa8", "#7c6090", "#5a446e"), paints("#7ab0a8", "#5e938c", "#446e6c"), paints("#c4ccd8", "#a0aaba", "#76808f"),
] as unknown as ReadonlyArray<readonly [Paint, Paint, Paint]>;
const SHOPS = ["RAMEN", "BOOKS", "HOTEL", "JAZZ", "GLOVES", "PIZZA", "TEA", "ARCADE", "FLOWERS", "CINEMA", "BAGELS", "RADIO"] as const;
const SAYS: Readonly<Partial<Record<ThingId, string>>> = { dinosaur: "DINOSAUR", donut: "BIG DONUT", colossus: "THE GLOVE", wheel: "FUNFAIR", cone: "ICE CREAM", rocket: "ROCKET", diner: "DINER", lighthouse: "LIGHTHOUSE", windmill: "WINDMILL", pagoda: "PAGODA", torii: "OLD GATE", chalet: "CHALET", wreck: "WRECK", gnome: "GNOME", can: "WATER", igloo: "IGLOO", church: "OLD CHURCH", barn: "FRESH EGGS" };
export const saysOf = (thing: ThingId): string | undefined => SAYS[thing];

/** Under the sea there is one hour, and it is blue. */
const SUNK: Hour = { sky: [paint("#0c3a60"), paint("#1c6c94"), paint("#4fb4c4")], air: paint("#1f7494"), wash: paint("#0c3456"), share: 0.3, night: 0.75 };
const BENEATH: Hour = { ...SUNK, sky: [paint("#061a34"), paint("#0c3458"), paint("#1a5a7c")], air: paint("#0c3a58"), wash: paint("#061c38"), share: 0.45, night: 1 };
/** The light in a tunnel. */
const BULB = { wash: paint("#4a2c1c"), share: 0.3, lamp: paint("#ffc46a") } as const;

const FALLING: Readonly<Record<Exclude<Falls, "none">, { readonly inks: ReadonlyArray<Paint>; readonly many: number; readonly down: number; readonly sway: number; readonly size: number }>> = {
  rain: { inks: paints("#d6e6ff", "#b4cdf0"), many: 200, down: 9, sway: 0, size: 0.012 },
  snow: { inks: paints("#ffffff", "#eaf2ff"), many: 230, down: 1.1, sway: 0.5, size: 0.045 },
  petals: { inks: paints("#ffc4d8", "#ffe2ec", "#ff9abc"), many: 120, down: 0.8, sway: 0.9, size: 0.06 },
  leaves: { inks: paints("#f08a3c", "#d8503a", "#f0c04a"), many: 90, down: 1.3, sway: 1.1, size: 0.09 },
  fluff: { inks: paints("#fff8e0", "#ffffff"), many: 46, down: -0.12, sway: 0.7, size: 0.035 },
};

export class Lookout {
  /** What is looked at along the way: how far off, and where it is on the screen. */
  private readonly d: number[] = [];
  private readonly x: number[] = [];
  private readonly y: number[] = [];
  private readonly clip: number[] = [];
  private many = 0;
  horizon = 0;
  private dir: 1 | -1 = 1;
  private hour!: Hour;
  private readonly far = new Pieces<Field>((key) => farPiece((key % 4096) - 2048, this.road.country(Math.floor(key / 4096)), this.seed), 40);
  private road!: Road;
  private seed = 0;
  private items: Item[] = [];

  /** `mid`: straight ahead, in cells from the left. `level`: where the horizon is on flat ground. */
  constructor(
    private readonly focal: number,
    private readonly mid: number,
    private readonly level: number,
    private readonly reach = REACH,
    /** How much of all there is: less in a mirror. */
    private readonly full = true,
  ) {}

  private aim({ road, z, x }: Drive, dir: 1 | -1, bottom: number): void {
    this.road = road;
    this.dir = dir;
    const here = road.high(z);
    this.horizon = this.level + ((road.high(z + dir * 7) - road.high(z - dir * 7)) / 14) * this.focal * 0.5;
    const { focal, mid } = this;
    let [d, off, lean, top, index] = [Math.max(0.7, ((focal * EYES) / Math.max(20, bottom - this.horizon)) * 0.7), -x, 0, bottom, 0];
    while (d < this.reach) {
      this.d[index] = d;
      this.x[index] = mid + (off * focal) / d;
      const y = (this.y[index] = this.horizon + (focal * (EYES - (road.high(z + dir * d) - here))) / d);
      this.clip[index] = top;
      top = Math.min(top, y);
      const step = Math.max(1.3, d * 0.06);
      lean += road.bend(z + dir * (d + step / 2)) * step;
      off += lean * step;
      d += step;
      index++;
    }
    this.many = index;
  }

  /** What is so far off, on the screen. */
  spot(d: number): Spot {
    let [low, high] = [0, this.many - 1];
    while (high - low > 1) {
      const half = (low + high) >> 1;
      if (this.d[half]! <= d) low = half;
      else high = half;
    }
    const s = this.focal / d;
    const [a, b] = [1 / this.d[low]!, 1 / this.d[high]!];
    const share = high === low ? 0 : (a - 1 / d) / (a - b);
    return { d, s, x: lerp(this.x[low]!, this.x[high]!, share), y: lerp(this.y[low]!, this.y[high]!, share), clip: share > 0.5 ? this.clip[high]! : this.clip[low]! };
  }

  /** What the air and the light make of a colour so far off. */
  private light(d: number, lat: number, drive: Drive, inside = false): { wash: Paint; share: number } {
    const { hour } = this;
    if (inside) return { wash: BULB.wash, share: BULB.share };
    // The headlights reach so far, and so wide.
    const beam = this.dir > 0 ? hour.night * clamp(1.15 - d / 62) * clamp(1.6 - Math.abs(lat - LANE) / (2.5 + d * 0.16)) : 0;
    const near = hour.share * (1 - beam * 0.85);
    const thick = this.fog(d, drive);
    const share = 1 - (1 - near) * (1 - thick);
    return { wash: share > 0 ? mix(hour.wash, hour.air, thick / share) : hour.wash, share };
  }
  private fog(d: number, { wet }: Drive): number {
    const far = lerp(REACH * 1.15, 190, Math.max(wet * 0.8, this.under ? 1 : 0));
    return Math.min(0.94, (d / far) ** 1.25);
  }
  private under = false;

  /** Paints all of it, down to a row. */
  paint(field: Field, drive: Drive, dir: 1 | -1 = 1, bottom = field.height): void {
    const { road, z } = drive;
    this.seed = drive.seed;
    if (this.full) drawn.tick();
    this.aim(drive, dir, bottom);
    // In the tunnel down to the sea one already sees what is at its end.
    const number = road.number(z);
    const into = z - number * LONG;
    const ahead = dir > 0 ? (into > LONG - 75 ? number + 1 : number) : into < 75 ? number - 1 : number;
    this.under = road.country(ahead).under === true;
    this.hour = this.under ? betweenHours(SUNK, BENEATH, drive.hour.night) : drive.hour;
    this.items = [];
    this.sky(field, drive, ahead);
    this.water(field, drive, bottom);
    this.ground(field, drive, bottom);
    this.gather(field, drive);
    this.items.sort((a, b) => b.d - a.d);
    for (const { draw } of this.items) draw();
    if (this.full) this.fall(field, drive, bottom);
  }

  private sky(field: Field, drive: Drive, number: number): void {
    const { hour, horizon, under } = this;
    const { t, heading, seed, day, wet } = drive;
    const foot = Math.ceil(horizon) + 1;
    const grey = under ? 0 : wet * 0.55;
    const dull = mix(hour.air, hour.wash, 0.25);
    field.sky(stopsOf(hour).map((stop) => ({ at: stop.at, paint: mix(stop.paint, dull, grey) })), 0, foot);
    const pan = -heading * this.focal * this.dir;
    if (under) this.sea(field, drive, foot);
    else {
      if (this.full) stars(field, t, hour.night * (1 - wet), { bottom: Math.max(1, foot), seed, drift: (pan / field.width) * 0.6 });
      if (wet < 0.7 && this.full) sunAndMoon(field, day, horizon, pan * 0.5);
      const big = field.width / 480;
      for (let index = 0; index < (this.full ? 7 : 2); index++) {
        const deep = 0.45 + hash(index, seed + 21) * 0.55;
        const wide = field.width + 190 * big;
        const x = wrap(hash(index, seed + 22) * wide * 1.6 + pan * 0.8 + t * 1.1 * deep, wide * 1.6) - 95 * big;
        const y = horizon * (0.1 + hash(index, seed + 23) * 0.6);
        const tone = (colour: string) => mix(mix(mix(paint(colour), hour.sky[2], 0.18), hour.wash, hour.share * 0.85), hour.air, 0.12 + (1 - deep) * 0.4 + wet * 0.3);
        cloud(field, x, y, (17 + 27 * deep) * big, index * 7 + seed, tone("#ffffff"), tone("#eef2fa"), tone("#c9d4e8"));
      }
      if (this.full) this.over(field, drive, pan);
    }
    // What stands on the horizon: it sinks where another country begins.
    const at = drive.z + this.dir * 160;
    const place = placeOf(this.road, at, number);
    const country = this.road.country(place);
    if (country.far !== "none" && !under) {
      const down = (1 - this.road.ramp(at, 130)) * (FAR.tall + 8);
      const thick = 0.42 + wet * 0.3;
      const share = 1 - (1 - hour.share * 0.85) * (1 - thick);
      const wash = mix(hour.wash, hour.air, thick / share);
      const from = -Math.round(pan) - this.mid;
      const tall = this.full ? 1 : 0.32;
      for (let index = Math.floor(from / (FAR.wide * tall)); index * FAR.wide * tall < from + field.width; index++) {
        const piece = this.far.at(place * 4096 + wrap(index + 2048, 4096));
        if (this.full) field.stamp(piece, index * FAR.wide - from, foot - FAR.tall + down, { wash, share });
        else stretch(field, piece, (index + 0.5) * FAR.wide * tall - from, foot + down * tall, FAR.wide * tall + 1, FAR.tall * tall, { wash, share });
      }
    }
    // Where the road goes down behind a hill there is still land behind that.
    const colour = mix(mix(country.ground[0], country.ridge[1], 0.4), hour.air, 0.62);
    const land = mix(colour, hour.wash, hour.share * 0.8);
    for (let y = Math.max(0, foot - (under ? 0 : 1)); y < field.height; y++) field.run(0, field.width, y, land);
  }

  /** Who is in the sky. One after the other, and not always somebody. */
  private over(field: Field, { t, seed, wet }: Drive, pan: number): void {
    const turn = Math.floor(t / 34);
    const into = t - turn * 34;
    const who = hash(turn, seed + 40);
    if (wet > 0.4 || who > 0.74) return;
    const y = this.horizon * (0.2 + hash(turn, seed + 41) * 0.35);
    const across = field.width + 160;
    const x = (into / 34) * across - 80;
    if (who < 0.2) for (let index = 0; index < 3; index++) balloon(field, wrap(hash(turn, index) * across * 1.4 + pan * 0.7 + into * 2, across * 1.4) - 80, y + 14 + index * 9 - into * 0.4, turn + index, this.hour, 0.5 + index * 0.2);
    else if (who < 0.42) flock(field, x * 1.1, y, t, this.hour);
    else if (who < 0.56) for (let index = 0; index < 2; index++) kite(field, wrap(field.width * (0.3 + index * 0.4) + pan * 0.7, across) - 40, y + 12 + index * 12 + Math.sin(t + index) * 4, t, turn + index);
    else if (who < 0.66 && this.hour.night < 0.4) banner(field, x * 1.6 - 60, y, t, turn);
  }

  /** What is over the glass road at the bottom of the sea. */
  private sea(field: Field, { t, heading, seed }: Drive, foot: number): void {
    const { hour } = this;
    const pan = -heading * this.focal * this.dir;
    if (this.full) for (let ray = 0; ray < 7; ray++) {
      const x = wrap(hash(ray, 5) * field.width * 1.5 + pan * 0.4, field.width * 1.5) - field.width * 0.25;
      const wide = 7 + hash(ray, 6) * 22;
      const much = (0.1 + 0.08 * Math.sin(t * 0.5 + ray * 2)) * (1.2 - hour.night * 0.7);
      for (let y = 0; y < foot; y++) for (let step = 0; step < wide; step++) if (dither(step + ray, y) > y / foot) field.tint(x - y * 0.45 + step, y, hour.sky[2], much);
    }
    const colours = paints("#ffb84d", "#ff8a8a", "#ffe27a", "#8af0ff", "#d8a5ff");
    for (let shoal = 0; shoal < (this.full ? 5 : 1); shoal++) {
      const deep = 0.35 + hash(shoal, seed + 3) * 0.65;
      const way = shoal % 2 ? 1 : -1;
      const wide = field.width + 180;
      const x = wrap(hash(shoal, seed + 4) * wide + pan * 0.6 + way * t * (7 + deep * 13), wide) - 90;
      const y = foot * (0.16 + hash(shoal, seed + 5) * 0.62);
      const colour = mix(colours[shoal]!, hour.air, 0.55 - deep * 0.4);
      for (let fish = 0; fish < 13; fish++) {
        const [fx, fy] = [x + (hash(fish, shoal) - 0.5) * 78 * deep, y + (hash(fish, shoal + 9) - 0.5) * 32 * deep + Math.sin(t * 1.7 + fish) * 2];
        const long = 1.6 + deep * 2.6;
        field.oval(fx, fy, long, long * 0.45, colour);
        field.shape([[fx - way * long * 0.8, fy], [fx - way * long * 1.7, fy - long * 0.6], [fx - way * long * 1.7, fy + long * 0.6]], colour);
      }
    }
    if (this.full && wrap(t, 76) < 40) skyWhale(field, wrap(t, 76) * 0.032 * (field.width + 200) - 100, foot * 0.34, t, { ...hour, share: 0.35 });
  }

  /** The water beside the road, or under it. */
  private water(field: Field, drive: Drive, bottom: number): void {
    const { road, z, t, heading, day } = drive;
    const from = road.at(z);
    const there = road.at(z + this.dir * 220);
    const country = from.sea ? from : there.sea ? there : undefined;
    if (!country?.sea || this.under) return;
    const { hour } = this;
    const top = Math.round(this.horizon) + 1;
    const tint = (colour: string) => mix(mix(paint(colour), hour.sky[1], 0.3), hour.wash, hour.share * 0.8);
    const [deep, body, bright, glint] = [tint("#1f6f9c"), tint("#3b9cc0"), tint("#7cc9da"), mix(hour.sky[2], paint("#ffffff"), 0.4)];
    field.sky([{ at: 0, paint: mix(bright, hour.air, 0.55) }, { at: 0.2, paint: body }, { at: 1, paint: deep }], top, Math.max(top + 30, bottom), 12);
    const down = (country.id === "bridge" ? DEEP.bridge : DEEP.coast) + EYES;
    const pan = -heading * this.focal * this.dir;
    const sun = wrap(field.width * (0.08 + (((day % 1) + 0.03) / 0.66) * 0.84) + pan * 0.5 + field.width * 0.2, field.width * 1.4) - field.width * 0.2;
    for (let y = top; y < bottom; y += y < top + 14 ? 1 : 2) {
      const d = (this.focal * down) / (y - this.horizon);
      const long = clamp(this.focal * 2.4 / d, 1, 40);
      const lane = Math.floor((drive.z * this.dir + d) / (1.5 + d * 0.06));
      for (let index = 0; index < 9; index++) {
        const x = wrap(hash(index, lane) * field.width * 1.3 + pan, field.width * 1.3) - field.width * 0.1;
        if (Math.sin(t * 1.5 + index * 2.3 + lane) > 0.1) field.run(x, x + long, y, index % 3 ? bright : glint);
      }
      const wide = 5 + (y - top) * 0.5;
      for (let index = 0; index < 5; index++) if (hash(index + Math.floor(t * 5), y) > 0.45) {
        const x = sun + (hash(index, y + Math.floor(t * 5)) - 0.5) * wide * 2;
        field.run(x, x + 1 + long * 0.4, y, mix(glint, paint("#fff3cf"), 0.5));
      }
    }
    // Those afloat, the furthest first.
    if (!this.full) return;
    for (const row of country.rows) {
      if (!row.afloat) continue;
      const first = Math.floor((z + REACH * 1.4) / row.every);
      for (let index = first; index * row.every > z + 30; index--) for (const side of country.sea.side ? [country.sea.side] : ([-1, 1] as const)) {
        const place = index * row.every;
        if (hash(index, side + 90) > row.odds || road.at(place) !== country || road.ramp(place) < 0.9) continue;
        const d = place - z;
        const s = this.focal / d;
        const lat = side * lerp(row.from, row.to, hash(index, side + 91));
        const thing = THINGS[row.things[0]!];
        const { wash, share } = this.light(d, 99, drive);
        // The road's own bend carries what is beside it along.
        const at = this.spot(Math.min(d, REACH - 20));
        drawn.plant(field, thing, at.x + lat * s, this.horizon + down * s + Math.sin(t * 1.1 + index) * s * 0.15, thing.tall * (row.size ?? 1) * s, index, { wash, share: share * 0.8, clip: field.height, night: hour.night });
      }
    }
  }

  /** How far from the middle the land ends at the water. It is wider at the borders, where there is none. */
  private shore(z: number, country: Country): number {
    if (!country.sea) return 999;
    const less = 1 - this.road.ramp(z, 70);
    return country.sea.at + less * less * 220;
  }

  private ground(field: Field, drive: Drive, bottom: number): void {
    const { road, z } = drive;
    const { width, cells } = field;
    const { hour, dir, focal } = this;
    const wetness = drive.wet;
    let top = Math.min(bottom, field.height);
    const dark = new Array<Paint>(16);
    const lit = new Array<Paint>(16);
    for (let index = 0; index + 1 < this.many && top > 0; index++) {
      const [ya, yb] = [this.y[index]!, this.y[index + 1]!];
      const from = Math.min(top - 1, Math.ceil(ya) - 1);
      const to = Math.max(0, Math.ceil(yb));
      if (to > from) continue;
      const [ia, ib] = [1 / this.d[index]!, 1 / this.d[index + 1]!];
      for (let y = from; y >= to; y--) {
        const share = clamp((ya - y - 0.5) / (ya - yb));
        const d = 1 / lerp(ia, ib, share);
        const middle = lerp(this.x[index]!, this.x[index + 1]!, share);
        const at = z + dir * d;
        const country = road.at(at);
        const inside = this.bored(at);
        // Its colours, a little of the next country's near the border.
        const over = road.ramp(at, 46);
        const other = over < 1 ? road.country(road.number(at) + (at - road.number(at) * LONG < LONG / 2 ? -1 : 1)) : country;
        const beam = inside ? 0 : hour.night * clamp(1.15 - d / 62) * (dir > 0 ? 1 : 0);
        const thick = inside ? 0 : this.fog(d, drive);
        const [wash, night] = inside ? [BULB.wash, BULB.share + 0.1] : [hour.wash, hour.share];
        const wet = inside ? 0 : wetness * 0.34;
        const band = Math.floor(at / BEAT) & 1;
        const sown = country.sown;
        const tones = 6 + (sown?.colours.length ?? 0);
        for (let ink = 0; ink < tones; ink++) {
          let colour = ink === 0 ? country.road[0] : ink === 1 ? country.road[1] : ink === 2 ? country.line : ink === 3 ? country.verge : ink === 4 ? country.ground[band as 0 | 1] : ink === 5 ? country.ground[2] : sown!.colours[ink - 6]!;
          if (over < 1) colour = mix(ink === 0 ? other.road[0] : ink === 1 ? other.road[1] : ink === 2 ? other.line : ink === 3 ? other.verge : ink === 5 ? other.ground[2] : other.ground[band as 0 | 1], colour, 0.5 + over / 2);
          if (wet && ink < 4) colour = mix(colour, hour.sky[2], ink === 2 ? wet * 0.4 : wet);
          dark[ink] = mix(mix(colour, wash, night), hour.air, thick);
          if (beam > 0) lit[ink] = mix(mix(ink < 2 ? mix(colour, paint("#ffe9b0"), 0.12 * beam) : colour, wash, night * (1 - beam * 0.85)), hour.air, thick);
        }
        const step = d / focal;
        const line = Math.max(0.1, step * 0.6);
        const dash = wrap(at, BEAT) < BEAT * 0.42;
        const near = d < 46;
        const shore = this.shore(at, country);
        const sea = country.sea?.side;
        const row = y * width;
        const [zc, zf] = [Math.floor(at * 1.3), Math.floor(at * 4)];
        const cone = 2.6 + d * 0.17;
        let lat = (0.5 - middle) * step;
        for (let x = 0; x < width; x++, lat += step) {
          const a = lat < 0 ? -lat : lat;
          let ink: number;
          if (a < HALF) {
            if (a > HALF - 0.36 && a < HALF - 0.36 + line * 1.6) ink = 2;
            else if (a < line && dash) ink = 2;
            else ink = near && hash((lat * 7) | 0, zf) > 0.9 ? band ^ 1 : a > 0.9 && a < 1.25 ? 1 : band;
          } else if (a < HALF + 0.9) ink = 3;
          else {
            if (sea !== undefined && a > shore && (sea === 0 || sea * lat > 0)) continue;
            if (sown && a > HALF + 2) ink = 6 + (Math.floor(a / sown.wide) % sown.colours.length);
            else ink = 4;
            if (d < 130 && hash((lat * 1.7) | 0, zc) > 0.86) ink = 5;
            if (a > shore - 0.5 && sea !== undefined && (sea === 0 || sea * lat > 0)) ink = 3;
          }
          cells[row + x] = beam > 0 && Math.abs(lat - LANE) < cone + dither(x, y) * 1.6 ? lit[ink]! : dark[ink]!;
        }
      }
      top = Math.min(top, to);
    }
  }

  private tunnels: ReadonlyArray<readonly [number, number]> = [];
  private bored(at: number): boolean {
    for (const [from, to] of this.tunnels) if (at > from && at < to) return true;
    return false;
  }

  /** Everything that stands anywhere, to be painted from the furthest on. */
  private gather(field: Field, drive: Drive): void {
    const { road, z } = drive;
    const { dir, items, hour, reach } = this;
    const [from, to] = dir > 0 ? [z, z + reach] : [z - reach, z];
    this.tunnels = [...road.tunnels(from, to)];
    const near = this.d[0]! * 1.05;
    const off = (at: number) => (at - z) * dir;
    const plant = (thing: Thing, at: number, lat: number, seed: number, size = 1, night = hour.night, flip = lat < 0) => {
      const d = off(at);
      if (d < near || d > reach * 0.96) return;
      items.push({ d, draw: () => {
        const { x, y, s, clip } = this.spot(d);
        const { wash, share } = this.light(d, lat, drive, this.bored(at));
        // It stands on something.
        const [half, deep] = [Math.min(thing.wide * thing.tall, 7) * size * s * 0.42, 0.22 * s];
        if (this.full && half > 4) for (let row = -Math.ceil(deep); row <= deep; row++) {
          const wide = half * Math.sqrt(Math.max(0, 1 - (row / (deep + 0.5)) ** 2));
          const line = Math.round(y + row);
          if (line < clip && line < field.height) for (let column = Math.max(0, Math.round(x + lat * s - wide)); column < Math.min(field.width, x + lat * s + wide); column++) if ((column + line) & 1) field.tint(column, line, INKY, 0.3);
        }
        drawn.plant(field, thing, x + lat * s, y + 1, thing.tall * size * s, seed, { wash, share, clip, night, flip });
      } });
    };
    // What stands in a line along the road.
    for (let number = road.number(from); number <= road.number(to); number++) {
      const country = road.country(number);
      const [start, end] = [Math.max(from, number * LONG), Math.min(to, (number + 1) * LONG)];
      for (const [salt, row] of country.rows.entries()) {
        if (row.afloat) continue;
        const tallest = Math.max(...row.things.map((id) => THINGS[id].tall)) * (row.size ?? 1);
        const seen = Math.min(reach, this.full ? 70 + tallest * 52 : 60 + tallest * 9);
        const [a, b] = dir > 0 ? [start, Math.min(end, z + seen)] : [Math.max(start, z - seen), end];
        for (let index = Math.ceil(a / row.every); index * row.every < b; index++) for (const side of row.side ? [row.side] : ([-1, 1] as const)) {
          const seed = index * 2 + side + salt * 977;
          if (hash(seed, 61) > row.odds) continue;
          const at = index * row.every + (row.from === row.to ? 0 : (hash(seed, 62) - 0.5) * row.every * 0.7);
          if (this.bored(at) || this.bored(at + 6) || this.bored(at - 6)) continue;
          const lat = side * lerp(row.from, row.to, hash(seed, 63));
          if (country.sea && (country.sea.side === 0 || country.sea.side === side) && Math.abs(lat) > this.shore(at, country) - 0.4) continue;
          const id = row.things[Math.floor(hash(seed, 64) * row.things.length)]!;
          plant(THINGS[id], at, lat, Math.floor(hash(seed, 65) * 8), (row.size ?? 1) * (0.82 + hash(seed, 66) * 0.36));
        }
      }
      for (const [index, id] of country.sights.entries()) {
        const at = number * LONG + LONG * (0.22 + (index + 0.5) * (0.7 / country.sights.length));
        if (at < start || at > end || this.bored(at)) continue;
        const thing = THINGS[id];
        const side = country.sea?.side ? -country.sea.side : country.wall?.side ? -country.wall.side : hash(number, index + 70) > 0.5 ? 1 : -1;
        // The old gate is over the road.
        if (id === "torii") plant(thing, at, 0, 0, 1.5);
        else plant(thing, at, side * (9 + (thing.tall * thing.wide) / 2), index + number, 1);
      }
      this.sides(field, drive, number, country, start, end);
    }
    this.bores(field, drive);
    // Whoever else is on the road.
    for (const car of drive.vehicles) {
      const front = car.comes === dir > 0;
      const thing = (front ? VEHICLES.comes : VEHICLES.goes)[car.kind]!;
      plant(thing, car.z, car.comes ? -LANE : LANE, car.seed, 1, Math.max(hour.night, this.bored(car.z) ? 0.8 : 0), false);
    }
    if (drive.crossing) this.cross(field, drive, drive.crossing, plant);
    if (dir > 0) for (const sign of drive.signs) this.sign(field, drive, sign);
    if (drive.train) this.railway(field, drive, drive.train);
  }

  private sign(field: Field, drive: Drive, { z, text, kind }: Sign): void {
    const d = z - drive.z;
    if (d < this.d[0]! || d > 260 || this.bored(z)) return;
    this.items.push({ d, draw: () => {
      const { x, y, s, clip } = this.spot(d);
      const { wash, share } = this.light(d, LANE + 2, drive);
      const picture = board(text, kind);
      const post = mix(paint("#8a93a4"), wash, share);
      // The headlights shine back from it.
      const light = { wash, share: share * (kind === "welcome" ? 0.8 : 0.6), clip };
      if (kind === "welcome") {
        for (const lat of [-6, 6]) field.rect(x + lat * s - s * 0.12, y - 7.2 * s, Math.max(1, s * 0.24), Math.min(clip, y) - y + 7.2 * s, post);
        field.rect(x - 6 * s, y - 7 * s, 12 * s, Math.max(1, s * 0.2), post);
        const wide = Math.min(11, picture.width * 0.17);
        stretch(field, picture, x, y - 5.1 * s, wide * s, (wide / picture.width) * 13 * s, light);
      } else {
        const [high, wide] = kind === "mile" ? [1.5, picture.width * 0.1] : [2, picture.width * 0.1];
        const at = x + (HALF + 1.5 + wide / 2) * s;
        for (const lat of [-0.3, 0.3]) field.rect(at + wide * lat * s, y - (high + 0.4) * s, Math.max(1, s * 0.09), Math.min(clip, y) - y + (high + 0.4) * s, post);
        stretch(field, picture, at, y - high * s, wide * s, 1.3 * s, light);
      }
    } });
  }

  private cross(field: Field, drive: Drive, { z, kind, far }: Crossing, plant: (thing: Thing, at: number, lat: number, seed: number, size?: number, night?: number, flip?: boolean) => void): void {
    if (kind === "sheep") return void [0, 1.9, 3.6, 5.8].forEach((behind, index) => plant(THINGS.sheep, z + index * 0.7, 6.5 - far + behind, index, 0.95, 0, true));
    const d = (z - drive.z) * this.dir;
    if (d < this.d[0]! || d > 200) return;
    this.items.push({ d, draw: () => {
      const { x, y, s } = this.spot(d);
      const { wash, share } = this.light(d, LANE, drive);
      const ink = (colour: string) => mix(paint(colour), wash, share);
      const hop = (index: number) => Math.abs(Math.sin(drive.t * 9 + index)) * 0.05 * s;
      if (kind === "weed") {
        const at = x + (9 - far * 2.4) * s;
        const [r, turn] = [0.55 * s, -far * 4];
        const up = Math.abs(Math.sin(far * 1.3)) * 0.8 * s;
        field.oval(at, y - r - up, r, r, ink("#b08a50"));
        for (let twig = 0; twig < 11; twig++) {
          const [a, b] = [turn + twig * 0.57, turn + twig * 0.57 + 1.9];
          field.line(at + Math.cos(a) * r, y - r - up + Math.sin(a) * r, at + Math.cos(b) * r * 0.8, y - r - up + Math.sin(b) * r * 0.8, ink(twig % 2 ? "#7c5c38" : "#dcb878"));
        }
        return;
      }
      if (kind === "hedgehog") {
        const [at, r] = [x + (6 - far) * s, 0.3 * s];
        field.oval(at, y - r * 0.8 - hop(0), r * 1.4, r, ink("#6a4c3c"));
        for (let spine = 0; spine < 9; spine++) field.line(at - r * 0.7 + spine * r * 0.24, y - r * 1.2 - hop(0), at - r * 0.5 + spine * r * 0.26, y - r * 2.1 - hop(0) + Math.abs(spine - 4) * r * 0.2, ink(spine % 2 ? "#4a3430" : "#a8876a"));
        field.oval(at - r * 1.4, y - r * 0.6 - hop(0), r * 0.6, r * 0.45, ink("#e8c4a0"));
        field.rect(at - r * 2.05, y - r * 0.7 - hop(0), Math.max(1, r * 0.25), Math.max(1, r * 0.25), ink("#191226"));
        return;
      }
      // A duck, and all of hers in a row.
      for (let index = 7; index >= 0; index--) {
        const size = index ? 0.16 : 0.3;
        const [at, r, foot] = [x + (6 - far + (index ? 0.35 + index * 0.42 : 0)) * s, size * s, y - hop(index)];
        const body = ink(index ? "#ffd34d" : "#fffaf0");
        field.oval(at, foot - r, r * 1.3, r * 0.85, body);
        field.oval(at - r * 1.1, foot - r * 2.1, r * 0.62, r * 0.6, body);
        field.shape([[at - r * 1.6, foot - r * 2.2], [at - r * 2.5, foot - r * 1.95], [at - r * 1.6, foot - r * 1.7]], ink("#ff9a3c"));
        field.rect(at - r * 1.3, foot - r * 2.35, Math.max(1, r * 0.24), Math.max(1, r * 0.24), ink("#191226"));
        field.line(at - r * 0.2, foot - r * 0.2, at - r * 0.2, foot, ink("#ff9a3c"));
        field.line(at + r * 0.4, foot - r * 0.2, at + r * 0.4, foot, ink("#ff9a3c"));
      }
    } });
  }

  /**
   * A length of wall beside the road. `inkOf` says, for so many metres along
   * the road, what is at so many up the wall; 0 is a hole in it.
   */
  private wall(field: Field, drive: Drive, za: number, zb: number, lat: number, tall: number, inkOf: (z: number) => (up: number, y: number) => Paint): void {
    const { z } = drive;
    const [da, db] = this.dir > 0 ? [za - z, zb - z] : [z - zb, z - za];
    const near = Math.max(this.d[0]!, da);
    if (db <= near || db > this.reach) return;
    this.items.push({ d: (near + db) / 2 + Math.abs(lat) * 0.02, draw: () => {
      const [a, b] = [this.spot(near), this.spot(db)];
      const [xa, xb] = [a.x + lat * a.s, b.x + lat * b.s];
      const [x0, x1] = [Math.max(0, Math.ceil(Math.min(xa, xb))), Math.min(field.width, Math.ceil(Math.max(xa, xb)))];
      if (x1 <= x0) return;
      const clip = Math.min(field.height, Math.ceil(Math.max(a.clip, b.clip)));
      for (let x = x0; x < x1; x++) {
        const share = clamp((x + 0.5 - xa) / (xb - xa));
        const s = lerp(a.s, b.s, share);
        const foot = lerp(a.y, b.y, share);
        const d = this.focal / s;
        const at = z + this.dir * d;
        const { wash, share: much } = this.light(d, lat, drive);
        const inks = inkOf(at);
        const top = Math.max(0, Math.floor(foot - tall * s));
        let [was, is] = [0, 0];
        for (let y = Math.min(clip, Math.ceil(foot) + 1) - 1; y >= top; y--) {
          const colour = inks((foot - y) / s, y);
          if (!colour) continue;
          if (colour !== was) {
            was = colour;
            is = much > 0 ? mix(colour, wash, much) : colour;
          }
          field.cells[y * field.width + x] = is;
        }
      }
    } });
  }

  /** Walls of rock, rails, houses, and what holds a bridge up. */
  private sides(field: Field, drive: Drive, number: number, country: Country, start: number, end: number): void {
    const { road } = this;
    const each = (long: number, to: number, piece: (index: number, a: number, b: number) => void) => {
      for (let index = Math.floor(start / long); index * long < end; index++) {
        const [a, b] = [index * long, (index + 1) * long];
        if ((a - drive.z) * this.dir < to && a >= number * LONG - 0.01 && b <= (number + 1) * LONG + 0.01) piece(index, a, b);
      }
    };
    const { wall } = country;
    if (wall) each(BEAT / 2, 330, (_, a, b) => {
      const more = road.ramp((a + b) / 2, 110);
      if (more < 0.05 || this.bored(a) || this.bored(b)) return;
      for (const side of wall.side ? [wall.side] : ([-1, 1] as const)) {
        const seed = side * 31 + this.seed;
        const tall = wall.tall * more;
        const crest = (at: number) => tall * (1 - wall.rugged * 0.5 + (noise(at / 11, seed) * 0.62 + noise(at / 3.1, seed + 2) * 0.38) * wall.rugged * 0.5);
        const far = wall.layers.length;
        const at = wall.at + (1 - more) * 14;
        this.wall(field, drive, a, b, side * at, tall, (z) => {
          const [top, off] = [crest(z), noise(z / 9, seed + 4) * 1.2];
          let [was, body, line] = [-1, 0, 0];
          return (up) => {
            if (up > top) return 0;
            const seam = up / wall.layer + off;
            const layer = Math.floor(seam);
            if (layer !== was) {
              was = layer;
              const cracked = hash(Math.floor(z * 1.6 + layer * 3.7), layer + 40) > 0.9;
              body = wall.layers[(cracked ? layer + 1 : layer) % far]!;
              line = cracked ? body : mix(body, INKY, 0.22);
            }
            return seam - layer < 0.16 ? line : body;
          };
        });
      }
    });
    if (country.rail !== undefined) {
      const { rail } = country;
      each(BEAT / 2, 170, (_, a, b) => {
        if (this.bored(a) || this.bored(b) || road.ramp(a, 40) < 0.5) return;
        for (const side of rail ? [rail] : ([-1, 1] as const)) this.wall(field, drive, a, b, side * (HALF + 0.75), 0.85, (z) => (up) => (up > 0.42 ? (up > 0.74 ? RAIL[0] : up > 0.56 ? RAIL[1] : RAIL[2]) : wrap(z, BEAT / 4) < 0.16 ? RAIL[2] : 0));
      });
    }
    if (country.id === "redwoods") {
      const at = Math.round((number + 0.56) * LONG);
      if (at > start - 7 && at < end) this.trunk(field, drive, at);
    }
    if (country.town) this.houses(field, drive, each);
    if (country.id === "bridge") this.bridge(field, drive, each);
    if (country.under) each(BEAT / 2, 150, (_, a) => {
      if (!this.bored(a) && this.full) this.rib(field, drive, a);
    });
  }

  private houses(field: Field, drive: Drive, each: (long: number, to: number, piece: (index: number, a: number, b: number) => void) => void): void {
    const { hour, road, seed } = this;
    const lamps = Math.max(hour.night, drive.wet * 0.5);
    each(BEAT, 360, (index, a, b) => {
      const more = road.ramp(a, 150);
      for (const side of [-1, 1] as const) {
        const dice = (which: number, house = index) => hash(house * 2 + side, which + seed);
        const built = (house: number) => {
          const much = road.ramp(house * BEAT, 150);
          return dice(1, house) > 0.35 + much * 0.6 ? 0 : Math.max(7, (9 + dice(3, house) ** 2 * 46) * much);
        };
        const tall = built(index);
        if (!tall) continue;
        const [light, body, shade] = HOUSES[Math.floor(dice(2) * HOUSES.length)]!;
        const lat = side * 8.6;
        const [wide, high] = [1.9 + dice(4) * 1.6, 2.7 + dice(5) * 0.8];
        const shop = paints("#e8604a", "#4a90c4", "#5ab08c", "#f0c040", "#a07ac8")[Math.floor(dice(6) * 5)]!;
        const lit = mix(paint("#5a7090"), paint("#ffd98a"), clamp(lamps * 1.3));
        const window = mix(GLASS, SHOPLIT, 0.12 + lamps * 0.88);
        // The side that is turned to whoever comes.
        const [d, end] = [(this.dir > 0 ? a - drive.z : drive.z - b), this.dir > 0 ? a : b];
        if (d > this.d[0]! && d < this.reach * 0.9 && built(index - this.dir) < tall) this.items.push({ d: d + 0.8, draw: () => {
          const { x, y, s, clip } = this.spot(d);
          const { wash, share } = this.light(d, lat, drive);
          const [near, far] = [x + lat * s, x + (lat + side * 13) * s];
          const [left, right] = [Math.max(0, Math.round(Math.min(near, far))), Math.min(field.width, Math.round(Math.max(near, far)))];
          const top = Math.max(0, Math.round(y - tall * s));
          const [plain, glass, warm] = [mix(shade, wash, share), mix(paint("#3c4c6c"), wash, share), mix(lit, wash, share * 0.5)];
          for (let row = top; row < Math.min(clip, y + 1); row++) {
            const up = (y - row) / s;
            const floor = Math.floor(up / 3.2);
            for (let column = left; column < right; column++) {
              const across = Math.abs(column - near) / s;
              const pane = up > 3.6 && up < tall - 1 && up - floor * 3.2 > 1 && up - floor * 3.2 < 2.4 && across % 3 > 1 && across % 3 < 2.2;
              field.cells[row * field.width + column] = pane ? (hash(Math.floor(across / 3) + index * 3, floor) > 0.6 ? warm : glass) : plain;
            }
          }
          field.run(left, right - 1, top, mix(light, wash, share));
        } });
        this.wall(field, drive, a, b, lat, tall, (z) => {
          const along = wrap(z - a, wide);
          const [column, glazed, edge] = [Math.floor((z - a) / wide), along > wide * 0.28 && along < wide * 0.78, wrap(z - a, BEAT) < 0.3];
          const front = wrap(z - a, BEAT / 3);
          const pane = Math.floor((z - a) / (BEAT / 3));
          const [post, stripe] = [front < 0.35 || front > 3.9, Math.floor(z * 1.4) % 2 ? shop : AWNING];
          // What there is to be had: things on two shelves, and a door in the middle.
          const kind = hash(index * 13 + pane * 5 + side, Math.floor(front * 1.7));
          const [good, stands] = [GOODS[Math.floor(kind * 97) % GOODS.length]!, wrap(front * 1.7, 1) > 0.24 ? 0.25 + kind * 0.62 : 0];
          let [was, seen] = [-1, 0];
          return (up) => {
            if (up >= 3.4) {
              if (up > tall - 0.6) return light;
              const level = (up - 3.6) / high;
              const floor = Math.floor(level);
              const over = level - floor;
              if (glazed && over > 0.26 && over < 0.76) {
                if (floor !== was) {
                  was = floor;
                  seen = hash(index * 41 + column * 7 + side, floor + 3) > 0.45 ? lit : DARK;
                }
                return seen;
              }
              return over < 0.07 ? light : edge ? shade : body;
            }
            if (up > 2.9) return stripe;
            if (post || up < 0.4) return shade;
            if (pane === 1) return front < 1.2 || front > 3 ? shade : up > 2.3 ? window : front > 2.6 && up > 1.1 && up < 1.4 ? AWNING : shop;
            if (up < 0.55 || (up > 1.5 && up < 1.6)) return shade;
            return (up > 1.6 ? up - 1.6 : up - 0.55) < stands ? good : window;
          };
        });
        // What hangs out over the pavement.
        if (dice(8) > 0.42 && more > 0.8) {
          const text = SHOPS[Math.floor(dice(9) * SHOPS.length)]!;
          const [at, tint] = [end + this.dir * 1.5, Math.floor(dice(10) * 4)];
          const off = (at - drive.z) * this.dir;
          if (off > this.d[0]! && off < 200) this.items.push({ d: off, draw: () => {
            const { x, y, s, clip } = this.spot(off);
            const picture = board(text, "neon", tint);
            const { wash, share } = this.light(off, lat, drive);
            const long = picture.height * 0.19;
            const blink = Math.sin(drive.t * 2 + index * 5) > -0.9 ? 1 : 0.4;
            stretch(field, picture, x + side * 7.5 * s, y - 4.2 * s, 9 * 0.19 * s, long * s, { wash, share: share * (1 - lamps * 0.9 * blink), clip });
            if (lamps > 0.2) field.glow(x + side * 7.5 * s, y - (4.2 + long / 2) * s, (long * 0.9 + 1) * s, paints("#8af0ff", "#ff7ab0", "#a5ff9a", "#ffd34d")[tint]!, 0.4 * lamps * blink);
          } });
        }
      }
    });
  }

  /** Cables from tower to tower, a tower every sixteen beats, and the road hung from them. */
  private bridge(field: Field, drive: Drive, each: (long: number, to: number, piece: (index: number, a: number, b: number) => void) => void): void {
    const { road, hour } = this;
    const span = BEAT * 16;
    const cable = (z: number) => 3 + ((wrap(z, span) / span) * 2 - 1) ** 2 * 33;
    each(BEAT / 2, 300, (_, a, b) => {
      if (road.ramp(a, 60) < 0.6) return;
      for (const side of [-1, 1] as const) this.wall(field, drive, a, b, side * (HALF + 1.1), Math.max(cable(a), cable(b)) + 0.6, (z) => {
        const [high, hung] = [cable(z), wrap(z, BEAT / 2) < 0.16];
        return (up, y) => (up > high - 0.5 && up < high + 0.3 ? (up > high ? CABLE[0] : CABLE[1]) : hung && up < high && (y & 3) !== 3 ? CABLE[1] : 0);
      });
    });
    each(span, 420, (index, a) => {
      const d = (a - drive.z) * this.dir;
      if (d < this.d[0]! || road.ramp(a, 60) < 0.6) return;
      this.items.push({ d, draw: () => {
        const { x, y, s, clip } = this.spot(d);
        const { wash, share } = this.light(d, 9, drive);
        const [body, light, shade] = TOWER.map((colour) => mix(colour, wash, share)) as [Paint, Paint, Paint];
        const foot = Math.min(clip, y + 1);
        for (const side of [-1, 1] as const) {
          const [left, wide] = [x + side * 5.2 * s - 0.8 * s, 1.6 * s];
          const top = y - 38 * s;
          field.rect(left, top, wide, foot - top, body);
          field.rect(left, top, Math.max(1, wide * 0.25), foot - top, light);
          field.rect(left + wide * 0.75, top, Math.max(1, wide * 0.25), foot - top, shade);
        }
        for (const up of [7.4, 18, 29, 37]) {
          field.rect(x - 5.6 * s, y - (up + 1.3) * s, 11.2 * s, 1.3 * s, body);
          field.rect(x - 5.6 * s, y - up * s, 11.2 * s, Math.max(1, 0.25 * s), shade);
        }
        if (hour.night > 0.2 && Math.sin(drive.t * 2.4 + index) > 0) for (const side of [-1, 1]) field.glow(x + side * 5.2 * s, y - 38.4 * s, 4 + s, paint("#ff4a4a"), 0.9 * hour.night);
      } });
    });
  }

  /** One of the hoops the glass is held by, down on the sea floor. */
  private rib(field: Field, drive: Drive, at: number): void {
    const d = (at - drive.z) * this.dir;
    if (d < this.d[0]! || d > 150) return;
    this.items.push({ d, draw: () => {
      const { x, y, s, clip } = this.spot(d);
      const thick = this.fog(d, drive);
      const [steel, light] = [mix(paint("#9fc4d4"), this.hour.air, thick), mix(paint("#e6fbff"), this.hour.air, thick)];
      const wide = Math.max(1, 0.2 * s);
      for (let row = Math.max(0, Math.floor(y - BORE.top * s)); row < Math.min(clip, y); row++) {
        const half = bore((y - row) / s) * s;
        const inner = Math.max(0, bore((y - row) / s + 0.2) * s - wide);
        for (const side of [-1, 1] as const) {
          const [a, b] = [x + side * inner, x + side * half];
          field.run(Math.min(a, b), Math.max(a, b), row, side < 0 ? light : steel);
        }
      }
      // The light lies along the glass.
      for (const [side, up] of [[-1, 4.6], [1, 5.3]] as const) {
        const half = bore(up) * s;
        for (let step = 0; step < 0.5 * s; step++) field.tint(x + side * half - side * step, y - up * s, light, 0.5);
      }
      if (Math.floor(at / (BEAT / 2)) % 2 === 0) field.glow(x, y - (BORE.top - 0.3) * s, 2 + 1.5 * s, paint("#a5f4ff"), 0.6);
    } });
  }

  private bores(field: Field, drive: Drive): void {
    const { z } = drive;
    const { dir, items } = this;
    const piece = BEAT / 2;
    for (const [from, to] of this.tunnels) {
      const sunk = (this.road.at(to + 5).under ?? false) || (this.road.at(from - 5).under ?? false);
      const [mouth, end] = dir > 0 ? [from, to] : [to, from];
      const [first, last] = [(mouth - z) * dir, (end - z) * dir];
      for (let index = Math.floor(from / piece); index * piece < to; index++) {
        const [a, b] = [Math.max(from, index * piece), Math.min(to, (index + 1) * piece)];
        const [near, far] = dir > 0 ? [a - z, b - z] : [z - b, z - a];
        const d = Math.max(near, this.d[0]!);
        if (far <= d + 0.05 || d > this.reach * 0.9) continue;
        items.push({ d, draw: () => this.ring(field, d, Math.min(far, this.reach * 0.97), sunk ? TILES : ROCK, index & 1 ? 1 : 0, index & 1 ? undefined : sunk ? "cold" : "warm") });
      }
      if (first > this.d[0]! && first < this.reach * 0.92) items.push({ d: first - 0.02, draw: () => this.portal(field, drive, first, sunk) });
      // What is at the end of one down to the sea is not to be seen before one is in it.
      if (sunk && last > this.d[0]! && first > -34) items.push({ d: last + 0.1, draw: () => {
        const { x, y, s } = this.spot(Math.min(last, this.reach * 0.97));
        const much = clamp((first + 34) / 34);
        for (let row = Math.max(0, Math.floor(y - BORE.top * s)); row < Math.min(field.height, y + 2); row++) {
          const half = bore(Math.max(0, (y - row) / s)) * s;
          for (let column = Math.max(0, Math.floor(x - half)); column < Math.min(field.width, x + half); column++) if (dither(column, row) < much) field.put(column, row, PLUG);
        }
      } });
    }
  }

  /** So much of a tunnel, from here to there. */
  private ring(field: Field, near: number, far: number, inks: ReadonlyArray<Paint>, which: 0 | 1, lamps?: "warm" | "cold"): void {
    const [a, b] = [this.spot(near), this.spot(far)];
    const thick = clamp(near / 300);
    const tone = (colour: Paint) => mix(mix(colour, BULB.wash, BULB.share), PLUG, thick);
    const [body, dark, tile] = inks.map(tone) as [Paint, Paint, Paint];
    const main = which ? body : dark;
    const clip = Math.min(field.height, Math.ceil(a.clip));
    for (let y = Math.max(0, Math.floor(a.y - BORE.top * a.s)); y < Math.min(clip, a.y + 1); y++) {
      const up = (a.y - y) / a.s;
      const outer = bore(up) * a.s;
      let [middle, inner] = [b.x, 0];
      if (y > b.y) {
        const share = (a.y - y) / Math.max(0.001, a.y - b.y);
        [middle, inner] = [lerp(a.x, b.x, share), BORE.half * lerp(a.s, b.s, share)];
      } else {
        const over = (b.y - y) / b.s;
        inner = over >= BORE.top ? 0 : bore(over) * b.s;
      }
      const colour = up < 1.1 ? tile : up > 1.1 && up < 1.35 ? mix(tile, PLUG, 0.4) : main;
      if (inner <= 0) field.run(a.x - outer, a.x + outer, y, colour);
      else {
        field.run(a.x - outer, middle - inner, y, colour);
        field.run(middle + inner, a.x + outer, y, colour);
      }
    }
    // A lamp on either side, one with every beat.
    if (!lamps) return;
    const { x, y, s } = this.spot((near + far) / 2);
    for (const side of [-1, 1]) {
      const [lx, ly] = [x + side * 3.9 * s, y - 4.9 * s];
      if (ly > clip) continue;
      field.oval(lx, ly, Math.max(1, 0.5 * s), Math.max(0.6, 0.14 * s), lamps === "cold" ? paint("#c9fbff") : paint("#fff0c0"));
      field.glow(lx, ly, 3 + 1.7 * s, lamps === "cold" ? paint("#6ae4f0") : BULB.lamp, 0.62 * (1 - thick));
    }
  }

  /** One tree was in the way of the road, and is so large that the road goes through it. */
  private trunk(field: Field, drive: Drive, at: number): void {
    const long = 6;
    const [near, far] = [(at - drive.z) * this.dir, (at - drive.z) * this.dir + long];
    if (far < this.d[0]! + 0.1 || near > this.reach * 0.7) return;
    const from = Math.max(near, this.d[0]!);
    this.items.push({ d: from + 0.01, draw: () => this.ring(field, from, far, WOOD, 1) });
    if (near < this.d[0]!) return;
    this.items.push({ d: near, draw: () => {
      const { x, y, s, clip } = this.spot(near);
      const { wash, share } = this.light(near, 6, drive);
      const inks = BARK.map((colour) => mix(colour, wash, share));
      const foot = Math.min(field.height, Math.ceil(clip), Math.ceil(y + 1));
      for (let column = Math.max(0, Math.floor(x - 14 * s)); column < Math.min(field.width, x + 14 * s); column++) {
        const lat = (column + 0.5 - x) / s;
        const a = Math.abs(lat);
        // Its roots spread out.
        const top = a < 8.4 ? 999 : (14 - a) * 0.9 * (0.6 + noise(lat * 1.4, 5) * 0.8);
        const groove = Math.floor(lat * 1.5 + noise(lat, 9) * 2);
        const colour = lat < -5.6 ? inks[0]! : lat > 4.4 ? inks[hash(groove, 4) > 0.5 ? 2 : 3]! : inks[hash(groove, 4) > 0.7 ? 2 : 1]!;
        const crack = wrap(lat * 1.5 + noise(lat, 9) * 2, 1) < 0.18 ? inks[3]! : colour;
        for (let row = Math.max(0, Math.floor(y - top * s)); row < foot; row++) {
          const up = (y - row) / s;
          if (up < BORE.top && a < bore(up)) continue;
          const lip = up < BORE.top + 0.6 && a < bore(Math.max(0, up - 0.5)) + 0.5;
          field.cells[row * field.width + column] = lip ? inks[4]! : up < 1.4 + noise(lat * 2, 6) && hash(Math.floor(lat * 3), Math.floor(up * 3)) > 0.4 ? inks[5]! : crack;
        }
      }
    } });
  }

  /** Where a tunnel goes into the hill. */
  private portal(field: Field, drive: Drive, d: number, sunk: boolean): void {
    const { x, y, s, clip } = this.spot(d);
    const { wash, share } = this.light(d, 12, drive);
    const country = this.road.at(drive.z + this.dir * (d - 2));
    const tone = (colour: Paint) => mix(colour, wash, share);
    const [stone, bright, dark] = paints("#a89c94", "#cfc4b8", "#7c7074").map(tone) as [Paint, Paint, Paint];
    const layers = (country.wall?.layers ?? paints("#8c7c74", "#a08e80", "#94847a", "#b09c88")).map(tone);
    const [grass, tuft] = [tone(country.ground[0]), tone(country.ground[2])];
    const seed = Math.round(d + drive.z);
    const high = 24;
    const crest = (lat: number) => (high * Math.max(0, 1 - (Math.abs(lat) / 46) ** 2) * (0.82 + noise(lat / 6, seed) * 0.3)) || 0;
    const [x0, x1] = [Math.max(0, Math.floor(x - 46 * s)), Math.min(field.width, Math.ceil(x + 46 * s))];
    const floor = Math.min(field.height, Math.ceil(clip), Math.ceil(y + 1));
    for (let column = x0; column < x1; column++) {
      const lat = (column + 0.5 - x) / s;
      const a = Math.abs(lat);
      const top = crest(lat);
      for (let row = Math.max(0, Math.floor(y - top * s)); row < floor; row++) {
        const up = (y - row) / s;
        const hole = up < BORE.top && a < bore(up);
        if (hole) continue;
        // Dressed stone round the hole, and the hill round that.
        const frame = up < BORE.top + 1.5 && a < bore(Math.max(0, up - 1.3)) + 1.3;
        const seam = up / 2.2 + noise(lat / 8, seed + 3);
        field.cells[row * field.width + column] = frame
          ? a < 0.6 && up > BORE.top ? bright : Math.floor(Math.atan2(up - 2.4, lat) * 7) & 1 && up > 2.4 ? stone : up < 2.4 && Math.floor(up / 0.8) & 1 ? stone : bright
          : top - up < 1.5 + noise(lat / 2, seed + 8) * 1.6 ? (hash(Math.floor(lat * 2), Math.floor(up * 2)) > 0.6 ? tuft : grass) : seam - Math.floor(seam) < 0.14 ? dark : layers[Math.floor(seam) % layers.length]!;
      }
    }
    if (sunk) field.glow(x, y - 7.6 * s, 3 * s, paint("#8af0ff"), 0.4);
  }

  /** A line beside the road, and somebody on it who is also going a long way. */
  private railway(field: Field, drive: Drive, { z: nose, side }: { readonly z: number; readonly side: -1 | 1 }): void {
    const lat = side * 15;
    const coach = 17;
    const { hour } = this;
    const lit = mix(paint("#7a9ab8"), paint("#ffdc8a"), clamp(hour.night * 1.4));
    for (let car = 1; car < 7; car++) for (let part = 0; part < 4; part++) {
      const from = nose - 11 - car * (coach + 1);
      const [a, b] = [from + (part * coach) / 4, from + ((part + 1) * coach) / 4];
      this.wall(field, drive, a, b, lat, 4.1, (z) => (up) => {
        if (up < 0.9) return wrap(z - from, 5.6) < 1.3 || wrap(z - from, 5.6) > 4.4 ? COACH[3] : up > 0.7 ? COACH[2] : 0;
        if (up > 3.7) return COACH[2];
        const along = wrap(z - from, 2.8);
        if (up > 2 && up < 3.2 && along > 0.5 && along < 2.4) return up > 3.05 || along < 0.66 ? COACH[1] : lit;
        return up > 1.7 && up < 1.86 ? COACH[1] : up < 1.1 ? COACH[2] : COACH[0];
      });
    }
    for (let part = 0; part < 3; part++) {
      const [a, b] = [nose - 11 + part * 3.7, nose - 11 + (part + 1) * 3.7];
      this.wall(field, drive, a, b, lat, 4.6, (z) => (up) => {
        const back = nose - z;
        if (up < 1.5) {
          const across = wrap(back, 2.4) - 1.2;
          return Math.hypot(across, up - 0.8) < 0.8 ? (Math.hypot(across, up - 0.8) > 0.6 ? COACH[0] : COACH[3]) : up > 1.2 ? COACH[3] : 0;
        }
        if (back > 7.4) return up < 4.2 ? (up > 2.4 && up < 3.6 && back > 8.2 && back < 9.8 ? lit : COACH[0]) : up < 4.5 ? COACH[3] : 0;
        if (back > 1 && back < 1.7) return up < 4.5 ? COACH[3] : 0;
        if (up < 3.2) return wrap(back, 2.2) < 0.2 ? COACH[1] : up > 2.8 ? COACH[4] : COACH[3];
        return back > 4 && back < 4.9 && up < 3.8 ? COACH[1] : 0;
      });
    }
    for (let puff = 0; puff < 11; puff++) {
      const age = wrap(drive.t * 1.1 + puff * 0.55, 6);
      const at = nose - 1.3 - age * 13;
      const d = (at - drive.z) * this.dir;
      if (d < this.d[0]! || d > this.reach * 0.9) continue;
      this.items.push({ d: d + 0.3, draw: () => {
        const { x, y, s } = this.spot(d);
        const { wash, share } = this.light(d, lat, drive);
        const r = (0.6 + age * 0.5) * s;
        const [cx, cy] = [x + lat * s, y - (4.8 + age * 0.9) * s];
        const [white, grey] = [mix(paint("#ffffff"), wash, share), mix(paint("#d8dce8"), wash, share)];
        for (let row = -r; row <= r; row++) for (let column = -r; column <= r; column++) if (column * column + row * row < r * r && dither(cx + column, cy + row) > age / 6.5) field.tint(cx + column, cy + row, row < -r * 0.2 ? white : grey, 0.85);
      } });
    }
  }

  /** What comes down, and flies at the windscreen. */
  private fall(field: Field, drive: Drive, bottom: number): void {
    const { road, z, t, x } = drive;
    if (this.bored(z) || this.under) return;
    const country = road.at(z);
    const kinds: (readonly [Exclude<Falls, "none">, number])[] = [];
    if (drive.wet > 0.05) kinds.push([country.falls === "snow" ? "snow" : "rain", drive.wet]);
    if (country.falls !== "none" && country.falls !== "rain" && country.falls !== "snow") kinds.push([country.falls, drive.falls]);
    if (country.falls === "snow" && drive.wet <= 0.05) kinds.push(["snow", drive.falls * 0.5]);
    const depth = 26;
    for (const [kind, much] of kinds) {
      const { inks, many, down, sway, size } = FALLING[kind];
      const count = Math.round(many * much * (field.width * field.height > 100_000 ? 1 : 0.7));
      for (let index = 0; index < count; index++) {
        const d = wrap(hash(index, 1) * depth - z, depth) + 1.6;
        const s = this.focal / d;
        const px = this.mid + (wrap(hash(index, 2) * 26 + Math.sin(t * 1.3 + index) * sway - x, 26) - 13) * s;
        const py = this.horizon + (wrap(hash(index, 3) * 12 + t * down, 12) - 8.5) * s;
        if (px < 0 || px >= field.width || py < 0 || py >= bottom) continue;
        const colour = mix(inks[index % inks.length]!, this.hour.wash, this.hour.share * 0.55);
        if (kind === "rain") {
          // It comes at one from straight ahead.
          const [ax, ay] = [(px - this.mid) / field.width, 1];
          const long = Math.min(15, 0.32 * s);
          for (let step = 0; step < long; step++) field.tint(px + ax * step * 1.4, py + ay * step, colour, 0.3 + 0.25 * clamp(4 / d));
        } else {
          const wide = Math.max(1, Math.min(7, size * s * 1.5));
          const flat = kind === "snow" || kind === "fluff" ? wide : Math.max(1, wide * (0.35 + 0.6 * Math.abs(Math.sin(t * 5 + index))));
          if (kind === "fluff" && this.hour.night > 0.4) field.glow(px, py, 3 + wide * 2, paint("#fff0a0"), 0.5 * (0.5 + 0.5 * Math.sin(t * 2 + index)));
          field.rect(px, py, wide, flat, colour);
        }
      }
    }
  }
}

/** Half the width of a tunnel, so many metres over its floor. */
const bore = (up: number): number => (up <= BORE.wall ? BORE.half : up >= BORE.top ? 0 : BORE.half * Math.sqrt(1 - ((up - BORE.wall) / (BORE.top - BORE.wall)) ** 2));
/** The country whose hills are on the horizon: never one under the sea seen from the land, nor the other way round. */
const placeOf = (road: Road, at: number, number: number): number => {
  const there = road.number(at);
  return road.country(there).under === road.country(number).under ? there : number;
};

const INKY = paint("#2a2438");
const PLUG = paint("#17131f");
const GLASS = paint("#5a7898");
const SHOPLIT = paint("#ffdfa0");
const AWNING = paint("#fff4e4");
const DARK = paint("#4a5f80");
const GOODS = paints("#e8604a", "#f0c040", "#4a90c4", "#5ab08c", "#fff4e4", "#a07ac8", "#b8703c");
const RAIL = paints("#eef2f6", "#b8c2ce", "#7e8a9a") as [Paint, Paint, Paint];
const CABLE = paints("#e88a6a", "#b8543c") as [Paint, Paint];
const TOWER = paints("#d8694a", "#f09470", "#9c4236");
const ROCK = paints("#8a7c78", "#766a6a", "#c8b498");
const TILES = paints("#a8c8d0", "#94b6c2", "#4a90a8");
const BARK = paints("#c07a50", "#8f4f38", "#a8623e", "#5e3230", "#e0a878", "#5a8c4c");
const WOOD = paints("#7a4634", "#6a3c30", "#8f5a40");
const COACH = paints("#8f3038", "#f2dfae", "#4a4650", "#2c3440", "#5a6878") as [Paint, Paint, Paint, Paint, Paint];
