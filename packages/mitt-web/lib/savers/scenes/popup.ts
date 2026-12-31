import { clamp, dither, Field, hash, mix, paint, paints, picture, type Paint } from "../field";
import { kindAt } from "../pieces";
import { inksOf } from "./desk";

// A story, and the book in which it stands up: every sentence of it is a
// piece of paper that unfolds as it is written. There are seven of some and
// ten of others, so that no two stories are the same for a very long time.

export type Part = "where" | "who" | "with" | "trouble" | "help" | "end";
export const PARTS: ReadonlyArray<Part> = ["where", "who", "with", "trouble", "help", "end"];

/** How a piece moves once it stands. */
type Moves = "still" | "bob" | "sway" | "hop" | "hang" | "shake" | "turn";
interface Piece {
  /** What is written of it, one or the other. */
  readonly says: ReadonlyArray<string>;
  readonly wide: number;
  readonly high: number;
  readonly moves?: Moves;
  /** It hangs from above, so far over the page. */
  readonly up?: number;
  /** With its foot at x, y. */
  draw(field: Field, x: number, y: number): void;
  /** What stands before everything else: waves, grass. */
  readonly front?: { readonly high: number; draw(field: Field, x: number, y: number): void };
}

const ink = paint;
const WHITE = paint("#ffffff");
const DARK = paint("#2a2030");
const SKIN = paint("#f3c199");
const STAGE = 178;

const eyes = (field: Field, x: number, y: number, apart: number, size = 1) => {
  for (const side of [-1, 1]) field.rect(x + side * apart - size / 2, y, size, size + 1, DARK);
};
const hills = (field: Field, x: number, y: number, colour: Paint, humps: ReadonlyArray<readonly [number, number, number]>) => {
  for (const [dx, wide, high] of humps) for (let row = 0; row <= high; row++) {
    const half = wide * Math.sqrt(1 - (1 - row / high) ** 2);
    field.run(x + dx - half, x + dx + half, y - high + row, colour);
  }
};
const fir = (field: Field, x: number, y: number, s: number, dark: Paint, lit: Paint) => {
  field.rect(x - s, y - 5 * s, 2 * s, 5 * s, ink("#6a4630"));
  for (let tier = 0; tier < 3; tier++) {
    const [foot, half] = [y - (4 + tier * 6) * s, (9 - tier * 2) * s];
    field.shape([[x - half, foot], [x + half, foot], [x, foot - 11 * s]], dark);
    field.shape([[x - half, foot], [x - half * 0.2, foot], [x, foot - 11 * s]], lit);
  }
};

const WHERE: ReadonlyArray<Piece> = [
  {
    says: ["FAR OUT AT SEA, WHERE THE MAP ENDS,", "ON THE LAST ISLAND OF ALL,"], wide: STAGE, high: 84,
    draw(f, x, y) {
      f.oval(x + 42, y - 64, 13, 13, ink("#ffd860"));
      f.oval(x + 40, y - 66, 9, 9, ink("#ffeca0"));
      for (const [cx, cy, s] of [[-52, -62, 1], [2, -74, 0.7]] as const) for (const [dx, r] of [[-12, 6], [0, 9], [12, 7]] as const) f.oval(x + cx + dx * s, y + cy, r * 1.3 * s, r * s, WHITE);
      hills(f, x, y - 12, ink("#7cc47c"), [[-66, 24, 20]]);
      f.line(x - 66, y - 28, x - 60, y - 52, ink("#9a6a40"), 3);
      for (const way of [-2.7, -2, -1.2, -0.5]) f.line(x - 60, y - 52, x - 60 + Math.cos(way) * 13, y - 52 + Math.sin(way) * 6 + 3, ink("#3f9a5a"), 3);
      f.rect(x - 86, y - 14, 172, 14, ink("#3f8ac0"));
    },
    front: { high: 16, draw(f, x, y) {
      for (let wave = 0; wave < 11; wave++) {
        f.oval(x - 80 + wave * 16, y - 4, 9, 8, ink("#5aa8dc"));
        f.oval(x - 82 + wave * 16, y - 6, 5, 3, ink("#a8dcf4"));
      }
      f.rect(x - 87, y - 4, 174, 4, ink("#4a98d0"));
    } },
  },
  {
    says: ["DEEP IN A WOOD THAT NOBODY HAD COUNTED,", "IN THE OLDEST WOOD THERE IS,"], wide: STAGE, high: 84,
    draw(f, x, y) {
      hills(f, x, y, ink("#4a7a5c"), [[-40, 60, 34], [44, 58, 42]]);
      for (const [dx, s] of [[-74, 1.9], [-52, 2.4], [-24, 1.8], [14, 1.7], [40, 2.6], [66, 2], [80, 1.6]] as const) fir(f, x + dx, y - 2, s, ink("#2f6a50"), ink("#46906a"));
    },
    front: { high: 14, draw(f, x, y) {
      hills(f, x, y, ink("#6ab06a"), [[-60, 32, 9], [-6, 40, 7], [56, 34, 10]]);
      for (const [dx, colour] of [[-70, "#e8503c"], [-61, "#e8503c"], [64, "#f0a83c"], [73, "#e8503c"]] as const) {
        f.rect(x + dx - 1, y - 9, 3, 6, WHITE);
        f.oval(x + dx, y - 10, 5, 3, ink(colour));
        f.rect(x + dx - 2, y - 11, 1, 1, WHITE);
      }
    } },
  },
  {
    says: ["BEHIND NINE HILLS AND A CASTLE,", "IN A KINGDOM WITH ONE LAMP,"], wide: STAGE, high: 88,
    draw(f, x, y) {
      hills(f, x, y, ink("#8ab4d8"), [[-54, 44, 38], [58, 46, 46]]);
      const [stone, lit, roof] = paints("#c4b8cc", "#e4dcea", "#c8483c") as [Paint, Paint, Paint];
      f.rect(x + 26, y - 56, 54, 40, stone);
      for (const [dx, tall, wide] of [[22, 66, 13], [44, 76, 16], [70, 62, 13]] as const) {
        f.rect(x + dx, y - tall, wide, tall - 10, stone);
        f.rect(x + dx, y - tall, 3, tall - 10, lit);
        f.shape([[x + dx - 3, y - tall], [x + dx + wide + 2, y - tall], [x + dx + wide / 2, y - tall - 15]], roof);
        f.rect(x + dx + wide / 2 - 1, y - tall + 8, 3, 6, ink("#ffd860"));
      }
      f.oval(x + 53, y - 26, 6, 9, ink("#5a4a5c"));
      hills(f, x, y, ink("#7cb46a"), [[-70, 34, 24], [-8, 48, 18], [58, 44, 24]]);
    },
    front: { high: 10, draw(f, x, y) {
      hills(f, x, y, ink("#98cc7c"), [[-56, 36, 7], [10, 50, 5], [66, 26, 8]]);
      for (let post = 0; post < 9; post++) f.rect(x - 82 + post * 9, y - 9, 2, 8, ink("#f4ecd8"));
      f.rect(x - 84, y - 7, 78, 2, ink("#f4ecd8"));
    } },
  },
  {
    says: ["OVER THE ROOFS OF A SLEEPING CITY,", "IN A STREET WITHOUT A NAME,"], wide: STAGE, high: 86,
    draw(f, x, y) {
      f.disc(x - 50, y - 66, 11, ink("#fff0b8"));
      f.disc(x - 45, y - 69, 9, ink("#4a5a94"));
      for (let house = 0; house < 9; house++) {
        const [dx, tall] = [-88 + house * 20, 34 + hash(house, 5) * 36];
        const body = ink(["#6a5a9a", "#8a5a8c", "#50689c", "#a86a7c"][house % 4]!);
        f.rect(x + dx, y - tall, 19, tall, body);
        if (house % 2) f.shape([[x + dx - 2, y - tall], [x + dx + 21, y - tall], [x + dx + 9, y - tall - 12]], ink("#3c3860"));
        else f.rect(x + dx + 4, y - tall - 7, 4, 7, ink("#3c3860"));
        for (let row = 0; row < tall / 11 - 1; row++) for (const column of [4, 11]) f.rect(x + dx + column, y - tall + 6 + row * 11, 4, 5, hash(house * 9 + row, column) > 0.4 ? ink("#ffe08a") : ink("#3c3860"));
      }
    },
    front: { high: 24, draw(f, x, y) {
      f.rect(x - 87, y - 4, 174, 4, ink("#7a7088"));
      for (const dx of [-74, 78]) {
        f.rect(x + dx, y - 22, 2, 19, DARK);
        f.oval(x + dx + 1, y - 21, 4, 4, ink("#ffe9a0"));
      }
    } },
  },
  {
    says: ["UP ON THE FAR SIDE OF THE MOON,", "ON A VERY SMALL PLANET,"], wide: STAGE, high: 84,
    draw(f, x, y) {
      f.disc(x - 56, y - 60, 15, ink("#3f8ac8"));
      for (const [dx, dy, rx, ry] of [[-60, -64, 7, 5], [-50, -55, 6, 4], [-52, -69, 4, 2]] as const) f.oval(x + dx, y + dy, rx, ry, ink("#7cc47c"));
      f.oval(x + 50, y - 66, 9, 9, ink("#e8a060"));
      f.oval(x + 50, y - 66, 17, 3, ink("#f4d4a0"));
      hills(f, x, y, ink("#9aa0b8"), [[-52, 40, 26], [30, 60, 34]]);
      hills(f, x, y, ink("#c0c6d8"), [[0, 88, 15]]);
    },
    front: { high: 10, draw(f, x, y) {
      hills(f, x, y, ink("#dce0ec"), [[0, 87, 7]]);
      for (const [dx, r] of [[-56, 9], [-20, 5], [40, 11], [70, 5]] as const) f.oval(x + dx, y - 3, r, 2, ink("#a4aac0"));
    } },
  },
  {
    says: ["WHERE IT HAS NEVER RAINED,", "AT THE HOT END OF THE WORLD,"], wide: STAGE, high: 80,
    draw(f, x, y) {
      f.disc(x + 4, y - 62, 13, ink("#f07848"));
      for (const [dx, half, tall] of [[-54, 34, 46], [62, 26, 36]] as const) {
        f.shape([[x + dx - half, y - 6], [x + dx + half, y - 6], [x + dx, y - 6 - tall]], ink("#d8944c"));
        f.shape([[x + dx - half, y - 6], [x + dx - half * 0.1, y - 6], [x + dx, y - 6 - tall]], ink("#f4c078"));
      }
      hills(f, x, y, ink("#f0b464"), [[-36, 58, 16], [48, 52, 20]]);
    },
    front: { high: 34, draw(f, x, y) {
      hills(f, x, y, ink("#ffd08a"), [[-40, 50, 7], [44, 48, 9]]);
      f.rect(x + 74, y - 30, 7, 28, ink("#4a9a5a"));
      f.rect(x + 66, y - 20, 5, 9, ink("#4a9a5a"));
      f.rect(x + 66, y - 14, 10, 4, ink("#4a9a5a"));
      f.rect(x + 74, y - 30, 2, 28, ink("#8ad08a"));
      f.oval(x + 77, y - 32, 3, 2, ink("#f07aa0"));
    } },
  },
  {
    says: ["AT THE COLD END OF THE WORLD,", "ON A PIECE OF ICE GOING SOUTH,"], wide: STAGE, high: 86,
    draw(f, x, y) {
      for (const [dx, tone] of [[-60, "#7ae0b8"], [-20, "#8ac8f0"], [26, "#7ae0b8"], [64, "#c0a0f0"]] as const) f.shape([[x + dx - 14, y - 84], [x + dx + 6, y - 80], [x + dx + 14, y - 40], [x + dx - 6, y - 36]], ink(tone));
      for (const [dx, half, tall] of [[-58, 30, 48], [-24, 22, 32], [56, 32, 56]] as const) {
        f.shape([[x + dx - half, y - 5], [x + dx - half * 0.5, y - tall * 0.7], [x + dx, y - tall], [x + dx + half * 0.6, y - tall * 0.5], [x + dx + half, y - 5]], ink("#a8d4ec"));
        f.shape([[x + dx - half, y - 5], [x + dx - half * 0.5, y - tall * 0.7], [x + dx, y - tall], [x + dx - half * 0.1, y - 5]], ink("#e4f6ff"));
      }
      f.rect(x - 86, y - 8, 172, 8, ink("#5a9cc8"));
    },
    front: { high: 12, draw(f, x, y) {
      for (const [dx, wide] of [[-62, 24], [-10, 28], [52, 32]] as const) {
        f.oval(x + dx, y - 3, wide, 4, ink("#b8dcf0"));
        f.oval(x + dx, y - 5, wide, 4, WHITE);
      }
    } },
  },
  {
    says: ["AT THE BOTTOM OF A GARDEN POND,", "UNDER NINE HUNDRED FEET OF WATER,"], wide: STAGE, high: 84,
    draw(f, x, y) {
      f.rect(x - 86, y - 82, 172, 82, ink("#2f7a9c"));
      for (const [dx, wide] of [[-50, 20], [0, 26], [46, 16]] as const) f.shape([[x + dx - wide * 0.4, y - 82], [x + dx + wide * 0.4, y - 82], [x + dx + wide + 12, y], [x + dx - 4, y]], ink("#4a98b8"));
      hills(f, x, y, ink("#1f5a78"), [[-60, 40, 30], [54, 46, 38]]);
      for (const [dx, tall] of [[-78, 50], [-66, 34], [66, 40], [78, 58]] as const) for (let step = 0; step < tall; step++) f.rect(x + dx + Math.sin(step / 6) * 3, y - step, 4, 1, step % 8 < 4 ? ink("#3fa870") : ink("#5ac888"));
    },
    front: { high: 16, draw(f, x, y) {
      hills(f, x, y, ink("#e8d0a0"), [[-34, 52, 6], [50, 38, 8]]);
      for (const [dx, tone] of [[-60, "#f07a8a"], [30, "#f0a85a"], [72, "#c08af0"]] as const) for (const arm of [-5, 0, 5]) f.line(x + dx, y - 3, x + dx + arm, y - 13 + Math.abs(arm) * 0.5, ink(tone), 3);
    } },
  },
];

const legs = (f: Field, x: number, y: number, colour: Paint, apart = 4, tall = 7) => {
  for (const side of [-1, 1]) {
    f.rect(x + side * apart - 1.5, y - tall, 3, tall, colour);
    f.rect(x + side * apart - 2, y - 2, 5, 2, DARK);
  }
};
const WHO: ReadonlyArray<Piece> = [
  {
    says: ["THERE LIVED A KNIGHT WHO WAS AFRAID OF BUTTERFLIES.", "THERE LIVED A KNIGHT WHO HAD LOST HIS HORSE AT CARDS."], wide: 34, high: 46, moves: "hop",
    draw(f, x, y) {
      const [steel, lit, dim] = paints("#a8b4c4", "#e4ecf4", "#6c7a90") as [Paint, Paint, Paint];
      legs(f, x, y, dim);
      f.oval(x, y - 14, 9, 9, steel);
      f.oval(x - 3, y - 16, 4, 6, lit);
      f.oval(x, y - 29, 8, 8, steel);
      f.oval(x - 3, y - 31, 3, 4, lit);
      f.rect(x - 6, y - 30, 13, 3, DARK);
      f.rect(x - 3, y - 29, 1, 1, WHITE);
      f.rect(x + 3, y - 29, 1, 1, WHITE);
      for (const [dx, dy] of [[0, -38], [4, -40], [8, -39], [11, -36]] as const) f.oval(x + dx, y + dy, 3, 3, ink("#e0503c"));
      f.line(x + 13, y - 4, x + 13, y - 36, ink("#9a6a40"), 2);
      f.shape([[x + 10, y - 34], [x + 16, y - 34], [x + 13, y - 43]], lit);
      f.shape([[x - 15, y - 20], [x - 4, y - 20], [x - 5, y - 9], [x - 10, y - 5], [x - 14, y - 9]], ink("#3f7ab8"));
      f.rect(x - 11, y - 18, 2, 9, WHITE);
    },
  },
  {
    says: ["THERE LIVED A CAT WHO WANTED TO BE A PIRATE.", "THERE LIVED A CAT WHO COULD ONLY COUNT TO NINE."], wide: 34, high: 44, moves: "hop",
    draw(f, x, y) {
      const [fur, belly] = paints("#e8a04a", "#fff0d8") as [Paint, Paint];
      f.line(x + 7, y - 6, x + 14, y - 18, fur, 4);
      legs(f, x, y, fur, 4, 6);
      f.oval(x, y - 13, 8, 9, ink("#c8483c"));
      f.rect(x - 7, y - 11, 15, 2, DARK);
      f.oval(x, y - 26, 10, 8, fur);
      for (const side of [-1, 1]) f.shape([[x + side * 9, y - 29], [x + side * 8, y - 37], [x + side * 2, y - 32]], fur);
      f.oval(x, y - 23, 5, 3, belly);
      f.rect(x - 6, y - 28, 4, 4, DARK);
      f.line(x - 10, y - 31, x + 9, y - 26, DARK);
      f.rect(x + 4, y - 28, 2, 3, DARK);
      f.shape([[x - 13, y - 31], [x + 13, y - 31], [x + 8, y - 39], [x, y - 42], [x - 8, y - 39]], DARK);
      f.disc(x, y - 35, 2, WHITE);
    },
  },
  {
    says: ["THERE LIVED A ROBOT WHO COLLECTED SUNSETS.", "THERE LIVED A ROBOT WHO RAN ON SOUP."], wide: 32, high: 42, moves: "shake",
    draw(f, x, y) {
      const [tin, lit, dim] = paints("#5ab0a8", "#a4e4dc", "#38807c") as [Paint, Paint, Paint];
      legs(f, x, y, dim, 5, 7);
      f.rect(x - 10, y - 21, 20, 15, tin);
      f.rect(x - 10, y - 21, 3, 15, lit);
      f.rect(x - 4, y - 17, 9, 6, DARK);
      f.rect(x - 3, y - 14, 3, 1, ink("#ffd860"));
      f.rect(x + 1, y - 16, 3, 3, ink("#f0705a"));
      for (const side of [-1, 1]) f.line(x + side * 10, y - 18, x + side * 14, y - 9, dim, 3);
      f.rect(x - 8, y - 35, 16, 12, tin);
      f.rect(x - 8, y - 35, 16, 2, lit);
      for (const side of [-1, 1]) f.disc(x + side * 4, y - 29, 2.4, ink("#fff4c0"));
      eyes(f, x + 0.5, y - 30, 4);
      f.line(x, y - 35, x, y - 40, dim);
      f.disc(x, y - 40, 1.8, ink("#f0705a"));
    },
  },
  {
    says: ["THERE LIVED A WITCH WHOSE SPELLS ALL MADE SOUP.", "THERE LIVED A WITCH WHO COULD NOT STAND FROGS."], wide: 36, high: 48, moves: "sway",
    draw(f, x, y) {
      f.shape([[x - 11, y], [x + 11, y], [x + 5, y - 22], [x - 5, y - 22]], ink("#5a4a8c"));
      f.shape([[x - 11, y], [x - 4, y], [x - 2, y - 22], [x - 5, y - 22]], ink("#7a68b0"));
      f.oval(x, y - 26, 7, 7, ink("#a4cc7c"));
      eyes(f, x, y - 28, 3);
      f.line(x + 1, y - 25, x + 4, y - 23, ink("#7aa454"), 2);
      f.oval(x, y - 32, 14, 3, DARK);
      f.shape([[x - 8, y - 32], [x + 8, y - 32], [x + 8, y - 44], [x + 3, y - 40]], DARK);
      f.rect(x - 7, y - 35, 14, 2, ink("#f0a83c"));
      for (const side of [-1, 1]) f.rect(x + side * 7 - 1, y - 30, 3, 8, ink("#e87c48"));
      f.line(x + 12, y, x + 15, y - 30, ink("#9a6a40"), 2);
      f.shape([[x + 8, y], [x + 17, y], [x + 14, y - 9], [x + 11, y - 9]], ink("#e8c060"));
    },
  },
  {
    says: ["THERE LIVED A BEAR WHO KNITTED FOR THE POOR.", "THERE LIVED A BEAR WHO WAS LATE FOR WINTER."], wide: 38, high: 44, moves: "sway",
    draw(f, x, y) {
      const [fur, lit] = paints("#9a6a44", "#c4925c") as [Paint, Paint];
      legs(f, x, y, fur, 6, 7);
      f.oval(x, y - 15, 13, 12, fur);
      f.oval(x, y - 13, 7, 8, lit);
      f.oval(x, y - 31, 10, 9, fur);
      for (const side of [-1, 1]) f.disc(x + side * 8, y - 38, 3.4, fur);
      f.oval(x, y - 28, 5, 4, lit);
      f.rect(x - 1.5, y - 31, 3, 2, DARK);
      eyes(f, x, y - 34, 4);
      f.rect(x - 9, y - 24, 19, 4, ink("#e0503c"));
      f.rect(x + 4, y - 22, 5, 13, ink("#e0503c"));
      f.rect(x + 4, y - 12, 5, 2, WHITE);
    },
  },
  {
    says: ["THERE LIVED A KING WHO WAS ONLY SO HIGH.", "THERE LIVED A KING WITH NOBODY TO BE KING OF."], wide: 34, high: 38, moves: "hop",
    draw(f, x, y) {
      legs(f, x, y, ink("#f0e8d8"), 3, 4);
      f.shape([[x - 12, y - 1], [x + 12, y - 1], [x + 6, y - 18], [x - 6, y - 18]], ink("#c8384a"));
      f.rect(x - 12, y - 4, 24, 4, WHITE);
      for (const spot of [-8, -1, 6]) f.rect(x + spot, y - 3, 1, 2, DARK);
      f.oval(x, y - 22, 6, 6, SKIN);
      f.shape([[x - 7, y - 21], [x + 7, y - 21], [x + 5, y - 11], [x, y - 8], [x - 5, y - 11]], ink("#e8e4ec"));
      eyes(f, x, y - 24, 3);
      f.shape([[x - 7, y - 27], [x + 7, y - 27], [x + 8, y - 36], [x + 3, y - 31], [x, y - 37], [x - 3, y - 31], [x - 8, y - 36]], ink("#ffd34d"));
      f.disc(x, y - 29, 1.4, ink("#e0503c"));
    },
  },
  {
    says: ["THERE LIVED A GLOVE WHO HAD LOST THE OTHER ONE.", "THERE LIVED A GLOVE WITH A STORY TO WRITE."], wide: 38, high: 44, moves: "hop",
    draw(f, x, y) {
      const [hide, lit, dim] = paints("#d8883c", "#f4b468", "#a8602c") as [Paint, Paint, Paint];
      for (const [dx, tall] of [[-9, 11], [-3, 14], [3, 14], [9, 11]] as const) {
        f.oval(x + dx, y - 4, 3, 4, hide);
        f.rect(x + dx - 3, y - tall, 6, tall - 4, hide);
        f.rect(x + dx - 3, y - tall, 1, tall - 4, lit);
      }
      f.oval(x, y - 19, 12, 10, hide);
      f.oval(x - 4, y - 22, 5, 5, lit);
      f.line(x + 11, y - 16, x + 16, y - 25, hide, 5);
      eyes(f, x, y - 20, 4, 2);
      f.rect(x - 11, y - 34, 22, 7, ink("#f4ecd8"));
      f.rect(x - 11, y - 29, 22, 1, ink("#e8b440"));
      f.rect(x - 9, y - 36, 18, 3, dim);
    },
  },
  {
    says: ["THERE LIVED A SNAIL WHO WAS ALWAYS FIRST.", "THERE LIVED A SNAIL WITH A SPARE ROOM."], wide: 40, high: 34, moves: "bob",
    draw(f, x, y) {
      const [skin, lit] = paints("#c8b06a", "#e8d898") as [Paint, Paint];
      f.shape([[x - 17, y], [x + 15, y], [x + 15, y - 8], [x + 9, y - 7], [x + 4, y - 4], [x - 14, y - 4]], skin);
      f.oval(x + 12, y - 11, 5, 6, skin);
      for (const horn of [10, 15]) {
        f.line(x + horn, y - 15, x + horn + 1, y - 23, skin, 2);
        f.disc(x + horn + 1, y - 24, 2, WHITE);
        f.rect(x + horn + 1, y - 24, 1, 1, DARK);
      }
      f.disc(x - 3, y - 13, 11, ink("#c8607a"));
      f.ring(x - 3, y - 13, 8, ink("#f0a0b4"));
      f.ring(x - 3, y - 13, 4, ink("#f0a0b4"));
      f.rect(x - 6, y - 9, 6, 7, ink("#6a3a4c"));
      f.rect(x + 1, y - 17, 4, 4, ink("#ffe08a"));
      f.shape([[x - 9, y - 23], [x - 5, y - 23], [x - 5, y - 30], [x - 9, y - 30]], ink("#8a5a4c"));
      f.rect(x + 8, y - 5, 5, 1, lit);
    },
  },
];

const WITH: ReadonlyArray<Piece> = [
  { says: ["ALL IT EVER HAD WAS A BOAT WITH A HOLE.", "IT KEPT A BOAT, IN CASE."], wide: 52, high: 52, moves: "bob", draw(f, x, y) {
    f.shape([[x - 24, y - 12], [x + 24, y - 12], [x + 16, y], [x - 16, y]], ink("#b06a40"));
    f.rect(x - 24, y - 13, 48, 3, ink("#e0a068"));
    f.rect(x - 1, y - 48, 3, 36, ink("#8a5a38"));
    f.shape([[x + 3, y - 46], [x + 21, y - 17], [x + 3, y - 17]], WHITE);
    f.shape([[x - 3, y - 40], [x - 17, y - 17], [x - 3, y - 17]], ink("#e0503c"));
    f.disc(x - 8, y - 6, 2, DARK);
  } },
  { says: ["IT HAD A BALLOON, AND NO IDEA HOW TO LAND IT.", "THEN IT FOUND A BALLOON."], wide: 40, high: 62, moves: "bob", up: 12, draw(f, x, y) {
    f.oval(x, y - 40, 18, 20, ink("#e0503c"));
    for (const [dx, tone] of [[-9, "#ffd860"], [0, "#fff4e0"], [9, "#ffd860"]] as const) f.oval(x + dx, y - 40, 3, 18, ink(tone));
    for (const side of [-1, 1]) f.line(x + side * 9, y - 23, x + side * 5, y - 9, DARK);
    f.rect(x - 6, y - 10, 13, 9, ink("#b07c44"));
    f.rect(x - 6, y - 10, 13, 2, ink("#dcb070"));
  } },
  { says: ["IT WENT EVERYWHERE BY BICYCLE.", "IT OWNED ONE BICYCLE AND HALF A BELL."], wide: 48, high: 34, moves: "sway", draw(f, x, y) {
    for (const side of [-1, 1]) {
      f.ring(x + side * 13, y - 9, 9, DARK);
      f.ring(x + side * 13, y - 9, 8, ink("#c3cad1"));
      f.disc(x + side * 13, y - 9, 1.6, DARK);
    }
    const tube = ink("#3f9a7c");
    for (const [ax, ay, bx, by] of [[-13, -9, -4, -23], [-4, -23, 10, -23], [10, -23, 13, -9], [0, -9, 10, -23], [-13, -9, 0, -9], [0, -9, -4, -23]] as const) f.line(x + ax, y + ay, x + bx, y + by, tube, 2);
    f.rect(x - 9, y - 27, 9, 3, ink("#8a4a30"));
    f.line(x + 10, y - 23, x + 8, y - 30, tube, 2);
    f.line(x + 5, y - 30, x + 13, y - 31, DARK, 2);
  } },
  { says: ["IT BUILT A LADDER, AND DID NOT KNOW WHERE TO.", "IT HAD A LADDER AND TIME."], wide: 30, high: 74, moves: "sway", draw(f, x, y) {
    for (const side of [-1, 1]) f.line(x + side * 10, y, x + side * 6, y - 70, ink("#c08a4c"), 3);
    for (let rung = 0; rung < 9; rung++) f.rect(x - 9 + rung * 0.4, y - 6 - rung * 7.6, 19 - rung * 0.8, 2, ink("#e8b878"));
  } },
  { says: ["IT NEVER WENT ANYWHERE WITHOUT ITS TEAPOT.", "IT LIVED IN A TEAPOT, WITH A VIEW."], wide: 56, high: 42, moves: "shake", draw(f, x, y) {
    const [pot, lit] = paints("#5a8ac8", "#a8c8f0") as [Paint, Paint];
    f.line(x + 13, y - 12, x + 25, y - 27, pot, 6);
    f.ring(x - 19, y - 16, 8, pot);
    f.ring(x - 19, y - 16, 7, pot);
    f.oval(x, y - 15, 18, 15, pot);
    f.oval(x - 6, y - 20, 6, 6, lit);
    f.oval(x, y - 30, 9, 3, ink("#3c68a0"));
    f.disc(x, y - 35, 3, ink("#ffd34d"));
    f.rect(x - 2, y - 14, 9, 10, ink("#ffe08a"));
    f.rect(x + 2, y - 14, 1, 10, ink("#3c68a0"));
  } },
  { says: ["IT PLAYED THE PIANO, BUT ONLY OUTDOORS.", "IT HAD CARRIED A PIANO ALL THE WAY."], wide: 48, high: 46, moves: "shake", draw(f, x, y) {
    f.shape([[x - 20, y - 14], [x + 20, y - 14], [x + 20, y - 24], [x - 20, y - 24]], DARK);
    f.shape([[x - 18, y - 24], [x + 21, y - 24], [x + 15, y - 43], [x - 14, y - 38]], ink("#443850"));
    for (const dx of [-17, 0, 16]) f.rect(x + dx, y - 14, 3, 14, DARK);
    f.rect(x - 19, y - 18, 38, 4, WHITE);
    for (let key = 0; key < 9; key++) f.rect(x - 16 + key * 4, y - 18, 2, 2, DARK);
  } },
  { says: ["IT HAD ONE UMBRELLA FOR EVERYTHING.", "IT TRAVELLED BY UMBRELLA."], wide: 44, high: 48, moves: "sway", draw(f, x, y) {
    f.line(x, y - 4, x, y - 42, ink("#9a6a40"), 2);
    f.ring(x + 3, y - 4, 3, ink("#9a6a40"));
    for (let row = 0; row < 17; row++) {
      const half = 20 * Math.sqrt(1 - (1 - row / 17) ** 2);
      for (let column = -Math.floor(half); column <= half; column++) f.put(x + column, y - 44 + row, Math.floor((column / Math.max(1, half)) * 2.5 + 3) % 2 ? ink("#f0a83c") : ink("#e0503c"));
    }
  } },
  { says: ["IT KEPT A CANNON FOR THE POST.", "ITS LETTERS WENT BY CANNON."], wide: 50, high: 32, moves: "shake", draw(f, x, y) {
    f.line(x - 8, y - 11, x + 18, y - 26, DARK, 12);
    f.line(x - 8, y - 13, x + 16, y - 27, ink("#5a5868"), 4);
    f.disc(x - 4, y - 8, 8, ink("#9a6a40"));
    f.disc(x - 4, y - 8, 5, ink("#dcb070"));
    f.disc(x - 4, y - 8, 2, DARK);
    f.rect(x + 18, y - 31, 7, 5, WHITE);
  } },
];

const TROUBLE: ReadonlyArray<Piece> = [
  { says: ["ONE DAY A DRAGON CAME, AND STAYED FOR TEA.", "BUT A DRAGON HAD READ THE NEXT PAGE."], wide: 62, high: 66, moves: "sway", draw(f, x, y) {
    const [hide, lit, belly] = paints("#4a9a5c", "#7cc47c", "#f4dc8a") as [Paint, Paint, Paint];
    f.shape([[x + 6, y - 30], [x + 30, y - 58], [x + 29, y - 36], [x + 24, y - 30], [x + 16, y - 22]], ink("#e07a4c"));
    f.line(x + 14, y - 5, x + 28, y - 9, hide, 6);
    f.shape([[x + 25, y - 14], [x + 31, y - 10], [x + 26, y - 5]], ink("#e07a4c"));
    f.oval(x + 4, y - 15, 15, 15, hide);
    f.oval(x + 1, y - 13, 8, 12, belly);
    f.line(x - 2, y - 24, x - 8, y - 42, hide, 10);
    f.oval(x - 12, y - 47, 11, 8, hide);
    f.oval(x - 20, y - 44, 7, 5, hide);
    f.oval(x - 14, y - 51, 5, 3, lit);
    f.disc(x - 11, y - 50, 2.4, WHITE);
    f.rect(x - 12, y - 50, 2, 2, DARK);
    f.rect(x - 25, y - 45, 2, 1, DARK);
    for (let spike = 0; spike < 4; spike++) f.shape([[x - 4 + spike * 4, y - 50 + spike * 7], [x + 3 + spike * 4, y - 48 + spike * 7], [x - 1 + spike * 4, y - 43 + spike * 7]], ink("#e07a4c"));
    for (const dx of [-5, 12]) f.oval(x + dx, y - 2, 6, 3, hide);
  } },
  { says: ["THEN SOMETHING WITH EIGHT ARMS KNOCKED TWICE.", "THEN CAME THE TAX OCTOPUS."], wide: 62, high: 56, moves: "bob", draw(f, x, y) {
    const [skin, lit, cup] = paints("#a05ac0", "#cc90e4", "#f4d0f4") as [Paint, Paint, Paint];
    for (let arm = 0; arm < 6; arm++) {
      const way = (arm - 2.5) * 9;
      for (let step = 0; step < 14; step++) f.disc(x + way * (0.4 + step / 16) + Math.sin(step / 2 + arm) * 2, y - 22 + step * 1.5 - (arm === 0 || arm === 5 ? step * step * 0.16 : 0), 4 - step * 0.18, step % 4 === 2 ? cup : skin);
    }
    f.oval(x, y - 37, 17, 17, skin);
    f.oval(x - 6, y - 44, 6, 6, lit);
    for (const side of [-1, 1]) {
      f.disc(x + side * 6, y - 33, 4, WHITE);
      f.rect(x + side * 6 - 1, y - 33, 3, 3, DARK);
    }
    f.rect(x - 5, y - 23, 10, 2, DARK);
  } },
  { says: ["THEN THE WEATHER TOOK IT PERSONALLY.", "ONE CLOUD FOLLOWED IT EVERYWHERE."], wide: 60, high: 48, moves: "shake", up: 30, draw(f, x, y) {
    f.shape([[x - 1, y - 20], [x + 9, y - 20], [x + 3, y - 11], [x + 9, y - 11], [x - 5, y], [x - 1, y - 9], [x - 6, y - 9]], ink("#ffd34d"));
    for (const [dx, dy, r] of [[-17, -26, 10], [-3, -32, 14], [13, -29, 12], [22, -23, 7]] as const) f.oval(x + dx, y + dy, r, r * 0.8, ink("#5c6484"));
    f.oval(x - 5, y - 36, 9, 5, ink("#8890b0"));
    for (const side of [-1, 1]) {
      f.line(x + 1 + side * 8, y - 33 - 0, x + 1 + side * 3, y - 30, DARK, 2);
      f.rect(x + side * 6, y - 29, 3, 3, WHITE);
    }
    f.line(x - 3, y - 21, x + 1, y - 23, DARK);
    f.line(x + 1, y - 23, x + 5, y - 21, DARK);
  } },
  { says: ["THEN A VERY LARGE DUCK SAT DOWN.", "BUT THE DUCK HAD OTHER PLANS."], wide: 64, high: 58, moves: "hop", draw(f, x, y) {
    f.oval(x + 6, y - 17, 24, 16, ink("#f8d040"));
    f.shape([[x + 20, y - 26], [x + 31, y - 34], [x + 28, y - 16]], ink("#f8d040"));
    f.oval(x + 8, y - 16, 12, 8, ink("#e0b020"));
    f.disc(x - 11, y - 40, 13, ink("#f8d040"));
    f.oval(x - 15, y - 45, 5, 4, ink("#ffe88a"));
    f.shape([[x - 22, y - 42], [x - 31, y - 38], [x - 22, y - 34]], ink("#f0803c"));
    f.disc(x - 15, y - 43, 2.4, DARK);
    f.rect(x - 16, y - 45, 1, 1, WHITE);
    for (const dx of [-2, 12]) f.oval(x + dx, y - 1, 7, 2, ink("#f0803c"));
  } },
  { says: ["THEN A GIANT STEPPED INTO THE STORY.", "SOMEBODY'S BOOTS CAME, AND NOTHING ELSE."], wide: 58, high: 84, moves: "hop", draw(f, x, y) {
    for (const dx of [-14, 13]) {
      f.rect(x + dx - 8, y - 84, 17, 50, ink("#4a688f"));
      f.rect(x + dx - 8, y - 84, 4, 50, ink("#7494bc"));
      f.rect(x + dx - 9, y - 40, 19, 34, ink("#7a4a2c"));
      f.rect(x + dx - 9, y - 40, 19, 5, ink("#f4ecd8"));
      f.oval(x + dx - 3, y - 6, 14, 7, ink("#7a4a2c"));
      f.rect(x + dx - 16, y - 2, 27, 3, DARK);
      for (let lace = 0; lace < 4; lace++) f.rect(x + dx - 5, y - 32 + lace * 6, 9, 2, ink("#ffd34d"));
    }
  } },
  { says: ["THEN LIGHTS CAME DOWN AND ASKED FOR DIRECTIONS.", "THEY CAME FROM ABOVE, AND WANTED SUGAR."], wide: 60, high: 66, moves: "bob", draw(f, x, y) {
    f.shape([[x - 9, y - 40], [x + 9, y - 40], [x + 24, y], [x - 24, y]], ink("#fff0a8"));
    f.oval(x, y - 52, 13, 12, ink("#a8e8f0"));
    f.oval(x, y - 51, 5, 6, ink("#8fd66a"));
    eyes(f, x, y - 53, 2, 2);
    f.oval(x, y - 42, 27, 7, ink("#8a94b0"));
    f.oval(x, y - 44, 27, 5, ink("#c3cad8"));
    for (let lamp = 0; lamp < 5; lamp++) f.disc(x - 18 + lamp * 9, y - 41, 2, ink(["#f0705a", "#ffd34d", "#7cf0b8"][lamp % 3]!));
  } },
  { says: ["BUT A WALL HAD BEEN BUILT OVERNIGHT.", "THERE WAS A DOOR, AND IT SAID NO."], wide: 58, high: 60, moves: "still", draw(f, x, y) {
    for (let row = 0; row < 9; row++) for (let brick = -1; brick < 4; brick++) {
      const bx = Math.max(-26, -26 + brick * 15 + (row % 2) * 7);
      const to = Math.min(26, -26 + brick * 15 + (row % 2) * 7 + 14);
      if (to > bx) f.rect(x + bx, y - 54 + row * 6, to - bx, 5, ink(["#b4604c", "#c87058", "#a45444"][(row + brick + 4) % 3]!));
    }
    f.rect(x - 9, y - 32, 18, 32, ink("#6a4632"));
    f.oval(x, y - 32, 9, 7, ink("#6a4632"));
    f.disc(x + 5, y - 15, 1.6, ink("#ffd34d"));
    eyes(f, x, y - 28, 3, 2);
    f.rect(x - 4, y - 21, 8, 1, DARK);
  } },
  { says: ["BUT A WOLF OPENED A SHOP NEXT DOOR.", "THE WOLF SAID HE WAS THE GRANDMOTHER."], wide: 42, high: 58, moves: "sway", draw(f, x, y) {
    const [fur, lit] = paints("#6a7088", "#a8b0c4") as [Paint, Paint];
    f.shape([[x - 14, y], [x + 14, y], [x + 8, y - 30], [x - 8, y - 30]], ink("#e8a0b8"));
    for (let dot = 0; dot < 8; dot++) f.rect(x - 9 + (dot % 4) * 6, y - 8 - Math.floor(dot / 4) * 10, 2, 2, WHITE);
    f.oval(x, y - 38, 11, 10, fur);
    f.shape([[x - 4, y - 38], [x - 20, y - 33], [x - 4, y - 29]], fur);
    f.rect(x - 20, y - 35, 3, 3, DARK);
    for (const tooth of [-14, -10, -6]) f.shape([[x + tooth, y - 32], [x + tooth + 3, y - 32], [x + tooth + 1, y - 28]], WHITE);
    f.disc(x - 2, y - 40, 2.2, ink("#ffe060"));
    f.rect(x - 3, y - 40, 1, 2, DARK);
    f.oval(x + 1, y - 47, 13, 6, WHITE);
    f.rect(x - 10, y - 45, 23, 3, ink("#f0b0c8"));
    f.shape([[x + 8, y - 48], [x + 15, y - 56], [x + 14, y - 46]], fur);
    f.shape([[x + 10, y - 49], [x + 13, y - 53], [x + 13, y - 48]], lit);
  } },
];

const HELP: ReadonlyArray<Piece> = [
  { says: ["ONLY THE MOON HAD SEEN IT ALL.", "THE MOON SAID: TRY LEFT."], wide: 34, high: 34, moves: "hang", up: 46, draw(f, x, y) {
    f.disc(x, y - 16, 15, ink("#ffe9a0"));
    f.disc(x - 4, y - 19, 8, ink("#fff8d8"));
    f.disc(x + 7, y - 9, 2.4, ink("#e8c870"));
    f.line(x - 6, y - 18, x - 2, y - 18, DARK, 2);
    f.line(x + 3, y - 18, x + 7, y - 18, DARK, 2);
    f.line(x - 4, y - 10, x + 1, y - 8, DARK);
    f.line(x + 1, y - 8, x + 6, y - 10, DARK);
  } },
  { says: ["AN OWL KNEW THE ANSWER, BUT NOT THE QUESTION.", "AN OWL CAME, WITH A LIST."], wide: 34, high: 42, moves: "sway", draw(f, x, y) {
    f.rect(x - 14, y - 7, 28, 5, ink("#8a5a38"));
    f.oval(x, y - 20, 11, 14, ink("#a87848"));
    f.oval(x, y - 16, 7, 9, ink("#e8cc98"));
    for (const side of [-1, 1]) {
      f.shape([[x + side * 10, y - 28], [x + side * 10, y - 38], [x + side * 3, y - 31]], ink("#a87848"));
      f.disc(x + side * 5, y - 26, 4.6, WHITE);
      f.disc(x + side * 5, y - 26, 2.4, DARK);
      f.rect(x + side * 5 - 1, y - 28, 1, 1, WHITE);
    }
    f.shape([[x - 2, y - 23], [x + 2, y - 23], [x, y - 19]], ink("#f0a03c"));
  } },
  { says: ["THEN A MOUSE HELD UP A LAMP.", "A MOUSE SAID: I KNOW A WAY."], wide: 34, high: 32, moves: "hop", draw(f, x, y) {
    const [fur, ear] = paints("#a8a4b4", "#f4b8c4") as [Paint, Paint];
    f.oval(x, y - 9, 8, 9, fur);
    f.oval(x, y - 7, 5, 6, WHITE);
    for (const side of [-1, 1]) {
      f.disc(x + side * 7, y - 25, 5, fur);
      f.disc(x + side * 7, y - 25, 3, ear);
    }
    f.oval(x, y - 19, 8, 7, fur);
    eyes(f, x, y - 20, 3);
    f.disc(x, y - 16, 1.4, ear);
    f.line(x + 7, y - 11, x + 13, y - 15, fur, 2);
    f.rect(x + 11, y - 15, 5, 7, ink("#ffd34d"));
    f.rect(x + 11, y - 17, 5, 2, DARK);
  } },
  { says: ["THEN A STAR CAME DOWN ON A STRING.", "SOMEBODY HAD LEFT A STAR ON."], wide: 32, high: 32, moves: "hang", up: 50, draw(f, x, y) {
    const corners = Array.from({ length: 10 }, (_, index) => {
      const [way, far] = [(index / 10) * Math.PI * 2 - Math.PI / 2, index % 2 ? 6.4 : 15];
      return [x + Math.cos(way) * far, y - 15 + Math.sin(way) * far] as const;
    });
    f.shape(corners, ink("#ffd34d"));
    f.disc(x, y - 15, 6, ink("#ffec9a"));
    eyes(f, x, y - 17, 3);
    f.line(x - 2, y - 12, x + 2, y - 12, DARK);
  } },
  { says: ["A FISH FLEW BY AND SAID NOTHING, KINDLY.", "THEN A FISH OFFERED IT A LIFT."], wide: 48, high: 30, moves: "hang", up: 40, draw(f, x, y) {
    f.oval(x - 2, y - 13, 16, 10, ink("#f0803c"));
    f.oval(x - 4, y - 17, 9, 4, ink("#ffb87c"));
    f.shape([[x + 11, y - 13], [x + 23, y - 22], [x + 23, y - 4]], ink("#e0503c"));
    f.shape([[x - 4, y - 18], [x + 12, y - 29], [x + 8, y - 14]], ink("#fff4e0"));
    for (const stripe of [-2, 5]) f.rect(x + stripe, y - 21, 3, 16, WHITE);
    f.disc(x - 11, y - 14, 2.6, WHITE);
    f.rect(x - 12, y - 14, 2, 2, DARK);
  } },
  { says: ["THE OLDEST TREE SAID: SIT DOWN FIRST.", "THE TREE HAD BEEN LISTENING."], wide: 46, high: 58, moves: "sway", draw(f, x, y) {
    f.shape([[x - 11, y], [x + 11, y], [x + 7, y - 30], [x - 7, y - 30]], ink("#8a5a38"));
    f.shape([[x - 11, y], [x - 6, y], [x - 4, y - 30], [x - 7, y - 30]], ink("#b47c4c"));
    for (const [dx, dy, r] of [[-12, -38, 11], [11, -37, 12], [0, -46, 12]] as const) f.oval(x + dx, y + dy, r, r * 0.86, ink("#5aa858"));
    f.oval(x - 5, y - 49, 7, 4, ink("#9ad47c"));
    eyes(f, x, y - 23, 3, 2);
    f.oval(x, y - 15, 3, 2, DARK);
    for (const [dx, dy] of [[-15, -34], [14, -40], [4, -38]] as const) f.disc(x + dx, y + dy, 2, ink("#e0503c"));
  } },
  { says: ["A SNOWMAN GAVE IT HIS HAT.", "THE SNOWMAN HAD SEEN SUMMER ONCE."], wide: 36, high: 48, moves: "sway", draw(f, x, y) {
    f.oval(x, y - 10, 12, 10, ink("#dcecf8"));
    f.oval(x - 2, y - 12, 9, 8, WHITE);
    f.oval(x, y - 27, 9, 8, ink("#dcecf8"));
    f.oval(x - 1, y - 28, 7, 7, WHITE);
    eyes(f, x, y - 30, 3);
    f.shape([[x, y - 28], [x + 10, y - 26], [x, y - 25]], ink("#f0803c"));
    f.rect(x - 9, y - 21, 18, 4, ink("#3f9a7c"));
    f.oval(x, y - 34, 11, 2, DARK);
    f.rect(x - 7, y - 45, 14, 11, DARK);
    f.rect(x - 7, y - 38, 14, 2, ink("#e0503c"));
    for (const side of [-1, 1]) f.line(x + side * 10, y - 14, x + side * 17, y - 22, ink("#8a5a38"), 2);
  } },
];

const END: ReadonlyArray<Piece> = [
  { says: ["AND THERE WAS CAKE FOR EVERYBODY. THE END.", "SO THEY MADE A CAKE OF IT. THE END."], wide: 56, high: 54, moves: "still", draw(f, x, y) {
    for (const [half, foot, tall, tone] of [[25, 0, 15, "#f8d0dc"], [18, 15, 13, "#fff4e4"], [11, 28, 11, "#f8d0dc"]] as const) {
      f.rect(x - half, y - foot - tall, half * 2, tall, ink(tone));
      f.rect(x - half, y - foot - tall, half * 2, 3, WHITE);
      for (let drip = 0; drip < half / 3; drip++) f.rect(x - half + 1 + drip * 6, y - foot - tall + 2, 3, 2 + (drip % 3) * 2, WHITE);
    }
    for (const dx of [-6, 0, 6]) {
      f.rect(x + dx - 1, y - 47, 2, 8, ink("#5ab0dc"));
      f.oval(x + dx, y - 50, 1.6, 2.6, ink("#ffb83c"));
    }
  } },
  { says: ["AND THE SKY GAVE IT A STANDING OVATION.", "SO THEY LIT EVERYTHING THEY HAD. THE END."], wide: 150, high: 62, moves: "still", up: 24, draw(f, x, y) {
    for (const [dx, dy, r, tone] of [[-46, -30, 22, "#f0709a"], [4, -38, 25, "#ffd34d"], [50, -28, 20, "#7cd0f0"]] as const) for (let ray = 0; ray < 12; ray++) {
      const way = (ray / 12) * Math.PI * 2;
      f.line(x + dx + Math.cos(way) * r * 0.3, y + dy + Math.sin(way) * r * 0.3, x + dx + Math.cos(way) * r * 0.86, y + dy + Math.sin(way) * r * 0.86, ink(tone), 2);
      f.disc(x + dx + Math.cos(way) * r, y + dy + Math.sin(way) * r, 1.8, WHITE);
    }
  } },
  { says: ["AND AFTER THAT IT WAS SEVEN COLOURS. THE END.", "THE REST OF IT WAS A RAINBOW. THE END."], wide: 164, high: 84, moves: "still", draw(f, x, y) {
    for (const [band, tone] of ["#e0503c", "#f0a03c", "#ffd84d", "#5ab870", "#4a98d8", "#8a5ac0"].entries()) for (let step = 0; step <= 160; step++) {
      const way = Math.PI * (1 + step / 160);
      f.disc(x + Math.cos(way) * (78 - band * 5), y + Math.sin(way) * (80 - band * 5), 3, ink(tone));
    }
  } },
  { says: ["AND WHAT WAS IN THE CHEST WAS THEIRS. THE END.", "IT HAD BEEN UNDER THE CARPET. THE END."], wide: 56, high: 44, moves: "still", draw(f, x, y) {
    f.rect(x - 22, y - 18, 44, 18, ink("#a86a3c"));
    f.shape([[x - 22, y - 22], [x + 22, y - 22], [x + 25, y - 38], [x - 25, y - 38]], ink("#7a4a2c"));
    f.oval(x, y - 19, 20, 6, ink("#ffd34d"));
    for (let coin = 0; coin < 9; coin++) f.disc(x - 15 + coin * 4, y - 21 - (coin % 3) * 3, 3, coin % 2 ? ink("#ffe88a") : ink("#f0b838"));
    f.disc(x + 5, y - 28, 3, ink("#f0506a"));
    for (const dx of [-20, 16]) f.rect(x + dx, y - 18, 4, 18, ink("#ffd34d"));
    f.rect(x - 4, y - 16, 8, 8, ink("#ffd34d"));
    f.rect(x - 1, y - 13, 2, 4, DARK);
  } },
  { says: ["AND IT WAS HOME BEFORE SUPPER. THE END.", "SO THEY ALL MOVED IN TOGETHER. THE END."], wide: 58, high: 64, moves: "still", draw(f, x, y) {
    f.rect(x - 20, y - 28, 40, 28, ink("#f4e0c0"));
    f.rect(x + 9, y - 56, 7, 20, ink("#a8584a"));
    f.shape([[x - 27, y - 26], [x + 27, y - 26], [x, y - 52]], ink("#c8483c"));
    f.rect(x - 5, y - 18, 11, 18, ink("#5a8ac8"));
    for (const dx of [-16, 10]) {
      f.rect(x + dx, y - 20, 8, 8, ink("#ffe08a"));
      f.rect(x + dx + 3, y - 20, 1, 8, ink("#a87848"));
    }
    for (const [dx, dy, r] of [[14, -58, 3], [18, -61, 3]] as const) f.disc(x + dx, y + dy, r, WHITE);
  } },
  { says: ["AND THEY MARRIED, ALL OF THEM. THE END.", "IT WAS LOVE, OR SOMETHING LIKE IT. THE END."], wide: 60, high: 54, moves: "bob", up: 26, draw(f, x, y) {
    const heart = (cx: number, cy: number, s: number, tone: string) => {
      for (const side of [-1, 1]) f.disc(cx + side * 5 * s, cy - 5 * s, 6 * s, ink(tone));
      f.shape([[cx - 10.6 * s, cy - 2.4 * s], [cx + 10.6 * s, cy - 2.4 * s], [cx, cy + 10 * s]], ink(tone));
    };
    heart(x, y - 20, 1.9, "#e0405c");
    heart(x - 4, y - 25, 0.8, "#ff8a9c");
  } },
];

const ALL: Readonly<Record<Part, ReadonlyArray<Piece>>> = { where: WHERE, who: WHO, with: WITH, trouble: TROUBLE, help: HELP, end: END };
/** Where each stands on the page, how far back, and which of them is painted when. */
const PLACES: Readonly<Record<Part, readonly [x: number, y: number]>> = { where: [0, -7], end: [2, -6], with: [4, -3], trouble: [58, -3], help: [-62, -3], who: [-26, 1] };
const ORDER: ReadonlyArray<Part> = ["where", "end", "help", "with", "trouble", "who"];

/** A story: which of each it has. */
export interface Tale {
  readonly number: number;
  readonly picks: Readonly<Record<Part, number>>;
}
export function taleOf(number: number, seed: number): Tale {
  const pick = (part: Part, index: number) => kindAt(number + index, ALL[part].length, seed + index * 7);
  return { number, picks: Object.fromEntries(PARTS.map((part, index) => [part, pick(part, index)])) as Record<Part, number> };
}
export function says({ number, picks }: Tale, part: Part, seed: number): string {
  const { says: lines } = ALL[part][picks[part]]!;
  return lines[Math.floor(hash(number * 7 + PARTS.indexOf(part), seed) * lines.length)]!;
}

/** Cut out of paper, with the white of its edge all round it. */
function cut(wide: number, high: number, draw: (field: Field, x: number, y: number) => void): Field {
  return picture(wide + 6, high + 4, (field) => {
    draw(field, Math.floor(field.width / 2), field.height - 1);
    const was = field.cells.slice();
    for (let y = 0; y < field.height; y++) for (let x = 0; x < field.width; x++) {
      const at = y * field.width + x;
      if (was[at]) {
        // One sees what it is made of.
        const grain = hash(x, y);
        if (grain > 0.9) field.cells[at] = mix(was[at]!, WHITE, 0.16);
        else if (grain < 0.06) field.cells[at] = mix(was[at]!, DARK, 0.07);
        continue;
      }
      if ((x && was[at - 1]) || (x < field.width - 1 && was[at + 1]) || (y && was[at - field.width]) || (y < field.height - 1 && was[at + field.width])) field.cells[at] = paint("#fdf8ee");
    }
  });
}
const made = new Map<string, Field>();
const cutOf = (part: Part | "front", kind: number): Field | undefined => {
  const piece = part === "front" ? WHERE[kind]! : ALL[part][kind]!;
  const shape = part === "front" ? piece.front : piece;
  if (!shape) return undefined;
  const name = `${part} ${kind}`;
  let field = made.get(name);
  if (!field) {
    if (made.size > 40) made.clear();
    made.set(name, (field = cut(piece.wide, shape.high, (into, x, y) => shape.draw(into, x, y))));
  }
  return field;
};

/** Who it is about, as it stands on the cover. */
export const heroOf = ({ picks }: Tale): Field => cutOf("who", picks.who)!;

/** Stands it up at x, foot: `up` of it, leaning by so many cells to a side at its top. */
function stand(field: Field, one: Field, x: number, foot: number, up: number, lean: number, shade: number): void {
  if (up <= 0.02) return;
  const tall = Math.round(one.height * up);
  const left = Math.round(x - one.width / 2);
  const dim = up < 1 ? (1 - up) * 0.4 + shade : shade;
  for (let row = 0; row < tall; row++) {
    const y = Math.round(foot) - tall + row + 1;
    if (y < 0 || y >= field.height) continue;
    const out = Math.min(one.height - 1, Math.floor(row / up)) * one.width;
    const shift = left + Math.round(lean * (1 - row / tall));
    for (let column = Math.max(0, -shift); column < Math.min(one.width, field.width - shift); column++) {
      const colour = one.cells[out + column]!;
      if (colour) field.cells[y * field.width + shift + column] = dim > 0.01 ? mix(colour, DARK, dim) : colour;
    }
  }
}

/** How a fold springs up, and a little over. */
const spring = (share: number): number => (share >= 1 ? 1 : 1 - Math.cos(share * Math.PI * 2.6) * (1 - share) ** 1.8 * (share < 0.19 ? 1 : 0.7));

export class Page {
  /** Since when each of them stands; not at all without. */
  private readonly since = new Map<Part, number>();
  private closing: number | undefined;
  /** Something that nobody wrote on purpose. */
  private guest: number | undefined;

  constructor(public tale: Tale) {}

  pop(part: Part, t: number): void {
    this.since.set(part, t);
  }
  /** The cat has written a line. */
  fish(t: number): void {
    this.guest = t;
  }
  get full(): boolean {
    return this.since.size === PARTS.length;
  }
  fold(t: number): void {
    this.closing ??= t;
  }
  turn(tale: Tale): void {
    this.tale = tale;
    this.since.clear();
    this.closing = this.guest = undefined;
  }

  /** `cheer`: how glad they all are of the end; `shut`: how far it is closed. */
  paint(field: Field, x: number, y: number, t: number, { cheer = 0, night = 0, shut = 0, ink = 0 }: { cheer?: number; night?: number; shut?: number; ink?: number } = {}): void {
    const flat = this.closing === undefined ? 1 : 1 - clamp((t - this.closing) / 0.7) ** 2;
    this.book(field, x, y, shut, inksOf(ink));
    if (shut > 0.05) return;
    const show = (part: Part) => {
      const from = this.since.get(part);
      if (from === undefined) return;
      const kind = this.tale.picks[part];
      const piece = ALL[part][kind]!;
      const age = t - from;
      const up = spring(clamp(age / 1.1)) * flat;
      const [px, py] = PLACES[part];
      const pace = 1.1 + PARTS.indexOf(part) * 0.23;
      const { moves = "still", up: high = 0 } = piece;
      const glad = cheer * (part === "who" || part === "trouble" || part === "help" ? 1 : 0);
      const hop = moves === "hop" || glad > 0 ? Math.max(0, Math.sin(t * (glad ? 7 : 2.4) + PARTS.indexOf(part))) ** 2 * (glad ? 7 : 2.4) : 0;
      const bob = moves === "bob" || moves === "hang" ? Math.sin(t * pace) * 2.4 : 0;
      const lean = moves === "sway" ? Math.sin(t * pace) * 2 : moves === "shake" ? Math.sin(t * 9) * (Math.sin(t * 0.9) > 0.5 ? 1.2 : 0) : part === "where" ? Math.sin(t * 0.5) : 0;
      const drift = moves === "hang" ? Math.sin(t * 0.7) * 4 : moves === "bob" ? Math.sin(t * 0.45) * 4 : 0;
      const one = cutOf(part, kind)!;
      const foot = y + py - (high + bob) * Math.min(1, up) - hop * flat;
      if (high && flat > 0.3) {
        // What isn't on the ground hangs by a thread, or stands on a stick.
        if (moves === "hang") field.line(x + px + drift, foot - one.height, x + px, foot - one.height - 40, paint("#e8e0d0"));
        else field.line(x + px + drift, foot, x + px, y + py, paint("#b8a88c"), 1);
      }
      stand(field, one, x + px + drift, foot, up, lean, part === "where" ? night * 0.1 : 0);
    };
    for (const part of ORDER) show(part);
    if (this.guest !== undefined) {
      const age = t - this.guest;
      const one = cutOf("help", 4)!;
      const up = Math.min(spring(clamp(age)), 1 - clamp((age - 9) / 0.6)) * flat;
      if (up > 0.02) for (const [index, dx] of [-46, 0, 44].entries()) stand(field, one, x + dx + Math.sin(t * 2 + index) * 5, y - 24 - index * 11 + Math.sin(t * 3 + index * 2) * 5, up, 0, 0);
    }
    const from = this.since.get("where");
    const front = from === undefined ? undefined : cutOf("front", this.tale.picks.where);
    if (front && from !== undefined) stand(field, front, x + Math.sin(t * 0.8) * (this.tale.picks.where === 0 ? 3 : 0.6), y + 5, spring(clamp((t - from - 0.25) / 1.1)) * flat, 0, 0);
  }

  /** It lies open, and its pages aren't quite flat. Its right half goes over onto the left one. */
  private book(field: Field, x: number, y: number, shut: number, inks: readonly [Paint, Paint, Paint]): void {
    if (shut > 0) return this.halves(field, x, y, shut, inks);
    // Open is what it is most of the time.
    if (this.lies?.of !== inks[0]) this.lies = { of: inks[0], field: picture(215, 40, (into) => this.halves(into, 107, 14, 0, inks)) };
    field.stamp(this.lies.field, Math.round(x) - 107, Math.round(y) - 14);
  }
  private lies: { of: Paint; field: Field } | undefined;
  private halves(field: Field, x: number, y: number, shut: number, [cover, lit, dark]: readonly [Paint, Paint, Paint]): void {
    const [leaf, dim] = paints("#fbf4e4", "#dccfb4") as [Paint, Paint];
    const right = shut <= 0;
    field.shape([[x - 92, y - 8], [x + (right ? 92 : 0), y - 8], [x + (right ? 106 : 0), y + 19], [x - 106, y + 19]], cover);
    field.rect(x - 106, y + 19, right ? 213 : 107, 3, dark);
    for (let row = 0; row < 24; row++) {
      const half = 88 + row * 0.56;
      for (const side of right ? [-1, 1] : [-1]) for (let step = 0; step < half; step++) {
        const near = step / half;
        const lift = Math.sin(Math.min(1, near * 2.2) * Math.PI * 0.5) * 2;
        const at = y - 7 + row - Math.round(lift) + 2;
        field.put(x + side * step, at, near < 0.05 ? dim : near < 0.1 && dither(step, row) > 0.5 ? dim : row > 21 ? dim : leaf);
      }
    }
    for (const side of right ? [-1, 1] : [-1]) for (let line = 0; line < 3; line++) field.run(Math.min(x + side * 16, x + side * (84 - line * 9)), Math.max(x + side * 16, x + side * (84 - line * 9)), y + 6 + line * 4, dim);
    if (right) return;
    const way = clamp(shut) * Math.PI;
    const [out, up] = [Math.cos(way), Math.sin(way) * 62];
    const inside = out > 0;
    const thick = 5 * clamp(shut * 2 - 1);
    const corners = (grow: number) => [[x, y - 8 - thick], [x + out * (92 + grow), y - 8 - up - thick], [x + out * (106 + grow), y + 19 - up - thick], [x, y + 19 - thick]] as const;
    if (thick > 0) field.rect(x + out * 104, y + 19 - thick - up, -out * 104, thick, leaf);
    field.shape(corners(2), dark);
    field.shape(corners(0), inside ? leaf : cover);
    if (!inside && shut > 0.8) {
      field.line(x + out * 96, y + 14 - up - thick, x - 8, y + 14 - thick, paint("#ffd34d"));
      field.line(x + out * 86, y - 5 - up - thick, x - 8, y - 5 - thick, paint("#ffd34d"));
      field.run(x + out * 90, x, y - 8 - thick - up, lit);
    }
  }
}
