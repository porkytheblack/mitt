import { Actor } from "../actor";
import { clamp, cloudy, dice, ease, Field, hash, mix, paint, paints, picture, wrap, type Paint } from "../field";
import { angler, skyWhale, station } from "../between";
import { hourAt, stars } from "../light";
import { kindAt, Pieces } from "../pieces";
import type { Moment, Scene, Show, Size } from "../scene";
import type { Glove } from "../../mitt/gloves";
import { giant, GIANTS, LEFT, MORE } from "./planets";

// Small worlds. Each is drawn flat, as a strip of ground with the air over
// it, and then bent round into a ball: the glove stays on top and walks, and
// the world goes round under it. After a while it jumps to the next, and there
// is always a next: of another kind, size and colour, with other things on it.

type Kind = "green" | "sand" | "ice" | "spores" | "town" | "sea" | "sweets" | keyof typeof MORE;
const KINDS: ReadonlyArray<Kind> = ["green", "spores", "sea", "ice", "town", "sand", "sweets", "books", "clocks", "volcano", "music", "garden", "cheese", "toys"];
/** What grows on those that have nothing of their own. */
const LIKE: Readonly<Partial<Record<Kind, Kind>>> = { books: "town", clocks: "town", volcano: "ice", music: "sweets", garden: "green", cheese: "spores", toys: "sea" };

interface Look {
  /** Grass, earth, rock, the heart of it. */
  readonly skin: readonly [Paint, Paint, Paint, Paint];
  readonly air: Paint;
}
const LOOKS: Readonly<Record<Kind, Look>> = {
  green: { skin: paints("#9ed35f", "#5fa24b", "#7a5a44", "#4d3a3c") as unknown as Look["skin"], air: paint("#9fd8f5") },
  sand: { skin: paints("#f8d98a", "#e0ae5f", "#b87848", "#74463c") as unknown as Look["skin"], air: paint("#ffcf9a") },
  ice: { skin: paints("#ffffff", "#c8e2f7", "#83a9d6", "#46639f") as unknown as Look["skin"], air: paint("#a8f0e4") },
  spores: { skin: paints("#7fd8c0", "#3b8f8c", "#4a3f73", "#2a2450") as unknown as Look["skin"], air: paint("#b79cf5") },
  town: { skin: paints("#c9d0d8", "#8d97a6", "#5b6478", "#363c52") as unknown as Look["skin"], air: paint("#ffd58a") },
  sea: { skin: paints("#7fd4ea", "#3a93c9", "#235f9e", "#173c70") as unknown as Look["skin"], air: paint("#a5e4ff") },
  books: { skin: paints("#d8b48a", "#a8784e", "#74503a", "#4a3430") as unknown as Look["skin"], air: paint("#ffe0a8") },
  clocks: { skin: paints("#e8c878", "#b08a4a", "#6e5a4e", "#42383e") as unknown as Look["skin"], air: paint("#ffd98a") },
  volcano: { skin: paints("#8a6a68", "#5f444a", "#46303a", "#2e1f2c") as unknown as Look["skin"], air: paint("#ff9a6a") },
  music: { skin: paints("#5a5a80", "#40406a", "#30305a", "#20204a") as unknown as Look["skin"], air: paint("#b0a0ff") },
  garden: { skin: paints("#a87a50", "#7a5236", "#5f3f30", "#42302c") as unknown as Look["skin"], air: paint("#c0f0a8") },
  cheese: { skin: paints("#ffe98a", "#ffc93c", "#e8a83c", "#b8782c") as unknown as Look["skin"], air: paint("#fff0a8") },
  toys: { skin: paints("#a5e0d0", "#6ab8b0", "#5a7a9a", "#40507a") as unknown as Look["skin"], air: paint("#ffd0e0") },
  sweets: { skin: paints("#ffd3e2", "#f28fb4", "#a8607c", "#6b3c50") as unknown as Look["skin"], air: paint("#ffc0dc") },
};

/** How high the air over the strip is, and how deep the ground is drawn. */
const AIR = 62;
interface World {
  readonly kind: Kind;
  /** Its colours, which are never quite those of its kind. */
  readonly skin: Look["skin"];
  readonly r: number;
  readonly long: number;
  readonly strip: Field;
  /** What is lit on it, in the strip's own cells. */
  readonly lamps: Array<readonly [x: number, y: number, r: number, colour: Paint]>;
  /** What grew since the glove came. */
  planted: number;
}

const WOOD = paint("#7a5236");

function blossom(field: Field, x: number, y: number, seed: number, kind: Kind, grown: number): void {
  const pick = <T,>(...of: ReadonlyArray<T>): T => of[Math.floor(hash(seed, 6) * of.length)]!;
  const tall = Math.round((5 + hash(seed, 1) * 8) * grown);
  if (grown < 0.15) return;
  if (kind === "green" || kind === "sweets") {
    const colour = kind === "green" ? pick(...paints("#ff6f61", "#ffd34d", "#ffffff", "#b78af5", "#ff9ecb", "#6fb4ff")) : pick(...paints("#ffffff", "#ff5d8f", "#8ee4d0", "#ffe066"));
    field.rect(x, y - tall, 1, tall, kind === "green" ? paint("#4b8a3f") : paint("#ffffff"));
    if (hash(seed, 2) > 0.4) field.put(x + 1, y - Math.floor(tall / 2), paint("#6fb350"));
    if (kind === "sweets") return field.disc(x, y - tall - 1, 1.6 * grown, colour);
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-2, 0], [2, 0], [0, -2]] as const) field.put(x + dx, y - tall - 1 + dy, colour);
    field.put(x, y - tall - 1, paint("#ffe9a0"));
  } else if (kind === "spores") {
    const cap = pick(...paints("#ff7ab8", "#7de8ff", "#ffc15a", "#c48bff"));
    field.rect(x, y - tall, 2, tall, paint("#e8dcf5"));
    field.oval(x + 0.5, y - tall, 3.4 * grown, 2.2 * grown, cap);
    field.put(x, y - tall - 1, paint("#ffffff"));
  } else if (kind === "sand") {
    field.rect(x, y - tall, 2, tall, paint("#5f9a54"));
    field.put(x, y - tall, paint("#ff7aa0"));
    if (tall > 5) field.rect(x - 2, y - tall + 2, 2, 1, paint("#5f9a54"));
  } else if (kind === "ice") {
    for (let row = 0; row < tall + 2; row++) field.run(x - (row / (tall + 2)) * 2, x + (row / (tall + 2)) * 2, y - tall - 2 + row, row % 2 ? paint("#8fd0f0") : paint("#d6f4ff"));
  } else if (kind === "sea") {
    // A buoy with a flag.
    field.rect(x, y - tall - 2, 1, tall + 2, paint("#f4ead8"));
    field.rect(x + 1, y - tall - 2, 4, 3, pick(...paints("#e8604a", "#f7b415", "#ffffff", "#5fc98a")));
    field.oval(x, y, 2, 1, paint("#e8604a"));
  } else {
    // A lamp post.
    field.rect(x, y - tall - 5, 1, tall + 5, paint("#343a4c"));
    field.rect(x - 1, y - tall - 7, 3, 2, paint("#ffe08a"));
  }
}

function worldOf(kind: Kind, r: number, seed: number): World {
  const long = Math.round(r * Math.PI * 2);
  const hue = paints("#ff8a6a", "#ffe06a", "#6ae0a0", "#6ab0ff", "#c08aff")[Math.floor(hash(seed, 71) * 5)]!;
  const skin = LOOKS[kind].skin.map((colour) => mix(colour, hue, hash(seed, 72) * 0.26)) as unknown as Look["skin"];
  const lamps: World["lamps"][number][] = [];
  const random = dice(seed * 31 + kind.length * 7);
  const strip = picture(long, AIR + r, (field) => {
    const y0 = AIR;
    for (let x = 0; x < long; x++) {
      const angle = (x / long) * Math.PI * 2;
      // Ground that meets itself at the other side.
      const round = (scale: number, at: number) => cloudy(50 + Math.cos(angle) * scale, 50 + Math.sin(angle) * scale, at);
      const turf = 3 + round(9, 1) * 5;
      const soil = turf + 7 + round(5, 2) * 12;
      const rock = r * (0.52 + round(3, 3) * 0.2);
      for (let y = 0; y < r; y++) {
        const grain = hash(x * 3 + seed, y);
        let colour = y < 2 ? skin[0] : y < turf ? (grain > 0.7 ? skin[0] : skin[1]) : y < soil ? (grain > 0.86 ? mix(skin[2], skin[1], 0.35) : skin[2]) : y < rock ? (grain > 0.9 ? skin[2] : mix(skin[2], skin[3], 0.62)) : skin[3];
        if (y >= soil && y < rock && cloudy(50 + Math.cos(angle) * 11, 50 + Math.sin(angle) * 11 + y / 6, 4) > 0.8) colour = mix(skin[2], skin[1], 0.5);
        if (y > r * 0.84) colour = mix(paint("#ff9a3c"), paint("#ffe27a"), clamp((y / r - 0.84) * 6 + (grain - 0.5) * 0.3));
        field.put(x, y0 + y, colour);
      }
    }
    // Things in the ground: bones, stones that glitter, somebody at home.
    for (let index = 0; index < 20; index++) {
      const [x, y] = [random() * long, y0 + 14 + random() * r * 0.42];
      const what = random();
      if (what > 0.72) {
        field.shape([[x, y - 3], [x + 3, y], [x, y + 3], [x - 3, y]], pickOf(random, paints("#ff7ad0", "#6fe0ff", "#a5ff9a", "#ffd34d")));
        field.put(x - 1, y - 1, paint("#ffffff"));
      } else if (what > 0.5) {
        field.rect(x, y, 9, 2, paint("#f5ecd9"));
        for (const dx of [0, 8]) field.rect(x + dx, y - 1, 2, 4, paint("#f5ecd9"));
      } else if (what > 0.3) {
        field.oval(x, y, 9, 6, paint("#2b1d24"));
        field.oval(x, y + 1, 7, 4, paint("#a8703f"));
        field.rect(x - 3, y + 1, 5, 3, paint("#8a5cc0"));
        field.rect(x - 4, y - 1, 3, 2, paint("#f3e3d0"));
        field.put(x + 5, y - 1, paint("#ffe08a"));
        lamps.push([x + 5, y - 1, 7, paint("#ffcf6a")]);
      }
    }
    const every = (count: number, draw: (x: number, index: number) => void) => {
      for (let index = 0; index < count; index++) draw(Math.round(((index + 0.2 + random() * 0.6) / count) * long), index);
    };
    if (kind in MORE) MORE[kind as keyof typeof MORE]({ field, lamps, y: y0, long, random, every });
    else if (kind === "green") {
      every(27, (x, index) => {
        const tall = 9 + random() * 13;
        const big = 5 + random() * 4;
        field.rect(x, y0 - tall, 2, tall + 2, WOOD);
        const autumn = index % 6 === 0;
        field.disc(x + 1, y0 - tall, big, autumn ? paint("#c9632e") : paint("#3f7d42"));
        field.disc(x, y0 - tall - 1, big * 0.85, autumn ? paint("#ee8f3d") : paint("#62a84e"));
        field.disc(x - 1.5, y0 - tall - 3, big * 0.45, autumn ? paint("#ffc15a") : paint("#a2d568"));
      });
      cottage(field, lamps, Math.round(long * 0.3), y0, paint("#f7ead0"), paint("#c9543d"));
      mill(field, Math.round(long * 0.78), y0);
      for (let index = 0; index < 6; index++) sheep(field, Math.round(long * 0.5 + index * 9 + random() * 4), y0);
    } else if (kind === "sand") {
      for (const [at, big] of [[0.2, 30], [0.27, 20], [0.7, 24]] as const) {
        const x = long * at;
        for (let row = 0; row < big; row++) {
          field.run(x - row, x + row, y0 - big + row, row % 4 === 3 ? paint("#d59a53") : paint("#f3c873"));
          field.run(x + row * 0.2, x + row, y0 - big + row, row % 4 === 3 ? paint("#a96d42") : paint("#c98a50"));
        }
      }
      every(15, (x) => {
        const tall = 9 + random() * 8;
        field.rect(x, y0 - tall, 3, tall + 1, paint("#4f8f50"));
        field.rect(x, y0 - tall, 1, tall, paint("#86c06a"));
        field.rect(x - 4, y0 - tall * 0.7, 4, 2, paint("#4f8f50"));
        field.rect(x - 4, y0 - tall * 0.7 - 4, 2, 4, paint("#4f8f50"));
        field.rect(x + 3, y0 - tall * 0.5, 4, 2, paint("#4f8f50"));
        field.rect(x + 5, y0 - tall * 0.5 - 5, 2, 5, paint("#4f8f50"));
      });
      // An oasis, and who drinks there.
      const x = Math.round(long * 0.48);
      field.oval(x, y0 + 1, 17, 3, paint("#4bb7d6"));
      field.oval(x - 3, y0, 10, 1, paint("#b5ecf5"));
      for (const side of [-1, 1]) {
        for (let row = 0; row < 20; row++) field.rect(x + side * (18 + Math.sin(row / 7) * 3), y0 - row, 2, 1, row % 3 ? paint("#8a5f3c") : paint("#6d472e"));
        for (let leaf = 0; leaf < 6; leaf++) field.line(x + side * 20, y0 - 20, x + side * 20 + Math.cos(leaf * 1.05) * 9, y0 - 20 + Math.abs(Math.sin(leaf * 1.05 + 0.4)) * 6 - 2, leaf % 2 ? paint("#5fae58") : paint("#3f8a4c"), 2);
      }
      camel(field, x + 33, y0);
    } else if (kind === "ice") {
      every(19, (x) => {
        const tall = 12 + random() * 14;
        for (let row = 0; row < tall; row++) {
          const half = ((row % (tall / 3)) / (tall / 3)) * 3 + (row / tall) * 4;
          field.run(x - half, x + half, y0 - tall + row, row % (tall / 3) < 2.4 ? paint("#ffffff") : paint("#3d7f86"));
        }
      });
      const x = Math.round(long * 0.36);
      for (let row = 0; row < 13; row++) field.run(x - Math.sqrt(196 - (13 - row) ** 2), x + Math.sqrt(196 - (13 - row) ** 2), y0 - 13 + row, row % 4 === 3 ? paint("#a9cdea") : paint("#f2faff"));
      field.oval(x + 10, y0 - 2, 5, 6, paint("#d5e9f8"));
      field.oval(x + 11, y0 - 1, 3, 4, paint("#2b3f6b"));
      lamps.push([x + 11, y0 - 2, 11, paint("#ffcf6a")]);
      for (let index = 0; index < 7; index++) penguin(field, Math.round(long * 0.62 + index * 8), y0, index);
      snowman(field, Math.round(long * 0.88), y0);
    } else if (kind === "spores") {
      every(24, (x, index) => {
        const tall = 10 + random() * 24;
        const wide = 6 + random() * 9;
        const cap = paints("#e8558f", "#4fc4e0", "#f0a03c", "#9a62e0")[index % 4]!;
        field.rect(x - 1, y0 - tall, 4, tall + 2, paint("#d8c9ee"));
        field.rect(x + 1, y0 - tall, 2, tall + 2, paint("#a796cc"));
        field.oval(x + 1, y0 - tall, wide, wide * 0.6, mix(cap, paint("#1c1440"), 0.35));
        for (let row = 0; row < wide * 0.6; row++) field.run(x + 1 - wide * Math.sqrt(1 - (row / (wide * 0.62)) ** 2), x + 1 + wide * Math.sqrt(1 - (row / (wide * 0.62)) ** 2), y0 - tall - row, cap);
        for (let spot = 0; spot < 4; spot++) field.rect(x - wide * 0.6 + spot * wide * 0.4, y0 - tall - 1 - hash(x, spot) * wide * 0.35, 2, 2, paint("#fff4ff"));
        lamps.push([x + 1, y0 - tall + 3, wide * 1.7, cap]);
      });
      snail(field, Math.round(long * 0.55), y0);
    } else if (kind === "town") {
      let x = 4;
      while (x < long - 12) {
        const [wide, tall] = [9 + Math.floor(random() * 10), 12 + Math.floor(random() * 34)];
        const wall = pickOf(random, paints("#e07a5f", "#5f8fc0", "#e8c170", "#7cb0a0", "#b98bc4", "#f0ead8"));
        field.rect(x, y0 - tall, wide, tall + 2, wall);
        field.rect(x + wide - 3, y0 - tall, 3, tall + 2, mix(wall, paint("#2b2f52"), 0.35));
        field.rect(x - 1, y0 - tall - 2, wide + 2, 2, mix(wall, paint("#2b2f52"), 0.5));
        if (random() > 0.6) field.rect(x + wide / 2, y0 - tall - 10, 1, 8, paint("#49506a"));
        for (let row = 0; row < (tall - 4) / 5; row++) for (let column = 0; column < (wide - 4) / 4; column++) field.rect(x + 2 + column * 4, y0 - tall + 3 + row * 5, 2, 3, random() > 0.35 ? paint("#ffe08a") : paint("#46527a"));
        lamps.push([x + wide / 2, y0 - 3, 15, paint("#ffcf6a")]);
        x += wide + (random() > 0.72 ? 11 : 1);
      }
    } else if (kind === "sea") {
      for (let x = 0; x < long; x++) if (Math.sin((x / long) * Math.PI * 2 * 26) > 0.2) field.put(x, y0 - 1, paint("#d9f6ff"));
      for (const at of [0.16, 0.44]) {
        const x = Math.round(long * at);
        for (let row = 0; row < 7; row++) field.run(x - 17 - row * 1.4, x + 17 + row * 1.4, y0 - 5 + row, row < 2 ? paint("#8fcf6a") : paint("#f3d99a"));
        if (at < 0.3) {
          for (let row = 0; row < 30; row++) field.run(x - 3 - row / 12, x + 3 + row / 12, y0 - 34 + row, Math.floor(row / 6) % 2 ? paint("#e8604a") : paint("#fff6e4"));
          field.rect(x - 3, y0 - 40, 7, 6, paint("#ffeeb0"));
          field.shape([[x - 5, y0 - 40], [x + 6, y0 - 40], [x + 0.5, y0 - 46]], paint("#b8402f"));
          lamps.push([x, y0 - 37, 20, paint("#fff0b0")]);
        } else {
          for (let row = 0; row < 20; row++) field.rect(x + Math.sin(row / 8) * 4, y0 - 4 - row, 2, 1, paint("#8a5f3c"));
          for (let leaf = 0; leaf < 7; leaf++) field.line(x + 3, y0 - 24, x + 3 + Math.cos(leaf * 0.9) * 10, y0 - 24 + Math.abs(Math.sin(leaf * 0.9)) * 6 - 3, leaf % 2 ? paint("#5fae58") : paint("#3f8a4c"), 2);
          field.rect(x - 12, y0 - 7, 7, 4, paint("#8a5a34"));
          field.rect(x - 12, y0 - 8, 7, 2, paint("#f0b93c"));
        }
      }
      for (const [at, colour] of [[0.3, "#e8604a"], [0.62, "#3f9a8a"], [0.74, "#f7b415"]] as const) boat(field, Math.round(long * at), y0, paint(colour));
      whale(field, Math.round(long * 0.87), y0);
    } else {
      every(22, (x, index) => {
        const tall = 13 + random() * 13;
        const r = 5 + random() * 3;
        field.rect(x, y0 - tall, 2, tall, paint("#fff6fb"));
        const colour = paints("#ff5d8f", "#8ee4d0", "#ffd34d", "#a58af5")[index % 4]!;
        field.disc(x + 0.5, y0 - tall, r, colour);
        for (let turn = 0; turn < 26; turn++) field.put(x + 0.5 + Math.cos(turn / 2.6) * r * (turn / 27), y0 - tall + Math.sin(turn / 2.6) * r * (turn / 27), paint("#ffffff"));
      });
      const x = Math.round(long * 0.42);
      field.rect(x, y0 - 13, 24, 14, paint("#8b5638"));
      field.rect(x - 2, y0 - 17, 28, 5, paint("#fff2f7"));
      for (let drip = 0; drip < 7; drip++) field.rect(x - 1 + drip * 4, y0 - 12, 2, 2 + (drip % 3), paint("#fff2f7"));
      field.rect(x + 9, y0 - 8, 6, 9, paint("#ff7aa5"));
      field.disc(x + 12, y0 - 19, 2.5, paint("#e8344f"));
      lamps.push([x + 12, y0 - 5, 12, paint("#ffd0a0")]);
    }
    // And something that somebody has left there.
    const first = Math.floor(hash(seed, 73) * LEFT.length);
    for (let one = 0; one < 2; one++) LEFT[(first + one * 2) % LEFT.length]!({ field, lamps, y: y0, long, random, every }, Math.round(long * (0.13 + one * 0.42 + hash(seed, 74 + one) * 0.12)));
  });
  return { kind, skin, r, long, strip, lamps, planted: 0 };
}

const pickOf = <T,>(random: () => number, of: ReadonlyArray<T>): T => of[Math.floor(random() * of.length)]!;

function cottage(field: Field, lamps: World["lamps"], x: number, y: number, wall: Paint, roof: Paint): void {
  field.rect(x, y - 13, 24, 15, wall);
  field.rect(x + 18, y - 13, 6, 15, mix(wall, paint("#7a5a6a"), 0.3));
  for (let row = 0; row < 11; row++) field.run(x - 3 + row, x + 26 - row, y - 13 - row, row % 3 ? roof : mix(roof, paint("#4a1f2a"), 0.35));
  field.rect(x + 17, y - 26, 4, 8, paint("#8d6a5a"));
  field.rect(x + 10, y - 8, 6, 9, paint("#5b3b2c"));
  for (const dx of [3, 18]) {
    field.rect(x + dx, y - 9, 4, 4, paint("#ffe08a"));
    lamps.push([x + dx + 2, y - 7, 11, paint("#ffcf6a")]);
  }
}

function mill(field: Field, x: number, y: number): void {
  for (let row = 0; row < 28; row++) field.run(x - 5 - row / 8, x + 5 + row / 8, y - 28 + row, row % 7 === 6 ? paint("#d9c5a8") : paint("#fbf0dc"));
  for (let row = 0; row < 7; row++) field.run(x - row, x + row, y - 35 + row, paint("#a8543c"));
  field.rect(x - 2, y - 7, 5, 8, paint("#6b4a34"));
  field.rect(x - 1, y - 19, 3, 4, paint("#5d7da0"));
}

function sheep(field: Field, x: number, y: number): void {
  field.oval(x, y - 3, 3.4, 2.2, paint("#fffaf0"));
  field.rect(x + 3, y - 5, 2, 3, paint("#3d3540"));
  field.put(x - 2, y - 1, paint("#3d3540"));
  field.put(x + 2, y - 1, paint("#3d3540"));
}

function camel(field: Field, x: number, y: number): void {
  const [coat, shade] = paints("#c98f55", "#9c6a3e") as [Paint, Paint];
  field.rect(x, y - 9, 13, 5, coat);
  field.oval(x + 4, y - 10, 2.6, 3, coat);
  field.oval(x + 9, y - 10, 2.6, 3, coat);
  field.line(x + 13, y - 7, x + 16, y - 12, coat, 2);
  field.rect(x + 16, y - 14, 4, 3, coat);
  for (const dx of [1, 4, 9, 12]) field.rect(x + dx, y - 4, 1, 5, shade);
}

function penguin(field: Field, x: number, y: number, seed: number): void {
  const small = seed % 3 === 2 ? 2 : 0;
  field.rect(x, y - 7 + small, 4, 7 - small, paint("#26304a"));
  field.rect(x + 1, y - 5 + small, 2, 4 - small, paint("#ffffff"));
  field.put(x + 4, y - 6 + small, paint("#f7a030"));
  field.put(x, y, paint("#f7a030"));
  field.put(x + 3, y, paint("#f7a030"));
}

function snowman(field: Field, x: number, y: number): void {
  field.disc(x, y - 4, 4.6, paint("#ffffff"));
  field.disc(x, y - 11, 3.2, paint("#ffffff"));
  field.rect(x - 3, y - 15, 7, 1, paint("#2b2f45"));
  field.rect(x - 2, y - 18, 5, 3, paint("#2b2f45"));
  field.rect(x + 2, y - 11, 3, 1, paint("#f28a30"));
  field.rect(x - 3, y - 9, 7, 1, paint("#d8483a"));
}

function snail(field: Field, x: number, y: number): void {
  field.rect(x - 8, y - 2, 19, 3, paint("#f0d9a8"));
  field.rect(x + 9, y - 6, 2, 5, paint("#f0d9a8"));
  field.put(x + 8, y - 8, paint("#f0d9a8"));
  field.put(x + 11, y - 8, paint("#f0d9a8"));
  field.disc(x - 1, y - 6, 5.4, paint("#d06a9c"));
  field.ring(x - 1, y - 6, 3, paint("#ffb5d8"));
  field.put(x - 1, y - 6, paint("#ffb5d8"));
}

function boat(field: Field, x: number, y: number, colour: Paint): void {
  field.shape([[x - 9, y - 4], [x + 10, y - 4], [x + 6, y + 1], [x - 6, y + 1]], colour);
  field.rect(x, y - 20, 1, 16, WOOD);
  field.shape([[x + 2, y - 19], [x + 10, y - 6], [x + 2, y - 6]], paint("#fffaf0"));
  field.shape([[x - 1, y - 17], [x - 1, y - 6], [x - 7, y - 6]], paint("#ffe2c4"));
}

function whale(field: Field, x: number, y: number): void {
  field.oval(x, y - 3, 13, 6, paint("#2f4f8a"));
  field.rect(x - 14, y, 30, 6, LOOKS.sea.skin[0]);
  field.line(x - 12, y - 4, x - 17, y - 9, paint("#2f4f8a"), 2);
  field.line(x - 17, y - 9, x - 21, y - 9, paint("#2f4f8a"), 2);
  field.put(x + 8, y - 4, paint("#ffffff"));
}

/** Where each cell of a ball is on its strip: worked out once for a size. */
interface Bend {
  readonly half: number;
  readonly angle: Float32Array;
  readonly deep: Int16Array;
  /** How far the light reaches there, 0 to 1. */
  readonly light: Float32Array;
}
function bendOf(r: number): Bend {
  const half = r + AIR;
  const side = half * 2 + 1;
  const [angle, deep, light] = [new Float32Array(side * side), new Int16Array(side * side), new Float32Array(side * side)];
  for (let y = -half; y <= half; y++) for (let x = -half; x <= half; x++) {
    const index = (y + half) * side + x + half;
    const far = Math.hypot(x, y);
    angle[index] = (Math.atan2(x, -y) / (Math.PI * 2) + 1) % 1;
    deep[index] = far >= half ? -1 : Math.floor(AIR + r - far);
    light[index] = clamp(0.62 + (-x * 0.55 - y * 0.6) / (r * 1.35));
  }
  return { half, angle, deep, light };
}

const SHADE = paint("#0b0a2c");
const STAY = 70;
/** How long a piece of the sky is. */
const PIECE = 96;
const bends = new Map<number, Bend>();
const bent = (r: number): Bend => {
  let bend = bends.get(r);
  if (!bend) {
    bends.set(r, (bend = bendOf(r)));
    if (bends.size > 4) bends.delete(bends.keys().next().value!);
  }
  return bend;
};
const HOP = 4.4;

class Worlds implements Show {
  day: number;
  private t = 0;
  private turn = 0;
  private spin = 0;
  private world: World;
  private next: World | undefined;
  private hop = -1;
  private stay = STAY;
  private count: number;
  private edits: number | undefined;
  private readonly actor: Actor;
  private readonly deep: Pieces<Field>;
  private readonly r: number;
  /** Where the glove stands. */
  private readonly at: { readonly x: number; readonly y: number };
  private comet = { from: -9, y: 40, side: 1 };
  private sprouts: Array<{ readonly x: number; readonly seed: number; age: number }> = [];

  constructor(
    private readonly size: Size,
    glove: Glove,
    private readonly seed: number,
    day?: number,
  ) {
    this.day = day ?? 0.7 + hash(seed, 77) * 0.1;
    const { width, height } = size;
    this.r = Math.round(clamp(Math.min(width * 0.42, height * 0.36), 46, 104));
    this.at = { x: Math.round(width * 0.5), y: Math.round(height - this.r * 1.62) };
    this.count = 5 + Math.floor(hash(seed, 1) * 600);
    this.world = this.made(this.count);
    this.actor = new Actor(
      glove,
      [
        { mood: "habit", for: 1 },
        { mood: "read", for: 9 },
        { mood: "wiggle", for: 2 },
        { mood: "yoyo", for: 5.6 },
        { mood: "stretch", for: 1.7 },
        { mood: "hammer", for: 4.7 },
        { mood: "sleep", for: 16, odds: 0.6 },
        { mood: "glance", for: 1.6 },
      ],
      { x: this.at.x, seed },
    );
    this.deep = new Pieces((index) => this.space(index), Math.ceil(width / PIECE) + 4);
  }

  private made(count: number): World {
    return worldOf(KINDS[kindAt(count, KINDS.length, this.seed)]!, Math.round(this.r * (0.8 + hash(count, this.seed + 2) * 0.32)), this.seed * 7 + count);
  }
  /** How far it has come, in worlds. */
  private get gone(): number {
    return this.count + (this.hop < 0 ? 0 : ease(this.hop, 0.08, 0.98));
  }

  /** What is too far off to move much: the dark, and the clouds that shine in it. */
  private space(index: number): Field {
    const { height } = this.size;
    return picture(PIECE, height, (field) => {
      field.sky([{ at: 0, paint: paint("#0b0a26") }, { at: 0.5, paint: paint("#191440") }, { at: 1, paint: paint("#2b1a52") }]);
      const hues = [paints("#c2478f", "#ff9a7a"), paints("#2f7fc0", "#7de0e8"), paints("#7a46c8", "#e08af0"), paints("#2f9a7a", "#b0f0a0"), paints("#c07a2f", "#ffe08a")];
      for (let y = 0; y < height; y++) for (let column = 0; column < PIECE; column++) {
        const x = column + index * PIECE;
        const lane = cloudy(x / 70, y / 52, this.seed) * 0.62 + cloudy(x / 27, y / 22, this.seed + 1) * 0.27 + cloudy(x / 9, y / 8, this.seed + 2) * 0.11;
        const thick = clamp((lane - 0.5) * 3.2);
        const level = Math.floor(thick * 6 + hash(x, y) * 0.9) / 6;
        if (level <= 0) continue;
        const which = Math.floor(clamp(cloudy(x / 150, y / 100, this.seed + 4) + (hash(x, y + 7) - 0.5) * 0.09, 0, 0.999) * 5);
        field.tint(column, y, hues[which]![0]!, level * 0.5);
        if (thick > 0.62 && hash(x + 1, y) < (thick - 0.62) * 1.7) field.tint(column, y, hues[which]![1]!, 0.4);
      }
    });
  }

  get glove() {
    return { x: this.at.x, y: this.at.y };
  }

  poke(): void {
    if (this.hop < 0) this.actor.act("five");
  }

  go(moment: Moment): void {
    const { dt, work, say } = moment;
    this.t = moment.t;
    this.day += dt / 460;
    this.stay -= dt;
    if (this.stay < 0 && this.hop < 0) {
      this.hop = 0;
      this.next = this.made(this.count + 1);
      this.actor.act("stretch");
      say("leap");
    }
    if (this.hop >= 0) {
      this.hop += dt / HOP;
      if (this.hop >= 1) {
        this.world = this.next!;
        this.count++;
        this.next = undefined;
        this.sprouts = [];
        this.turn = 0;
        this.hop = -1;
        this.stay = STAY + hash(this.seed, Math.floor(this.t)) * 40;
        this.actor.act("land");
      }
    }
    // It stands on top: what it would walk, the world goes round under it.
    const before = this.actor.x;
    this.actor.go(moment);
    const gone = this.actor.x - before;
    this.actor.x = this.at.x;
    if (this.hop < 0) {
      if (this.actor.mood === "idle" && !this.actor.walking && this.wander === undefined && hash(this.seed, Math.floor(this.t * 2)) > 0.55) this.wander = { until: this.t + 5 + hash(this.seed, Math.floor(this.t)) * 9, side: hash(this.seed, Math.floor(this.t / 40)) > 0.35 ? 1 : -1 };
      if (this.wander) {
        this.actor.stroll(this.wander.side as 1 | -1);
        if (this.t > this.wander.until) {
          this.wander = undefined;
          this.actor.act("idle", 0.4);
        }
      }
      const speed = this.wander ? this.wander.side * this.actor.pace : 0;
      this.spin += (speed - this.spin) * Math.min(1, dt * 9);
      this.turn += (this.spin * dt + gone) / this.world.long;
    }
    if (this.edits !== undefined && work.edits > this.edits) for (let index = this.edits; index < Math.min(work.edits, this.edits + 6); index++) this.plant(index, say);
    this.edits = work.edits;
    for (const sprout of this.sprouts) sprout.age += dt;
    if (this.t - this.comet.from > 16 && hash(this.seed, Math.floor(this.t)) > 0.94) {
      this.comet = { from: this.t, y: 14 + hash(this.seed, Math.floor(this.t) + 1) * this.size.height * 0.4, side: hash(this.seed, Math.floor(this.t) + 2) > 0.5 ? 1 : -1 };
      say("comet", { side: -this.comet.side * 0.7, loud: 0.5 });
    }
  }
  private wander: { until: number; side: number } | undefined;

  /** A file was changed: something grows beside the glove. */
  private plant(seed: number, say: Moment["say"]): void {
    const { long } = this.world;
    this.sprouts.push({ x: Math.round(wrap(this.turn * long + (hash(seed, 3) - 0.5) * long * 0.36, long)), seed, age: 0 });
    if (this.sprouts.length > 90) this.sprouts.shift();
    say("sprout", { step: seed % 5, loud: 0.6, side: hash(seed, 3) - 0.5 });
  }

  private ball(field: Field, world: World, cx: number, cy: number, turn: number, sprouts: Worlds["sprouts"]): void {
    const { half, angle, deep, light } = bent(world.r);
    if (cx + half < 0 || cx - half > field.width || cy - half > field.height) return;
    const { long, strip } = world;
    // What grew, and what moves, goes on to a copy of the strip.
    const live = this.live(world, sprouts);
    const look = LOOKS[world.kind];
    // The air round it, thin.
    for (let ring = 0; ring < 3; ring++) this.halo(field, cx, cy, world.r + 5 + ring * 5, look.air, 0.2 - ring * 0.055);
    const side = half * 2 + 1;
    for (let y = Math.max(-half, -cy); y <= Math.min(half, field.height - 1 - cy); y++) for (let x = Math.max(-half, -cx); x <= Math.min(half, field.width - 1 - cx); x++) {
      const index = (y + half) * side + x + half;
      const row = deep[index]!;
      if (row < 0) continue;
      let column = Math.floor((angle[index]! + turn) * long) % long;
      if (column < 0) column += long;
      const colour = live.cells[Math.min(strip.height - 1, row) * long + column]!;
      if (!colour) continue;
      const lit = light[index]!;
      const level = Math.floor((1 - lit) * 5 + hash(x & 3, y & 3) * 0.8) / 5;
      field.put(cx + x, cy + y, row > AIR + world.r * 0.84 ? colour : mix(colour, SHADE, level * 0.72));
    }
    for (const [x, y, r, colour] of world.lamps) {
      const a = (x / long - turn) * Math.PI * 2;
      const far = world.r + AIR - y;
      field.glow(cx + Math.sin(a) * far, cy - Math.cos(a) * far, r * (0.94 + 0.06 * Math.sin(this.t * 5 + x)), colour, 0.42);
    }
  }

  private readonly scratch = new Map<number, Field>();
  private live(world: World, sprouts: Worlds["sprouts"]): Field {
    let field = this.scratch.get(world.long);
    if (!field) this.scratch.set(world.long, (field = new Field(world.long, world.strip.height)));
    field.cells.set(world.strip.cells);
    for (const { x, seed, age } of sprouts) blossom(field, x, AIR, seed, LIKE[world.kind] ?? world.kind, ease(age, 0, 1.6));
    const { t } = this;
    if (world.kind === "green") {
      const [x, y] = [Math.round(world.long * 0.78), AIR - 26];
      for (let arm = 0; arm < 4; arm++) {
        const angle = t * 0.7 + (arm * Math.PI) / 2;
        for (let step = 2; step < 17; step++) {
          field.put(x + Math.cos(angle) * step, y + Math.sin(angle) * step, WOOD);
          if (step > 4) for (let w = 1; w < 4; w++) field.put(x + Math.cos(angle) * step - Math.sin(angle) * w, y + Math.sin(angle) * step + Math.cos(angle) * w, w === 3 ? paint("#d9c5a8") : paint("#fff8e8"));
        }
      }
      smoke(field, Math.round(world.long * 0.3) + 19, AIR - 27, t);
      for (let index = 0; index < 5; index++) butterfly(field, world.long * 0.1 * index + Math.sin(t * 0.6 + index) * 14 + 30, AIR - 12 - Math.abs(Math.sin(t * 0.9 + index * 2)) * 16, t + index, index);
    } else if (world.kind === "sea") {
      const x = Math.round(world.long * 0.87);
      const spout = wrap(t, 6);
      if (spout < 1.6) for (let drop = 0; drop < 14; drop++) field.put(x + 2 + (hash(drop, 1) - 0.5) * spout * 9, AIR - 10 - Math.sin((spout / 1.6) * Math.PI) * 11 + hash(drop, 2) * 7, paint("#e9fbff"));
      for (let gull = 0; gull < 4; gull++) {
        const [gx, gy] = [wrap(t * 7 + gull * 70, world.long - 4), AIR - 38 - Math.sin(t + gull) * 6];
        field.put(gx, gy, paint("#ffffff"));
        for (const d of [-1, 1]) field.put(gx + d, gy + (Math.sin(t * 7 + gull) > 0 ? -1 : 1), paint("#ffffff"));
      }
    } else if (world.kind === "spores") {
      for (let index = 0; index < 34; index++) field.put(wrap(hash(index, 1) * world.long + Math.sin(t * 0.5 + index) * 8, world.long - 1), AIR - 4 - wrap(hash(index, 2) * 55 + t * 3, 55), [paint("#c9fff0"), paint("#ffd0f0"), paint("#fff0a8")][index % 3]!);
    } else if (world.kind === "ice") {
      for (let index = 0; index < 40; index++) field.put(wrap(hash(index, 1) * world.long + Math.sin(t + index) * 4, world.long - 1), wrap(hash(index, 2) * AIR + t * 8, AIR), paint("#ffffff"));
    } else if (world.kind === "volcano") {
      for (const [at, big] of [[0.22, 44], [0.6, 34], [0.84, 26]] as const) for (let spark = 0; spark < 15; spark++) {
        const age = wrap(t * 0.6 + hash(spark, big), 1);
        const x = Math.round(world.long * at) + (hash(spark, 2) - 0.5) * age * 44;
        field.rect(x, AIR - big - Math.sin(age * Math.PI) * 17 * hash(spark, 3) + age * age * 9, 1 + (spark % 3 === 0 ? 1 : 0), 1, age < 0.5 ? paint("#ffe27a") : paint("#ff7a3c"));
      }
    } else if (world.kind === "music") {
      for (let note = 0; note < 12; note++) {
        const up = wrap(t * 5 + note * 9, 54);
        const x = wrap(note * 53 + Math.sin(t + note) * 7, world.long - 6);
        const colour = paints("#6fd0f0", "#ff8ac0", "#a5e07a", "#ffd34d")[note % 4]!;
        field.rect(x, AIR - 4 - up, 2, 2, colour);
        field.rect(x + 2, AIR - 9 - up, 1, 6, colour);
      }
    } else if (world.kind === "books") {
      // Those that have been read fly.
      for (let book = 0; book < 6; book++) {
        const [x, y] = [wrap(t * 9 + book * 97, world.long - 12) + 4, AIR - 46 + Math.sin(t + book * 2) * 7];
        const flap = Math.sin(t * 8 + book) * 3;
        field.line(x, y, x - 5, y - flap, paint("#fff8e6"), 2);
        field.line(x, y, x + 5, y - flap, paint("#fff8e6"), 2);
        field.rect(x, y, 1, 2, paint("#c9504a"));
      }
    } else if (world.kind === "garden") {
      for (let index = 0; index < 9; index++) butterfly(field, world.long * 0.1 * index + Math.sin(t * 0.6 + index) * 14 + 30, AIR - 14 - Math.abs(Math.sin(t * 0.9 + index * 2)) * 26, t + index, index);
    } else if (world.kind === "town") {
      for (let car = 0; car < 7; car++) {
        const x = wrap(car * 61 + t * (car % 2 ? 13 : -11), world.long - 8);
        field.rect(x, AIR - 2, 6, 2, paints("#e8344f", "#ffd34d", "#5fc0e8")[car % 3]!);
        field.rect(x + 1, AIR - 4, 4, 2, paint("#dff2ff"));
      }
    }
    return field;
  }

  private halo(field: Field, cx: number, cy: number, r: number, colour: Paint, share: number): void {
    for (let dy = -r; dy <= r; dy++) {
      const half = Math.sqrt(r * r - dy * dy);
      for (let x = Math.round(cx - half); x <= cx + half; x++) field.tint(x, cy + dy, colour, share);
    }
  }

  paint(field: Field, away: boolean): void {
    const { width, height } = field;
    const { t, at, gone } = this;
    const drift = this.turn * 0.04 + t * 0.0012 + gone * 0.55;
    for (const [piece, x] of this.deep.between(drift * width * 0.6, width, PIECE)) field.lay(piece, x, 0);
    stars(field, t, 1, { seed: this.seed, every: 210, drift: -drift });
    this.neighbours(field, drift);
    this.passing(field);
    // Its middle is as far under the glove as it is large.
    const top = (world: World) => at.y + world.r;
    if (this.hop < 0) this.ball(field, this.world, at.x, top(this.world), this.turn, this.sprouts);
    else {
      const share = ease(this.hop, 0.12, 0.94);
      this.ball(field, this.world, Math.round(at.x - share * width * 0.95), Math.round(top(this.world) + share * height * 0.9), this.turn - share * 0.2, this.sprouts);
      this.ball(field, this.next!, Math.round(at.x + (1 - share) * width * 0.95), Math.round(top(this.next!) - (1 - share) * height * 0.75), (1 - share) * 0.2, []);
      for (let index = 0; index < 26; index++) {
        const speed = Math.sin(clamp(this.hop) * Math.PI);
        const [x, y] = [wrap(hash(index, 90) * width - this.hop * 900, width), wrap(hash(index, 91) * height + this.hop * 500, height)];
        for (let step = 0; step < speed * 16; step++) field.tint(x + step * 1.6, y - step, paint("#dfe8ff"), 0.5 * (1 - step / 18));
      }
    }
    if (away) return;
    if (this.hop < 0) return this.actor.paint(field, at.y + 1);
    // Crouched, off, over and over, and down again.
    const up = clamp((this.hop - 0.16) / 0.78);
    const high = Math.sin(up * Math.PI) * height * 0.27;
    const pose = up <= 0 ? { stand: -7, squash: 3, eyes: "squint" as const } : up >= 1 ? { stand: -6, squash: 3 } : { lift: 1, eyes: "wide" as const, mouth: "o" as const, thumb: "hi" as const, spin: (up > 0.18 && up < 0.82 ? Math.floor(up * 14) % 4 : 0) as 0 | 1 | 2 | 3 };
    this.actor.paint(field, at.y + 1 - high, { x: at.x + Math.sin(up * Math.PI) * 14, pose });
  }

  /** Others like it, too far to visit yet. */
  private neighbours(field: Field, drift: number): void {
    const { width, height } = field;
    const { t, seed } = this;
    // The large ones, one after the other.
    const large = drift * 0.9;
    for (let index = Math.floor(large - 0.4); index < large + 1.5; index++) {
      const r = Math.round(Math.min(36, width * 0.12) * (0.7 + hash(index, seed + 9) * 0.5));
      giant(field, kindAt(index, GIANTS, seed + 8), Math.round((index + 0.3 - large) * width), Math.round(height * (0.2 + hash(index, seed + 10) * 0.16)), r, t, index);
    }
    // And smaller ones, nearer.
    const little = drift * 1.7;
    for (let one = Math.floor((little - 0.2) * 3); one < (little + 1.2) * 3; one++) {
      const index = wrap(one, 3);
      const kind = KINDS[kindAt(one, KINDS.length, seed + 11)]!;
      const small = 4 + Math.floor(hash(one, 7) * 9);
      const [px, py] = [Math.round((one / 3 + hash(one, 5) * 0.2 - little) * width), Math.round(height * (0.08 + hash(one, 6) * 0.42) + Math.sin(t * 0.3 + one) * 3)];
      const { skin, air } = LOOKS[kind];
      field.glow(px, py, small + 6, air, 0.35);
      for (let dy = -small; dy <= small; dy++) {
        const half = Math.sqrt(small * small - dy * dy);
        for (let dx = -Math.floor(half); dx <= half; dx++) field.put(px + dx, py + dy, mix(cloudy((dx + t * 2) / 4 + 60, dy / 3 + 60, one) > 0.5 ? skin[0] : skin[1], SHADE, Math.floor(clamp(0.35 + (dx * 0.7 + dy * 0.6) / small) * 4) / 5.5));
      }
      if (kind === "green" || kind === "spores") for (let tree = 0; tree < 5; tree++) {
        const angle = -1.4 + tree * 0.55 + t * 0.05;
        field.line(px + Math.sin(angle) * small, py - Math.cos(angle) * small, px + Math.sin(angle) * (small + 4), py - Math.cos(angle) * (small + 4), skin[1]);
      }
      // A moon of its own.
      const angle = t * 0.4 + index * 2;
      if (index !== 1) field.disc(px + Math.cos(angle) * (small + 7), py + Math.sin(angle) * (small + 7) * 0.4, 1.2, paint("#e4dcf5"));
    }
  }

  private passing(field: Field): void {
    const { t, comet } = this;
    const gone = t - comet.from;
    if (gone < 7) {
      const x = comet.side > 0 ? gone * field.width * 0.18 - 30 : field.width + 30 - gone * field.width * 0.18;
      const y = comet.y + gone * 7;
      for (let step = 0; step < 58; step++) {
        const wide = 1 + step / 12;
        for (let row = -wide; row <= wide; row++) if (hash(step + Math.floor(t * 12), Math.round(row)) > step / 60) field.tint(x - comet.side * step, y - step * 0.22 + row, step < 12 ? paint("#ffffff") : paint("#8fe0ff"), 0.75 * (1 - step / 60));
      }
      field.disc(x, y, 2, paint("#ffffff"));
      field.glow(x, y, 13, paint("#bfefff"), 0.7);
    }
    // Somebody else is out for a drive, or at work, or has caught something.
    const every = 46;
    const round = Math.floor((t + 28) / every);
    const trip = wrap(t + 28, every);
    if (trip > 30) return;
    const [x, y] = [(trip / 30) * (field.width + 260) - 130, field.height * (0.16 + hash(round, this.seed) * 0.12) + Math.sin(t * 1.1) * 7];
    const kind = kindAt(round, 5, this.seed + 12);
    if (kind === 0) {
      field.oval(x, y - 3, 6, 5, paint("#bff5ff"));
      field.oval(x, y - 3, 2, 3, paint("#7ddf8a"));
      field.put(x - 1, y - 4, paint("#1c2340"));
      field.put(x + 1, y - 4, paint("#1c2340"));
      field.oval(x, y + 1, 12, 3, paint("#9aa3c4"));
      field.oval(x, y, 10, 1.4, paint("#dfe5fa"));
      for (let lamp = 0; lamp < 5; lamp++) field.put(x - 8 + lamp * 4, y + 2, (lamp + Math.floor(t * 5)) % 3 ? paint("#ffd34d") : paint("#ff6f61"));
    } else if (kind === 1) station(field, x, y, t);
    else if (kind === 2) skyWhale(field, x, y, t, hourAt(0.8));
    else if (kind === 3) angler(field, x, y, t, round);
    else {
      // The night express, on no rails at all.
      for (let coach = 0; coach < 6; coach++) {
        const [cx, cy] = [x + 50 - coach * 21, y + Math.sin(t * 1.4 - coach * 0.6) * 5];
        field.rect(cx, cy, 19, 9, coach ? paint("#4a5ac0") : paint("#c9405a"));
        field.rect(cx, cy, 19, 1, paint("#c0ccff"));
        for (let pane = 0; pane < 4; pane++) field.rect(cx + 2 + pane * 4, cy + 3, 3, 3, paint("#ffe9a0"));
        if (!coach) {
          field.rect(cx + 14, cy - 5, 3, 5, paint("#e8b84a"));
          field.glow(cx + 20, cy + 5, 14, paint("#fff0b8"), 0.8);
        }
        for (let star = 0; star < 3; star++) field.put(cx + hash(star, Math.floor(t * 6)) * 19, cy + 11 + hash(star, 2) * 5, paint("#ffe9a0"));
      }
    }
  }
}

function smoke(field: Field, x: number, y: number, t: number): void {
  for (let index = 0; index < 5; index++) {
    const age = wrap(t * 0.5 + index / 5, 1);
    field.disc(x + Math.sin(t + index) * 2 + age * 5, y - age * 20, 1 + age * 2.4, mix(paint("#ffffff"), paint("#8a86a8"), age));
  }
}

function butterfly(field: Field, x: number, y: number, t: number, seed: number): void {
  const colour = paints("#ffb03c", "#7dc8ff", "#ff8ac0")[seed % 3]!;
  const open = Math.sin(t * 13) > 0;
  field.put(x, y, paint("#3a2c40"));
  field.put(x - 1, y - 1, colour);
  if (open) field.put(x + 1, y - 1, colour);
  if (open) field.put(x - 1, y, colour);
}

export const WORLDS: Scene<"worlds"> = {
  id: "worlds",
  name: "Small worlds",
  about: "One little planet after the other, and none that was there before: of books, of cheese, of clocks, each with somebody living on it.",
  work: "Something grows for every file that is changed.",
  begin: (size, glove, seed, day) => new Worlds(size, glove, seed, day),
};
