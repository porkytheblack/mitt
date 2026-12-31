import type { Glove, GloveId } from "../mitt/gloves";
import { INK, type Ink } from "../mitt/ink";
import { clamp, dither, lerp, mix, paint, type Field, type Paint } from "./field";

// The glove and its other one, as one's own two hands: seen from behind and
// above, with an arm in each. They are drawn joint by joint, so that they can
// be anywhere between two ways of holding something.

/** Where a finger points (0 is ahead, below zero to the side of the thumb), how much of its length is in sight, and how much it bends at each joint. */
type Finger = readonly [way: number, long: number, bend: number];
export interface Grip {
  /** From the first to the little one. */
  readonly fingers: readonly [Finger, Finger, Finger, Finger];
  readonly thumb: Finger;
}

export const GRIPS = {
  flat: { fingers: [[-0.32, 1, 0.04], [-0.08, 1, 0], [0.13, 1, -0.02], [0.4, 1, -0.06]], thumb: [-0.95, 1, 0.22] },
  /** At rest: a little closed. */
  easy: { fingers: [[-0.2, 0.86, 0.02], [-0.04, 0.84, 0.02], [0.1, 0.8, 0], [0.26, 0.76, -0.04]], thumb: [-0.72, 0.95, 0.28] },
  /** Round a handle that is under it. */
  fist: { fingers: [[-0.12, 0.44, 0], [-0.03, 0.46, 0], [0.06, 0.45, 0], [0.16, 0.42, 0]], thumb: [-0.42, 0.72, 0.85] },
  /** Round something that stands beside it: its fingers go behind that, its thumb before it. */
  hold: { fingers: [[-0.75, 1, -0.3], [-0.68, 1.02, -0.36], [-0.6, 0.98, -0.42], [-0.5, 0.94, -0.5]], thumb: [-1.3, 1.05, -0.12] },
  pinch: { fingers: [[-0.46, 0.9, -0.12], [-0.2, 0.62, -0.1], [0.02, 0.5, 0], [0.2, 0.46, 0]], thumb: [-0.62, 1.12, 0.16] },
  point: { fingers: [[-0.06, 1.04, 0], [0, 0.46, 0], [0.08, 0.44, 0], [0.18, 0.42, 0]], thumb: [-0.5, 0.74, 0.8] },
  wide: { fingers: [[-0.52, 1.02, 0.02], [-0.16, 1.05, 0], [0.18, 1.02, 0], [0.58, 1, 0]], thumb: [-1.2, 1.05, 0.1] },
  /** Its thumb out, the rest of it closed. */
  good: { fingers: [[-0.05, 0.44, 0], [0, 0.44, 0], [0.05, 0.43, 0], [0.1, 0.42, 0]], thumb: [-1.5, 1.16, 0.02] },
} as const satisfies Readonly<Record<string, Grip>>;
export type GripId = keyof typeof GRIPS;

export interface Aim {
  /** Where the middle of its palm is to be, in cells of the field. */
  readonly x: number;
  readonly y: number;
  readonly grip: GripId;
  /** Turned this much more than its arm turns it, clockwise. */
  readonly turn?: number;
  /** How quickly it gets there: 1 is at its ease. */
  readonly haste?: number;
}

/** What it is made of: outline, lit, plain, shaded, and the bright spots. */
type Hide = readonly [edge: Paint, light: Paint, body: Paint, shade: Paint, high: Paint];
type Joint = readonly [x: number, y: number, r: number];

/** What is worn over the arms: whoever wears that glove would. */
const SLEEVES: Readonly<Record<GloveId, readonly [light: string, body: string, shade: string]>> = {
  mitt: ["#7fa3c9", "#5a80ab", "#3f6088"],
  leather: ["#ffffff", "#e9e6ee", "#bdb9cc"],
  biker: ["#4c4a55", "#2c2a33", "#1a1920"],
  astronaut: ["#ffffff", "#e3e8f0", "#b4bfcf"],
  hacker: ["#4a4460", "#322d45", "#211d30"],
  pilot: ["#a0673c", "#7a4a2a", "#55311b"],
};

const NOWHERE = -9_999;

/** As a spring draws it that never swings over: where it is after so long, and how fast it goes. */
function drawn(at: number, speed: number, to: number, pull: number, dt: number): readonly [at: number, speed: number] {
  const off = at - to;
  const go = (speed + pull * off) * dt;
  const left = Math.exp(-pull * dt);
  return [to + (off + go) * left, (speed - pull * go) * left];
}

export class Hands {
  private readonly pair: readonly [Hand, Hand];

  constructor(glove: Glove, width: number, height: number, /** Half as wide as a palm, in cells. */ private readonly size: number, /** Out where there is no air, everybody wears the same over their arms. */ suit = false) {
    this.pair = [new Hand(glove, -1, width, height, size, suit), new Hand(glove, 1, width, height, size, suit)];
  }

  get left(): Hand {
    return this.pair[0];
  }
  get right(): Hand {
    return this.pair[1];
  }
  go(dt: number): void {
    for (const hand of this.pair) hand.go(dt);
  }
  /** How large they are. */
  get wide(): number {
    return this.size;
  }
}

export class Hand {
  x = NOWHERE;
  y = NOWHERE;
  turn = 0;
  private readonly speed: [x: number, y: number] = [0, 0];
  private fingers: number[][];
  private thumb: number[];
  private aim: Aim;
  private readonly hide: Hide;
  private readonly inks: (ink: Ink) => Paint;
  private readonly sleeve: Hide;
  private readonly elbow: { readonly x: number; readonly y: number };

  constructor(
    private readonly glove: Glove,
    /** -1 is the left one. */
    readonly side: -1 | 1,
    width: number,
    private readonly height: number,
    private readonly size: number,
    suit = false,
  ) {
    const inks = { ...INK, ...glove.inks } as Record<Ink, string | undefined>;
    this.inks = (ink) => paint(inks[ink]?.startsWith("#") ? inks[ink] : "#000000");
    this.hide = [this.inks("K"), this.inks("L"), this.inks("B"), this.inks("S"), this.inks("H")];
    const [light, body, shade] = SLEEVES[suit ? "astronaut" : glove.id].map(paint) as [Paint, Paint, Paint];
    this.sleeve = [mix(shade, paint("#000000"), 0.35), light, body, shade, light];
    this.elbow = { x: width / 2 + side * Math.min(width * 0.5, size * 7), y: height + size * 5 };
    this.aim = { x: this.elbow.x, y: height + size * 4, grip: "easy" };
    const { fingers, thumb } = GRIPS.easy;
    this.fingers = fingers.map((finger) => [...finger]);
    this.thumb = [...thumb];
  }

  to(aim: Aim): void {
    this.aim = aim;
    if (this.x === NOWHERE) [this.x, this.y] = [aim.x, aim.y];
  }
  /** Whether it is where it was to be. */
  get there(): boolean {
    return Math.hypot(this.aim.x - this.x, this.aim.y - this.y) < this.size * 0.4;
  }

  go(dt: number): void {
    const { x, y, grip, turn = 0, haste = 1 } = this.aim;
    // It gathers speed and slows down again, and takes its time over a long way.
    const pull = (15 * haste) / (1 + Math.hypot(x - this.x, y - this.y) / 260);
    [this.x, this.speed[0]] = drawn(this.x, this.speed[0], x, pull, dt);
    [this.y, this.speed[1]] = drawn(this.y, this.speed[1], y, pull, dt);
    const near = 1 - Math.exp(-dt * 8 * haste);
    const arm = Math.atan2(this.x - this.elbow.x, this.elbow.y - this.y);
    this.turn += (clamp(arm * 0.8, -0.9, 0.9) + turn - this.turn) * near;
    const close = 1 - Math.exp(-dt * 11 * haste);
    const { fingers, thumb } = GRIPS[grip];
    fingers.forEach((finger, index) => finger.forEach((value, part) => (this.fingers[index]![part]! += (value - this.fingers[index]![part]!) * close)));
    thumb.forEach((value, part) => (this.thumb[part]! += (value - this.thumb[part]!) * close));
  }

  /** A place on the hand: so many half palms to the side of its little finger, and so many ahead. `dy`: painted that much lower. */
  private place(across: number, ahead: number, dy: number): readonly [number, number] {
    const { side, size, turn } = this;
    const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
    return [this.x + (across * side * cos + ahead * sin) * size, this.y + dy + (across * side * sin - ahead * cos) * size];
  }

  private chain(across: number, ahead: number, [way = 0, long = 1, bend = 0]: ReadonlyArray<number>, full: number, r: number, parts: ReadonlyArray<number>, dy: number): Joint[] {
    const joints: Joint[] = [[...this.place(across, ahead, dy), r * this.size]];
    let [x, y, angle] = [across, ahead, way];
    parts.forEach((part, index) => {
      x += Math.sin(angle) * full * long * part;
      y += Math.cos(angle) * full * long * part;
      joints.push([...this.place(x, y, dy), r * this.size * (1 - 0.05 * (index + 1))]);
      angle += bend;
    });
    return joints;
  }

  /** The arm, the back of the hand and the fingers: what is behind the thing it holds beside it, or over the one under it. */
  back(field: Field, dy = 0): void {
    if (this.y + dy > this.height + this.size * 3.2) return;
    const { size, hide, sleeve, glove, inks } = this;
    const at = (across: number, ahead: number) => this.place(across, ahead, dy);
    const [wx, wy] = at(0, -1.7);
    limb(field, [[wx, wy, size * 0.86], [lerp(wx, this.elbow.x, 0.9), lerp(wy, this.elbow.y + Math.max(0, dy), 0.9), size * 1.3]], sleeve, { folds: size * 0.9 });

    // Its cuff.
    const cuff = (from: number, to: number, wide: number, colour: Paint) => field.shape([at(-wide, from), at(wide, from), at(wide * 1.08, to), at(-wide * 1.08, to)], colour);
    const [edge] = hide;
    const [cloth, shade] = [inks("C"), inks("D")];
    if (glove.id === "pilot") for (let tuft = -4; tuft <= 4; tuft++) {
      const [x, y] = at(tuft * 0.26, -1.28 - (Math.abs(tuft) % 2) * 0.12);
      field.disc(x, y, size * 0.34, edge);
    }
    cuff(-0.74, -1.92, 1.06, edge);
    const line = 1 / size;
    cuff(-0.74 - line, -1.92 + line, 1.06 - line, cloth);
    field.shape([at(0.42, -0.78), at(1.06 - line, -0.78), at(1.12 - line, -1.86), at(0.5, -1.86)], shade);
    if (glove.id === "pilot") for (let tuft = -4; tuft <= 4; tuft++) {
      const [x, y] = at(tuft * 0.26, -1.28 - (Math.abs(tuft) % 2) * 0.12);
      field.disc(x, y, size * 0.27, tuft % 2 ? cloth : shade);
    }
    // What runs round it.
    const round = (ahead: number, ink: Ink, dash = 0) => {
      const [[x0, y0], [x1, y1]] = [at(-1.02, ahead), at(1.02, ahead)];
      const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0));
      for (let step = 1; step < steps; step++) if (!dash || step % dash < dash - 1) field.put(Math.round(lerp(x0, x1, step / steps)), Math.round(lerp(y0, y1, step / steps)), inks(ink));
    };
    if (glove.id === "astronaut") {
      for (const ahead of [-1, -1.07, -1.14]) round(ahead, "p");
      for (const ahead of [-1.3, -1.37]) round(ahead, "X");
    } else if (glove.id === "leather") {
      for (const ahead of [-1.12, -1.2, -1.28]) round(ahead, "K");
      field.disc(...at(0.45, -1.2), Math.max(1, size * 0.13), inks("Y"));
    } else if (glove.id !== "pilot") {
      round(-0.98, "X", 3);
      round(-1.68, "X", 3);
    }

    limb(field, [[...at(0, -0.5), size * 0.86], [...at(-0.02, 0.2), size * 1], [...at(0.02, 0.36), size * 0.98]], hide);
    // The three seams on its back.
    for (const [across, from, to] of [[-0.42, 0.62, -0.2], [0.04, 0.72, -0.34], [0.48, 0.6, -0.2]] as const) {
      const [[x0, y0], [x1, y1]] = [at(across, from), at(across * 0.72, to)];
      const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0));
      for (let step = 0; step <= steps; step++) if (step % 4 < 3) field.put(Math.round(lerp(x0, x1, step / steps)), Math.round(lerp(y0, y1, step / steps)), inks("T"));
    }
    if (glove.id === "astronaut" || glove.id === "hacker") {
      // A small screen on the one, and what is wired on the other.
      const [x, y] = at(0, -0.22);
      if (glove.id === "astronaut") {
        field.rect(x - size * 0.42, y - size * 0.24, Math.round(size * 0.84), Math.round(size * 0.5), inks("K"));
        field.rect(x - size * 0.42 + 1, y - size * 0.24 + 1, Math.round(size * 0.84) - 2, Math.round(size * 0.5) - 2, inks("p"));
        field.rect(x - size * 0.42 + 2, y, Math.round(size * 0.4), 1, inks("I"));
      } else for (const across of [-0.42, 0, 0.42]) {
        const [[x0, y0], [x1, y1]] = [at(across, 0.5), at(across * 0.6, -0.3)];
        field.line(x0, y0, x1, y1, inks("q"));
        field.rect(x1 - 1, y1 - 1, 2, 2, inks("g"));
      }
    }

    // The little finger first: the others lie over it.
    const tips = glove.dress.tips;
    const knuckle = [...(glove.dress.knuckle ?? "")].find((letter) => letter !== ".") as Ink | undefined;
    for (const index of [3, 2, 1, 0]) {
      const [across, ahead, long] = ([[-0.72, 0.72, 1.36], [-0.25, 0.9, 1.5], [0.24, 0.87, 1.42], [0.7, 0.64, 1.14]] as const)[index]!;
      const finger = this.chain(across, ahead, this.fingers[index]!, long, 0.31, [0.42, 0.32, 0.26], dy);
      limb(field, finger, hide, { root: size * 0.3, ...(tips ? { tip: { colour: inks(tips.ink), from: tips.rows > 1 ? 0.7 : 0.88 } } : {}) });
      if (knuckle) {
        const [x, y] = at(across * 0.98, ahead - 0.08);
        const r = Math.max(1, size * (knuckle === "S" ? 0.2 : 0.13));
        field.disc(x, y, r, inks(knuckle === "I" ? "A" : knuckle));
        if (knuckle === "I") field.put(Math.round(x - r * 0.4), Math.round(y - r * 0.5), inks("I"));
      }
    }
  }

  /** The thumb, which is over all of it. */
  front(field: Field, dy = 0): void {
    if (this.y + dy > this.height + this.size * 3.2) return;
    const tips = this.glove.dress.tips;
    limb(field, this.chain(-0.66, -0.2, this.thumb, 1.36, 0.345, [0.58, 0.42], dy), this.hide, { root: this.size * 0.34, ...(tips ? { tip: { colour: this.inks(tips.ink), from: tips.rows > 1 ? 0.72 : 0.9 } } : {}) });
  }
}

interface More {
  /** So far from its first joint it has no outline: there it grows out of what is under it. */
  readonly root?: number;
  readonly tip?: { readonly colour: Paint; readonly from: number };
  /** Folds so far apart, as cloth has. */
  readonly folds?: number;
}

/** Something round and long through these joints, lit from the left and above. */
export function limb(field: Field, joints: ReadonlyArray<Joint>, [edge, light, body, shade, high]: Hide, { root = 0, tip, folds }: More = {}): void {
  const reach = Math.max(...joints.map(([, , r]) => r)) + 1;
  const [xs, ys] = [joints.map(([x]) => x), joints.map(([, y]) => y)];
  if (Math.max(...xs) + reach < 0 || Math.min(...xs) - reach > field.width) return;
  const [top, foot] = [Math.max(0, Math.floor(Math.min(...ys) - reach)), Math.min(field.height - 1, Math.ceil(Math.max(...ys) + reach))];
  const parts = joints.slice(1).map(([x1, y1, r1], index) => {
    const [x0, y0, r0] = joints[index]!;
    const [dx, dy] = [x1 - x0, y1 - y0];
    return { x0, y0, r0, r1, dx, dy, long: Math.hypot(dx, dy), square: dx * dx + dy * dy || 1 };
  });
  const whole = parts.reduce((sum, { long }) => sum + long, 0);
  for (let y = top; y <= foot; y++) {
    // Only where some part of it can be in this row.
    let [left, right] = [field.width, -1];
    for (const { x0, y0, dx, dy } of parts) {
      const [one, two] = Math.abs(dy) < 0.01 ? [Math.abs(y - y0) <= reach ? 0 : 2, Math.abs(y - y0) <= reach ? 1 : 2] : [(y - Math.sign(dy) * reach - y0) / dy, (y + Math.sign(dy) * reach - y0) / dy];
      if (one > 1 || two < 0) continue;
      const [a, b] = [x0 + dx * Math.max(0, one), x0 + dx * Math.min(1, two)];
      left = Math.min(left, a - reach, b - reach);
      right = Math.max(right, a + reach, b + reach);
    }
    left = Math.max(0, Math.floor(left));
    right = Math.min(field.width - 1, Math.ceil(right));
    for (let x = left; x <= right; x++) dab(x, y);
  }

  function dab(x: number, y: number): void {
    let [best, lit, along, before, off] = [9, 0, 0, 0, 0];
    for (const { x0, y0, r0, r1, dx, dy, long, square } of parts) {
      const share = clamp(((x - x0) * dx + (y - y0) * dy) / square);
      const [nx, ny] = [x - x0 - dx * share, y - y0 - dy * share];
      const r = r0 + (r1 - r0) * share;
      const d = Math.sqrt(nx * nx + ny * ny);
      if (d - r < best) {
        best = d - r;
        lit = -(nx * 0.6 + ny * 0.8) / r;
        off = d / r;
        along = before + long * share;
      }
      before += long;
    }
    if (best > 0.4) return;
    if (best > -0.75) {
      if (along >= root) field.put(x, y, edge);
      return;
    }
    if (along < root * 0.5 && off > 0.75) return;
    const share = along / (whole || 1);
    let colour = lit > 0.42 + (dither(x, y) - 0.5) * 0.12 ? light : lit < -0.42 + (dither(x, y) - 0.5) * 0.16 ? shade : body;
    if (tip && share > tip.from) colour = lit < -0.35 ? mix(tip.colour, shade, 0.4) : lit > 0.45 ? mix(tip.colour, light, 0.35) : tip.colour;
    else if (lit > 0.36 && lit < 0.72 && root && (share < 0.14 || (share > 0.42 && share < 0.56))) colour = high;
    if (folds && (along + (lit + off) * folds * 0.3) % folds < 1) colour = shade;
    field.put(x, y, colour);
  }
}
