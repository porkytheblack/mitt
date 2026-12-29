import { dice, hash, mix, paint, paints, picture, rough, type Field, type Paint } from "./field";

// Rooms with somebody in them, each a hundred cells wide and open to the
// front: the floors of the tower, and of any other house one looks into.

export const WIDE = 112;
export type Lamp = readonly [x: number, y: number, r: number, colour: Paint];
export interface Floor {
  readonly field: Field;
  readonly tall: number;
  readonly lamps: ReadonlyArray<Lamp>;
  readonly kind: Room;
  readonly seed: number;
}
export type Room = "flats" | "bakery" | "greenhouse" | "library" | "clock" | "bath" | "music" | "cats" | "lab" | "arcade" | "tea" | "tank" | "stars" | "laundry" | "theatre" | "pool" | "woods" | "post" | "ghosts" | "beach" | "skaters";
export const ROOMS: ReadonlyArray<Room> = ["bakery", "flats", "library", "greenhouse", "clock", "cats", "tea", "bath", "music", "laundry", "lab", "arcade", "tank", "stars", "theatre", "pool", "woods", "post", "ghosts", "beach", "skaters"];

const BRICK: ReadonlyArray<ReadonlyArray<Paint>> = [paints("#d9775a", "#f09a78", "#a85443"), paints("#e8c07a", "#ffdf9f", "#b98a55"), paints("#6f9fb8", "#97c5d8", "#4d7690"), paints("#8fb07a", "#b8d49a", "#658557"), paints("#b58ac0", "#d5b0dc", "#83609a"), paints("#efe4cf", "#fffaf0", "#c0ab96")];
const WOOD = paints("#a06a3e", "#c48d57", "#744a2c") as [Paint, Paint, Paint];
const INK = paint("#3a2b36");
const WARM = paint("#ffd58a");
const pick = <T,>(random: () => number, of: ReadonlyArray<T>): T => of[Math.floor(random() * of.length)]!;

/** Somebody small: they stand on row `y`. */
function person(field: Field, x: number, y: number, seed: number, arms = false): void {
  const skin = paints("#f0c09a", "#8f5e40", "#d79b6c", "#5e3c2c")[seed & 3]!;
  field.rect(x, y - 5, 4, 4, paints("#e8604a", "#4a78bf", "#f0b83c", "#58a070", "#9a68c0")[seed % 5]!);
  field.rect(x, y - 1, 1, 2, INK);
  field.rect(x + 3, y - 1, 1, 2, INK);
  field.rect(x, y - 9, 4, 4, skin);
  field.rect(x, y - 10, 4, 2, paints("#3a2620", "#d9a14a", "#7a4028", "#dcd6d0")[(seed >> 2) & 3]!);
  field.put(x + 3, y - 7, INK);
  if (arms) field.rect(x + 4, y - 5, 2, 1, skin);
}

export function floorOf(kind: Room, seed: number): Floor {
  const random = dice(seed * 17 + 5);
  const lamps: Lamp[] = [];
  const tall = kind === "tank" || kind === "clock" || kind === "library" ? 38 : 32;
  const [wall, light, shade] = BRICK[Math.floor(random() * BRICK.length)]! as [Paint, Paint, Paint];
  const field = picture(WIDE, tall, (field) => {
    // The shell, and a room open to the front.
    field.rect(0, 0, WIDE, tall, wall);
    for (let y = 2; y < tall; y += 4) {
      field.run(0, WIDE, y, mix(wall, shade, 0.5));
      for (let x = (y % 8 ? 0 : 5) + 2; x < WIDE; x += 10) field.rect(x, y - 3, 1, 3, mix(wall, shade, 0.5));
    }
    field.rect(0, 0, WIDE, 2, light);
    field.rect(0, tall - 3, WIDE, 3, shade);
    field.rect(WIDE - 7, 0, 7, tall, mix(wall, shade, 0.6));
    const [x0, y0, wide, high] = [6, 5, WIDE - 14, tall - 9];
    const foot = y0 + high;
    const room = (back: string, lower: string) => {
      field.rect(x0 - 1, y0 - 1, wide + 2, high + 2, INK);
      field.rect(x0, y0, wide, high, paint(back));
      field.rect(x0, foot - 6, wide, 6, paint(lower));
      field.rect(x0, foot - 1, wide, 1, WOOD[0]);
    };
    const lamp = (x: number, down = 3) => {
      field.rect(x, y0, 1, down, INK);
      field.rect(x - 1, y0 + down, 3, 2, paint("#fff0b8"));
      lamps.push([x, y0 + down + 2, 20, WARM]);
    };
    if (kind === "flats") {
      for (let flat = 0; flat < 4; flat++) {
        const x = x0 + flat * 25;
        const lit = random() > 0.3;
        field.rect(x, y0 + 2, 21, high - 5, INK);
        field.rect(x + 1, y0 + 3, 19, high - 7, lit ? paint("#ffe2a0") : paint("#4a5a80"));
        if (lit) {
          lamps.push([x + 10, y0 + 9, 17, WARM]);
          const what = Math.floor(random() * 4);
          if (what === 0) person(field, x + 7, foot - 3, Math.floor(random() * 40));
          else if (what === 1) {
            field.rect(x + 3, foot - 8, 13, 4, paint("#7a9fd0"));
            field.rect(x + 3, foot - 10, 4, 3, paint("#ffffff"));
          } else if (what === 2) {
            field.rect(x + 9, foot - 9, 2, 5, WOOD[2]);
            field.disc(x + 10, foot - 12, 3.4, paint("#4f9a55"));
          } else for (let book = 0; book < 6; book++) field.rect(x + 3 + book * 2, y0 + 8, 1, 5, paints("#d8574a", "#4a78bf", "#f0b83c")[book % 3]!);
        }
        field.rect(x + 10, y0 + 2, 1, high - 5, INK);
        if (random() > 0.35) {
          // A balcony, with pots.
          field.rect(x - 1, foot - 5, 23, 5, mix(light, wall, 0.4));
          field.rect(x - 1, foot - 5, 23, 1, light);
          for (let pot = 0; pot < 5; pot++) {
            field.rect(x + 1 + pot * 4, foot - 7, 2, 2, paint("#5a9a4e"));
            field.put(x + 1 + pot * 4, foot - 8, paints("#ff7a8a", "#ffd34d", "#ffffff")[(pot + flat) % 3]!);
          }
        }
      }
    } else if (kind === "bakery") {
      room("#ffe6bb", "#e0a878");
      lamp(24);
      lamp(76);
      field.rect(14, foot - 10, 34, 10, WOOD[0]);
      field.rect(13, foot - 11, 36, 2, WOOD[1]);
      for (let loaf = 0; loaf < 6; loaf++) {
        field.oval(17 + loaf * 5, foot - 13, 2.2, 1.6, loaf % 2 ? paint("#c9803e") : paint("#e8a85a"));
      }
      person(field, 28, foot - 11, 3);
      field.rect(27, foot - 23, 6, 2, paint("#ffffff"));
      field.rect(28, foot - 25, 4, 2, paint("#ffffff"));
      person(field, 56, foot, 14, true);
      // The oven.
      field.rect(74, foot - 18, 24, 18, paint("#9a5a48"));
      field.oval(86, foot - 7, 8, 6, INK);
      field.oval(86, foot - 5, 6, 4, paint("#ff8a3c"));
      field.oval(86, foot - 4, 3, 2, paint("#ffe27a"));
      lamps.push([86, foot - 6, 18, paint("#ff9a4c")]);
      // An awning over the front.
      for (let x = 0; x < WIDE; x++) for (let y = 0; y < 6 - (Math.floor(x / 7) % 2 ? 0 : 0); y++) if (y < 4 || Math.abs((x % 7) - 3) < 5 - y) field.put(x, y + 1, Math.floor(x / 7) % 2 ? paint("#ffffff") : paint("#e8604a"));
    } else if (kind === "greenhouse") {
      room("#c5ecdf", "#7a5a40");
      for (let x = x0; x < x0 + wide; x += 12) field.rect(x, y0, 1, high, paint("#ffffff"));
      field.rect(x0, y0 + 8, wide, 1, paint("#ffffff"));
      for (let plant = 0; plant < 15; plant++) {
        const [x, size] = [x0 + 4 + plant * 6.4, 5 + random() * 13];
        const green = pick(random, paints("#3f8a4c", "#62ae52", "#8fcf62", "#2f6f5a"));
        for (let leaf = 0; leaf < 7; leaf++) field.line(x, foot - 5, x + (leaf - 3) * 1.7, foot - 5 - size * (1 - Math.abs(leaf - 3) * 0.17), leaf % 2 ? green : mix(green, paint("#d9f0a0"), 0.35));
        if (random() > 0.5) field.disc(x, foot - 6 - size, 1.4, pick(random, paints("#ff6f8a", "#ffb03c", "#ffffff", "#c48af0")));
      }
      person(field, 52, foot, 7);
    } else if (kind === "library") {
      room("#6a4634", "#4f3226");
      for (let shelf = 0; shelf < 3; shelf++) {
        const y = y0 + 2 + shelf * 8;
        for (let x = x0 + 2; x < x0 + wide - 26; ) {
          const [w, h] = [1 + Math.floor(random() * 2), 4 + Math.floor(random() * 3)];
          if (random() > 0.06) field.rect(x, y + 7 - h, w, h, pick(random, paints("#d8574a", "#4a86bf", "#f0c04c", "#5fa070", "#a06ac0", "#f3e8d0", "#c97a3c")));
          x += w + (random() > 0.9 ? 2 : 0);
        }
        field.rect(x0, y + 7, wide - 24, 1, WOOD[1]);
      }
      for (let rung = 0; rung < 8; rung++) field.rect(62, y0 + 3 + rung * 3.4, 6, 1, WOOD[1]);
      field.line(62, y0, 62, foot, WOOD[1]);
      field.line(68, y0, 68, foot, WOOD[1]);
      person(field, 63, y0 + 17, 10);
      field.rect(86, foot - 8, 13, 8, paint("#b0463f"));
      field.rect(96, foot - 15, 4, 15, paint("#8a3432"));
      person(field, 88, foot - 4, 6);
      field.rect(82, foot - 15, 1, 15, INK);
      field.shape([[79, foot - 14], [87, foot - 14], [85, foot - 19], [81, foot - 19]], paint("#ffe2a0"));
      lamps.push([83, foot - 14, 24, WARM]);
    } else if (kind === "clock") {
      field.disc(WIDE / 2, tall / 2, 16.5, INK);
      field.disc(WIDE / 2, tall / 2, 15, paint("#fff6dc"));
      for (let hour = 0; hour < 12; hour++) field.rect(WIDE / 2 + Math.sin((hour * Math.PI) / 6) * 12.5 - (hour % 3 ? 0 : 0.5), tall / 2 - Math.cos((hour * Math.PI) / 6) * 12.5 - 0.5, hour % 3 ? 1 : 2, hour % 3 ? 1 : 2, INK);
      lamps.push([WIDE / 2, tall / 2, 26, paint("#fff0c0")]);
      for (const x of [15, 88]) {
        field.oval(x + 3, 16, 5.5, 9, INK);
        field.rect(x - 2, 16, 11, 14, INK);
        field.oval(x + 3, 16, 4.5, 8, paint("#ffd58a"));
        field.rect(x - 1, 16, 9, 13, paint("#ffd58a"));
        field.rect(x + 3, 8, 1, 21, INK);
      }
    } else if (kind === "cats") {
      room("#f6d6d8", "#c98a94");
      lamp(56, 2);
      for (const [x, y, w] of [[14, 14, 24], [44, 20, 18], [68, 13, 28]] as const) field.rect(x, y, w, 2, WOOD[0]);
      for (const [x, y, colour, how] of [[18, 14, "#f0a04a", 0], [29, 14, "#3d3846", 1], [49, 20, "#ffffff", 0], [74, 13, "#a8a4b0", 1], [86, 13, "#f0a04a", 0], [24, foot, "#ffffff", 0], [62, foot, "#3d3846", 0]] as const) cat(field, x, y, paint(colour), how === 1);
      field.rect(83, foot - 12, 14, 12, paint("#d9b890"));
      field.oval(90, foot - 5, 4, 4, INK);
      field.disc(40, foot - 2, 2, paint("#e8604a"));
    } else if (kind === "bath") {
      room("#bfe4ec", "#7ab8c8");
      for (let y = y0; y < foot - 6; y += 4) for (let x = x0 + (y % 8 ? 0 : 2); x < x0 + wide; x += 4) field.put(x, y, paint("#e2f6fa"));
      lamp(30);
      field.rect(20, foot - 9, 34, 7, paint("#ffffff"));
      field.rect(18, foot - 10, 38, 2, paint("#e2eaf0"));
      for (let foam = 0; foam < 9; foam++) field.disc(23 + foam * 3.6, foot - 11 - hash(seed, foam) * 2, 2.2, paint("#ffffff"));
      person(field, 26, foot - 8, 5);
      field.rect(66, y0 + 3, 11, 12, paint("#dff6ff"));
      field.ring(71, y0 + 9, 7, WOOD[1]);
      field.rect(66, foot - 7, 12, 7, paint("#f4f7f9"));
      field.rect(88, foot - 12, 7, 5, paint("#f7b415"));
      field.rect(93, foot - 14, 4, 4, paint("#f7b415"));
      field.rect(97, foot - 13, 2, 1, paint("#e8604a"));
    } else if (kind === "music") {
      room("#4b3a6a", "#2f2548");
      lamps.push([32, y0 + 4, 24, paint("#ff7ac0")], [80, y0 + 4, 24, paint("#6fc8ff")]);
      field.rect(14, foot - 14, 24, 11, paint("#26202e"));
      field.rect(14, foot - 9, 24, 3, paint("#ffffff"));
      for (let key = 0; key < 8; key++) field.rect(16 + key * 3, foot - 9, 1, 2, INK);
      person(field, 40, foot, 9);
      field.disc(62, foot - 5, 5, paint("#e8604a"));
      field.disc(62, foot - 5, 3.4, paint("#fff0dc"));
      field.rect(54, foot - 13, 7, 1, paint("#ffd34d"));
      field.rect(66, foot - 15, 7, 1, paint("#ffd34d"));
      person(field, 60, foot - 8, 13);
      field.disc(86, foot - 6, 4, paint("#c9803e"));
      field.disc(86, foot - 11, 3, paint("#c9803e"));
      field.line(86, foot - 13, 86, foot - 22, WOOD[2]);
      person(field, 90, foot, 16);
    } else if (kind === "laundry") {
      room("#dbe8f2", "#93a9be");
      for (let machine = 0; machine < 5; machine++) {
        const x = 11 + machine * 14;
        field.rect(x, foot - 14, 12, 14, paint("#f7fafc"));
        field.rect(x, foot - 14, 12, 3, paint("#c3d0dc"));
        field.disc(x + 6, foot - 5, 4, paint("#7f93a8"));
      }
      field.line(8, y0 + 3, 100, y0 + 5, INK);
      for (let shirt = 0; shirt < 8; shirt++) {
        const colour = pick(random, paints("#e8604a", "#ffffff", "#5f9fd0", "#f7c04c", "#8fc07a"));
        field.rect(12 + shirt * 11, y0 + 4, 7, 6, colour);
        field.rect(11 + shirt * 11, y0 + 4, 9, 2, colour);
      }
      person(field, 88, foot, 21, true);
    } else if (kind === "lab") {
      room("#cfe0dc", "#7f9f9a");
      lamp(86);
      field.rect(12, foot - 9, 58, 2, paint("#ffffff"));
      for (const x of [14, 66]) field.rect(x, foot - 7, 2, 7, paint("#a9b9c0"));
      for (const [index, colour] of paints("#ff6f9a", "#6fe0a0", "#ffc04c", "#7ac0ff", "#c08aff").entries()) {
        const x = 18 + index * 10;
        field.shape([[x + 2, foot - 17], [x + 4, foot - 17], [x + 7, foot - 9], [x - 1, foot - 9]], paint("#f0fbff"));
        field.shape([[x + 1, foot - 13], [x + 5, foot - 13], [x + 7, foot - 9], [x - 1, foot - 9]], colour);
        lamps.push([x + 3, foot - 11, 8, colour]);
      }
      person(field, 76, foot, 12, true);
      field.rect(88, y0 + 8, 12, 9, INK);
      field.rect(89, y0 + 9, 10, 7, paint("#2f6f5a"));
      field.line(90, y0 + 14, 97, y0 + 11, paint("#a8ffc0"));
    } else if (kind === "arcade") {
      room("#2a2050", "#1a1438");
      for (let machine = 0; machine < 6; machine++) {
        const x = 11 + machine * 15;
        const colour = paints("#ff5f8f", "#5fe0ff", "#ffd34d", "#8aff8a", "#c08aff", "#ff9a4c")[machine]!;
        field.rect(x, foot - 18, 10, 18, mix(colour, INK, 0.35));
        field.rect(x, foot - 18, 10, 3, colour);
        field.rect(x + 1, foot - 14, 8, 6, paint("#0e1a30"));
        lamps.push([x + 5, foot - 11, 11, colour]);
        if (machine % 2) person(field, x + 3, foot, machine * 5);
      }
    } else if (kind === "tea") {
      room("#e9d3a4", "#a8764a");
      for (const x of [26, 56, 86]) {
        field.oval(x, y0 + 5, 5, 4, paint("#e8604a"));
        field.rect(x - 2, y0 + 8, 5, 1, paint("#ffd34d"));
        lamps.push([x, y0 + 5, 18, paint("#ff9a5c")]);
      }
      for (const [x, one] of [[16, 1], [50, 8], [80, 15]] as const) {
        field.rect(x + 6, foot - 6, 10, 2, WOOD[2]);
        field.rect(x + 10, foot - 4, 2, 4, WOOD[2]);
        field.rect(x + 9, foot - 8, 3, 2, paint("#ffffff"));
        person(field, x, foot, one);
        person(field, x + 18, foot, one + 9);
      }
    } else if (kind === "theatre") {
      room("#4a1f38", "#6a3a28");
      field.rect(x0 + 18, y0 + 3, wide - 36, high - 9, paint("#7ab8d8"));
      field.disc(70, y0 + 8, 3, paint("#ffe27a"));
      for (let tree = 0; tree < 3; tree++) field.shape([[36 + tree * 9, foot - 6], [40 + tree * 9, y0 + 8], [44 + tree * 9, foot - 6]], paint("#4a8a5a"));
      for (const side of [0, 1]) for (let fold = 0; fold < 6; fold++) field.rect(side ? x0 + wide - 4 - fold * 3 : x0 + 1 + fold * 3, y0, 3, high - 5, fold % 2 ? paint("#c93a3f") : paint("#97262f"));
      for (let swag = 0; swag < 8; swag++) field.oval(x0 + 7 + swag * 12, y0, 6, 4, paint("#c93a3f"));
      person(field, 52, foot - 5, Math.floor(random() * 40), true);
      person(field, 62, foot - 5, Math.floor(random() * 40));
      for (let head = 0; head < 9; head++) field.disc(22 + head * 8, foot - 2, 2.4, INK);
      lamps.push([57, foot - 9, 26, paint("#fff0c0")]);
    } else if (kind === "pool") {
      room("#d6f0f4", "#9ad0dc");
      field.rect(x0, foot - 12, wide, 12, paint("#3fa8d0"));
      field.rect(x0, foot - 12, wide, 1, paint("#d6f8ff"));
      for (let wave = 0; wave < 16; wave++) field.rect(x0 + random() * wide, foot - 10 + random() * 8, 5, 1, paint("#7ad0ea"));
      field.rect(x0, foot - 15, 17, 3, paint("#e8604a"));
      field.rect(x0 + 2, foot - 13, 2, 13, paint("#8a93a5"));
      person(field, x0 + 11, foot - 15, Math.floor(random() * 40), true);
      for (const at of [44, 63, 84]) {
        field.rect(at, foot - 15, 4, 4, paints("#f0c09a", "#8f5e40", "#d79b6c")[at % 3]!);
        field.rect(at, foot - 17, 4, 2, paints("#e8483c", "#ffd34d", "#4a78bf")[at % 3]!);
        field.ring(at + 2, foot - 11, 4, paints("#ff8ab0", "#ffffff", "#ffb04a")[at % 3]!);
      }
      lamp(36);
      lamp(78);
    } else if (kind === "woods") {
      // Somebody wanted to camp, and it rained.
      room("#2c4a4a", "#3f6a3c");
      for (let tree = 0; tree < 9; tree++) {
        const x = 11 + tree * 11 + random() * 4;
        const big = 14 + random() * 7;
        field.rect(x, foot - big, 2, big, WOOD[2]);
        for (let row = 0; row < big; row++) field.run(x - row * 0.28, x + 1 + row * 0.28, foot - big - 2 + row, row % 4 ? paint("#3f7a4a") : paint("#5fa05a"));
      }
      field.shape([[46, foot], [72, foot], [59, foot - 14]], paint("#e8a03c"));
      field.shape([[55, foot], [63, foot], [59, foot - 10]], paint("#7a4a24"));
      for (let flame = 0; flame < 4; flame++) field.rect(81 + flame * 2, foot - 4 - (flame % 2) * 3, 2, 5, flame % 2 ? paint("#ffe27a") : paint("#ff8a3c"));
      person(field, 92, foot, Math.floor(random() * 40), true);
      lamps.push([84, foot - 4, 24, paint("#ff9a4a")]);
    } else if (kind === "post") {
      room("#c9a878", "#8a6444");
      for (let row = 0; row < 4; row++) for (let hole = 0; hole < 11; hole++) {
        field.rect(10 + hole * 6, y0 + 2 + row * 5, 5, 4, paint("#5a3f2c"));
        if (random() > 0.3) field.rect(11 + hole * 6, y0 + 3 + row * 5, 3, 3, paints("#fff8e6", "#ffd0c0", "#c0dcf0")[Math.floor(random() * 3)]!);
      }
      field.rect(10, foot - 7, 44, 7, WOOD[0]);
      field.rect(10, foot - 7, 44, 1, WOOD[1]);
      person(field, 24, foot - 7, Math.floor(random() * 40), true);
      field.shape([[60, foot], [78, foot], [75, foot - 10], [63, foot - 10]], paint("#b8926a"));
      for (let letter = 0; letter < 5; letter++) field.rect(62 + letter * 3, foot - 13 + (letter % 2), 4, 4, paint("#fff8e6"));
      field.rect(84, foot - 14, 10, 14, paint("#d8383a"));
      field.rect(83, foot - 15, 12, 2, paint("#a82a2c"));
      field.rect(86, foot - 11, 6, 1, INK);
      lamp(40);
      lamp(88);
    } else if (kind === "ghosts") {
      // They pay their rent, and make no noise.
      room("#38305a", "#2a2444");
      field.rect(14, foot - 13, 24, 13, paint("#5a4a7a"));
      field.rect(12, foot - 15, 28, 3, paint("#7a68a0"));
      field.rect(56, y0 + 2, 16, 12, paint("#c9a24a"));
      field.rect(58, y0 + 4, 12, 8, paint("#5a4a6a"));
      field.oval(64, y0 + 8, 3, 3, paint("#e8dcc4"));
      for (let web = 0; web < 9; web++) field.line(x0 + wide - 1, y0, x0 + wide - 1 - web * 2, y0 + 16 - web * 2, paint("#6a5e90"));
      lamps.push([30, y0 + 8, 20, paint("#b0ffe0")], [82, y0 + 9, 20, paint("#b0ffe0")]);
    } else if (kind === "beach") {
      room("#8ad0f0", "#f0dca0");
      field.rect(x0, foot - 13, wide, 6, paint("#3f9ad0"));
      field.disc(88, y0 + 6, 4, paint("#ffe27a"));
      for (const [at, colour] of [[24, "#e8604a"], [66, "#4a8ad8"]] as const) {
        field.rect(at, foot - 17, 1, 17, paint("#fff6e4"));
        for (let row = 0; row < 5; row++) for (let dx = -row * 2 - 2; dx <= row * 2 + 2; dx++) field.put(at + dx, foot - 20 + row, Math.floor((dx + 20) / 4) % 2 ? paint(colour) : paint("#fff6e4"));
        field.rect(at - 10, foot - 3, 13, 2, paint(colour));
        field.rect(at - 9, foot - 5, 10, 2, paint("#d79b6c"));
        field.rect(at + 1, foot - 6, 3, 3, paint("#d79b6c"));
      }
      field.shape([[42, foot], [54, foot], [48, foot - 9]], paint("#d8b46a"));
      field.rect(48, foot - 13, 1, 5, INK);
      field.rect(49, foot - 13, 4, 2, paint("#e8604a"));
    } else if (kind === "skaters") {
      room("#c0dcf0", "#f4faff");
      for (let flake = 0; flake < 26; flake++) field.put(x0 + random() * wide, y0 + random() * (high - 7), paint("#ffffff"));
      field.rect(x0, foot - 3, wide, 3, paint("#a5d6ea"));
      field.rect(x0, foot - 3, wide, 1, paint("#ffffff"));
      for (const at of [15, 96]) for (let row = 0; row < 15; row++) field.run(at - (row % 5) - row * 0.2, at + (row % 5) + row * 0.2, foot - 18 + row, row % 5 ? paint("#3f7a68") : paint("#ffffff"));
      lamp(50, 2);
    } else if (kind === "tank") {
      field.rect(4, 4, WIDE - 11, tall - 8, INK);
      field.sky([{ at: 0, paint: paint("#7fdcf0") }, { at: 1, paint: paint("#1f6fa8") }], 5, tall - 5, 8);
      field.rect(0, 0, 5, tall, wall);
      field.rect(WIDE - 8, 0, 8, tall, shade);
      field.rect(0, 0, WIDE, 4, light);
      field.rect(0, tall - 5, WIDE, 5, shade);
      for (let x = 6; x < WIDE - 9; x++) field.rect(x, tall - 8 - Math.floor(rough(x / 9, seed) * 4), 1, 4 + Math.floor(rough(x / 9, seed) * 4), paint("#f3d9a0"));
      for (let coral = 0; coral < 7; coral++) {
        const colour = pick(random, paints("#ff7a8a", "#ffb03c", "#c08af0", "#ff9ec0"));
        for (let arm = -2; arm <= 2; arm++) field.line(13 + coral * 13, tall - 8, 13 + coral * 13 + arm * 2, tall - 14 - hash(coral, arm + 5) * 6, colour);
      }
      lamps.push([30, 12, 24, paint("#a0f0ff")], [78, 12, 24, paint("#a0f0ff")]);
    } else {
      room("#1c2350", "#121738");
      for (let star = 0; star < 40; star++) field.put(x0 + random() * wide, y0 + random() * (high - 8), random() > 0.8 ? paint("#ffe7a0") : paint("#c9d5ff"));
      field.line(46, foot - 5, 66, y0 + 4, paint("#e8b84a"), 4);
      field.line(64, y0 + 6, 69, y0 + 1, paint("#fff0c0"), 5);
      field.rect(52, foot - 7, 3, 7, INK);
      person(field, 38, foot, 11);
      field.disc(86, foot - 9, 6, paint("#4a90d0"));
      field.disc(84, foot - 11, 2.4, paint("#6fc06a"));
      field.disc(88, foot - 7, 2, paint("#6fc06a"));
      field.rect(85, foot - 3, 3, 3, WOOD[0]);
      lamps.push([86, foot - 9, 17, paint("#8ac8ff")]);
    }
  });
  return { field, tall, lamps, kind, seed };
}

function cat(field: Field, x: number, y: number, colour: Paint, asleep: boolean): void {
  if (asleep) {
    field.oval(x + 3, y - 2, 4.4, 2, colour);
    field.put(x, y - 5, colour);
    field.put(x + 2, y - 5, colour);
    return;
  }
  field.rect(x, y - 4, 4, 4, colour);
  field.rect(x, y - 8, 5, 4, colour);
  field.put(x, y - 9, colour);
  field.put(x + 4, y - 9, colour);
  field.put(x + 1, y - 6, INK);
  field.put(x + 3, y - 6, INK);
}
