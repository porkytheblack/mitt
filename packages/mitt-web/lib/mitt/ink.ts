// The glove's colours. A picture is a grid of these, one letter a pixel, so
// a prop can be drawn as rows of text; the palette turns letters into paint.

export const INK = {
  ".": undefined,
  /** Outline: dark hide. */
  K: "#4a2917",
  /** Leather: lit, plain, shaded, and the one bright spot. */
  L: "#eab274",
  B: "#d6944f",
  S: "#b57238",
  H: "#fbdcae",
  /** Seams on the leather. */
  T: "#95592a",
  /** The cuff: canvas, and its shade. */
  C: "#fff4dc",
  D: "#e2cda6",
  /** Mitt's sun, and the cuff's stitches, which take the colour of the kit it wears. */
  Y: "#f7b415",
  X: "#f7b415",
  /** Face. */
  E: "#2b1509",
  W: "#ffffff",
  P: "#f0906f",
  M: "#7c3a1f",
  R: "#e8604a",
  /** Boots. */
  F: "#7a4a2b",
  G: "#543019",
  /** Props: steel, glass, sea, land, spark, paper. */
  A: "#c3cad1",
  N: "#79838d",
  I: "#d3eaff",
  O: "#4a90ea",
  V: "#46b865",
  Z: "#8f97a3",
  J: "#ffe08a",
  Q: "#f5f1e8",
  /** What a glove may have of its own: its eyes and their glint, what it wears and the shade of that, and what glows on it. */
  e: "#2b1509",
  w: "#ffffff",
  p: "#e8604a",
  q: "#b23f2d",
  g: "#f7b415",
  /** The shadow it stands on. */
  U: "rgba(52, 28, 12, 0.16)",
} as const;

export type Ink = keyof typeof INK;
/** The paint a glove has instead of the first one's. */
export type Inks = Readonly<Partial<Record<Ink, string>>>;

/** A picture being painted: `width` × `height` pixels, each an ink or clear. */
export class Picture {
  private readonly cells: Ink[];

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.cells = new Array<Ink>(width * height).fill(".");
  }

  at(x: number, y: number): Ink {
    return x < 0 || y < 0 || x >= this.width || y >= this.height ? "." : this.cells[y * this.width + x]!;
  }

  put(x: number, y: number, ink: Ink): void {
    if (ink === "." || x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    this.cells[y * this.width + x] = ink;
  }

  /** A horizontal run of one ink, both ends included. */
  run(from: number, to: number, y: number, ink: Ink): void {
    for (let x = from; x <= to; x++) this.put(x, y, ink);
  }

  /** Art drawn as rows of letters, its top left at x, y. Dots leave what is under them. */
  art(rows: ReadonlyArray<string>, x: number, y: number): void {
    rows.forEach((row, dy) => {
      for (let dx = 0; dx < row.length; dx++) this.put(x + dx, y + dy, row[dx] as Ink);
    });
  }
}
