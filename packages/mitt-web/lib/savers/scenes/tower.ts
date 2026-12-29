import { Actor } from "../actor";
import { clamp, dice, ease, Field, hash, lerp, mix, paint, paints, picture, rough, wrap, type Paint } from "../field";
import { cloud, hourAt, stars, stopsOf, sunAndMoon } from "../light";
import type { Moment, Scene, Show, Size } from "../scene";
import type { Glove } from "../../mitt/gloves";

// The long build. A crane brings a floor, the glove hops, the floor slides in
// under it, and it nails it down. Each floor is somebody's: now and then the
// picture goes down the tower to look in on them. Built for long enough, it
// comes out over the clouds, and then over the sky.

const WIDE = 112;
type Lamp = readonly [x: number, y: number, r: number, colour: Paint];
interface Floor {
  readonly field: Field;
  readonly tall: number;
  readonly lamps: ReadonlyArray<Lamp>;
  readonly kind: Room;
  readonly seed: number;
}
type Room = "flats" | "bakery" | "greenhouse" | "library" | "clock" | "bath" | "music" | "cats" | "lab" | "arcade" | "tea" | "tank" | "stars" | "laundry";
const ROOMS: ReadonlyArray<Room> = ["bakery", "flats", "library", "greenhouse", "clock", "cats", "tea", "bath", "music", "laundry", "lab", "arcade", "tank", "stars"];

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

function floorOf(kind: Room, seed: number): Floor {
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

/** How long there is between two floors when nothing is changed at all, in seconds. */
const SLOW = 48;
/** The crane needs this long for one. */
const LIFT = 7.5;

class Tower implements Show {
  private t = 0;
  private day: number;
  private readonly floors: Floor[] = [];
  private high = 0;
  /** Floors ever built, and how high the lowest one stands that is kept. */
  private count = 0;
  private foot = 0;
  private coming: { readonly floor: Floor; at: number } | undefined;
  private wait = 3;
  private wanted = 0;
  private edits: number | undefined;
  /** How far up the picture is, in cells over the street, and where it wants to be. */
  private eye = 0;
  private tour = { from: 0, at: -1 };
  private dust: Array<{ x: number; y: number; dx: number; age: number }> = [];
  private readonly actor: Actor;
  private readonly x: number;
  private readonly street: Field;

  constructor(
    private readonly size: Size,
    private readonly gloved: Glove,
    private readonly seed: number,
  ) {
    this.x = Math.round(size.width * (size.width > 300 ? 0.44 : 0.5) - WIDE / 2);
    this.day = 0.12 + hash(seed, 1) * 0.3;
    for (let index = 0; index < 6; index++) this.add(this.make());
    this.eye = this.top;
    const [from, to] = [this.x + 18, this.x + WIDE - 18];
    const along = () => lerp(from, to, hash(seed, Math.floor(this.t)));
    this.actor = new Actor(
      this.gloved,
      [
        { mood: "hammer", for: 4.7, at: along, odds: 2.6 },
        { mood: "glance", for: 1.6, at: along },
        { mood: "habit", for: 1, at: along },
        { mood: "read", for: 6, at: along },
        { mood: "wiggle", for: 2, at: along },
        { mood: "yoyo", for: 5.6, at: along, odds: 0.7 },
        { mood: "sleep", for: 14, odds: 0.8, when: () => hourAt(this.day).night > 0.6 && !this.wanted },
      ],
      { x: this.x + WIDE / 2, seed },
    );
    this.street = this.town();
  }

  private make(): Floor {
    const { count } = this;
    const round = Math.floor(count / ROOMS.length);
    // Every kind once, in another order each time.
    const order = ROOMS.map((room, index) => [hash(this.seed + round * 50, index), room] as const).sort((a, b) => a[0] - b[0]);
    return floorOf(order[count % ROOMS.length]![1], this.seed * 100 + count);
  }

  private add(floor: Floor): void {
    this.floors.push(floor);
    this.count++;
    this.high += floor.tall;
    // What is too far down to be looked in on again is let go.
    if (this.floors.length > 36) this.foot += this.floors.shift()!.tall;
  }

  /** Where the picture stands to see the glove at work. */
  private get top(): number {
    return Math.max(0, this.high - this.size.height * 0.52);
  }

  get glove() {
    return { x: this.actor.x, y: this.rowOf(this.high) };
  }

  poke(): void {
    this.actor.act("five");
  }

  /** The row something this high over the street is on. */
  private rowOf(high: number): number {
    return Math.round(this.size.height - 26 - (high - this.eye));
  }

  /** The houses at its foot. */
  private town(): Field {
    return picture(this.size.width, 120, (field) => {
      const random = dice(this.seed + 9);
      for (const [deep, colour] of [[0, "#8fa3c4"], [1, "#6f84ab"]] as const) {
        for (let x = -10; x < field.width; ) {
          const [wide, tall] = [12 + random() * 22, 26 + random() * (deep ? 34 : 62)];
          const body = mix(paint(colour), paint("#c98f8a"), random() * 0.3);
          field.rect(x, 94 - tall, wide, tall + 26, body);
          field.rect(x + wide * 0.7, 94 - tall, wide * 0.3, tall + 26, mix(body, paint("#3b4668"), 0.25));
          if (random() > 0.6) field.shape([[x, 94 - tall], [x + wide, 94 - tall], [x + wide / 2, 82 - tall]], mix(body, paint("#a8483c"), 0.5));
          for (let row = 0; row < tall / 6; row++) for (let column = 0; column < (wide - 4) / 4; column++) field.rect(x + 2 + column * 4, 98 - tall + row * 6, 2, 3, random() > 0.5 ? paint("#ffe2a0") : mix(body, paint("#2f3a5c"), 0.45));
          x += wide + (random() > 0.7 ? 5 : 0);
        }
      }
      for (let x = 0; x < field.width; x += 17) {
        field.rect(x + 5, 84, 2, 12, paint("#6b4a34"));
        field.disc(x + 6, 80, 6, paint("#4f8a4a"));
        field.disc(x + 4, 78, 4, paint("#86bf5c"));
      }
      field.rect(0, 94, field.width, 26, paint("#59607a"));
      field.rect(0, 94, field.width, 2, paint("#c9ccd6"));
      for (let x = 0; x < field.width; x += 16) field.rect(x, 106, 8, 1, paint("#f3e9c8"));
    });
  }

  go(moment: Moment): void {
    const { t, dt, work, say } = moment;
    this.t = t;
    this.day += dt / 460;
    if (this.edits !== undefined) this.wanted = Math.min(40, this.wanted + Math.max(0, work.edits - this.edits));
    this.edits = work.edits;
    this.wait -= dt;
    if (!this.coming && this.wait < 0 && this.actor.mood !== "hammer") {
      this.coming = { floor: this.make(), at: 0 };
      if (this.wanted) this.wanted--;
      say("crane", { loud: 0.5, side: 0.5 });
    }
    if (this.coming) {
      const before = this.coming.at;
      this.coming.at += dt / LIFT;
      // Before it is there, the glove takes itself off.
      if (before < 0.8 && this.coming.at >= 0.8) this.actor.act("stretch");
      if (this.coming.at >= 1) {
        this.add(this.coming.floor);
        this.coming = undefined;
        this.wait = this.wanted ? 6 : SLOW * (0.7 + hash(this.seed, Math.floor(t)) * 0.6);
        for (let index = 0; index < 26; index++) this.dust.push({ x: this.x + hash(index, 1) * WIDE, y: this.high - 0, dx: (hash(index, 2) - 0.5) * 34, age: 0 });
        for (const speck of this.dust) if (!speck.age) speck.y = this.high - this.floors[this.floors.length - 1]!.tall;
        say("set");
        this.actor.act("hammer");
      }
    }
    for (const speck of this.dust) speck.age += dt;
    this.dust = this.dust.filter(({ age }) => age < 1.1);
    this.actor.go(moment);
    // Now and then down along the tower, slowly, and up again.
    if (this.tour.at < 0 && !this.coming && t - this.tour.from > 38 && this.floors.length > 6) this.tour = { from: t, at: 0 };
    if (this.tour.at >= 0) {
      this.tour.at += dt / 46;
      if (this.tour.at >= 1) this.tour = { from: t, at: -1 };
    }
    const down = this.tour.at < 0 ? 0 : ease(this.tour.at, 0, 0.42) * (1 - ease(this.tour.at, 0.62, 1));
    const target = Math.max(-6, this.top - down * Math.min(this.high, 32 * 13));
    this.eye += (target - this.eye) * Math.min(1, dt * 1.5);
  }

  paint(field: Field, away: boolean): void {
    const { width, height } = field;
    const { t, eye, x } = this;
    const hour = hourAt(this.day);
    // The higher, the darker, till there is only night.
    const space = ease(eye, 900, 3_000);
    const [top, mid, low] = hour.sky;
    const dark = paint("#070a22");
    field.sky(stopsOf({ ...hour, sky: [mix(top, dark, space), mix(mid, mix(top, dark, 0.5), space), mix(low, mid, space * 0.9)] }, 0.6), 0, height);
    stars(field, t, Math.max(hour.night, space), { seed: this.seed });
    sunAndMoon(field, this.day, height * 0.8);
    this.sky(field, hour, space);
    const wash = { wash: hour.wash, share: hour.share * 0.75 };
    // The hills behind the town, and the town.
    const ground = this.rowOf(0);
    if (ground < height + 170) {
      for (let column = 0; column < width; column++) for (const [layer, colour] of [[0, "#8fb0c9"], [1, "#7fa88f"]] as const) {
        const tall = 74 - layer * 30 + rough(column / (62 - layer * 20), layer + 4) * 52;
        const from = Math.round(ground + eye * 0.35 - tall);
        field.rect(column, from, 1, Math.max(0, height - from), mix(mix(paint(colour), hour.air, 0.42 - layer * 0.2), hour.wash, hour.share * 0.7));
      }
      field.stamp(this.street, 0, ground - 94, wash);
      if (hour.night > 0.3) for (let lamp = 0; lamp < width; lamp += 44) {
        field.rect(lamp + 20, ground - 15, 1, 15, INK);
        field.glow(lamp + 20, ground - 15, 17, WARM, 0.6 * hour.night);
      }
      for (let car = 0; car < 5; car++) {
        const at = wrap(car * 97 + t * (car % 2 ? 21 : -17), width + 40) - 20;
        const row = ground + (car % 2 ? 14 : 6);
        field.rect(at, row, 11, 4, mix(paints("#e8604a", "#f7c04c", "#5f9fd0", "#ffffff", "#7ab87a")[car]!, hour.wash, hour.share * 0.6));
        field.rect(at + 2, row - 3, 7, 3, mix(paint("#cfeaf5"), hour.wash, hour.share * 0.5));
        field.rect(at + 1, row + 4, 2, 1, INK);
        field.rect(at + 8, row + 4, 2, 1, INK);
        if (hour.night > 0.4) field.glow(at + (car % 2 ? 13 : -2), row + 2, 9, paint("#fff3c0"), 0.7);
      }
    }
    // The mast of the crane, up the back of it.
    const steel = mix(paint("#f0a83c"), hour.wash, hour.share * 0.7);
    const mast = x + WIDE + 9;
    const crane = this.rowOf(this.high) - 84;
    for (let row = Math.max(0, crane); row < Math.min(height, ground); row++) {
      field.put(mast, row, steel);
      field.put(mast + 8, row, mix(steel, INK, 0.3));
      const zig = wrap(row + Math.round(this.eye), 16);
      field.put(mast + (zig < 8 ? zig : 16 - zig), row, mix(steel, INK, 0.2));
    }
    // The floors that are to be seen.
    let from = this.foot;
    for (const floor of this.floors) {
      const row = this.rowOf(from + floor.tall);
      if (row < height && row + floor.tall > 0) this.floor(field, floor, x, row, hour.night, Math.max(hour.share * (0.75 - hour.night * 0.3), space * 0.2), hour.wash);
      from += floor.tall;
    }
    this.lift(field, crane, mast, steel, hour);
    for (const speck of this.dust) {
      const at = [speck.x + speck.dx * speck.age, this.rowOf(speck.y) - 3 - speck.age * 9] as const;
      field.disc(at[0], at[1], 2.4 * (1 - speck.age * 0.6), mix(paint("#fff4e0"), hour.wash, hour.share * 0.6));
    }
    if (!away) {
      // Up in the air while the floor comes in under it.
      const into = this.coming ? clamp((this.coming.at - 0.86) / 0.14) : 0;
      const hop = into ? Math.max(Math.sin(into * Math.PI) * 26 + into * this.coming!.floor.tall * 0.9, 0) : 0;
      this.actor.paint(field, this.rowOf(this.high) - hop, { wash: hour.wash, share: hour.share * 0.4, ...(into ? { pose: { lift: 1, thumb: "hi", eyes: "wide", mouth: "grin" } } : {}) });
    }
    this.front(field, hour);
  }

  private floor(field: Field, floor: Floor, x: number, row: number, night: number, share: number, wash: Paint): void {
    field.stamp(floor.field, x, row, { wash, share });
    const { t } = this;
    const { kind, tall, seed } = floor;
    const dim = (colour: Paint) => mix(colour, wash, share);
    // What goes on in there.
    if (kind === "clock") {
      const [cx, cy] = [x + WIDE / 2, row + tall / 2];
      const minutes = this.day * 24 * Math.PI * 2;
      field.line(cx, cy, cx + Math.sin(minutes) * 11, cy - Math.cos(minutes) * 11, dim(INK));
      field.line(cx, cy, cx + Math.sin(minutes / 12) * 7, cy - Math.cos(minutes / 12) * 7, dim(INK), 2);
    } else if (kind === "tank") {
      for (let fish = 0; fish < 8; fish++) {
        const way = fish % 2 ? 1 : -1;
        const at = wrap(hash(seed, fish) * 86 + t * way * (4 + fish), 86);
        const y = row + 9 + hash(seed, fish + 9) * 16 + Math.sin(t + fish) * 1.5;
        const colour = dim(paints("#ff8a3c", "#ffd34d", "#ff6f9a", "#ffffff")[fish & 3]!);
        field.rect(x + 9 + at, y, 4, 2, colour);
        field.put(x + 9 + at + (way > 0 ? -1 : 4), y, colour);
        field.put(x + 9 + at + (way > 0 ? -1 : 4), y + 1, colour);
      }
      for (let bubble = 0; bubble < 6; bubble++) field.put(x + 16 + bubble * 15, row + tall - 9 - wrap(t * 6 + bubble * 5, 22), paint("#e2fbff"));
    } else if (kind === "laundry") {
      for (let machine = 0; machine < 5; machine++) {
        const angle = t * (3 + machine * 0.4);
        const [cx, cy] = [x + 17 + machine * 14, row + tall - 9];
        for (let bit = 0; bit < 3; bit++) field.rect(cx + Math.cos(angle + bit * 2.1) * 2, cy + Math.sin(angle + bit * 2.1) * 2, 2, 1, dim(paints("#e8604a", "#ffffff", "#5f9fd0")[bit]!));
      }
    } else if (kind === "arcade") {
      for (let machine = 0; machine < 6; machine++) for (let bit = 0; bit < 5; bit++) field.put(x + 13 + machine * 15 + Math.floor(hash(bit + Math.floor(t * 4), machine) * 6), row + tall - 17 + Math.floor(hash(bit, machine + Math.floor(t * 4)) * 4), paints("#ffffff", "#ff5f8f", "#5fe0ff", "#ffd34d")[bit & 3]!);
    } else if (kind === "music") {
      for (let note = 0; note < 4; note++) {
        const age = wrap(t * 0.4 + note / 4, 1);
        const [nx, ny] = [x + 30 + note * 17 + Math.sin(t * 2 + note) * 3, row + 16 - age * 12];
        field.put(nx, ny, paint("#ffe7f5"));
        field.rect(nx + 1, ny - 3, 1, 4, paint("#ffe7f5"));
        field.put(nx + 2, ny - 3, paint("#ffe7f5"));
      }
    } else if (kind === "bakery" || kind === "tea") {
      for (let wisp = 0; wisp < 3; wisp++) {
        const age = wrap(t * 0.5 + wisp / 3, 1);
        field.tint(x + (kind === "tea" ? 26 + wisp * 34 : 20 + wisp * 9) + Math.sin(t * 2 + age * 6), row + tall - 14 - age * 9, paint("#ffffff"), 0.7 * (1 - age));
      }
    }
    if (night > 0.2) for (const [lx, ly, r, colour] of floor.lamps) field.glow(x + lx, row + ly, r, colour, 0.5 * night);
  }

  /** The jib, its line, and the floor on the end of that. */
  private lift(field: Field, crane: number, mast: number, steel: Paint, hour: ReturnType<typeof hourAt>): void {
    const { x, t } = this;
    const [from, to] = [x - 34, mast + 62];
    for (let column = from; column <= to; column++) {
      field.put(column, crane, steel);
      field.put(column, crane + 6, mix(steel, INK, 0.25));
      const zig = wrap(column, 12);
      field.put(column, crane + (zig < 6 ? zig : 12 - zig), mix(steel, INK, 0.12));
    }
    field.line(mast + 4, crane - 16, from + 8, crane, steel);
    field.line(mast + 4, crane - 16, to - 6, crane, steel);
    field.rect(mast + 1, crane - 16, 7, 17, steel);
    field.rect(mast - 3, crane + 7, 14, 12, mix(paint("#e8604a"), hour.wash, hour.share * 0.6));
    field.rect(mast - 1, crane + 9, 7, 6, paint("#cdeef8"));
    field.rect(to - 14, crane + 6, 14, 10, mix(paint("#7c8496"), hour.wash, hour.share * 0.6));
    if (Math.sin(t * 3) > 0) field.glow(mast + 4, crane - 17, 10, paint("#ff4c4c"), 0.8);
    const rope = mix(paint("#2f2a3a"), hour.wash, 0.2);
    if (!this.coming) {
      const hook = x + WIDE * 0.7 + Math.sin(t * 0.7) * 7;
      field.rect(hook - 3, crane + 6, 7, 3, INK);
      field.line(hook, crane + 8, hook + Math.sin(t * 0.7 + 1) * 2, crane + 28, rope);
      field.rect(hook + Math.sin(t * 0.7 + 1) * 2 - 1, crane + 28, 3, 4, paint("#ffd34d"));
      return;
    }
    const { floor, at } = this.coming;
    // Up from the street at the right, across, and down on its place.
    const up = ease(at, 0, 0.5);
    const over = ease(at, 0.34, 0.8);
    const low = this.rowOf(this.high) - floor.tall;
    const swing = Math.sin(t * 1.7) * 5 * (1 - ease(at, 0.7, 0.95));
    const left = Math.round(lerp(field.width + 24, x, over) + swing);
    const row = Math.round(lerp(field.height + 40, low - 22, up) + ease(at, 0.8, 1) * 22);
    const trolley = clamp(left + WIDE / 2 - swing, from + 6, to - 4);
    field.rect(trolley - 3, crane + 6, 7, 3, INK);
    field.line(trolley, crane + 8, left + WIDE / 2, row - 14, rope);
    field.line(left + WIDE / 2, row - 14, left + 6, row, rope);
    field.line(left + WIDE / 2, row - 14, left + WIDE - 6, row, rope);
    this.floor(field, floor, left, row, hour.night, hour.share * 0.75, hour.wash);
  }

  /** Clouds and whoever else is up there, each at their own height. */
  private sky(field: Field, hour: ReturnType<typeof hourAt>, space: number): void {
    const { t, eye } = this;
    const { width, height } = field;
    const at = (high: number, near: number) => height - (high - eye) * near;
    for (let index = 0; index < 34; index++) {
      const near = 0.35 + hash(index, 3) * 0.45;
      const y = at(330 + index * 62 + hash(index, 4) * 50, near) - height * 0.2;
      if (y < -30 || y > height + 40) continue;
      const x = wrap(hash(index, 5) * (width + 160) + t * (1.5 + near * 3), width + 160) - 80;
      cloud(field, x, y, 18 + near * 34, index + this.seed, mix(paint("#ffffff"), hour.sky[2], 0.12 + hour.night * 0.62), mix(paint("#ffffff"), hour.sky[1], 0.35 + hour.night * 0.4), mix(hour.sky[1], hour.sky[0], 0.35));
    }
    if (space > 0.45) {
      // The moon is a place now, and there is traffic.
      const y = at(3_300, 0.25);
      field.disc(width * 0.84, y, 30, paint("#d9d2c2"));
      field.disc(width * 0.84 - 4, y - 4, 25, paint("#f2ecdc"));
      for (let hole = 0; hole < 9; hole++) field.disc(width * 0.84 + (hash(hole, 1) - 0.5) * 40, y + (hash(hole, 2) - 0.5) * 38, 1 + hash(hole, 3) * 3.4, paint("#c9c0ae"));
      const x = wrap(t * 9, width + 90) - 45;
      field.rect(x - 4, height * 0.22, 8, 6, paint("#d9dee8"));
      for (const side of [-1, 1]) field.rect(x + side * 11 - 6, height * 0.22 + 1, 12, 4, paint("#3f6fc0"));
      if (Math.sin(t * 5) > 0.5) field.put(x, height * 0.22 - 2, paint("#ff5c5c"));
    } else {
      const x = width + 40 - wrap(t * 7, width + 200);
      const y = height * 0.24 + Math.sin(t * 0.3) * 6;
      airship(field, x, y, t, hour);
    }
    for (let bird = 0; bird < 6; bird++) {
      const x = wrap(t * 14 + bird * 9, width + 260) - 60;
      const y = height * 0.38 + Math.sin(t * 0.8 + bird) * 7 + bird * 3;
      if (space > 0.3) break;
      const flap = Math.sin(t * 10 + bird) > 0 ? -1 : 1;
      for (const [dx, dy] of [[0, 0], [-1, flap], [1, flap], [2, flap], [-2, flap]] as const) field.put(x + dx, y + dy, mix(paint("#ffffff"), hour.wash, hour.share));
    }
  }

  /** A little of the weather comes by in front. */
  private front(field: Field, hour: ReturnType<typeof hourAt>): void {
    const high = this.eye;
    if (high < 260 || high > 2_300) return;
    for (let index = 0; index < 3; index++) {
      const x = wrap(hash(index, 80) * 900 + this.t * 9, field.width + 500) - 200;
      const y = field.height * (0.82 + hash(index, 81) * 0.3) + Math.sin(high / 90 + index * 2) * 40;
      cloud(field, x, y, 62, index + 40, mix(paint("#ffffff"), hour.sky[2], 0.1 + hour.night * 0.6), mix(paint("#ffffff"), hour.sky[1], 0.25 + hour.night * 0.45), mix(hour.sky[1], hour.sky[0], 0.2));
    }
  }
}

function airship(field: Field, x: number, y: number, t: number, hour: ReturnType<typeof hourAt>): void {
  const wash = (colour: Paint) => mix(colour, hour.wash, hour.share * 0.7);
  for (let row = -11; row <= 11; row++) {
    const half = 34 * Math.sqrt(1 - (row * row) / 125);
    field.run(x - half, x + half, y + row, wash(row < -6 ? paint("#fff0cf") : row < 1 ? paint("#f0b84a") : row < 6 ? paint("#d8904a") : paint("#a8643c")));
  }
  field.run(x - 34, x + 34, y, wash(paint("#e8604a")));
  field.shape([[x + 26, y - 2], [x + 42, y - 13], [x + 42, y + 13]], wash(paint("#e8604a")));
  field.rect(x - 11, y + 12, 22, 6, wash(paint("#6f4a34")));
  for (let pane = 0; pane < 5; pane++) field.rect(x - 9 + pane * 4, y + 13, 2, 3, paint("#ffe8a8"));
  const turn = Math.sin(t * 30) * 5;
  field.line(x + 14, y + 15 - turn, x + 14, y + 15 + turn, wash(INK));
}

export const TOWER: Scene<"tower"> = {
  id: "tower",
  name: "The long build",
  about: "A tower with a bakery, a library, an aquarium and whatever comes next, up through the clouds and out of the sky.",
  work: "Every file that is changed is another floor.",
  begin: (size, glove, seed) => new Tower(size, glove, seed),
};
