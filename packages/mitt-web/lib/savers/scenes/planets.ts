import { hash, mix, paint, paints, wrap, type Field, type Paint } from "../field";

// More to find on small worlds: whole worlds of books, clocks or cheese, and
// single things that somebody has left on one of them for no reason.

export type Lamps = Array<readonly [x: number, y: number, r: number, colour: Paint]>;
export interface Ground {
  readonly field: Field;
  readonly lamps: Lamps;
  /** The row the ground begins on, and how far it is once round. */
  readonly y: number;
  readonly long: number;
  readonly random: () => number;
  /** Something so many times, each a little off its place. */
  readonly every: (count: number, draw: (x: number, index: number) => void) => void;
}
const INK = paint("#2a2436");
const LIT = paint("#ffe08a");
const WARM = paint("#ffcf6a");

const books = ({ field, lamps, y, long, random, every }: Ground): void => {
  const covers = paints("#c9504a", "#3f7a9a", "#e8b04a", "#5a8a5a", "#8a5ab0", "#e8dcc4");
  let x = 6;
  while (x < long - 20) {
    if (random() > 0.32) {
      // Upright, like houses, with somebody's lamp in them.
      const [wide, tall] = [7 + Math.floor(random() * 8), 18 + Math.floor(random() * 30)];
      const cover = covers[Math.floor(random() * 6)]!;
      field.rect(x, y - tall, wide, tall + 2, cover);
      field.rect(x, y - tall, 1, tall + 2, mix(cover, paint("#ffffff"), 0.35));
      field.rect(x + wide - 2, y - tall, 2, tall + 2, mix(cover, INK, 0.35));
      for (const band of [3, tall - 6]) field.rect(x, y - tall + band, wide, 1, paint("#ffe9b0"));
      if (random() > 0.4) {
        field.rect(x + 2, y - tall * 0.55, 3, 4, LIT);
        lamps.push([x + 3, y - tall * 0.55 + 2, 10, WARM]);
      }
      if (random() > 0.7) for (let row = 0; row < 6; row++) field.run(x - 1 + row, x + wide - row, y - tall - row, mix(cover, INK, 0.4));
      x += wide + 1;
    } else {
      // Lying, one on the other, with the top one open.
      for (let book = 0; book < 3; book++) {
        const cover = covers[Math.floor(random() * 6)]!;
        field.rect(x + book, y - 4 - book * 5, 22 - book * 2, 5, cover);
        field.rect(x + book + 1, y - 3 - book * 5, 21 - book * 2, 3, paint("#fff8e6"));
      }
      field.shape([[x + 1, y - 21], [x + 11, y - 15], [x + 11, y - 13], [x + 1, y - 18]], paint("#fff8e6"));
      field.shape([[x + 21, y - 21], [x + 11, y - 15], [x + 11, y - 13], [x + 21, y - 18]], paint("#f0e2c4"));
      x += 27;
    }
  }
  every(9, (at, index) => {
    field.rect(at, y - 52 - hash(index, 1) * 6, 6, 1, paint("#fff8e6"));
    field.rect(at + 1, y - 51 - hash(index, 1) * 6, 1, 1, paint("#c9bfa8"));
  });
};

const clocks = ({ field, lamps, y, every }: Ground): void => {
  const [brass, light, dark] = paints("#d8a040", "#ffe08a", "#8a5a24") as [Paint, Paint, Paint];
  every(13, (x, index) => {
    if (index % 3 === 0) {
      field.rect(x - 7, y - 40, 15, 41, paint("#8a4a34"));
      field.rect(x - 7, y - 40, 2, 41, paint("#b8704a"));
      field.shape([[x - 10, y - 40], [x + 11, y - 40], [x, y - 50]], paint("#6a3428"));
      field.disc(x, y - 31, 5, paint("#fff8e6"));
      field.rect(x, y - 35, 1, 5, INK);
      field.rect(x, y - 31, 3, 1, INK);
      field.rect(x - 4, y - 22, 9, 17, INK);
      field.rect(x, y - 22, 1, 11, brass);
      field.disc(x, y - 10, 2, light);
      lamps.push([x, y - 31, 14, WARM]);
    } else if (index % 3 === 1) {
      const r = 9 + hash(index, 3) * 6;
      field.disc(x, y - r - 5, r, brass);
      field.disc(x, y - r - 5, r - 2, paint("#fff8e6"));
      for (let hour = 0; hour < 12; hour++) field.put(x + Math.sin(hour * 0.524) * (r - 3), y - r - 5 - Math.cos(hour * 0.524) * (r - 3), INK);
      field.line(x, y - r - 5, x + r * 0.5, y - r - 8, INK);
      field.line(x, y - r - 5, x - 1, y - r * 1.6 - 5, INK);
      for (const side of [-1, 1]) {
        field.disc(x + side * r * 0.6, y - r * 2 - 6, 3, brass);
        field.line(x + side * r * 0.5, y - 5, x + side * r * 0.8, y, dark, 2);
      }
    } else for (const [dx, r] of [[0, 8], [11, 5]] as const) {
      field.disc(x + dx, y - r + 1, r, dark);
      for (let tooth = 0; tooth < 10; tooth++) field.rect(x + dx + Math.cos(tooth * 0.628) * r - 1, y - r + 1 + Math.sin(tooth * 0.628) * r - 1, 3, 3, brass);
      field.disc(x + dx, y - r + 1, r - 2, brass);
      field.disc(x + dx, y - r + 1, r * 0.35, INK);
    }
  });
};

const volcano = ({ field, lamps, y, long, random, every }: Ground): void => {
  for (const [at, big] of [[0.22, 44], [0.6, 34], [0.84, 26]] as const) {
    const x = Math.round(long * at);
    for (let row = 0; row < big; row++) {
      const half = 5 + row * 0.85;
      field.run(x - half, x + half, y - big + row, row % 5 === 4 ? paint("#4a3038") : paint("#6a4648"));
      field.run(x - half, x - half * 0.5, y - big + row, paint("#8a6058"));
      if (row < big * 0.8) field.run(x - 1 + Math.sin(row / 4) * 3, x + 2 + Math.sin(row / 4) * 3, y - big + row, row % 3 ? paint("#ff7a2c") : paint("#ffd34d"));
    }
    field.oval(x, y - big, 5, 1, paint("#ffe27a"));
    lamps.push([x, y - big, 26, paint("#ff8a3c")], [x, y - big * 0.4, 16, paint("#ff6a2c")]);
  }
  every(15, (x) => {
    field.shape([[x - 4, y + 1], [x, y - 7 - random() * 10], [x + 5, y + 1]], paint("#3a2830"));
    if (random() > 0.5) for (let leaf = -3; leaf < 4; leaf++) field.line(x + 9, y, x + 9 + leaf * 3, y - 9 + Math.abs(leaf), paint("#ff9a4a"));
  });
  // Who lives there likes it warm.
  for (let one = 0; one < 4; one++) {
    const x = Math.round(long * 0.42 + one * 13);
    field.oval(x, y - 3, 6, 3, paint("#e8604a"));
    for (let part = 0; part < 9; part++) field.put(x - 6 - part, y - 2 - Math.sin(part / 3) * 2, paint("#e8604a"));
    field.disc(x + 6, y - 5, 2, paint("#ff8a6a"));
    field.put(x + 7, y - 6, INK);
  }
};

const music = ({ field, lamps, y, long, random, every }: Ground): void => {
  for (let x = 0; x < long; x += 5) {
    field.rect(x, y - 2, 4, 6, paint("#fffaf0"));
    field.rect(x + 4, y - 2, 1, 6, paint("#8a8a9a"));
    if ([1, 2, 4, 5, 6].includes((x / 5) % 7)) field.rect(x + 3, y - 3, 3, 4, INK);
  }
  every(14, (x, index) => {
    const what = index % 5;
    if (what === 0) {
      // A trumpet that grows, and is heard in the mornings.
      const tall = 20 + random() * 16;
      field.rect(x, y - tall, 2, tall, paint("#e8b84a"));
      field.shape([[x - 9, y - tall - 9], [x + 11, y - tall - 9], [x + 3, y - tall + 4], [x - 1, y - tall + 4]], paint("#ffd34d"));
      field.oval(x + 1, y - tall - 9, 10, 2, paint("#b87a2c"));
      field.rect(x - 4, y - tall * 0.5, 9, 6, paint("#e8b84a"));
    } else if (what === 1) {
      field.oval(x, y - 9, 8, 9, paint("#b8602c"));
      field.oval(x, y - 20, 6, 6, paint("#c9743a"));
      field.disc(x, y - 13, 2, INK);
      field.rect(x - 1, y - 45, 3, 26, paint("#5a3424"));
      field.rect(x - 2, y - 49, 5, 5, paint("#3a2018"));
      for (const string of [-1, 1]) field.line(x + string, y - 45, x + string, y - 5, paint("#ffe9b0"));
    } else if (what === 2) {
      field.rect(x - 9, y - 12, 19, 13, paint("#d8483a"));
      field.rect(x - 9, y - 13, 19, 2, paint("#fff6e4"));
      field.rect(x - 9, y - 1, 19, 2, paint("#fff6e4"));
      for (let zig = 0; zig < 5; zig++) field.line(x - 9 + zig * 4, y - 11, x - 7 + zig * 4, y - 2, paint("#ffd34d"));
      for (const side of [-1, 1]) field.line(x + side * 3, y - 14, x + side * 9, y - 21, paint("#c98a54"));
    } else {
      const colour = paints("#6fd0f0", "#ff8ac0", "#a5e07a", "#ffd34d")[index % 4]!;
      const high = y - 17 - random() * 20;
      field.oval(x, high + 14, 4, 3, colour);
      field.rect(x + 3, high - 3, 1, 17, colour);
      if (what === 3) {
        field.oval(x + 12, high + 12, 4, 3, colour);
        field.rect(x + 15, high - 5, 1, 17, colour);
        field.shape([[x + 3, high - 3], [x + 16, high - 5], [x + 16, high - 2], [x + 3, high]], colour);
      } else field.line(x + 4, high - 3, x + 8, high + 4, colour);
      lamps.push([x, high + 14, 11, colour]);
    }
  });
};

const garden = ({ field, lamps, y, random, every }: Ground): void => {
  every(17, (x, index) => {
    const what = index % 6;
    if (what === 0) {
      field.oval(x, y - 9, 14, 11, paint("#e87a2c"));
      for (const rib of [-8, 0, 8]) field.oval(x + rib, y - 9, 4, 10, paint("#ffa04a"));
      field.rect(x, y - 24, 3, 6, paint("#5a8a3c"));
      field.rect(x - 3, y - 7, 7, 8, INK);
      field.rect(x + 7, y - 13, 4, 4, LIT);
      lamps.push([x + 9, y - 11, 12, WARM]);
    } else if (what === 1) for (let carrot = 0; carrot < 3; carrot++) {
      const cx = x - 8 + carrot * 8;
      field.oval(cx, y, 3, 3, paint("#ff8a3c"));
      for (const lean of [-4, 0, 4]) field.line(cx, y - 2, cx + lean, y - 14 - random() * 7, paint("#5fae4a"), 2);
    } else if (what === 2) {
      // Beans, and how far up they go.
      field.rect(x, y - 46, 1, 47, paint("#8a6a44"));
      for (let row = 0; row < 46; row++) field.put(x + Math.sin(row / 3) * 3, y - row, paint("#4f9a4a"));
      for (let leaf = 0; leaf < 7; leaf++) field.oval(x + (leaf % 2 ? 5 : -4), y - 5 - leaf * 6, 3, 2, paint("#7ac85a"));
    } else if (what === 3) {
      field.rect(x, y - 27, 2, 28, paint("#4f8a3c"));
      field.oval(x + 5, y - 11, 5, 2, paint("#6fb84a"));
      for (let petal = 0; petal < 12; petal++) field.disc(x + 1 + Math.cos(petal * 0.524) * 8, y - 33 + Math.sin(petal * 0.524) * 8, 2, paint("#ffc93c"));
      field.disc(x + 1, y - 33, 6, paint("#7a4a2c"));
    } else if (what === 4) {
      field.disc(x, y - 7, 8, paint("#8ac86a"));
      for (const [dx, dy, r] of [[-4, -5, 5], [5, -6, 5], [0, -10, 5]] as const) field.disc(x + dx, y + dy, r, paint("#b0e08a"));
      field.disc(x, y - 7, 3, paint("#d6f4b0"));
    } else {
      field.rect(x, y - 31, 2, 32, paint("#8a6a44"));
      field.rect(x - 11, y - 23, 24, 2, paint("#8a6a44"));
      field.rect(x - 5, y - 23, 12, 13, paint("#4a78bf"));
      field.disc(x + 1, y - 28, 4, paint("#f0d090"));
      field.rect(x - 6, y - 33, 15, 2, paint("#a8703c"));
      field.rect(x - 2, y - 37, 7, 4, paint("#a8703c"));
      field.rect(x + 9, y - 28, 4, 3, INK);
    }
  });
};

const cheese = ({ field, lamps, y, long, random, every }: Ground): void => {
  every(26, (x) => {
    const deep = 5 + random() * 30;
    field.oval(x, y + deep, 3 + random() * 6, 2 + random() * 5, paint("#c98a2c"));
  });
  every(9, (x, index) => {
    const tall = 14 + random() * 14;
    field.shape([[x - 17, y + 1], [x + 17, y + 1], [x + 17, y - tall]], paint("#ffd34d"));
    field.line(x - 17, y, x + 17, y - tall, paint("#fff0a0"), 2);
    for (const [dx, dy, r] of [[9, -6, 3], [3, -2, 2], [13, -13, 2]] as const) if (-dy < tall - 3) field.disc(x + dx, y + dy, r, paint("#d89a2c"));
    if (index % 2) {
      field.rect(x + 10, y - 7, 5, 8, INK);
      lamps.push([x + 12, y - 4, 10, WARM]);
      field.put(x + 12, y - 4, LIT);
    }
  });
  for (let mouse = 0; mouse < 9; mouse++) {
    const x = Math.round((mouse + 0.4 + random() * 0.4) * (long / 9));
    const coat = paints("#b8b0b8", "#8a7a78", "#f0ece8")[mouse % 3]!;
    field.oval(x, y - 3, 5, 3, coat);
    field.disc(x + 5, y - 5, 2, coat);
    field.disc(x + 3, y - 8, 1.6, paint("#ffb0b8"));
    field.put(x + 6, y - 6, INK);
    for (let tail = 0; tail < 8; tail++) field.put(x - 5 - tail, y - 2 - Math.sin(tail / 2) * 2, paint("#ffb0b8"));
  }
};

const toys = ({ field, lamps, y, random, every }: Ground): void => {
  const inks = paints("#e8483c", "#4a8ad8", "#ffd34d", "#5fae5a", "#b06ad0");
  every(15, (x, index) => {
    const what = index % 5;
    if (what === 0) for (let block = 0; block < 4; block++) {
      const [bx, by] = [x - 11 + (block % 3) * 11 + (block === 3 ? 6 : 0), y - 10 - (block === 3 ? 10 : 0)];
      field.block(bx, by, 10, 10, inks[(block + index) % 5]!, paint("#fff6e4"), mix(inks[(block + index) % 5]!, INK, 0.4));
      field.rect(bx + 3, by + 3, 4, 4, paint("#fff6e4"));
    } else if (what === 1) {
      field.rect(x - 3, y - 14, 7, 9, paint("#d8483a"));
      field.rect(x - 3, y - 19, 7, 5, paint("#f0c8a0"));
      field.rect(x - 4, y - 27, 9, 8, INK);
      field.rect(x - 3, y - 5, 3, 6, paint("#f4f0e8"));
      field.rect(x + 1, y - 5, 3, 6, paint("#f4f0e8"));
      field.rect(x + 6, y - 25, 1, 20, paint("#8a6a44"));
    } else if (what === 2) {
      // A ball, and the horse that is after it.
      field.oval(x, y - 10, 10, 5, paint("#c98a54"));
      field.line(x + 7, y - 12, x + 12, y - 22, paint("#c98a54"), 4);
      field.rect(x + 11, y - 24, 8, 4, paint("#c98a54"));
      for (const leg of [-6, 6]) field.line(x + leg, y - 7, x + leg * 1.4, y - 1, paint("#a86a3c"), 2);
      for (let dx = -14; dx <= 14; dx++) field.rect(x + dx, y + 1 - (dx * dx) / 48, 1, 2, inks[index % 5]!);
    } else if (what === 3) {
      const r = 8;
      field.disc(x, y - r, r, inks[0]!);
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy < r * r && Math.floor((Math.atan2(dy, dx) / Math.PI + 1) * 3) % 2) field.put(x + dx, y - r + dy, paint("#fff6e4"));
      field.disc(x, y - r, 2, inks[2]!);
    } else {
      field.rect(x, y - 34, 1, 35, paint("#8a6a44"));
      for (let ring = 0; ring < 5; ring++) field.rect(x - 9 + ring * 1.6, y - 5 - ring * 6, 19 - ring * 3.2, 5, inks[(ring + index) % 5]!);
      field.disc(x, y - 36, 3, LIT);
      lamps.push([x, y - 36, 14, WARM]);
    }
    if (random() > 0.6) field.disc(x + 18, y - 3, 3, inks[Math.floor(random() * 5)]!);
  });
};

export const MORE = { books, clocks, volcano, music, garden, cheese, toys } as const;

/** Things that belong to no world in particular. */
export const LEFT: ReadonlyArray<(ground: Ground, x: number) => void> = [
  // A door, with nothing on either side of it, and light under it.
  ({ field, lamps, y }, x) => {
    field.rect(x - 8, y - 29, 17, 30, paint("#f4ecdc"));
    field.rect(x - 6, y - 27, 13, 28, paint("#3f7a8a"));
    for (const [dx, dy] of [[-4, -24], [2, -24], [-4, -12], [2, -12]] as const) field.rect(x + dx, y + dy, 4, 9, paint("#2f5f6c"));
    field.put(x + 5, y - 13, LIT);
    field.rect(x - 6, y, 13, 1, LIT);
    lamps.push([x, y, 15, WARM]);
  },
  // A telescope and a deck chair.
  ({ field, y }, x) => {
    for (const lean of [-6, 0, 6]) field.line(x, y - 14, x + lean, y, paint("#8a6a44"));
    field.line(x - 9, y - 9, x + 11, y - 22, paint("#d8a040"), 4);
    field.line(x + 9, y - 21, x + 14, y - 24, paint("#ffe08a"), 5);
    field.line(x + 20, y, x + 32, y - 13, paint("#8a6a44"));
    field.line(x + 32, y, x + 22, y - 9, paint("#8a6a44"));
    field.line(x + 21, y - 3, x + 32, y - 13, paint("#e8604a"), 2);
  },
  // A rocket that will be ready any year now.
  ({ field, lamps, y }, x) => {
    for (let row = 0; row < 40; row++) {
      const half = row < 14 ? 7 * Math.sin((row / 14) * 1.57) : 7;
      field.run(x - half, x + half, y - 45 + row, row < 13 ? paint("#e8483c") : paint("#f4f0ea"));
      field.run(x + half * 0.4, x + half, y - 45 + row, row < 13 ? paint("#a82f2c") : paint("#c4bcc4"));
    }
    field.disc(x, y - 26, 4, paint("#8a93a5"));
    field.disc(x, y - 26, 3, paint("#8ae0ff"));
    for (const side of [-1, 1]) field.shape([[x + side * 7, y - 18], [x + side * 14, y], [x + side * 6, y - 5]], paint("#e8483c"));
    field.rect(x + 17, y - 47, 2, 48, paint("#8a93a5"));
    for (let rung = 0; rung < 9; rung++) field.rect(x + 13, y - 43 + rung * 5, 6, 1, paint("#8a93a5"));
    lamps.push([x + 18, y - 47, 10, paint("#ff6a5a")]);
  },
  // Stairs that stop.
  ({ field, y }, x) => {
    for (let step = 0; step < 11; step++) {
      field.rect(x + step * 4, y - 4 - step * 4, 5, 4, paint("#fff6e4"));
      field.rect(x + step * 4 + 1, y - step * 4, 1, 2, paint("#c9bfb0"));
    }
    for (let part = 0; part < 6; part++) field.disc(x + 42 + part * 2, y - 49 - Math.sin(part) * 1.5, 2.4, paint("#e8924a"));
    field.disc(x + 40, y - 51, 2.6, paint("#e8924a"));
    field.put(x + 39, y - 52, INK);
  },
  // A bathtub, in use.
  ({ field, y }, x) => {
    field.shape([[x - 14, y - 11], [x + 15, y - 11], [x + 11, y - 1], [x - 10, y - 1]], paint("#ffffff"));
    field.rect(x - 15, y - 12, 31, 2, paint("#dfe8f4"));
    for (let bubble = 0; bubble < 9; bubble++) field.disc(x - 11 + bubble * 2.7, y - 13 - hash(bubble, 2) * 3, 2, bubble % 2 ? paint("#ffffff") : paint("#d6f0ff"));
    field.disc(x + 5, y - 18, 4, paint("#8a6a5a"));
    field.disc(x + 2, y - 21, 1.6, paint("#8a6a5a"));
    field.disc(x + 8, y - 21, 1.6, paint("#8a6a5a"));
    field.put(x + 4, y - 18, INK);
    field.put(x + 7, y - 18, INK);
    field.rect(x - 8, y - 15, 4, 2, paint("#ffd34d"));
  },
  // A tree with a house in it and a swing under it.
  ({ field, lamps, y }, x) => {
    field.rect(x - 3, y - 34, 7, 35, paint("#7a5236"));
    for (const [dx, dy, r] of [[-12, -38, 11], [12, -40, 12], [0, -50, 13]] as const) {
      field.disc(x + dx, y + dy, r, paint("#3f8a4a"));
      field.disc(x + dx - 2, y + dy - 2, r * 0.75, paint("#6ab85a"));
    }
    field.rect(x - 8, y - 45, 16, 12, paint("#c98a54"));
    for (let row = 0; row < 6; row++) field.run(x - 10 + row, x + 9 - row, y - 45 - row, paint("#d8483a"));
    field.rect(x - 2, y - 41, 5, 5, LIT);
    lamps.push([x, y - 39, 15, WARM]);
    for (const rope of [12, 18]) field.rect(x + rope, y - 31, 1, 24, paint("#e8dcc4"));
    field.rect(x + 11, y - 7, 9, 2, paint("#a86a3c"));
  },
];

/** What is far off between the worlds: `r` is how large. */
export function giant(field: Field, kind: number, x: number, y: number, r: number, t: number, seed: number): void {
  const DARK = paint("#0b0a2c");
  const shaded = (dx: number, dy: number, colour: Paint) => mix(colour, DARK, Math.floor(Math.max(0, Math.min(1, 0.42 + (dx * 0.7 + dy * 0.6) / r)) * 5 + hash(dx & 3, dy & 3) * 0.8) / 6.5);
  const inks = [paints("#e8a56a", "#d5845a", "#f2c48a", "#c96f52"), paints("#6a9ae0", "#4a78c0", "#9ac4f4", "#3a5fa0"), paints("#c98ae0", "#a566c0", "#e4b4f4", "#8a4fa8"), paints("#8ad0a8", "#5fae8a", "#c0f0c8", "#4a8a70")][Math.floor(hash(seed, 1) * 4)]!;
  if (kind === 2) {
    // A ring that has lost its planet, and somebody has put a town in it.
    for (let step = 0; step < 900; step++) {
      const angle = (step / 900) * Math.PI * 2;
      for (let lane = -r * 0.28; lane <= r * 0.28; lane++) {
        const far = r * 0.78 + lane;
        const [dx, dy] = [Math.cos(angle) * far, Math.sin(angle) * far * 0.62];
        field.put(x + dx, y + dy, shaded(Math.round(dx), Math.round(dy + lane), inks[Math.abs(Math.floor(lane / 4 + 20)) % 4]!));
      }
    }
    for (let lamp = 0; lamp < 26; lamp++) field.put(x + Math.cos(lamp * 0.242 + t * 0.02) * r * 0.78, y + Math.sin(lamp * 0.242 + t * 0.02) * r * 0.48, LIT);
    return;
  }
  if (kind === 3) {
    // A cube. Nobody could say why not.
    const turn = Math.sin(t * 0.05 + seed) * 0.4;
    const [a, b] = [r * (0.8 + turn * 0.4), r * (0.8 - turn * 0.4)];
    for (let dx = -Math.floor(a); dx < b; dx++) {
      const left = dx < 0;
      const slope = (left ? dx / a : -dx / b) * r * 0.32;
      // The lid of it, and then one of its sides.
      for (let dy = Math.floor(-r * 0.62 - r * 0.32 - slope); dy < r * 0.5 + slope + r * 0.2; dy++) {
        const lid = dy < -r * 0.62 + slope + r * 0.32;
        const patch = hash(Math.floor((dx + 90) / 7), Math.floor((dy + 90) / 7) + seed) > 0.6;
        field.put(x + dx, y + dy, mix(patch ? inks[2]! : inks[0]!, DARK, lid ? 0 : left ? 0.2 : 0.48));
      }
    }
    return;
  }
  const ring = (front: boolean) => {
    for (let step = 0; step < 620; step++) {
      const angle = (step / 620) * Math.PI * 2;
      if (Math.sin(angle) > 0 !== front) continue;
      for (let lane = 0; lane < 9; lane++) {
        if (lane === 5) continue;
        const [dx, dy] = [Math.cos(angle) * (r * 1.45 + lane * 1.5), Math.sin(angle) * (r * 1.45 + lane * 1.5) * 0.24];
        field.tint(x + dx * 0.96 + dy * 0.3, y + dy * 0.96 - dx * 0.26, mix(inks[2]!, paint("#ffffff"), lane % 3 ? 0.2 : 0.55), 0.62);
      }
    }
  };
  if (kind === 0) ring(false);
  for (let dy = -Math.floor(r); dy <= r; dy++) {
    const half = Math.sqrt(r * r - dy * dy);
    for (let dx = -Math.floor(half); dx <= half; dx++) {
      let colour = inks[wrap(Math.floor((dy + dx * 0.27 + Math.sin((dx + t * 1.2) / 9 + (dy >> 2)) * 2) / 5), 4)]!;
      if (kind === 1) {
        // Asleep, with a nightcap of cloud.
        colour = dy < -r * 0.5 ? paint("#ffffff") : inks[hash(dx >> 2, dy >> 2) > 0.8 ? 1 : 0]!;
        if (Math.abs(dy - r * 0.05) < 1 && (Math.abs(dx + r * 0.35) < r * 0.14 || Math.abs(dx - r * 0.3) < r * 0.14)) colour = DARK;
        if ((dx - r * 0.02) ** 2 + (dy - r * 0.42) ** 2 < (r * 0.09 * (1.2 + Math.sin(t) * 0.5)) ** 2) colour = DARK;
      } else if (kind === 4) {
        // Cracked, and one sees what is in it.
        const crack = Math.abs(dx * 0.6 + dy + Math.sin(dx / 3) * 4 + Math.sin(dx / 7 + seed) * 6);
        if (crack < 1.6) colour = LIT;
        else if (crack < 3) colour = paint("#ff8a3c");
        else colour = inks[hash(dx >> 1, dy >> 1) > 0.7 ? 1 : 3]!;
        if (crack < 3) {
          field.put(x + dx, y + dy, colour);
          continue;
        }
      } else if (kind === 5 && (dx + r * 0.3) ** 2 / 2 + (dy - r * 0.2) ** 2 < (r * 0.2) ** 2) colour = mix(inks[1]!, paint("#ff6a5a"), 0.6);
      field.put(x + dx, y + dy, shaded(dx, dy, colour));
    }
  }
  if (kind === 0) ring(true);
}
export const GIANTS = 6;
