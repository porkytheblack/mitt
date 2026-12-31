import { ease, hash, lerp, mix, noise, paint, paints, picture, rough, type Field, type Paint } from "../field";
import { kindAt } from "../pieces";
import type { ThingId } from "./things";

// A road without an end: where it bends and climbs, which country it is in,
// and what stands along it there. All of it is worked out from how far along
// it one is, so there is as much of it as anybody drives.

/** How far it is through one country, in metres. */
export const LONG = 1_150;
/** How far the car gets in a beat: what comes at regular distances comes in time with the music. */
export const BEAT = 13;
/** How wide the road is to either side of its middle, and where a car drives. */
export const HALF = 3.7;
export const LANE = 1.8;

/** What stands in a line along the road, over and over. */
export interface Row {
  readonly things: ReadonlyArray<ThingId>;
  /** How far apart they are, in metres. */
  readonly every: number;
  /** How far from the middle of the road. */
  readonly from: number;
  readonly to: number;
  /** How likely one is there, 0 to 1. */
  readonly odds: number;
  /** On one side only: 1 is the right. */
  readonly side?: -1 | 1;
  /** On the water, not beside it. */
  readonly afloat?: boolean;
  readonly size?: number;
}
const row = (things: ThingId | ReadonlyArray<ThingId>, every: number, from: number, to: number, odds = 0.8, more: Partial<Row> = {}): Row => ({ things: typeof things === "string" ? [things] : things, every, from, to, odds, ...more });

/** A wall of rock, of snow or of hedge beside it. */
interface Wall {
  readonly side: -1 | 0 | 1;
  readonly at: number;
  readonly tall: number;
  /** From its foot up, one layer after the other. */
  readonly layers: ReadonlyArray<Paint>;
  /** How high each layer is, in metres. */
  readonly layer: number;
  /** How unlike its height is from place to place. */
  readonly rugged: number;
}

type Far = "alps" | "mesas" | "skyline" | "hills" | "woods" | "cone" | "isles" | "fence" | "plain" | "none";
export type Falls = "rain" | "snow" | "petals" | "leaves" | "fluff" | "none";

export interface Country {
  readonly id: string;
  /** How much it bends, and how high its hills are, in metres. */
  readonly twist: number;
  readonly hills: number;
  /** Its ground: by turns the one and the other, and what lies about on it. */
  readonly ground: readonly [Paint, Paint, Paint];
  readonly verge: Paint;
  readonly road: readonly [Paint, Paint];
  readonly line: Paint;
  /** Rows of something sown, so many metres wide. */
  readonly sown?: { readonly wide: number; readonly colours: ReadonlyArray<Paint> };
  readonly rows: ReadonlyArray<Row>;
  /** On which side there is water, and from where. */
  readonly sea?: { readonly side: -1 | 0 | 1; readonly at: number };
  readonly wall?: Wall;
  readonly rail?: -1 | 0 | 1;
  readonly far: Far;
  readonly ridge: readonly [Paint, Paint, Paint];
  readonly falls: Falls;
  /** Houses on both sides, wall to wall. */
  readonly town?: boolean;
  /** Where a tunnel is in it, as shares of its length. */
  readonly tunnel?: readonly [number, number];
  /** Under water, in a tube of glass. */
  readonly under?: boolean;
  /** What the sign says where it begins. */
  readonly sign: string;
  /** Large things, each there once. */
  readonly sights: ReadonlyArray<ThingId>;
}

type Three = readonly [string, string, string];
const three = (inks: Three): readonly [Paint, Paint, Paint] => paints(...inks) as [Paint, Paint, Paint];
const country = (
  id: string,
  { ground, verge, road = ["#6b6a78", "#64636f"], line = "#fbf4e2", ridge, sown, ...rest }: Omit<Country, "id" | "ground" | "verge" | "road" | "line" | "ridge" | "sown"> & {
    ground: Three;
    verge: string;
    road?: readonly [string, string];
    line?: string;
    ridge: Three;
    sown?: { wide: number; colours: ReadonlyArray<string> };
  },
): Country => ({
  id,
  ground: three(ground),
  verge: paint(verge),
  road: paints(...road) as [Paint, Paint],
  line: paint(line),
  ridge: three(ridge),
  ...(sown ? { sown: { wide: sown.wide, colours: paints(...sown.colours) } } : {}),
  ...rest,
});

const COUNTRIES: ReadonlyArray<Country> = [
  country("coast", {
    sign: "SEASIDE", twist: 0.0052, hills: 5, ground: ["#c4cf7c", "#b4c26e", "#98a85c"], verge: "#e2cf9c", ridge: ["#a9c4c0", "#86a8ac", "#6a8e98"],
    rows: [row(["cypress", "palm", "bush", "cypress"], 17, 7, 13, 0.8, { side: 1 }), row(["boulder", "hedge"], 11, 6, 9, 0.5, { side: 1 }), row("boat", 60, 60, 190, 0.7, { side: -1, afloat: true }), row(["grass", "hedge"], 6, 5.2, 6, 0.6, { side: -1 }), row(["hut", "parasol"], 130, 6.5, 8, 0.4, { side: 1 })],
    sea: { side: -1, at: 6.6 }, rail: -1, far: "isles", falls: "none", sights: ["lighthouse", "cone"], tunnel: [0.62, 0.74],
    wall: { side: 1, at: 15, tall: 13, layers: paints("#a8805c", "#c49a6c", "#b88a60", "#d8b484", "#c8a070", "#e2c694", "#a8b868", "#8ca454"), layer: 1.8, rugged: 0.8 },
  }),
  country("desert", {
    sign: "THE DRY BIT", twist: 0.0012, hills: 9, ground: ["#e8b878", "#dfa968", "#c88850"], verge: "#d89c60", road: ["#7a6a70", "#726268"], line: "#ffd34d", ridge: ["#e89a68", "#c06a4c", "#8a4648"],
    rows: [row(["cactus", "cactus", "redRock"], 19, 8, 60, 0.7), row("pole", 52, 7.5, 7.5, 1, { side: 1 }), row(["grass", "redRock"], 9, 6, 26, 0.5)],
    far: "mesas", falls: "none", sights: ["diner", "dinosaur", "rocket", "donut", "waterTower"],
  }),
  country("redwoods", {
    sign: "BIG TREES", twist: 0.0062, hills: 7, ground: ["#8a6a4c", "#7c5e46", "#5e7448"], verge: "#7a6248", road: ["#5c5a66", "#55535f"], line: "#ffd34d", ridge: ["#5f8a68", "#3f6c58", "#2c5048"],
    rows: [row("redwood", 9, 7, 9, 0.75), row("redwood", 7, 11, 26, 0.9), row("fern", 4, 5, 10, 0.8), row(["fern", "boulder", "bush"], 6, 8, 20, 0.7)],
    far: "woods", falls: "fluff", sights: ["cabin", "tent", "stag"],
  }),
  country("pass", {
    sign: "HIGH PASS", twist: 0.0085, hills: 13, ground: ["#8fbf64", "#80b05a", "#649448"], verge: "#b8b0a0", ridge: ["#f4f8ff", "#a9b8d4", "#7484ac"],
    rows: [row(["pine", "pine", "boulder"], 9, 8, 30, 0.75, { side: 1 }), row(["cow", "boulder"], 27, 8, 26, 0.6, { side: 1 }), row("post", BEAT / 2, 4.9, 4.9, 1, { side: 1 }), row(["boulder", "hedge"], 13, 6, 7.6, 0.6, { side: -1, size: 0.7 })],
    wall: { side: -1, at: 9, tall: 17, layers: paints("#7a7488", "#948ea0", "#86809a", "#a8a4b4", "#8e88a0", "#b8b4c4", "#9a94aa", "#e8eef8"), layer: 2.4, rugged: 1 },
    far: "alps", falls: "none", sights: ["chalet", "church"], tunnel: [0.4, 0.58],
  }),
  country("city", {
    sign: "BRIGHT CITY", twist: 0.0014, hills: 3, ground: ["#8d8f9c", "#858795", "#74768a"], verge: "#b4b4c0", road: ["#575666", "#504f5e"], ridge: ["#8fa4bc", "#6c82a0", "#566a8a"],
    rows: [row("lamp", BEAT * 2, 5.6, 5.6, 1), row("tree", BEAT * 2, 6.6, 6.6, 0.6, { size: 0.5 })],
    far: "skyline", falls: "rain", town: true, sights: ["wheel"],
  }),
  country("fields", {
    sign: "SUNFLOWERS", twist: 0.0022, hills: 10, ground: ["#d8c05c", "#ccb050", "#a88c40"], verge: "#94b050", ridge: ["#b8c878", "#8cac64", "#688c58"],
    sown: { wide: 1.6, colours: ["#e6cc68", "#b89a44"] },
    rows: [row(["sunflowers", "wheat", "sunflowers"], 3.4, 6.4, 8, 0.85), row(["wheat", "corn"], 5, 9, 22, 0.8), row("bale", 41, 14, 44, 0.7), row("tree", 60, 11, 40, 0.6), row("scarecrow", 190, 11, 15, 0.6)],
    far: "hills", falls: "none", sights: ["barn", "silo", "farmhouse", "waterTower", "mill"],
  }),
  country("tulips", {
    sign: "TULIPS", twist: 0.0016, hills: 1.5, ground: ["#84b85c", "#78ac50", "#5e9450"], verge: "#8cbc60", ridge: ["#a8c89c", "#88ac8c", "#6c9080"],
    sown: { wide: 5.2, colours: ["#e8483c", "#ffd34d", "#ff9ac4", "#5e9450", "#a05ac8", "#ff8a3c", "#fff4ea"] },
    rows: [row("tulips", 3, 6.6, 8.4, 0.9), row("tulips", 4, 9, 18, 0.8), row(["cow", "sheep"], 47, 12, 40, 0.6), row("tree", BEAT * 2, 5.8, 5.8, 0.55)],
    far: "plain", falls: "none", sights: ["windmill", "windmill", "church", "farmhouse"],
  }),
  country("blossom", {
    sign: "BLOSSOM", twist: 0.0048, hills: 7, ground: ["#a5c878", "#98bc6c", "#f0b8cc"], verge: "#c8b894", ridge: ["#fbf6ff", "#a8b4d8", "#8494c4"],
    rows: [row("cherry", 8, 6, 7.4, 0.95), row("cherry", 13, 10, 24, 0.7), row("lantern", BEAT * 2, 4.9, 4.9, 1), row("hedge", 9, 5.4, 9, 0.5)],
    far: "cone", falls: "petals", sights: ["torii", "pagoda", "farmhouse"],
  }),
  country("snow", {
    sign: "FAR NORTH", twist: 0.005, hills: 9, ground: ["#eaf1fc", "#dce7f7", "#c0d0ea"], verge: "#f6faff", road: ["#8f98ac", "#868fa4"], ridge: ["#f8fbff", "#b4c6e4", "#8aa0cc"],
    rows: [row("snowPine", 8, 7, 28, 0.85), row(["snowRock", "snowPine"], 13, 6, 12, 0.5), row("post", BEAT, 4.9, 4.9, 1, { size: 1.5 }), row(["stag", "snowman", "deer"], 90, 7, 16, 0.6)],
    wall: { side: 0, at: 5.4, tall: 1.5, layers: paints("#c4d4ee", "#dfe9f8", "#ffffff"), layer: 0.6, rugged: 0.9 },
    far: "alps", falls: "snow", sights: ["cabin", "igloo", "chalet"],
  }),
  country("autumn", {
    sign: "OCTOBER", twist: 0.0056, hills: 11, ground: ["#c89a4c", "#b88a44", "#d8703a"], verge: "#a88448", ridge: ["#d8904c", "#a86844", "#7c4c44"],
    rows: [row(["autumn", "birch", "autumn"], 7, 6.4, 9, 0.85), row(["birch", "autumn", "pine"], 6, 10, 28, 0.85), row("pumpkins", 43, 5.8, 8, 0.6), row(["deer", "boulder"], 60, 8, 16, 0.5)],
    far: "woods", falls: "leaves", sights: ["barn", "farmhouse", "church"],
  }),
  country("under", {
    sign: "SEA FLOOR", twist: 0.003, hills: 5, ground: ["#d8cfa4", "#c8c098", "#a8a888"], verge: "#8a94a0", road: ["#5c6678", "#556072"], ridge: ["#4f9ab8", "#38789c", "#265a80"],
    rows: [row(["coral", "kelp", "coral"], 6, 8, 16, 0.9), row(["kelp", "boulder", "coral"], 8, 14, 40, 0.8)],
    far: "none", falls: "none", under: true, sights: ["wreck", "colossus"],
  }),
  country("bridge", {
    sign: "LONG BRIDGE", twist: 0.0026, hills: 3, ground: ["#a4a8b8", "#9a9eb0", "#8a8ea2"], verge: "#c8ccd8", ridge: ["#b8d0dc", "#90b0c4", "#7096b0"],
    rows: [row("boat", 45, 40, 210, 0.8, { afloat: true, size: 1.2 }), row("lamp", BEAT * 2, 4.7, 4.7, 1)],
    sea: { side: 0, at: 5 }, rail: 0, far: "isles", falls: "rain", sights: [],
  }),
  country("garden", {
    sign: "GIANTS GARDEN", twist: 0.0058, hills: 8, ground: ["#7cc45c", "#6cb652", "#4f9a4a"], verge: "#b08a60", road: ["#8a7a70", "#807068"], line: "#fff4d8", ridge: ["#fff8ec", "#e0d4c4", "#b8a898"],
    rows: [row(["blades", "blades", "flower"], 5, 6, 9, 0.8), row(["flower", "mushroom", "blades"], 8, 10, 30, 0.9), row(["ladybird", "snail"], 100, 7, 13, 0.7)],
    far: "fence", falls: "fluff", sights: ["gnome", "can", "mushroom", "gnome"],
  }),
  country("savanna", {
    sign: "LION COUNTRY", twist: 0.0015, hills: 6, ground: ["#d8b45c", "#caa450", "#a88844"], verge: "#c08a54", road: ["#8a7468", "#816c61"], ridge: ["#f4f0f4", "#9c94b0", "#786c94"],
    rows: [row("acacia", 37, 12, 60, 0.75), row(["zebra", "zebra", "giraffe", "elephant"], 26, 11, 48, 0.6), row("grass", 4, 5.6, 12, 0.8), row(["sandRock", "bush"], 23, 8, 30, 0.5)],
    far: "cone", falls: "none", sights: ["acacia", "giraffe", "elephant"],
  }),
  country("lavender", {
    sign: "LAVENDER", twist: 0.0044, hills: 13, ground: ["#a890c8", "#9880bc", "#7c68a0"], verge: "#c8b884", ridge: ["#c8c890", "#98a878", "#748c70"],
    sown: { wide: 2.2, colours: ["#a98ad8", "#8a9a68"] },
    rows: [row("cypress", BEAT, 5.8, 5.8, 0.9), row("lavender", 3.2, 7.4, 10, 0.95), row("lavender", 4.4, 11, 26, 0.8), row(["tree", "cypress"], 38, 14, 40, 0.7)],
    far: "hills", falls: "fluff", sights: ["farmhouse", "church", "cottage"],
  }),
];

/** How far the edges of a country go over into the next, in metres. */
const EDGE = 90;
/** How long the way down into the sea is, before and after its border. */
const DIP = 75;

export class Road {
  constructor(private readonly seed: number) {}

  number(z: number): number {
    return Math.floor(z / LONG);
  }
  country(number: number): Country {
    return COUNTRIES[kindAt(number, COUNTRIES.length, this.seed)]!;
  }
  at(z: number): Country {
    return this.country(this.number(z));
  }
  /** How much of its country there is here: less at its borders. */
  ramp(z: number, over = EDGE): number {
    const into = z - this.number(z) * LONG;
    return ease(Math.min(into, LONG - into) / over);
  }
  private blend(z: number, pick: (country: Country) => number): number {
    const number = this.number(z);
    const into = z - number * LONG;
    const here = pick(this.country(number));
    if (into < EDGE) return lerp(pick(this.country(number - 1)), here, 0.5 + ease(into / EDGE) / 2);
    if (into > LONG - EDGE) return lerp(here, pick(this.country(number + 1)), ease((into - LONG + EDGE) / EDGE) / 2);
    return here;
  }

  /** How sharply it bends here: to the right above 0. */
  bend(z: number): number {
    const way = (noise(z / 170, this.seed + 5) - 0.5) * 2;
    return this.blend(z, ({ twist }) => twist) * (way + (noise(z / 61, this.seed + 6) - 0.5) * 0.5);
  }
  /** How high it lies. */
  high(z: number): number {
    return this.blend(z, ({ hills }) => hills) * (noise(z / 240, this.seed + 8) + noise(z / 97, this.seed + 9) * 0.22 - 0.6) * 1.7;
  }

  /** The tunnels near here, from where to where. */
  *tunnels(from: number, to: number): Generator<readonly [from: number, to: number]> {
    for (let number = this.number(from) - 1; number <= this.number(to) + 1; number++) {
      const { tunnel, under } = this.country(number);
      const start = number * LONG;
      const some: (readonly [number, number])[] = [];
      if (tunnel) some.push([start + tunnel[0] * LONG, start + tunnel[1] * LONG]);
      if (under || this.country(number - 1).under) some.push([start - DIP, start + DIP]);
      for (const one of some) if (one[1] > from && one[0] < to) yield one;
    }
  }
}

// ── What is far off ──────────────────────────────────────────────────────

export const FAR = { wide: 160, tall: 96 } as const;

/** A piece of what stands on the horizon. It goes on from the piece before it. */
export function farPiece(index: number, { far, ridge: [light, body, shade] }: Pick<Country, "far" | "ridge">, seed: number): Field {
  return picture(FAR.wide, FAR.tall, (field) => {
    const foot = FAR.tall - 1;
    const fall = (x: number, top: number, colour: Paint) => field.rect(x, Math.round(top), 1, foot - Math.round(top) + 1, colour);
    for (let x = 0; x < FAR.wide; x++) {
      const at = index * FAR.wide + x;
      if (far === "alps") {
        for (const [scale, high, salt] of [[46, 74, 0], [29, 44, 40]] as const) {
          const ridge = (where: number) => {
            const peak = Math.floor(where / scale);
            let most = 0;
            for (let one = peak - 1; one <= peak + 1; one++) most = Math.max(most, (0.45 + hash(one, seed + salt) * 0.55) * high - Math.abs(where - (one + 0.2 + hash(one, seed + salt + 1) * 0.6) * scale) * (high / scale) * 0.82);
            return most + noise(where / 5, seed + salt) * 4;
          };
          const [here, next] = [ridge(at), ridge(at + 3)];
          const lit = next > here;
          for (let row = 0; row < here; row++) {
            const down = here - row;
            const snow = down < high * 0.34 + (hash(at, row >> 1) - 0.5) * 8 + Math.sin(at / 3) * 3 && here > high * 0.45;
            field.put(x, foot - row, salt ? mix(snow ? light : lit ? mix(body, light, 0.25) : shade, shade, 0.25) : snow ? (lit ? light : mix(light, body, 0.45)) : lit ? body : shade);
          }
        }
      } else if (far === "mesas") {
        for (const [scale, high, salt] of [[92, 58, 0], [57, 30, 30]] as const) {
          const cell = Math.floor(at / scale);
          const into = at - cell * scale;
          const [from, to] = [scale * (0.08 + hash(cell, seed + salt) * 0.25), scale * (0.62 + hash(cell, seed + salt + 1) * 0.34)];
          const top = (hash(cell, seed + salt + 2) > 0.28 ? 0.5 + hash(cell, seed + salt + 3) * 0.5 : 0.12) * high;
          const slope = Math.min(into - from, to - into);
          const here = slope > 0 ? top - (hash(at >> 1, 3) > 0.7 ? 2 : 0) : top * 0.4 + slope * 1.1;
          for (let row = 0; row < here; row++) field.put(x, foot - row, into > to - (to - from) * 0.28 ? shade : Math.floor((row + hash(cell, 9) * 5) / 5) % 3 === 0 ? light : body);
        }
        fall(x, foot - 4 - rough(at / 40, seed) * 9, mix(body, shade, 0.4));
      } else if (far === "skyline") {
        for (const [wide, high, salt] of [[15, 74, 0], [11, 42, 50]] as const) {
          const cell = Math.floor(at / wide);
          const into = at - cell * wide;
          const top = (0.25 + hash(cell, seed + salt) ** 2 * 0.75) * high;
          if (into > wide - 2 && salt) continue;
          for (let row = 0; row < top; row++) field.put(x, foot - row, salt ? (into > wide * 0.6 ? shade : body) : into > wide * 0.6 ? body : light);
          if (hash(cell, salt + 4) > 0.75 && into === wide >> 1) field.rect(x, foot - Math.round(top) - 9, 1, 9, shade);
          for (let row = 3; row < top - 2; row += 3) if (into % 3 === 1 && hash(at, row + salt) > 0.6) field.put(x, foot - row, paint("#ffe2a0"));
        }
      } else if (far === "hills" || far === "plain") {
        const high = far === "hills" ? 1 : 0.42;
        fall(x, foot - (14 + rough(at / 74, seed) * 46) * high, mix(light, shade, 0.35));
        const top = foot - (5 + rough(at / 51, seed + 3) * 34) * high;
        const lit = rough((at + 5) / 51, seed + 3) > rough(at / 51, seed + 3);
        fall(x, top, lit ? light : body);
        if (hash(at >> 2, 12) > 0.6) field.rect(x, Math.round(top) - 2 - (at % 4 === 1 ? 2 : 0), 1, 4, shade);
        for (let row = Math.round(top) + 4; row < foot; row += 6) if ((at + row * 3) % 31 < 20) field.put(x, row, shade);
      } else if (far === "woods") {
        for (const [wide, high, salt] of [[9, 56, 0], [7, 36, 60]] as const) {
          const cell = Math.floor(at / wide);
          const into = Math.abs(at - (cell + 0.5) * wide) / (wide / 2);
          const top = high * (0.62 + rough(at / 60, seed + salt) * 0.3) + (hash(cell, seed + salt) - 0.5) * 11 - into * high * 0.26;
          for (let row = 0; row < top; row++) field.put(x, foot - row, salt ? (at - (cell + 0.5) * wide < 0 ? body : shade) : mix(light, body, at - (cell + 0.5) * wide < 0 ? 0.3 : 0.7));
        }
      } else if (far === "cone") {
        // One great mountain, and hills at its foot.
        const middle = (Math.floor(at / 640) + 0.5) * 640;
        const away = Math.abs(at - middle);
        const here = Math.max(0, 88 * Math.exp(-away / 92) - (away < 12 ? 6 + hash(at, 2) * 2 : 0));
        for (let row = 0; row < here; row++) field.put(x, foot - row, row > 48 + Math.sin(at / 4) * 5 + hash(at, 6) * 6 ? (at < middle + 4 ? light : mix(light, body, 0.5)) : at < middle + 4 ? body : shade);
        fall(x, foot - 5 - rough(at / 47, seed) * 21, mix(body, shade, 0.6));
      } else if (far === "isles") {
        const here = Math.max(0, rough(at / 66, seed) - 0.5) * 92;
        for (let row = 0; row < here; row++) field.put(x, foot - row, rough((at + 4) / 66, seed) > rough(at / 66, seed) ? light : row < here * 0.5 ? shade : body);
      } else if (far === "fence") {
        // The fence of the garden, and the giant's house behind it.
        const house = Math.floor(at / 640);
        const into = at - house * 640 - 200;
        if (into > 0 && into < 190) {
          const roof = Math.min(into, 190 - into) * 0.75;
          const top = 44 + Math.min(50, roof);
          for (let row = 0; row < top; row++) field.put(x, foot - row, row > 44 ? ((at + row * 2) % 9 < 2 ? paint("#8f4a3c") : paint("#b8604a")) : into % 62 > 16 && into % 62 < 44 && row > 14 && row < 38 ? ((into % 62) - 16 === 14 || row === 26 ? light : paint("#86a8cc")) : body);
        }
        const board = Math.floor(at / 13);
        const wide = at - board * 13;
        if (wide < 11) fall(x, foot - 25 - (5.5 - Math.abs(wide - 5)) * 0.9, wide > 8 ? shade : light);
        else field.rect(x, foot - 18, 1, 3, shade);
      }
    }
  });
}
