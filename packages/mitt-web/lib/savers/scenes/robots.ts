import { clamp, ease, Field, hash, lerp, mix, paint, paints, wrap, type Paint } from "../field";
import { letters } from "../letters";

// The small robots on the desk of somebody who writes programs. There are six
// kinds of them, and each learns six of these tricks before it goes out into
// the world. What it hasn't quite learned yet looks different.

export type Body = "rover" | "tin" | "egg" | "crab" | "wheel" | "carton";
export const BODIES: ReadonlyArray<Body> = ["rover", "egg", "tin", "crab", "wheel", "carton"];
export type Coat = readonly [lit: Paint, body: Paint, dim: Paint, trim: Paint, glow: Paint];
export const COATS: ReadonlyArray<Coat> = [
  paints("#7ee0d4", "#38b0a8", "#1f7c7c", "#ffd34d", "#8affe0"),
  paints("#ffb870", "#f08038", "#b85420", "#fff4e0", "#ffe08a"),
  paints("#ffffff", "#dfe6f2", "#a4b0c8", "#4a90f0", "#7ad0ff"),
  paints("#ffe680", "#f4bc30", "#bc8418", "#e0504c", "#fff4b0"),
  paints("#ffb4cc", "#f07ca4", "#b84c78", "#fff0f4", "#ffc8f0"),
  paints("#b4e88c", "#72c050", "#46883a", "#f4f0e0", "#d0ff90"),
  paints("#c0a8f8", "#8c6ce0", "#5c44a8", "#8af0d8", "#d8c0ff"),
] as unknown as ReadonlyArray<Coat>;
const CARD: Coat = paints("#e8c48c", "#cca064", "#9c7440", "#c84a4c", "#ffe08a") as unknown as Coat;

export type Eyes = "open" | "shut" | "glad" | "heart" | "cross" | "dizzy" | "wide" | "wink" | "star";
export interface Pose {
  /** How far it has gone to the side, and up. */
  readonly dx: number;
  readonly up: number;
  /** To the side it leans to. */
  readonly lean: number;
  /** Its arms: 0 hangs, 1 is out to the side, 2 is up. */
  readonly left: number;
  readonly right: number;
  /** How far its wheels have gone, or its legs. */
  readonly went: number;
  readonly eyes: Eyes;
  readonly look: readonly [number, number];
  /** How far its mouth is open. */
  readonly sings: number;
  /** How narrow it is: 1 is as seen from the front, below 0 from behind. */
  readonly turn: number;
  /** Its left arm has come off. */
  readonly loose: boolean;
  /** It is on its head. */
  readonly upside: boolean;
}
const STILL: Pose = { dx: 0, up: 0, lean: 0, left: 0.35, right: 0.35, went: 0, eyes: "open", look: [0, 0], sings: 0, turn: 1, loose: false, upside: false };

const WHITE = paint("#ffffff");
const DARK = paint("#1a1826");
const VISOR = paint("#141a2c");
const [STEEL, IRON, SHINE] = paints("#8c98ac", "#5a6478", "#c8d2e0") as [Paint, Paint, Paint];
const [RED, GOLD, BLUE, GREEN, PINK] = paints("#f0506a", "#ffd34d", "#5aa8f0", "#6cc860", "#ff9ac0") as [Paint, Paint, Paint, Paint, Paint];
const HEART = [".##.##.", "#######", "#######", ".#####.", "..###..", "...#..."];

const [WIDE, TALL, FOOT] = [104, 92, 84];

/** One of them. It is drawn beside, and gets a line round it, so that it stands out before anything. */
export class Robot {
  private readonly own = new Field(WIDE, TALL);

  /** Its feet are at x, y. `built`: 1 is what it goes on, 2 its body, 3 all of it. */
  paint(field: Field, x: number, y: number, t: number, body: Body, coat: Coat, some: Partial<Pose> = {}, built = 3): void {
    const pose = { ...STILL, ...some };
    const { own } = this;
    own.fill(0);
    draw(own, WIDE / 2, FOOT, t, body, body === "carton" ? CARD : coat, pose, built);
    const [left, top] = [Math.round(x + pose.dx - WIDE / 2), Math.round(y - FOOT - pose.up)];
    const thin = Math.max(0.12, Math.abs(pose.turn));
    const { cells } = own;
    const from = (column: number, row: number): Paint => {
      const across = thin > 0.98 ? column : Math.round(WIDE / 2 + (column - WIDE / 2) / thin);
      const down = pose.upside ? FOOT * 2 - 56 - row : row;
      return across < 0 || down < 0 || across >= WIDE || down >= TALL ? 0 : cells[down * WIDE + across]!;
    };
    if (pose.up < 3) for (let row = 0; row < 3; row++) for (let column = -19 + row * 3; column <= 19 - row * 3; column++) field.tint(x + pose.dx + column, y + row, DARK, 0.34);
    for (let row = 0; row < TALL; row++) for (let column = 0; column < WIDE; column++) {
      const colour = from(column, row);
      if (colour) field.put(left + column, top + row, colour);
      else if (from(column - 1, row) || from(column + 1, row) || from(column, row - 1) || from(column, row + 1)) field.put(left + column, top + row, DARK);
    }
  }
}

function draw(field: Field, x: number, y: number, t: number, body: Body, [lit, main, dim, trim, glow]: Coat, pose: Pose, built: number): void {
  const at = (high: number) => x + pose.lean * high * 0.5;
  const arms = (wide: number, high: number, hand: "claw" | "mitt" | "fin" | "tube") => {
    for (const side of [-1, 1] as const) {
      if (side < 0 && pose.loose) {
        field.rect(at(high) - wide - 1, y - high - 1, 3, 3, IRON);
        for (const [dx, dy] of [[-2, 1], [-3, 3], [-1, 4]] as const) field.put(at(high) - wide + dx, y - high + dy, GOLD);
        continue;
      }
      arm(field, at(high) + side * wide, y - high, side, side < 0 ? pose.left : pose.right, hand, [lit, main, dim, trim, glow]);
    }
  };
  const face = (cx: number, cy: number, wide: number, high: number) => faceOf(field, cx, cy, wide, high, t, pose, glow);
  switch (body) {
    case "rover": {
      field.rect(x - 18, y - 10, 37, 10, IRON);
      field.rect(x - 20, y - 8, 41, 6, IRON);
      field.rect(x - 17, y - 8, 35, 6, DARK);
      for (let one = -2; one <= 2; one++) wheel(field, x + one * 8, y - 5, 3, pose.went / 3, SHINE, STEEL);
      for (let tread = 0; tread < 10; tread++) field.put(x - 18 + wrap(tread * 4 + pose.went, 37), y - 10, SHINE);
      if (built < 2) return;
      field.block(at(16) - 12, y - 23, 25, 13, main, lit, dim);
      field.rect(at(16) - 9, y - 19, 7, 5, dim);
      for (let row = 0; row < 3; row++) field.run(at(16) - 8, at(16) - 4, y - 18 + row, row === Math.floor(t * 4) % 3 ? glow : DARK);
      field.disc(at(16) + 5, y - 17, 2.4, trim);
      arms(13, 20, "claw");
      if (built < 3) return;
      field.rect(at(26) - 2, y - 28, 5, 5, STEEL);
      const [hx, hy] = [Math.round(at(38)), y - 37];
      field.rect(hx - 14, hy - 8, 29, 17, main);
      field.rect(hx - 13, hy - 9, 27, 19, main);
      field.rect(hx - 12, hy - 9, 25, 1, lit);
      field.rect(hx - 12, hy + 9, 25, 1, dim);
      for (const side of [-1, 1]) field.rect(hx + side * 15 - 1, hy - 3, 3, 7, trim);
      face(hx, hy, 23, 13);
      field.line(hx + 6, hy - 10, hx + 9 + pose.lean * 3, hy - 17, STEEL);
      field.disc(hx + 9 + pose.lean * 3, hy - 18, 1.8, Math.floor(t * 2) % 2 ? RED : mix(RED, DARK, 0.5));
      return;
    }
    case "tin": {
      for (const side of [-1, 1]) {
        const step = Math.max(0, Math.sin(pose.went / 4 + (side > 0 ? Math.PI : 0))) * 3 * Math.min(1, Math.abs(pose.went));
        field.rect(x + side * 6 - 2, y - 12, 5, 10 - step, STEEL);
        field.rect(x + side * 6 - 2, y - 8, 5, 1, IRON);
        field.block(x + side * 6 - 4, y - 4 - step, 9, 4, dim, main, dim);
      }
      if (built < 2) return;
      field.rect(at(20) - 11, y - 28, 23, 17, main);
      field.rect(at(20) - 12, y - 26, 25, 13, main);
      field.rect(at(20) - 12, y - 26, 3, 13, lit);
      field.rect(at(20) + 9, y - 26, 4, 13, dim);
      field.disc(at(20), y - 19, 5, SHINE);
      field.disc(at(20), y - 19, 4, WHITE);
      field.line(at(20), y - 19, at(20) + Math.sin(t * 1.3) * 3, y - 19 - Math.abs(Math.cos(t * 1.3)) * 3, RED);
      for (const side of [-1, 1]) for (const row of [-26, -14]) field.put(at(20) + side * 9, y + row, DARK);
      arms(13, 25, "mitt");
      if (built < 3) return;
      const [hx, hy] = [Math.round(at(37)), y - 37];
      field.rect(hx - 3, hy + 7, 7, 3, STEEL);
      field.rect(hx - 12, hy - 7, 25, 15, main);
      field.rect(hx - 11, hy - 8, 23, 17, main);
      field.rect(hx - 11, hy - 8, 23, 1, lit);
      field.rect(hx - 12, hy - 6, 1, 13, lit);
      face(hx, hy, 19, 12);
      // A funnel makes a hat.
      field.shape([[hx - 9, hy - 8], [hx + 10, hy - 8], [hx + 3, hy - 15], [hx - 2, hy - 15]], trim);
      field.rect(hx - 1, hy - 20, 3, 5, trim);
      field.run(hx - 9, hx + 9, hy - 9, mix(trim, DARK, 0.3));
      return;
    }
    case "egg": {
      const float = 5 + Math.sin(t * 2.6) * 1.4;
      for (let ring = 0; ring < 3; ring++) field.run(x - 8 + ring * 3, x + 8 - ring * 3, y - 1 - ring, (Math.floor(t * 9) + ring) % 3 ? glow : mix(glow, BLUE, 0.5));
      if (built < 2) return;
      const cy = y - 13 - float;
      for (let row = -11; row <= 12; row++) {
        const half = row < 0 ? 13 : 13 * Math.sqrt(Math.max(0, 1 - (row / 12.5) ** 2));
        const mid = at(14) + pose.lean * -row * 0.3;
        field.run(mid - half, mid + half, cy + row, main);
        field.run(mid - half, mid - half + 3, cy + row, lit);
        field.run(mid + half - 3, mid + half, cy + row, dim);
      }
      field.disc(at(16), cy - 1, 2.6, trim);
      field.disc(at(16), cy - 1, 1.2, glow);
      arms(14, 20 + float, "fin");
      if (built < 3) return;
      const [hx, hy] = [Math.round(at(34)), Math.round(y - 33 - float)];
      for (let row = -13; row <= 6; row++) {
        const half = row < 0 ? 14 * Math.sqrt(1 - (row / 13.6) ** 2) : 14 - row * 0.2;
        field.run(hx - half, hx + half, hy + row, main);
        field.run(hx - half, hx - half + 2, hy + row, lit);
        field.run(hx + half - 2, hx + half, hy + row, dim);
      }
      face(hx, hy - 2, 22, 12);
      return;
    }
    case "crab": {
      for (const side of [-1, 1]) for (const leg of [0, 1, 2]) {
        const lift = Math.max(0, Math.sin(pose.went / 3 + leg * 2 + (side > 0 ? 2.4 : 0))) * 3 * Math.min(1, Math.abs(pose.went));
        const [kx, fx] = [x + side * (14 + leg * 4), x + side * (13 + leg * 6)];
        field.line(x + side * 8, y - 12, kx, y - 14 - leg - lift, IRON, 3);
        field.line(kx, y - 14 - leg - lift, fx, y - 1 - lift, STEEL, 3);
      }
      if (built < 2) return;
      field.oval(at(16), y - 15, 17, 9, dim);
      field.oval(at(16), y - 17, 17, 9, main);
      field.oval(at(16) - 3, y - 21, 11, 4, lit);
      for (const spot of [-9, 0, 9]) field.disc(at(16) + spot, y - 10, 1, trim);
      arms(16, 19, "claw");
      if (built < 3) return;
      const [hx, hy] = [Math.round(at(32)), y - 32];
      field.rect(hx - 4, hy + 6, 9, 4, STEEL);
      field.rect(hx - 13, hy - 6, 27, 13, main);
      field.rect(hx - 12, hy - 7, 25, 15, main);
      field.rect(hx - 11, hy - 7, 23, 1, lit);
      face(hx, hy, 22, 11);
      for (const side of [-1, 1]) {
        const sway = Math.sin(t * 2.2 + side) * 2;
        field.line(hx + side * 7, hy - 8, hx + side * 11 + sway, hy - 16, STEEL);
        field.disc(hx + side * 11 + sway, hy - 17, 2, trim);
      }
      return;
    }
    case "wheel": {
      // It never quite stands still.
      const sway = Math.sin(t * 3.1) * 0.03;
      wheel(field, x, y - 9, 9, pose.went / 9, DARK, SHINE);
      field.ring(x, y - 9, 6, trim);
      field.rect(x - 1, y - 20, 3, 12, STEEL);
      for (const side of [-1, 1]) field.line(x + side * 4, y - 9, x + side * 4, y - 19, STEEL, 2);
      if (built < 2) return;
      const lean = (high: number) => at(high) + sway * high * 2;
      field.block(lean(24) - 8, y - 29, 17, 11, main, lit, dim);
      field.rect(lean(24) - 5, y - 26, 11, 3, DARK);
      for (let dot = 0; dot < 4; dot++) field.rect(lean(24) - 4 + dot * 3, y - 25, 1, 1, dot <= Math.floor(t * 3) % 5 ? glow : IRON);
      arms(9, 27, "mitt");
      if (built < 3) return;
      const [hx, hy] = [Math.round(lean(42)), y - 40];
      field.rect(hx - 1, hy + 9, 3, 3, STEEL);
      field.block(hx - 15, hy - 10, 31, 20, main, lit, dim);
      face(hx - 3, hy, 20, 14);
      for (const row of [-5, 0]) field.disc(hx + 11, hy + row, 1.7, trim);
      for (let row = 0; row < 3; row++) field.run(hx + 10, hx + 12, hy + 4 + row * 2, DARK);
      for (const side of [-1, 1]) field.line(hx, hy - 11, hx + side * (7 + Math.sin(t * 2) * 0.6), hy - 20, STEEL);
      return;
    }
    case "carton": {
      for (const side of [-1, 1]) {
        const step = Math.max(0, Math.sin(pose.went / 4 + (side > 0 ? Math.PI : 0))) * 3 * Math.min(1, Math.abs(pose.went));
        field.shape([[x + side * 6 - 3, y - 9 - step], [x + side * 6 + 3, y - 9 - step], [x + side * 6 + 5, y - step], [x + side * 6 - 4, y - step]], WHITE);
        field.run(x + side * 6 - 4, x + side * 6 + 4, y - 3 - step, trim);
      }
      if (built < 2) return;
      field.block(at(16) - 12, y - 25, 25, 17, main, lit, dim);
      field.rect(at(16) - 1, y - 25, 4, 17, lit);
      field.art(["..#..", ".###.", "#.#.#", "..#..", "..#.."], at(16) + 5, y - 22, { "#": dim });
      field.rect(at(16) - 9, y - 13, 6, 3, trim);
      arms(13, 22, "tube");
      if (built < 3) return;
      const [hx, hy] = [Math.round(at(35)), y - 35];
      field.block(hx - 14, hy - 9, 29, 19, main, lit, dim);
      for (const side of [-1, 1]) field.shape([[hx + side * 1, hy - 9], [hx + side * 14, hy - 9], [hx + side * 18, hy - 15], [hx + side * 5, hy - 14]], side < 0 ? lit : dim);
      face(hx, hy, 21, 12);
      field.rect(hx - 13, hy + 7, 7, 2, lit);
      return;
    }
  }
}

function wheel(field: Field, x: number, y: number, r: number, went: number, tyre: Paint, hub: Paint): void {
  field.disc(x, y, r, tyre);
  if (r > 5) field.disc(x, y, r - 3, IRON);
  for (let spoke = 0; spoke < 3; spoke++) {
    const angle = went + (spoke * Math.PI) / 3;
    const [dx, dy] = [Math.cos(angle) * (r - 1.6), Math.sin(angle) * (r - 1.6)];
    field.line(x - dx, y - dy, x + dx, y + dy, r > 5 ? hub : mix(hub, tyre, 0.4));
  }
  field.disc(x, y, r > 5 ? 2 : 0.6, hub);
}

/** Where the hand of an arm is that is up so far, from its shoulder. */
export function reach(side: -1 | 1, up: number, long = 16): readonly [number, number] {
  const angle = (up * Math.PI) / 2;
  return [side * Math.sin(angle) * long + side * 1.5, Math.cos(angle) * long];
}
function arm(field: Field, x: number, y: number, side: -1 | 1, up: number, hand: "claw" | "mitt" | "fin" | "tube", [lit, main, dim, trim]: Coat): void {
  const [dx, dy] = reach(side, up);
  // It bends a little, outwards.
  const [ex, ey] = [x + dx * 0.5 + side * 2 * Math.abs(Math.cos((up * Math.PI) / 2)), y + dy * 0.5 + Math.sin((up * Math.PI) / 2) * 1.6];
  const [hx, hy] = [x + dx, y + dy];
  if (hand === "fin") {
    const [nx, ny] = [-dy / 17.5, dx / 17.5];
    field.shape([[x - nx * 2, y - ny * 2], [ex - nx * 3.4, ey - ny * 3.4], [hx, hy], [ex + nx * 3.4, ey + ny * 3.4], [x + nx * 2, y + ny * 2]], main);
    field.line(x, y, hx, hy, side < 0 ? lit : dim);
    return;
  }
  field.line(x, y, ex, ey, hand === "tube" ? lit : STEEL, 3);
  field.line(ex, ey, hx, hy, hand === "tube" ? main : STEEL, 3);
  if (hand === "tube") for (const part of [0.3, 0.6, 0.9]) field.disc(lerp(x, hx, part), lerp(y, hy, part), 1, dim);
  field.disc(ex, ey, 2, hand === "tube" ? main : IRON);
  if (hand !== "claw") {
    field.disc(hx, hy, 3.2, hand === "tube" ? WHITE : trim);
    field.disc(hx - 1, hy - 1, 1.2, WHITE);
    return;
  }
  const way = Math.atan2(dy, dx);
  field.disc(hx, hy, 2.2, main);
  for (const bend of [-0.7, 0.7]) {
    const [mx, my] = [hx + Math.cos(way + bend) * 4, hy + Math.sin(way + bend) * 4];
    field.line(hx, hy, mx, my, trim, 2);
    field.line(mx, my, mx + Math.cos(way - bend * 0.4) * 3, my + Math.sin(way - bend * 0.4) * 3, trim, 2);
  }
}

function faceOf(field: Field, cx: number, cy: number, wide: number, high: number, t: number, { eyes, look, sings, turn }: Pose, glow: Paint): void {
  const [left, top] = [Math.round(cx - wide / 2), Math.round(cy - high / 2)];
  field.rect(left + 1, top, wide - 2, high, VISOR);
  field.rect(left, top + 1, wide, high - 2, VISOR);
  field.rect(left + 2, top + 1, 5, 1, mix(VISOR, WHITE, 0.25));
  // Seen from behind there is a plate with screws.
  if (turn < 0) {
    field.rect(left + 1, top + 1, wide - 2, high - 2, STEEL);
    for (const [dx, dy] of [[2, 2], [wide - 3, 2], [2, high - 3], [wide - 3, high - 3]] as const) field.put(left + dx, top + dy, DARK);
    return;
  }
  const ey = Math.round(cy - (sings > 0 ? 2 : 1) + look[1]);
  const kind = eyes === "open" && wrap(t, 3.7) < 0.13 ? "shut" : eyes;
  for (const side of [-1, 1]) {
    const ex = Math.round(cx + side * wide * 0.23 + look[0] * 2);
    switch (kind === "wink" ? (side < 0 ? "glad" : "open") : kind) {
      case "open":
        field.rect(ex - 1, ey - 2, 3, 5, glow);
        break;
      case "wide":
        field.rect(ex - 2, ey - 2, 5, 5, glow);
        field.rect(ex - 1, ey - 1, 2, 2, WHITE);
        break;
      case "shut":
        field.rect(ex - 2, ey + 1, 5, 1, glow);
        break;
      case "glad":
        field.art([".###.", "##.##", "#...#"], ex - 2, ey - 1, { "#": glow });
        break;
      case "cross":
        field.art(["#...#", ".#.#.", "..#..", ".#.#.", "#...#"], ex - 2, ey - 2, { "#": RED });
        break;
      case "heart":
        field.art([".#.#.", "#####", ".###.", "..#.."], ex - 2, ey - 2, { "#": PINK });
        break;
      case "star":
        field.art(["..#..", "#####", ".###.", ".#.#."], ex - 2, ey - 2, { "#": GOLD });
        break;
      case "dizzy": {
        const at = t * 9 * side;
        field.ring(ex, ey, 2.4, glow);
        field.put(ex + Math.cos(at) * 1.4, ey + Math.sin(at) * 1.4, WHITE);
      }
    }
  }
  const my = Math.round(cy + high * 0.3);
  if (sings > 0) field.oval(cx + look[0] * 2, my, 2 + sings, 0.6 + sings * 1.8, glow);
  else if (kind === "cross" || kind === "dizzy") for (let dot = -2; dot <= 2; dot++) field.put(cx + dot, my + (dot & 1), RED);
  else field.run(cx - 1 + look[0], cx + 1 + look[0], my, glow);
}

// ── What it learns ────────────────────────────────────────────────────────

export type SkillId = "blink" | "wave" | "roll" | "jump" | "dance" | "draw" | "sing" | "shine" | "bubbles" | "stack" | "spin" | "kick" | "juggle" | "fly" | "garden" | "magic";
export interface Skill {
  readonly id: SkillId;
  /** For how long it does it. */
  readonly long: number;
  /** What it is written like, before any language gets hold of it. */
  readonly code: ReadonlyArray<string>;
  pose(share: number, t: number): Partial<Pose>;
  /** What there is besides: behind it, or before it. */
  behind?(field: Field, x: number, y: number, share: number, t: number, tall: number): void;
  before?(field: Field, x: number, y: number, share: number, t: number, tall: number): void;
}
/** Up, there for a while, and down again. */
const held = (share: number, edge = 0.16): number => ease(share, 0, edge) - ease(share, 1 - edge, 1);

const heartAt = (field: Field, x: number, y: number, colour: Paint) => field.art(HEART, Math.round(x) - 3, Math.round(y) - 3, { "#": colour });
export function noteAt(field: Field, x: number, y: number, colour: Paint, two = false): void {
  field.oval(x, y, 1.6, 1.2, colour);
  field.rect(x + 1, y - 7, 1, 7, colour);
  if (two) {
    field.oval(x + 6, y, 1.6, 1.2, colour);
    field.rect(x + 7, y - 7, 1, 7, colour);
    field.rect(x + 1, y - 8, 7, 2, colour);
  } else field.rect(x + 1, y - 7, 3, 2, colour);
}
const TINTS = [RED, GOLD, BLUE, GREEN, PINK] as const;

export const SKILLS: ReadonlyArray<Skill> = [
  {
    id: "blink", long: 3,
    code: ["loop 2", " eyes.shut()", " wait(0.2)", " eyes.open()", "eyes.wink('left')"],
    pose: (share, t) => ({ eyes: share < 0.5 ? (wrap(share * 10, 1) < 0.4 ? "shut" : "wide") : share < 0.8 ? "wink" : "star", right: share > 0.5 ? 1 + Math.sin(t * 8) * 0.1 : 0.35, lean: share > 0.5 ? 0.12 : 0 }),
  },
  {
    id: "wave", long: 3.2,
    code: ["arm.up(90)", "loop 4", " arm.turn(20)", " arm.turn(-20)", "say('hi there')"],
    pose: (share, t) => ({ right: 0.35 + held(share) * (1.35 + Math.sin(t * 11) * 0.24), eyes: "glad", lean: -held(share) * 0.12 }),
    before(field, x, y, share, _t, tall) {
      if (share < 0.24 || share > 0.9) return;
      field.rect(x - 38, y - tall - 9, 15, 11, WHITE);
      field.rect(x - 39, y - tall - 8, 17, 9, WHITE);
      field.shape([[x - 26, y - tall + 1], [x - 21, y - tall + 1], [x - 19, y - tall + 6]], WHITE);
      letters(field, "HI!", x - 36, y - tall - 6, DARK);
    },
  },
  {
    id: "roll", long: 3.6,
    code: ["go.left(4)", "if cat.near()", " horn.beep()", "go.right(8)", "go.home()"],
    pose: (share, t) => {
      const way = Math.sin(share * Math.PI * 2);
      return { dx: way * 22, went: way * 22 + 0.001, lean: Math.cos(share * Math.PI * 2) * 0.22 * held(share, 0.1), eyes: "open", look: [Math.cos(share * Math.PI * 2) > 0 ? 1 : -1, 0], left: 0.6 + Math.sin(t * 9) * 0.1, right: 0.6 - Math.sin(t * 9) * 0.1 };
    },
    behind(field, x, y, share, t) {
      const way = Math.cos(share * Math.PI * 2);
      for (let puff = 0; puff < 4; puff++) {
        const age = wrap(t * 2.4 + puff / 4, 1);
        field.disc(x + Math.sin(share * Math.PI * 2) * 22 - Math.sign(way) * (20 + age * 14), y - 2 - age * 7, 3 * (1 - age), paint("#d8d0c4"));
      }
    },
  },
  {
    id: "jump", long: 2.8,
    code: ["loop 3", " legs.bend(30)", " wait(0.1)", " legs.push(99)", "// mind the lamp"],
    pose: (share) => {
      const hop = wrap(share * 3, 1);
      const up = Math.sin(clamp((hop - 0.18) / 0.66) * Math.PI);
      return { up: up * (15 + Math.floor(share * 3) * 7), left: 0.4 + up * 1.3, right: 0.4 + up * 1.3, eyes: up > 0.3 ? "wide" : "open" };
    },
    before(field, x, y, share) {
      const hop = wrap(share * 3, 1);
      const land = clamp((hop - 0.82) / 0.18) || clamp(1 - hop / 0.18) * 0.99;
      if (land > 0.02 && land < 0.98) for (const side of [-1, 1]) for (const step of [0, 1]) field.disc(x + side * (18 + land * 12 + step * 6), y - 1 - step * 2, 2.4 - step, paint("#e4dccc"));
    },
  },
  {
    id: "dance", long: 4.4,
    code: ["music.play(7)", "loop 8", " hips.left()", " hips.right()", "// it needs no more"],
    pose: (share, t) => {
      const beat = t * 7;
      return { lean: Math.sin(beat) * 0.34 * held(share, 0.1), left: 1 + Math.sin(beat) * 0.8, right: 1 - Math.sin(beat) * 0.8, up: Math.abs(Math.cos(beat)) * 4, eyes: "glad", went: t * 20 };
    },
    behind(field, x, y, share, t, tall) {
      // A ball of mirrors, let down for the occasion.
      const down = held(share, 0.14);
      const top = y - tall - 34;
      field.rect(x, top - 30, 1, 30 * down, SHINE);
      const by = top - 30 + 30 * down;
      field.disc(x, by, 6, SHINE);
      for (let spot = 0; spot < 14; spot++) field.rect(x - 5 + hash(spot, 1) * 10, by - 4 + hash(spot, 2) * 8, 2, 2, hash(spot, Math.floor(t * 6)) > 0.5 ? WHITE : STEEL);
      if (down > 0.8) for (let ray = 0; ray < 7; ray++) {
        const angle = t * 0.9 + ray * 0.9;
        const far = 24 + hash(ray, 3) * 26;
        const [px, py] = [x + Math.cos(angle) * far * 1.2, y - tall * 0.5 + Math.sin(angle) * far * 0.8];
        for (let row = -2; row <= 2; row++) for (let column = -2; column <= 2; column++) field.tint(px + column, py + row, TINTS[ray % 5]!, 0.5);
      }
    },
    before: (field, x, y, share, t, tall) => floating(field, x, y - tall, share, t),
  },
  {
    id: "draw", long: 4.6,
    code: ["pen.down()", "for p in heart", " pen.to(p)", "pen.up()", "sign('me')"],
    pose: (share, t) => ({ right: 0.35 + held(share, 0.1) * (0.85 + Math.sin(t * 6) * 0.22), look: [1, 0], eyes: share > 0.86 ? "glad" : "open", lean: 0.08 }),
    behind(field, x, y, share) {
      const [cx, cy] = [x + 38, y - 26];
      for (const side of [-1, 1]) field.line(cx, cy - 18, cx + side * 11, y, paint("#a87848"), 2);
      field.block(cx - 13, cy - 15, 27, 27, WHITE, WHITE, paint("#c8c4d4"));
      const done = clamp((share - 0.12) / 0.66);
      const steps = 80;
      for (let step = 0; step < steps * done; step++) {
        const a = (step / steps) * Math.PI * 2;
        field.rect(cx + 8.6 * Math.sin(a) ** 3, cy - 2 - (7 * Math.cos(a) - 2.7 * Math.cos(2 * a) - 1 * Math.cos(3 * a) - 0.5 * Math.cos(4 * a)), 2, 2, RED);
      }
      if (share > 0.8) for (const [dx, up] of [[-3, 0], [3, 0]] as const) field.rect(cx + dx, cy - 3 + up, 1, 3, DARK);
    },
  },
  {
    id: "sing", long: 4,
    code: ["for n in 'cdefg'", " mouth.open(n)", " tone(n, 0.5)", "mouth.shut()", "bow()"],
    pose: (share, t) => ({ sings: held(share, 0.08) * (0.7 + Math.sin(t * 9) * 0.5), eyes: "shut", left: 0.9, right: 0.9 + Math.sin(t * 2) * 0.3, lean: Math.sin(t * 2.6) * 0.14 }),
    before: (field, x, y, share, t, tall) => floating(field, x, y - tall, share, t),
  },
  {
    id: "shine", long: 3.6,
    code: ["lamp.on(100)", "loop 5", " lamp.hue(i*51)", " wait(0.5)", "lamp.off()"],
    pose: (share) => ({ left: 0.35 + held(share) * 1.65, right: 0.35 + held(share) * 1.65, eyes: "glad", look: [0, -1] }),
    before(field, x, y, share, t, tall) {
      const much = held(share);
      const top = y - tall - 12;
      const colour = TINTS[Math.floor(t * 2) % 5]!;
      field.glow(x, top, 40 * much + 1, colour, 0.75);
      for (let ray = 0; ray < 10; ray++) {
        const angle = t * 0.8 + (ray * Math.PI) / 5;
        const far = (12 + (ray % 2) * 7) * much;
        field.line(x + Math.cos(angle) * 9, top + Math.sin(angle) * 9, x + Math.cos(angle) * (9 + far), top + Math.sin(angle) * (9 + far), ray % 2 ? WHITE : colour);
      }
      field.disc(x, top, 6 * much, WHITE);
      field.disc(x, top, 4 * much, colour);
    },
  },
  {
    id: "bubbles", long: 4.4,
    code: ["soap.dip()", "loop 12", " blow(gently)", " wait(0.3)", "// never pop them"],
    pose: (share, t) => ({ right: 0.35 + held(share) * 0.95, sings: held(share) * 0.5, look: [1, -1], eyes: "open", lean: -0.06 + Math.sin(t * 2) * 0.03 }),
    before(field, x, y, share, t, tall) {
      for (let one = 0; one < 12; one++) {
        const from = 0.08 + one * 0.055;
        const age = (share - from) / 0.42;
        if (age < 0 || age > 1) continue;
        const [bx, by] = [x + 22 + (hash(one, 1) - 0.4) * 46 * age + Math.sin(t * 2 + one) * 3, y - tall * 0.66 - age * (48 + hash(one, 2) * 26)];
        const r = 2 + hash(one, 3) * 4.4;
        if (age > 0.96) {
          for (let bit = 0; bit < 5; bit++) field.put(bx + Math.cos(bit * 1.3) * (r + 2), by + Math.sin(bit * 1.3) * (r + 2), WHITE);
          continue;
        }
        for (let row = -r; row <= r; row++) for (let column = -r; column <= r; column++) if (row * row + column * column < r * r) field.tint(bx + column, by + row, paint("#c8e8ff"), 0.22);
        field.ring(bx, by, r, [paint("#ffc0e8"), paint("#a8e8ff"), paint("#d0ffc8")][one % 3]!);
        field.rect(bx - r * 0.5, by - r * 0.5, 2, 1, WHITE);
      }
    },
  },
  {
    id: "stack", long: 4.8,
    code: ["for b in blocks", " claw.grab(b)", " claw.place(top)", "assert(!wobble)"],
    pose: (share, t) => ({ right: 0.7 + Math.abs(Math.sin(share * Math.PI * 4)) * 0.8 * held(share, 0.06), look: [1, share > 0.5 ? -1 : 0], eyes: share > 0.88 ? "star" : "open", lean: 0.1, left: 0.35 + Math.sin(t * 3) * 0.05 }),
    before(field, x, y, share, t) {
      for (let one = 0; one < 5; one++) {
        const age = (share - 0.06 - one * 0.17) / 0.12;
        if (age < 0) continue;
        const put = clamp(age);
        const sway = Math.sin(t * 5) * one * 0.4 * (share < 0.92 ? 1 : 0.2);
        const [bx, by] = [x + 40 + sway - (1 - put) * 14, y - 9 * (one + 1) - (1 - put) * 16];
        field.block(bx - 5, by, 10, 9, TINTS[one]!, mix(TINTS[one]!, WHITE, 0.45), mix(TINTS[one]!, DARK, 0.3));
        letters(field, "ROBOT"[one]!, bx - 1, by + 2, WHITE);
      }
    },
  },
  {
    id: "spin", long: 2.8,
    code: ["speed = 0", "while speed<9", " speed += 1", " turn(speed*40)", "sit()"],
    pose: (share, t) => {
      const whirl = share * share * 60;
      return share < 0.72 ? { turn: Math.cos(whirl), left: 0.4 + share * 1.1, right: 0.4 + share * 1.1, eyes: "wide" } : { eyes: share < 0.92 ? "dizzy" : "glad", lean: Math.sin(t * 8) * 0.2 * (1 - share) * 3 };
    },
    behind(field, x, y, share, t) {
      if (share > 0.76 || share < 0.2) return;
      for (let line = 0; line < 5; line++) {
        const angle = t * 14 + line * 1.4;
        field.line(x + Math.cos(angle) * 25, y - 8 - line * 8, x + Math.cos(angle) * 25 - Math.sin(angle) * 9, y - 8 - line * 8, paint("#dfe8f8"));
      }
    },
  },
  {
    id: "kick", long: 3.6,
    code: ["ball.find()", "foot.back(20)", "foot.kick()", "if goal", " cheer(loud)"],
    pose: (share, t) => ({ lean: share > 0.16 && share < 0.3 ? -0.3 : 0, went: share < 0.3 ? share * 30 : 0, look: [1, 0], eyes: share > 0.74 ? "star" : "open", left: share > 0.74 ? 1.7 + Math.sin(t * 12) * 0.2 : 0.5, right: share > 0.74 ? 1.7 - Math.sin(t * 12) * 0.2 : 0.5, up: share > 0.74 ? Math.abs(Math.sin(t * 9)) * 7 : 0 }),
    behind(field, x, y, share, t) {
      const goal = x + 56;
      const shakes = share > 0.6 && share < 0.76 ? Math.sin(t * 50) : 0;
      for (let net = 0; net < 5; net++) {
        field.line(goal - 6 + net * 4 + shakes, y - 24, goal - 2 + net * 4 + shakes, y, paint("#d8dce8"));
        field.line(goal - 7 + shakes, y - 22 + net * 5, goal + 14 + shakes, y - 22 + net * 5, paint("#d8dce8"));
      }
      field.rect(goal - 8, y - 26, 24, 2, WHITE);
      for (const dx of [-8, 14]) field.rect(goal + dx, y - 26, 2, 27, WHITE);
    },
    before(field, x, y, share) {
      const fly = clamp((share - 0.28) / 0.34);
      const [bx, by] = [lerp(x + 22, x + 58, fly), y - 4 - Math.sin(fly * Math.PI) * 26 - (share < 0.24 ? 0 : 0)];
      field.disc(bx, by, 4, WHITE);
      for (let spot = 0; spot < 3; spot++) field.rect(bx + Math.cos(fly * 12 + spot * 2.1) * 2.4 - 0.5, by + Math.sin(fly * 12 + spot * 2.1) * 2.4 - 0.5, 2, 2, DARK);
    },
  },
  {
    id: "juggle", long: 4.4,
    code: ["balls = 3", "loop 24", " throw(i % 3)", " catch(i+2 % 3)", "// do not look down"],
    pose: (share, t) => ({ left: 1.2 + Math.sin(t * 9) * 0.22, right: 1.2 - Math.sin(t * 9) * 0.22, look: [Math.sin(t * 4.5), -1], eyes: "wide", lean: Math.sin(t * 4.5) * 0.05 * held(share) }),
    before(field, x, y, share, t, tall) {
      if (share < 0.05 || share > 0.97) return;
      for (let one = 0; one < 3; one++) {
        const way = wrap(t * 0.75 + one / 3, 1);
        const over = way < 0.5;
        const part = over ? way * 2 : way * 2 - 1;
        const [bx, by] = [lerp(-24, 24, over ? part : 1 - part), -Math.sin(part * Math.PI) * (over ? 38 : 30)];
        field.disc(x + bx, y - tall * 0.52 + by - 4, 3.4, TINTS[one]!);
        field.rect(x + bx - 2, y - tall * 0.52 + by - 6, 2, 1, WHITE);
      }
    },
  },
  {
    id: "fly", long: 4.8,
    code: ["blades.unfold()", "blades.spin(900)", "while high<40", " lift(2)", "land(softly)"],
    pose: (share, t) => ({ up: held(share, 0.3) * 32 + (share > 0.2 && share < 0.8 ? Math.sin(t * 3) * 2 : 0), dx: Math.sin(share * Math.PI * 2) * 10, left: 0.7, right: 0.7, eyes: share > 0.2 ? "star" : "wide", look: [0, share < 0.5 ? -1 : 1] }),
    before(field, x, y, share, t, tall) {
      const up = held(share, 0.3) * 32 + (share > 0.2 && share < 0.8 ? Math.sin(t * 3) * 2 : 0);
      const [px, py] = [x + Math.sin(share * Math.PI * 2) * 10, y - up - tall - 1];
      const open = ease(share, 0, 0.1) - ease(share, 0.94, 1);
      field.rect(px, py - 9 * open, 1, 9 * open + 2, STEEL);
      const half = 21 * open * Math.abs(Math.cos(t * (share > 0.08 ? 31 : 4)));
      for (let column = -21 * open; column <= 21 * open; column++) field.tint(px + column, py - 9 * open, WHITE, 0.45);
      field.rect(px - half, py - 9 * open - 1, half * 2 + 1, 2, SHINE);
      field.disc(px, py - 9 * open - 1, 1.6, RED);
      if (up > 4) for (let puff = 0; puff < 4; puff++) {
        const age = wrap(t * 1.8 + puff / 4, 1);
        for (const side of [-1, 1]) field.run(px + side * (10 + age * 24) - 3, px + side * (10 + age * 24) + 3, y - 1, paint("#d8d4cc"));
      }
    },
  },
  {
    id: "garden", long: 5,
    code: ["can.fill()", "for p in pots", " can.tilt(p, 45)", " p.talk('nice')", "sun.wait()"],
    pose: (share, t) => ({ right: 0.35 + held(share, 0.12) * 0.8, look: [1, 0], eyes: share > 0.74 ? "heart" : "open", lean: 0.1 * held(share), left: 0.35 + Math.sin(t * 2) * 0.05 }),
    before(field, x, y, share, t, tall) {
      const px = x + 42;
      const pours = share > 0.12 && share < 0.56;
      const grown = ease(share, 0.3, 0.8);
      field.shape([[px - 7, y - 10], [px + 7, y - 10], [px + 5, y], [px - 5, y]], paint("#d07848"));
      field.rect(px - 8, y - 12, 17, 3, paint("#e89868"));
      field.rect(px - 6, y - 12, 13, 1, paint("#5c3a28"));
      if (grown > 0) {
        const top = y - 12 - grown * 25;
        for (let row = y - 12; row > top; row--) field.rect(px + Math.sin(row / 5 + t) * 0.8, row, 2, 1, paint("#4c9c48"));
        for (const [at, side] of [[0.35, -1], [0.6, 1]] as const) if (grown > at) field.oval(px + side * 5, lerp(y - 12, top, at), 4 * (grown - at + 0.5), 1.8, paint("#6cc860"));
        const bloom = clamp((grown - 0.7) / 0.3);
        for (let leaf = 0; leaf < 6 && bloom > 0; leaf++) field.disc(px + 1 + Math.cos(leaf * 1.047 + 0.3) * 4.6 * bloom, top + Math.sin(leaf * 1.047 + 0.3) * 4.6 * bloom, 2.4 * bloom, PINK);
        if (bloom > 0) field.disc(px + 1, top, 2.2 * bloom, GOLD);
      }
      if (share < 0.7) {
        const [cx, cy] = [x + 25, y - tall * 0.6 - (pours ? 3 : 0)];
        field.block(cx - 5, cy - 4, 10, 8, BLUE, mix(BLUE, WHITE, 0.5), mix(BLUE, DARK, 0.3));
        field.line(cx + 5, cy + 1, cx + 12, cy + (pours ? 1 : -4), BLUE, 2);
        if (pours) for (let drop = 0; drop < 6; drop++) field.rect(cx + 13 + (drop % 2) * 2, cy + 2 + wrap(t * 40 + drop * 4, 24), 1, 2, paint("#a8dcff"));
      }
    },
  },
  {
    id: "magic", long: 4.6,
    code: ["hat.show(empty)", "say('hey presto')", "if hat.shake()", " rabbit.pull()", "// trust me"],
    pose: (share, t) => ({ right: share < 0.52 ? 1.1 + Math.sin(t * 9) * 0.2 : 1.8, left: 0.5, look: [1, 0], eyes: share < 0.52 ? "open" : "star", lean: 0.06 }),
    before(field, x, y, share, t) {
      const px = x + 40;
      const out = ease(share, 0.5, 0.64) - ease(share, 0.9, 1);
      if (out > 0) {
        const top = y - 15 - out * 15;
        const twitch = Math.sin(t * 9) > 0.6 ? 1 : 0;
        for (const side of [-1, 1]) {
          field.rect(px + side * 4 - 2, top - 14 + (side > 0 ? twitch * 3 : 0), 4, 14, WHITE);
          field.rect(px + side * 4 - 1, top - 12 + (side > 0 ? twitch * 3 : 0), 2, 10, PINK);
        }
        field.oval(px, top + 4, 8, 7, WHITE);
        field.rect(px - 6, top + 8, 13, 16, WHITE);
        for (const side of [-1, 1]) field.rect(px + side * 3 - 0.5, top + 2, 2, 3, DARK);
        field.rect(px - 1, top + 5, 2, 1, PINK);
      }
      field.rect(px - 9, y - 15, 19, 15, paint("#26243a"));
      field.rect(px - 9, y - 7, 19, 3, RED);
      field.rect(px - 13, y - 16, 27, 3, paint("#3c3a58"));
      for (let star = 0; star < 9; star++) {
        const age = clamp((share - 0.48) / 0.3);
        if (age > 0 && age < 1) field.rect(px + Math.cos(star * 0.7) * age * 30, y - 24 - Math.abs(Math.sin(star * 0.7)) * age * 26, 2, 2, star % 2 ? GOLD : WHITE);
      }
    },
  },
];
function floating(field: Field, x: number, top: number, share: number, t: number): void {
  for (let one = 0; one < 5; one++) {
    const age = wrap(t * 0.5 + one / 5, 1);
    if (share * 4 < age || share > 0.97) continue;
    noteAt(field, x + (one % 2 ? 1 : -1) * (18 + age * 16) + Math.sin(t * 3 + one) * 3, top + 8 - age * 32, TINTS[one]!, one % 3 === 1);
  }
}

// ── And what it does before it has learned it ─────────────────────────────

export type Slip = "smoke" | "dizzy" | "arm" | "upside";
export const SLIPS: ReadonlyArray<Slip> = ["smoke", "upside", "arm", "dizzy"];

export function slipped(slip: Slip, share: number, t: number): Partial<Pose> {
  switch (slip) {
    case "smoke":
      return { eyes: "cross", dx: Math.sin(t * 60) * (share < 0.6 ? 1 : 0), left: 0.2, right: 0.2, lean: 0.08 };
    case "dizzy":
      return { eyes: "dizzy", lean: Math.sin(t * 4) * 0.4, dx: Math.sin(t * 2.2) * 8, went: t * 10, left: 0.9, right: 0.9 };
    case "arm":
      return { eyes: share < 0.3 ? "wide" : "open", look: share < 0.2 ? [0, 0] : [-1, 1], loose: true, right: 0.9, lean: -0.1 };
    case "upside":
      return { upside: true, eyes: "dizzy", up: Math.abs(Math.sin(t * 6)) * 5, left: 1.4 + Math.sin(t * 9) * 0.4, right: 1.4 - Math.sin(t * 9) * 0.4 };
  }
}
export function mishap(field: Field, slip: Slip, x: number, y: number, t: number, tall: number, [lit, main, , trim]: Coat): void {
  if (slip === "arm") {
    // There it lies, and still waves.
    const up = Math.abs(Math.sin(t * 5)) * 2;
    field.line(x - 34, y - 2, x - 24, y - 3 - up, STEEL, 3);
    field.disc(x - 36, y - 3 - up, 2.6, trim);
    field.disc(x - 23, y - 2, 1.6, main);
    field.put(x - 36, y - 4 - up, lit);
  }
  if (slip === "smoke") {
    for (let puff = 0; puff < 7; puff++) {
      const age = wrap(t * 0.8 + puff / 7, 1);
      field.disc(x + Math.sin(age * 5 + puff) * 6 + age * 8, y - tall + 4 - age * 36, 2 + age * 5 - (age > 0.8 ? (age - 0.8) * 30 : 0), mix(paint("#4a4858"), paint("#a8a8b8"), age));
    }
    for (let spark = 0; spark < 5; spark++) if (hash(spark, Math.floor(t * 12)) > 0.5) {
      const [sx, sy] = [x + (hash(spark, Math.floor(t * 12) + 9) - 0.5) * 44, y - 12 - hash(spark, 4) * 30];
      field.art(["..#", ".##", "##.", ".#.", "#.."], sx, sy, { "#": GOLD });
    }
  }
  if (slip === "dizzy" || slip === "upside") for (let star = 0; star < 4; star++) {
    const angle = t * 4 + (star * Math.PI) / 2;
    const [sx, sy] = [x + Math.cos(angle) * 20 + (slip === "dizzy" ? Math.sin(t * 2.2) * 8 : 0), y - tall - 4 + Math.sin(angle) * 4];
    field.art([".#.", "###", ".#."], sx - 1, sy - 1, { "#": GOLD });
  }
}
export { heartAt };
