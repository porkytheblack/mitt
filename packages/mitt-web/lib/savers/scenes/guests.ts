import { hash, lerp, mix, paint, type Field, type Paint } from "../field";

// Who comes in: nobody twice, and now and then somebody one wouldn't have
// thought of. All are drawn from their number, at any size, so that they can
// come from the door up to the counter without a step in it.

/** A head is two of these high, and a grown one eleven. */
const FULL = 11;

export type Odd = "robot" | "alien" | "ghost" | "astronaut" | "cat" | "knight";
type Hair = "short" | "bob" | "long" | "bun" | "curls" | "bald" | "cap" | "beanie" | "scarf" | "mohawk" | "tail" | "quiff";
type Top = "plain" | "stripes" | "hoodie" | "suit" | "dungarees" | "roll" | "checks" | "coat";
const HAIRS: ReadonlyArray<Hair> = ["short", "bob", "long", "bun", "curls", "bald", "cap", "beanie", "scarf", "mohawk", "tail", "quiff"];
const TOPS: ReadonlyArray<Top> = ["plain", "stripes", "hoodie", "suit", "dungarees", "roll", "checks", "coat"];
const SKINS = [["#ffd9b8", "#e8b48e"], ["#f3c199", "#d49a70"], ["#dba070", "#b67c4f"], ["#b97a4c", "#935a34"], ["#8a5636", "#683d25"], ["#5f3a26", "#442818"]] as const;
const MANES = [["#2a2028", "#4a3a46"], ["#4a2c1c", "#74492f"], ["#8a5428", "#b87c42"], ["#d8a648", "#f2cf7c"], ["#c4532c", "#e87c48"], ["#b9b4be", "#e2dfe6"], ["#e07aa8", "#ffa8cc"], ["#4a8ac0", "#7cb8e6"]] as const;
const CLOTHS = [["#c8483c", "#e8705c", "#963028"], ["#3f7a68", "#62a48e", "#2b5648"], ["#e8b440", "#ffd670", "#b8842a"], ["#4a5a9a", "#7484c4", "#333f70"], ["#7a4a8a", "#a474b4", "#573264"], ["#e8e2d4", "#ffffff", "#bdb4a4"], ["#3a3844", "#5a5868", "#26242e"], ["#e08a58", "#ffb082", "#b06438"], ["#5a9ac4", "#88c0e4", "#3d7298"], ["#8aa84a", "#aecb70", "#647c32"]] as const;

export interface Guest {
  readonly seed: number;
  readonly odd?: Odd;
  readonly child: boolean;
  readonly hair: Hair;
  readonly top: Top;
  readonly glasses: boolean;
  readonly beard: boolean;
  readonly phones: boolean;
  readonly ring: boolean;
  /** How high it speaks: 1 is in the middle. */
  readonly voice: number;
  /** What it has to wear where it works: as it is, lit, and shaded. */
  readonly wears?: readonly [string, string, string];
}

export function guestOf(seed: number, odd?: Odd): Guest {
  const any = (which: number) => hash(seed, which);
  const child = !odd && any(1) > 0.88;
  const grown = HAIRS[Math.floor(any(2) * HAIRS.length)]!;
  const hair = child && grown === "bald" ? "short" : grown;
  return {
    seed, child, hair,
    ...(odd ? { odd } : {}),
    top: TOPS[Math.floor(any(3) * TOPS.length)]!,
    glasses: any(4) > 0.7,
    beard: !child && (hair === "short" || hair === "bald" || hair === "cap" || hair === "quiff") && any(5) > 0.5,
    phones: any(6) > 0.88,
    ring: any(7) > 0.7,
    voice: odd === "robot" ? 0.7 : odd === "alien" ? 1.9 : odd === "cat" ? 1.6 : child ? 1.55 : 0.78 + any(8) * 0.55,
  };
}

export type Doing = "stand" | "cup" | "read" | "type" | "wave" | "phone" | "talk" | "knit" | "eat";
export interface Bearing {
  readonly turn?: -1 | 0 | 1;
  /** Steps it has made; without them it stands. */
  readonly walk?: number;
  readonly sits?: boolean;
  readonly doing?: Doing;
  /** Its mouth is open. */
  readonly talks?: boolean;
  readonly glad?: boolean;
  readonly blink?: boolean;
  /** Where it looks. */
  readonly look?: readonly [number, number];
  /** Goes on and on, for what it does over and over. */
  readonly t?: number;
  readonly wash?: Paint;
  readonly share?: number;
  /** What it carries. */
  readonly holds?: Paint;
  /** While it eats: how far what it has between its sticks is up at its mouth. */
  readonly lift?: number;
  /** Seen from behind. */
  readonly back?: boolean;
}

/** How tall it is, in its own measure. */
export const tallOf = ({ child }: Guest): number => (child ? FULL * 0.8 : FULL);

/** Paints one that stands with its feet at x, foot. `size`: half a head, in cells. */
export function person(field: Field, guest: Guest, x: number, foot: number, size: number, { turn = 0, walk, sits = false, doing = "stand", talks = false, glad = false, blink = false, look = [0, 0], t = 0, wash = 0, share = 0, holds, lift = 0, back = false }: Bearing = {}): void {
  const { seed, odd, child } = guest;
  const any = (which: number) => hash(seed, which);
  const ink = (hex: string): Paint => (share > 0 ? mix(paint(hex), wash, share) : paint(hex));
  const low = child ? FULL * 0.2 : 0;
  const breath = walk === undefined ? Math.sin(t * 1.7 + seed) * 0.05 : Math.abs(Math.sin(walk * Math.PI)) * 0.22;
  // From here up everything is moved down for a child, and up by its breath.
  const y = (up: number) => foot - (up - low * (up > 4.4 ? 1 : up / 4.4) + (up > 4.4 ? breath : 0)) * size;
  const px = (across: number) => x + across * size;
  const oval = (cx: number, cy: number, rx: number, ry: number, colour: Paint) => field.oval(Math.round(px(cx)), Math.round(y(cy)), Math.max(0.5, rx * size), Math.max(0.5, ry * size), colour);
  const box = (l: number, b: number, r: number, h: number, colour: Paint) => {
    const [left, top] = [Math.round(px(l)), Math.round(y(h))];
    field.rect(left, top, Math.max(1, Math.round(px(r)) - left), Math.max(1, Math.round(y(b)) - top), colour);
  };
  const shape = (colour: Paint, ...corners: ReadonlyArray<readonly [number, number]>) => field.shape(corners.map(([a, b]) => [px(a), y(b)] as const), colour);
  const line = (x0: number, y0: number, x1: number, y1: number, colour: Paint, thick: number) => field.line(px(x0), y(y0), px(x1), y(y1), colour, Math.max(1, Math.round(thick * size)));

  const [skin, dusk] = odd === "alien" ? [ink("#8fd66a"), ink("#5fa848")] : odd === "robot" ? [ink("#c3cad1"), ink("#8b96a4")] : odd === "cat" ? [ink("#e8a04a"), ink("#c07a30")] : SKINS[Math.floor(any(10) * SKINS.length)]!.map(ink) as [Paint, Paint];
  const [mane, shine] = MANES[Math.floor(any(11) * (any(12) > 0.85 ? MANES.length : 6))]!.map(ink) as [Paint, Paint];
  const [cloth, lit, shade] = (guest.wears && odd ? guest.wears : odd === "astronaut" ? ["#e8edf4", "#ffffff", "#b4bfcf"] : odd === "robot" ? ["#8b96a4", "#c3cad1", "#66707e"] : odd === "cat" ? ["#b99a6c", "#d8bc90", "#8f744a"] : odd === "knight" ? ["#9aa6b4", "#d3dbe4", "#6c7888"] : guest.wears ?? CLOTHS[Math.floor(any(13) * CLOTHS.length)]!).map(ink) as [Paint, Paint, Paint];
  const legs = odd === "astronaut" ? ink("#cfd6e2") : ink(["#3a4668", "#4a4038", "#2c2c38", "#6a5a48", "#54688a"][Math.floor(any(14) * 5)]!);
  const dark = ink("#2a1c22");
  const white = ink("#ffffff");

  if (odd === "ghost") return haunt(field, x, foot, size, t, { talks, blink, ink });

  // Legs, or none where the table is.
  const stride = walk === undefined ? 0 : Math.sin(walk * Math.PI) * 0.9;
  if (!sits) for (const leg of [-1, 1] as const) {
    const swing = leg * stride;
    line(leg * 0.62, 4.6, leg * 0.6 + swing * 0.8, 0.5 + Math.max(0, swing) * 0.4, leg < 0 ? legs : mix(legs, dark, 0.3), 0.95);
    box(leg * 0.6 + swing * 0.8 - 0.6, Math.max(0, swing) * 0.4, leg * 0.6 + swing * 0.8 + 0.7, 0.55 + Math.max(0, swing) * 0.4, dark);
  }

  const { hair, top } = guest;
  const face = turn * 0.24;
  // What hangs down behind.
  if (!odd && hair === "long") shape(mane, [-1.12, 10], [1.12, 10], [1.3, 7], [-1.3, 7]);
  if (!odd && hair === "tail") line(turn ? -turn * 0.9 : 0.9, 10.2, (turn ? -turn : 1) * 1.5 + Math.sin(t * 2 + seed) * 0.08, 8.2, mane, 0.6);

  // The body: narrower at the neck.
  const coat = top === "coat" || odd === "cat";
  shape(cloth, [-0.9, 8.35], [0.9, 8.35], [1.85, 7.7], [coat ? 1.9 : 1.5, coat ? 3.2 : 4.3], [coat ? -1.9 : -1.5, coat ? 3.2 : 4.3], [-1.85, 7.7]);
  shape(shade, [0.95, 8.2], [1.85, 7.7], [1.5, 4.3], [0.9, 4.3]);
  shape(lit, [-1.5, 7.9], [-1.1, 8], [-1.2, 5], [-1.55, 5]);
  if (odd === "astronaut" || odd === "robot") {
    box(-0.8, 5.8, 0.8, 7.1, ink("#3f4a5c"));
    for (let lamp = 0; lamp < 3; lamp++) box(-0.6 + lamp * 0.45, 6.5, -0.3 + lamp * 0.45, 6.85, ink(Math.floor(t * 1.6 + lamp + seed) % 3 ? "#ffd34d" : "#ee5a4a"));
    box(-0.6, 6, 0.6, 6.25, ink("#8fd0ff"));
  } else if (odd === "knight") for (let row = 0; row < 3; row++) box(-1.3, 5 + row, 1.3, 5.12 + row, shade);
  else if (top === "stripes") for (let row = 0; row < 5; row++) shape(white, [-1.62, 4.7 + row * 0.7], [1.62, 4.7 + row * 0.7], [1.64, 4.98 + row * 0.7], [-1.64, 4.98 + row * 0.7]);
  else if (top === "checks") {
    for (let row = 0; row < 4; row++) box(-1.55, 4.8 + row * 0.85, 1.55, 4.95 + row * 0.85, lit);
    for (let column = -2; column < 3; column++) box(column * 0.62, 4.4, column * 0.62 + 0.14, 8, lit);
  } else if (top === "hoodie") {
    oval(0, 8.2, 1.25, 0.5, shade);
    box(-0.9, 4.7, 0.9, 5.7, shade);
    for (const cord of [-0.35, 0.35]) line(cord, 8, cord, 7.1, white, 0.12);
  } else if (top === "suit" || coat) {
    shape(white, [-0.55, 8.35], [0.55, 8.35], [0, 6.4]);
    if (top === "suit") shape(ink("#c23c3c"), [-0.15, 8.1], [0.15, 8.1], [0.22, 6.9], [0, 6.5], [-0.22, 6.9]);
    line(0, 6.5, 0, 4.2, shade, 0.14);
  } else if (top === "dungarees") {
    box(-0.95, 4.2, 0.95, 6.6, ink("#4a688f"));
    for (const strap of [-0.8, 0.55]) box(strap, 6.4, strap + 0.28, 8.1, ink("#4a688f"));
    box(-0.4, 5.4, 0.4, 6.1, ink("#3a5474"));
  } else if (top === "roll") box(-0.62, 8.1, 0.62, 8.8, lit);

  // Its head.
  if (top !== "roll" && !odd) box(-0.42, 8, 0.42, 9, dusk);
  if (odd === "astronaut") {
    oval(0, 9.75, 1.6, 1.6, lit);
    oval(0, 9.75, 1.6, 1.6, mix(lit, ink("#8fd0ff"), 0.3));
  }
  if (odd === "robot") {
    box(-1.05, 8.75, 1.05, 10.7, skin);
    box(0.7, 8.75, 1.05, 10.7, dusk);
    line(0, 10.7, 0, 11.4, dusk, 0.16);
    oval(0, 11.5, 0.24, 0.24, ink(Math.sin(t * 5 + seed) > 0 ? "#ff6a5a" : "#8a3a34"));
    box(-0.8 + face, 9.5, 0.8 + face, 10.2, dark);
    for (const eye of [-0.45, 0.3]) box(eye + face + look[0] * 0.1, blink ? 9.8 : 9.65, eye + face + 0.28 + look[0] * 0.1, blink ? 9.88 : 10.05, ink("#7cf0ff"));
    for (let tooth = 0; tooth < 5; tooth++) box(-0.5 + tooth * 0.22 + face, 9, -0.36 + tooth * 0.22 + face, talks && tooth % 2 ? 9.35 : 9.2, dark);
  } else if (odd === "knight") {
    oval(0, 9.75, 1.05, 1.15, cloth);
    box(-1.05, 8.7, 1.05, 9.7, cloth);
    box(0.65, 8.75, 1, 10.1, shade);
    box(-0.85 + face, 9.6, 0.85 + face, 9.95, dark);
    if (!blink) for (const eye of [-0.45, 0.3]) box(eye + face, 9.68, eye + face + 0.2, 9.86, white);
    for (let hole = 0; hole < 3; hole++) box(-0.4 + hole * 0.32, 9, -0.28 + hole * 0.32, talks ? 9.4 : 9.25, dark);
    for (let plume = 0; plume < 5; plume++) oval(-0.1 + plume * 0.26, 11.1 + Math.sin(plume * 0.9 + t * 2) * 0.1 - plume * 0.12, 0.3, 0.3, ink("#e0473c"));
  } else {
    if (!odd) for (const ear of [-1, 1]) if (ear !== turn) oval(ear * 0.95, 9.6, 0.2, 0.28, dusk);
    if (odd === "cat") for (const ear of [-1, 1]) shape(skin, [ear * 0.95, 10.2], [ear * 0.85, 11.3], [ear * 0.2, 10.6]);
    if (odd === "alien") {
      oval(0, 10, 1.25, 1.1, skin);
      for (const horn of [-1, 1]) {
        line(horn * 0.5, 10.9, horn * 0.8 + Math.sin(t * 3 + horn) * 0.1, 11.8, dusk, 0.14);
        oval(horn * 0.8 + Math.sin(t * 3 + horn) * 0.1, 11.9, 0.2, 0.2, ink("#ffe08a"));
      }
    }
    oval(0, 9.72, 0.98, 1.08, skin);
    shape(dusk, [0.62, 10.3], [0.95, 9.9], [0.8, 9.1], [0.5, 8.75]);
    if (!back) features();
    else if (!odd && hair !== "bald") oval(0, 9.72, 0.98, 1.08, mane);
  }
  if (odd === "astronaut") {
    // Glass has a light in it.
    line(-0.9, 10.5, -0.5, 10.95, white, 0.16);
    box(-1, 8, 1, 8.4, ink("#ef5a3c"));
  }
  if (!odd) crown();
  arms();

  function features(): void {
    const eyes = 9.72 + look[1] * 0.08;
    for (const side of [-1, 1]) {
      const ex = side * 0.4 + face + look[0] * 0.07;
      if (odd === "alien") {
        oval(side * 0.52 + face, 9.95, 0.36, blink ? 0.07 : 0.44, dark);
        if (!blink) oval(side * 0.52 + face - 0.1, 10.15, 0.1, 0.12, white);
      } else if (glad && !talks) {
        // Eyes that smile are two small bows.
        line(ex - 0.2, eyes, ex, eyes + 0.18, dark, 0.13);
        line(ex, eyes + 0.18, ex + 0.2, eyes, dark, 0.13);
      } else box(ex - 0.11, blink ? eyes - 0.03 : eyes - 0.16, ex + 0.13, blink ? eyes + 0.06 : eyes + 0.18, dark);
      if (!odd && size > 7) line(side * 0.24 + face, 10.18 + (glad ? 0.08 : 0), side * 0.58 + face, 10.14 + (glad ? 0.08 : 0), mane, 0.11);
      if (size > 6 && odd !== "alien") oval(side * 0.64 + face, 9.36, 0.19, 0.12, mix(skin, ink("#f0705a"), glad ? 0.55 : 0.3));
      if (guest.glasses && !odd) field.ring(Math.round(px(ex)), Math.round(y(eyes)), Math.max(1.4, size * 0.3), dark);
    }
    if (guest.glasses && !odd) line(-0.12 + face, eyes, 0.12 + face, eyes, dark, 0.09);
    if (size > 6) box(-0.06 + face * 1.3, 9.35, 0.12 + face * 1.3, 9.52, dusk);
    if (guest.beard && !odd) {
      shape(mane, [-0.92, 9.5], [-0.5, 9.25], [0.5, 9.25], [0.92, 9.5], [0.66, 8.72], [0, 8.42], [-0.66, 8.72]);
      box(-0.36 + face, 9.16, 0.36 + face, 9.3, mane);
    }
    if (odd === "cat") for (const side of [-1, 1]) for (const row of [9.1, 9.3]) line(side * 0.55, row, side * 1.25, row + (row - 9.2) * 0.8, white, 0.06);
    if (talks) oval(face, 9.05, 0.2, 0.17, ink("#7a2c2c"));
    else if (glad) {
      line(face - 0.26, 9.14, face, 9, dark, 0.11);
      line(face, 9, face + 0.26, 9.14, dark, 0.11);
    } else box(face - 0.18, 9.02, face + 0.2, 9.1, dark);
  }

  function crown(): void {
    const cap = (colour: Paint, down: number) => {
      // What of the head is over this line, a little larger than it.
      const r = size * 1.04;
      const [cx, cy] = [Math.round(px(0)), y(9.78)];
      for (let row = Math.floor(cy - r * 1.12); row <= y(down); row++) {
        const half = r * Math.sqrt(Math.max(0, 1 - ((row - cy) / (r * 1.12)) ** 2));
        field.run(cx - half, cx + half, row, colour);
      }
    };
    if (hair === "bald") {
      if (any(15) > 0.5) for (const side of [-1, 1]) oval(side * 0.92, 9.8, 0.16, 0.3, mane);
    } else if (hair === "cap" || hair === "beanie") {
      const [hat, bright] = CLOTHS[Math.floor(any(16) * CLOTHS.length)]!.map(ink) as [Paint, Paint];
      for (const side of [-1, 1]) oval(side * 0.9, 9.9, 0.2, 0.32, mane);
      cap(hat, 10.15);
      if (hair === "cap") shape(bright, [turn < 0 ? -1.7 : turn > 0 ? 0 : -1, 10.28], [turn < 0 ? 0 : turn > 0 ? 1.7 : 1, 10.28], [turn < 0 ? 0 : turn > 0 ? 1.7 : 0.9, 10.05], [turn < 0 ? -1.7 : turn > 0 ? 0 : -0.9, 10.05]);
      else {
        box(-1.05, 10.12, 1.05, 10.4, bright);
        oval(0, 11.05, 0.32, 0.3, bright);
      }
    } else if (hair === "scarf") {
      const [veil, bright] = CLOTHS[Math.floor(any(16) * CLOTHS.length)]!.map(ink) as [Paint, Paint];
      cap(veil, 10.2);
      for (const side of [-1, 1]) shape(veil, [side * 1.08, 10.2], [side * 0.72, 10.2], [side * 0.72, 9.1], [side * 0.3, 8.6], [side * 1.3, 8]);
      shape(veil, [-0.8, 8.9], [0.8, 8.9], [1.2, 7.8], [-1.2, 7.8]);
      line(-0.7, 8.4, 0.8, 8, bright, 0.12);
    } else {
      cap(mane, 10.3);
      if (hair === "curls") for (let curl = 0; curl < 11; curl++) {
        const angle = Math.PI * (curl / 10) * 1.3 - 0.47;
        oval(Math.cos(angle) * 1.12, 10 + Math.sin(angle) * 1.05, 0.42, 0.42, curl % 3 === 1 ? shine : mane);
      }
      if (hair === "bob" || hair === "long") for (const side of [-1, 1]) box(side < 0 ? -1.14 : 0.74, hair === "bob" ? 8.8 : 8.2, side < 0 ? -0.74 : 1.14, 10.35, mane);
      if (hair === "bun") oval(0, 11.15, 0.5, 0.46, mane);
      if (hair === "mohawk") for (let spike = 0; spike < 6; spike++) oval(-0.35 + spike * 0.14, 10.9 + (spike % 2) * 0.2, 0.22, 0.6, spike % 2 ? shine : ink("#e0509a"));
      if (hair === "quiff") shape(shine, [-0.9, 10.3], [-0.75, 11.15], [0.5, 11.5], [1, 10.9], [0.8, 10.4]);
      if (hair === "short" || hair === "tail") shape(mane, [-0.98, 10.4], [0.5, 10.5], [0.2, 9.95], [-0.7, 10]);
      line(-0.55, 10.72, 0.1, 10.88, shine, 0.16);
    }
    if (guest.phones) {
      for (const side of [-1, 1]) oval(side * 1.05, 9.65, 0.26, 0.4, ink("#e0503c"));
      for (let step = 0; step <= 12; step++) box(Math.cos((step / 12) * Math.PI) * 1.12 - 0.08, 9.8 + Math.sin((step / 12) * Math.PI) * 1.3, Math.cos((step / 12) * Math.PI) * 1.12 + 0.1, 9.95 + Math.sin((step / 12) * Math.PI) * 1.3, ink("#3a3844"));
    }
    if (guest.ring && hair !== "scarf") for (const side of [-1, 1]) box(side * 0.98 - 0.05, 9.15, side * 0.98 + 0.12, 9.33, ink("#ffd34d"));
  }

  function arms(): void {
    const sleeve = (side: -1 | 1, ex: number, ey: number, hx: number, hy: number) => {
      const colour = side < 0 ? mix(cloth, lit, 0.35) : shade;
      line(side * 1.6, 7.5, ex, ey, colour, 0.72);
      line(ex, ey, hx, hy, colour, 0.62);
      oval(hx, hy, 0.38, 0.36, odd === "astronaut" || odd === "knight" ? lit : skin);
    };
    const tap = Math.sin(t * 11 + seed) * 0.1;
    if (doing === "wave") {
      sleeve(-1, -2, 5.8, -1.7, 4.7);
      sleeve(1, 2.5, 7.6, 2.4 + Math.sin(t * 9) * 0.4, 9.6);
    } else if (doing === "cup") {
      // To its mouth, and down again.
      const up = Math.max(0, Math.sin(t * 0.55 + seed)) ** 6;
      const [cx, cy] = [0.1 + face, 6 + up * 2.6];
      sleeve(-1, -1.9, 5.6, -0.6, 5.2);
      sleeve(1, 1.9, 5.7 + up, cx + 0.45, cy);
      box(cx - 0.32, cy - 0.2, cx + 0.3, cy + 0.42, holds ?? white);
    } else if (doing === "eat") {
      // With two sticks, from what is before it up to its mouth.
      const [hx, hy] = [lerp(1.5, 1.35, lift), lerp(5.3, 7.9, lift)];
      const [mx, my] = [lerp(0.2, 0.1 + face, lift), lerp(4.5, 9, lift)];
      sleeve(-1, -1.9, 5.7, -1, 5);
      sleeve(1, 2, 5.9 + lift, hx, hy);
      for (const stick of [-0.12, 0.12]) line(hx + 0.3, hy + 0.5, mx + 0.2, my + stick, ink("#8a3a2c"), 0.11);
      if (holds) oval(mx, my, 0.34, 0.24, holds);
    } else if (doing === "read") {
      sleeve(-1, -1.9, 5.8, -1, 6);
      sleeve(1, 1.9, 5.8, 1, 6);
      const cover = CLOTHS[Math.floor(any(17) * CLOTHS.length)]!.map(ink);
      shape(cover[0]!, [-1.1, 6.9], [0, 6.6], [0, 5.2], [-1.1, 5.5]);
      shape(cover[2]!, [1.1, 6.9], [0, 6.6], [0, 5.2], [1.1, 5.5]);
      const leaf = (t * 0.22 + seed * 0.37) % 1;
      if (leaf < 0.08) shape(white, [0, 6.7], [1.1 - (leaf / 0.08) * 2.2, 7.2], [1.1 - (leaf / 0.08) * 2.2, 5.7], [0, 5.3]);
    } else if (doing === "type") {
      sleeve(-1, -1.9, 5.7, -0.6, 5.2 + tap);
      sleeve(1, 1.9, 5.7, 0.6, 5.2 - tap);
    } else if (doing === "phone") {
      sleeve(-1, -1.9, 5.7, -0.7, 5.1);
      sleeve(1, 1.8, 5.9, 0.7, 6.6);
      box(0.35, 6.5, 0.85, 7.4, dark);
      box(0.42, 6.65, 0.78, 7.3, ink("#a8dcff"));
    } else if (doing === "knit") {
      sleeve(-1, -1.9, 5.6, -0.5 + tap, 5.7);
      sleeve(1, 1.9, 5.6, 0.5 - tap, 5.7);
      shape(ink("#e07aa8"), [-0.7, 5.6], [0.7, 5.6], [0.8, 4.4], [-0.8, 4.4]);
      line(-1, 6.5 + tap, 0.4, 5.6, white, 0.1);
      line(1, 6.5 - tap, -0.4, 5.6, white, 0.1);
    } else if (doing === "talk") {
      const say = Math.sin(t * 3.1 + seed) * 0.6;
      sleeve(-1, -1.9, 5.7, -0.8, 5.3);
      sleeve(1, 2, 5.9, 1.7 + say * 0.4, 6.7 + say);
    } else {
      const swing = stride * 0.7;
      sleeve(-1, -1.95 - swing * 0.2, 6, -1.8 + swing, 4.6);
      sleeve(1, 1.95 - swing * 0.2, 6, 1.8 - swing, 4.6);
      if (holds) box(1.35 - swing, 4.2, 2.1 - swing, 5.4, holds);
    }
  }
}

/** One that is no longer among us, and still comes for its coffee. */
function haunt(field: Field, x: number, foot: number, size: number, t: number, { talks, blink, ink }: { talks: boolean; blink: boolean; ink: (hex: string) => Paint }): void {
  const [body, edge, dark] = [ink("#eaf2ff"), ink("#b9cdf4"), ink("#33406a")];
  const top = foot - size * (10.4 + Math.sin(t * 1.4) * 0.4);
  for (let row = 0; row < size * 7.6; row++) {
    const share = row / (size * 7.6);
    const half = size * (share < 0.24 ? 1.7 * Math.sqrt(1 - (1 - share / 0.24) ** 2) : 1.7 + (share - 0.24) * 0.5);
    const sway = Math.sin(row / size - t * 2.2) * share * size * 0.3;
    for (let column = -Math.floor(half); column <= half; column++) {
      if (share > 0.86 && Math.sin((column / size) * 4.4 + t * 2) * 0.07 + 0.93 < share) continue;
      field.tint(Math.round(x + sway + column), Math.round(top + row), column > half * 0.6 ? edge : body, 0.86 - share * 0.45);
    }
  }
  for (const side of [-1, 1]) field.oval(x + side * size * 0.55, top + size * 1.7, size * 0.24, blink ? 0.5 : size * 0.36, dark);
  field.oval(x, top + size * 2.6, size * 0.24, size * (talks ? 0.36 : 0.14), dark);
}
