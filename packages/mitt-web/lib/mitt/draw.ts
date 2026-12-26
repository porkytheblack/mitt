import { Picture, type Ink } from "./ink";

// The glove as a rig: a pose says where its fingers, thumb, eyes and cuff
// are, and this paints it, pixel by pixel. It goes about upside down, on its
// four fingers: its palm is a face, its thumb an arm, and its open cuff is on
// top, which is where dropped files go in and thoughts come out.

export type Thumb = "out" | "up" | "down" | "hi" | "in" | "hold";
export type Eyes = "open" | "blink" | "happy" | "shut" | "wide" | "sad" | "dizzy" | "squint";
export type Mouth = "smile" | "grin" | "flat" | "o" | "talk" | "frown" | "tongue" | "gulp";
export type Prop = "lens" | "keys" | "globe" | "ask" | "sparkle" | "confetti" | "zzz" | "sweat" | "helper" | "file" | "star" | "dots" | "dust";

/** One finger as a leg: how far its tip is from where it rests (right is positive), and how far off the ground. */
export type Leg = readonly [across: number, up: number];
export type Legs = readonly [Leg, Leg, Leg, Leg];

export interface Pose {
  readonly legs: Legs;
  /** How far the finger tips stand apart: 0 is straight down, 1 is relaxed, 3 is splayed flat. */
  readonly splay: number;
  /** How much taller than usual it stands on them; below zero it crouches. */
  readonly stand: number;
  /** The first two fingers crossed, for luck. */
  readonly crossed: boolean;
  /** How far it leans, in pixels at the top. */
  readonly tilt: number;
  readonly thumb: Thumb;
  readonly eyes: Eyes;
  /** Where it looks, a pixel at most each way. */
  readonly look: readonly [number, number];
  readonly mouth: Mouth;
  /** Pixels off the ground. */
  readonly lift: number;
  /** Pixels its palm is pressed down (or, below zero, stretched up). */
  readonly squash: number;
  /** Which way it faces: the face moves over that way. */
  readonly turn: -1 | 0 | 1;
  /** How far its cuff is pulled down over its face; below zero it pops up. */
  readonly cuff: number;
  /** Its cuff held wide open, to catch something. */
  readonly gape: boolean;
  /** Quarter turns, clockwise: a cartwheel is four. */
  readonly spin: 0 | 1 | 2 | 3;
  readonly prop?: Prop;
  /** Which frame of the prop's own movement. */
  readonly beat: number;
}

const STILL: Leg = [0, 0];

export const REST: Pose = {
  legs: [STILL, STILL, STILL, STILL],
  splay: 1,
  stand: 0,
  crossed: false,
  tilt: 0,
  thumb: "down",
  eyes: "open",
  look: [0, 0],
  mouth: "smile",
  lift: 0,
  squash: 0,
  turn: 0,
  cuff: 0,
  gape: false,
  spin: 0,
  beat: 0,
};

/** The size of a frame, and the row its finger tips stand on. */
export const FRAME = { width: 48, height: 48, ground: 45 } as const;
/** The part of a frame the glove itself fills, thumb and all: what can be clicked. */
export const BODY_BOX = { left: 8, top: 14, width: 28, height: 32 } as const;

/** Four fingers four pixels wide with a pixel between them. */
const FINGER = 4;
const BODY = 4 * FINGER + 3;
const LEFT = 15;
const RIGHT = LEFT + BODY - 1;
const MIDDLE = LEFT + (BODY - 1) / 2;
const PALM = 12;
const CUFF = 8;
const LEG = 10;
/** The globe it walks on, and the keys it types on, raise it this much. */
const GLOBE = 14;
const KEYS = 3;

type Shift = (y: number) => number;

/** Where the parts of a pose are: the row its fingers join its palm, and the palm's and cuff's top rows. */
interface Frame {
  readonly ground: number;
  readonly hip: number;
  readonly palm: number;
  readonly cuff: number;
  readonly shift: Shift;
}

/** Paints a pose. `grounded` adds the shadow it casts; on an edge of the page it casts none. */
export function paint(pose: Pose, grounded = true): Picture {
  const picture = new Picture(FRAME.width, FRAME.height);
  const raised = pose.lift + (pose.prop === "globe" ? GLOBE : pose.prop === "keys" ? KEYS : 0);
  const ground = FRAME.ground - raised;
  const hip = ground - LEG - pose.stand;
  const palm = hip - PALM + pose.squash;
  const cuff = palm - CUFF + pose.cuff;
  const shift: Shift = (y) => Math.round((pose.tilt * Math.max(0, hip - y)) / (PALM + CUFF));
  const frame: Frame = { ground, hip, palm, cuff, shift };

  if (grounded) shadow(picture, raised, pose.splay);
  if (pose.prop && UNDER.has(pose.prop)) prop(picture, pose, frame);
  if (pose.thumb !== "in") thumb(picture, pose, frame);
  fingers(picture, pose, frame);
  body(picture, pose, frame);
  face(picture, pose, frame);
  sleeve(picture, pose, frame);
  if (pose.thumb === "in") thumb(picture, pose, frame);
  if (pose.prop && !UNDER.has(pose.prop)) prop(picture, pose, frame);
  return pose.spin ? turned(picture, pose.spin, Math.round(MIDDLE), frame.palm + 7) : picture;
}

function shadow(picture: Picture, raised: number, splay: number): void {
  const half = Math.max(4, 9 + splay - Math.floor(raised / 2));
  picture.run(MIDDLE - half, MIDDLE + half, FRAME.ground + 1, "U");
  picture.run(MIDDLE - half + 2, MIDDLE + half - 2, FRAME.ground + 2, "U");
}

// ── Fingers ─────────────────────────────────────────────────────────────────

/** Where each finger's tip rests when they are relaxed, and which way its joint bends. */
const APART = [-2, -0.6, 0.6, 2] as const;

function fingers(picture: Picture, pose: Pose, frame: Frame): void {
  // The far ones first, so a step passes behind the finger beside it.
  const order = pose.crossed ? [3, 2, 1, 0] : [1, 3, 0, 2];
  for (const index of order) {
    const [across, up] = pose.legs[index]!;
    const over = pose.crossed ? (index === 1 ? 6 : index === 2 ? -6 : APART[index]! * 1.6) : APART[index]! * pose.splay;
    finger(picture, LEFT + index * (FINGER + 1), frame, across + over, up, APART[index]! * 0.5 * Math.min(1, pose.splay));
  }
}

/** One finger, from the palm down to a rounded tip, lit on its left, creased at its joint. */
function finger(picture: Picture, x: number, frame: Frame, across: number, up: number, bend: number): void {
  const last = frame.ground - 1 - up;
  const length = last - frame.hip + 1;
  if (length <= 0) return;
  for (let row = 0; row < length; row++) {
    const y = frame.hip + row;
    const down = (row + 1) / length;
    const dx = Math.round(across * down + bend * Math.sin(Math.PI * down));
    const tip = row === length - 1;
    const from = x + dx + (tip ? 1 : 0);
    const to = x + dx + FINGER - 1 - (tip ? 1 : 0);
    picture.put(from - 1, y, "K");
    picture.put(to + 1, y, "K");
    picture.run(from, to, y, "B");
    picture.put(from, y, "L");
    picture.put(to, y, "S");
    if (length > 5 && row === Math.floor(length * 0.45)) picture.run(from + 1, to, y, "S");
    if (tip) picture.run(from, to, y, "L");
  }
  const dx = Math.round(across);
  picture.run(x + dx + 1, x + dx + FINGER - 2, last + 1, "K");
}

// ── Palm and cuff ───────────────────────────────────────────────────────────

/** How far each palm row is drawn in: narrow at the wrist, full where the fingers start. */
const inset = (row: number): number => (row === 0 ? 4 : row === 1 ? 2 : row === 2 ? 1 : 0);

function body(picture: Picture, pose: Pose, frame: Frame): void {
  const bulge = pose.squash >= 2 ? 1 : 0;
  for (let y = frame.palm; y < frame.hip; y++) {
    // Under a cuff pulled down, it doesn't show.
    if (y < frame.cuff + CUFF - 1) continue;
    const row = y - frame.palm;
    const cut = inset(row) - (row > 2 ? bulge : 0);
    const from = LEFT + cut + frame.shift(y);
    const to = RIGHT - cut + frame.shift(y);
    picture.put(from - 1, y, "K");
    picture.put(to + 1, y, "K");
    picture.run(from, to, y, "B");
    picture.run(from, from + 1, y, "L");
    picture.run(to - 1, to, y, "S");
    // The cuff's shade on the wrist, and the palm's own where it turns under.
    if (row === 0) picture.run(from, to, y, "S");
    if (y === frame.hip - 1) picture.run(from + 1, to, y, "S");
    if (row === 3) picture.put(from + 2, y, "H");
  }
  // The three seams a leather glove has on its back, running up from between the fingers.
  for (const gap of [1, 2, 3]) {
    const x = LEFT + gap * (FINGER + 1) - 1;
    picture.put(x, frame.hip - 1, "K");
    picture.put(x, frame.hip - 2, "T");
  }
}

/** The cuff's outline on each row, from its near rim down to the wrist. */
const FLARE = [0, 0, 1, 1, 2, 3] as const;

/** The cuff, open at the top: you can see into it, and what falls in goes behind its near side. */
function sleeve(picture: Picture, pose: Pose, frame: Frame): void {
  const top = frame.cuff;
  const dx = frame.shift(top + 2);
  const gape = pose.gape || pose.prop === "file" ? 1 : 0;
  const from = LEFT - gape + dx;
  const to = RIGHT + gape + dx;
  // Its far rim, and the dark inside.
  picture.run(from + 3, to - 3, top - 1, "K");
  picture.run(from + 1, to - 1, top, "K");
  picture.run(from + 3, to - 3, top, "D");
  picture.run(from, to, top + 1, "K");
  picture.run(from + 1, to - 1, top + 1, "G");
  picture.put(from - 1, top + 1, "K");
  picture.put(to + 1, top + 1, "K");
  picture.put(from, top + 1, "D");
  picture.put(to, top + 1, "D");
  if (pose.prop === "file") falling(picture, pose, top, dx);
  // Its near side, over whatever is inside, gathered at the wrist.
  FLARE.forEach((cut, row) => {
    const y = top + 2 + row;
    const lean = frame.shift(y);
    const [start, end] = [LEFT + cut - (row < 2 ? gape : 0) + lean, RIGHT - cut + (row < 2 ? gape : 0) + lean];
    picture.put(start - 1, y, "K");
    picture.put(end + 1, y, "K");
    picture.run(start, end, y, "C");
    picture.run(end - 2, end, y, "D");
    if (row === 1) for (let x = start + 1; x < end; x += 3) picture.run(x, x + 1, y, "X");
    if (row > 2) for (let x = MIDDLE - 6 + lean; x <= MIDDLE + 6 + lean; x += 4) if (x > start && x < end) picture.put(x, y, "D");
    if (row === FLARE.length - 1) picture.run(start, end, y, "D");
  });
  // Pulled down, its edge hangs over its brow.
  if (pose.cuff > 0) picture.run(LEFT + 3 + dx, RIGHT - 3 + dx, top + CUFF, "K");
}

const FILE = ["KKKKKK..", "KQQQQKK.", "KQQQQQQK", "KQAAAAQK", "KQQQQQQK", "KQAAAQQK", "KQQQQQQK", "KKKKKKKK"];

/** A file on its way in: over the cuff's far rim, then down inside. */
function falling(picture: Picture, pose: Pose, top: number, dx: number): void {
  const y = top - 15 + Math.min(pose.beat, 8) * 2;
  FILE.forEach((row, index) => {
    if (y + index <= top + 1) picture.art([row], LEFT + 5 + dx, y + index);
  });
}

// ── Face ────────────────────────────────────────────────────────────────────

function face(picture: Picture, pose: Pose, frame: Frame): void {
  const y = frame.palm + 3 - Math.max(0, Math.floor(pose.squash / 2));
  const [lookX, lookY] = pose.look;
  const dx = pose.turn * 2 + lookX + frame.shift(y);
  const left = LEFT + 3 + dx;
  const right = RIGHT - 5 + dx;
  eye(picture, pose.eyes, left, y + lookY, true);
  eye(picture, pose.eyes, right, y + lookY, false);
  picture.run(left - 1, left + 1, y + 5, "P");
  picture.run(right + 1, right + 3, y + 5, "P");
  mouth(picture, pose.mouth, LEFT + 9 + dx, y + 4 + Math.max(0, lookY));
}

function eye(picture: Picture, eyes: Eyes, x: number, y: number, left: boolean): void {
  const art: Record<Eyes, ReadonlyArray<string>> = {
    open: ["EEE", "WEE", "EEE", "EEE"],
    wide: ["EEE", "WWE", "WEE", "EEE"],
    blink: ["...", "...", "...", "EEE"],
    shut: ["...", "...", "E.E", "EEE"],
    happy: ["...", ".E.", "E.E", "E.E"],
    squint: ["...", "EEE", "WEE", "..."],
    sad: left ? ["..E", "WEE", "EEE", "EEE"] : ["E..", "WEE", "EEE", "EEE"],
    dizzy: ["...", "E.E", ".E.", "E.E"],
  };
  picture.art(art[eyes], x, y);
}

function mouth(picture: Picture, shape: Mouth, middle: number, y: number): void {
  const art: Record<Mouth, ReadonlyArray<string>> = {
    smile: ["M...M", ".MMM."],
    grin: ["EEEEE", "ERRRE", ".EEE."],
    talk: [".EEE.", ".RRR."],
    o: [".EE..", ".EE.."],
    flat: [".....", ".MMM."],
    frown: ["..M..", ".M.M."],
    tongue: [".MMM.", "..RR."],
    gulp: [".MMMM", "....."],
  };
  picture.art(art[shape], middle - 2, y);
}

// ── Thumb ───────────────────────────────────────────────────────────────────

interface Arm {
  readonly art: ReadonlyArray<string>;
  /** Its top left corner, from the palm's top left. */
  readonly at: readonly [number, number];
  /** Where it holds something, from the same corner. */
  readonly tip: readonly [number, number];
}

const ARMS: Record<Thumb, Arm> = {
  out: { art: [".KKK....", "KLBBK...", "KLBBBK..", "KSBBBBKK", ".KSBBBBB", "..KSBBBB", "...KKSBB", ".....KKS"], at: [-7, 3], tip: [2, 0] },
  hold: { art: [".KKK....", "KLBBK...", "KLBBBKKK", "KSBBBBBB", ".KSBBBBB", "..KKSSBB", "....KKKS"], at: [-7, 5], tip: [1, 1] },
  up: { art: [".KKK...", "KLBBK..", "KLHBSK.", "KLBBSK.", "KLBBSK.", "KLBBSK.", "KLBBSK.", "KLBBSKK", "KLBBBBB", "KLBBBBB", "KSBBBBB", ".KSBBBB", "..KKSSB", "....KKS"], at: [-6, -3], tip: [2, 0] },
  down: { art: ["....KKBB", "...KLBBB", "..KLBBBB", ".KLBBBBB", ".KLBBBSK", "KLBBSKK.", "KLBBK...", "KSBK....", ".KK....."], at: [-7, 5], tip: [1, 7] },
  hi: { art: [".KKK.....", "KLBBK....", "KLBBK....", "KLBBBK...", ".KLBBBK..", ".KSBBBBK.", "..KSBBBBB", "...KSBBBB", "....KKSBB", "......KKS"], at: [-8, 0], tip: [2, 0] },
  in: { art: ["KKKKKKKKK.", "LLBBBBBBBK", "BBBBBBBBBK", "SSSSSSSSK.", "KKKKKKKK.."], at: [-1, 6], tip: [7, 1] },
};

function thumb(picture: Picture, pose: Pose, frame: Frame): void {
  const arm = ARMS[pose.thumb];
  // Pressed flat, it lies on the floor.
  const y = Math.min(frame.palm + arm.at[1], FRAME.ground + 1 - arm.art.length);
  picture.art(arm.art, LEFT + arm.at[0] + frame.shift(y + 3), y);
}

// ── Props ───────────────────────────────────────────────────────────────────

/** Props drawn before the glove, so it stands on them or in front of them. */
const UNDER: ReadonlySet<Prop> = new Set(["helper", "globe", "keys", "dust"]);

/** Lit squares out of the cuff: where each goes, a beat at a time. */
const CONFETTI: ReadonlyArray<readonly [across: number, rise: number, ink: Ink]> = [
  [-1.9, 4.6, "Y"], [1.7, 5.2, "O"], [-0.8, 6.2, "R"], [0.9, 6.6, "V"], [2.7, 3.9, "Y"], [-2.9, 3.4, "V"], [0.1, 7.2, "J"], [-1.5, 5.7, "O"], [2.1, 6.1, "R"], [3.4, 4.9, "J"], [-3.5, 4.8, "R"],
];

/** The world, unrolled: `V` is land. It is read around as the globe turns. */
const WORLD = ["......VV........VVV.....", "...VVVVV.....VVVVVVV....", "..VVVVVV....VVVVVVVVV...", "...VVVV......VVVVVVV....", "....VV......VVVV.VV.....", ".....VV.....VVVV........", ".....VVV.....VVV....VV..", "......VV......VV...VVV..", "......V.......V.....V..."];

function prop(picture: Picture, pose: Pose, frame: Frame): void {
  const { beat } = pose;
  const top = frame.cuff;
  const over = frame.shift(top);
  switch (pose.prop) {
    case "lens": {
      // Held up to its eye, which looks big through the glass.
      const x = LEFT - 1 + frame.shift(frame.palm + 5) + (beat % 4 === 1 ? 1 : beat % 4 === 3 ? -1 : 0);
      picture.art(
        ["..KKKKK..", ".KIIIIIK.", "KIWEEEIIK", "KIEEEEEIK", "KIEWWEEIK", "KIEWEEEIK", "KIIEEEIIK", ".KIIIIIK.", "..KKKKK..", ".KFK.....", "KFFK.....", "KFK......"],
        x, frame.palm,
      );
      return;
    }
    case "keys": {
      const y = FRAME.ground - KEYS;
      const [from, to] = [LEFT - 4, RIGHT + 4];
      picture.run(from + 1, to - 1, y, "K");
      for (let x = from + 1; x < to - 1; x += 3) picture.run(x, x + 1, y, "Q");
      picture.run(from, to, y + 1, "A");
      picture.put(from - 1, y + 1, "K");
      picture.put(to + 1, y + 1, "K");
      picture.run(from, to, y + 2, "K");
      // The key under a finger that is down lights up.
      pose.legs.forEach(([across, up], index) => {
        if (up === 0) picture.run(LEFT + index * (FINGER + 1) + across + Math.round(APART[index]!), LEFT + index * (FINGER + 1) + across + Math.round(APART[index]!) + 3, y, "Y");
      });
      return;
    }
    case "globe": {
      const radius = 7;
      const middleY = FRAME.ground - radius - 1;
      for (let dy = -radius; dy <= radius; dy++) {
        const half = Math.round(Math.sqrt((radius + 0.35) ** 2 - dy * dy));
        for (let dx = -half; dx <= half; dx++) {
          const edge = Math.abs(dx) === half || Math.abs(dy) === radius;
          // Read further round the world toward its edges, as a ball shows it.
          const around = Math.round((Math.asin(Math.max(-1, Math.min(1, dx / (half + 0.5)))) / Math.PI) * 14) + beat * 2;
          const row = WORLD[Math.min(WORLD.length - 1, Math.max(0, Math.floor(((dy + radius) / (2 * radius)) * WORLD.length)))]!;
          const land = row[((around % 24) + 24) % 24] === "V";
          picture.put(MIDDLE + dx, middleY + dy, edge ? "K" : land ? "V" : "O");
        }
      }
      picture.put(MIDDLE - 4, middleY - 3, "W");
      picture.put(MIDDLE - 3, middleY - 4, "W");
      return;
    }
    case "ask": {
      // At the top of a jump there is no more room above it.
      const y = Math.max(0, top - 13 + (beat % 2));
      picture.art([".KKKK.", "KYYYYK", "KYYYYK", "KYYYYK", ".KYYK.", ".KYYK.", "..KK..", ".KYYK.", ".KYYK.", "..KK.."], MIDDLE - 3 + over, y);
      return;
    }
    case "sparkle": {
      for (const [x, y, phase] of [[LEFT - 8, top - 1, 0], [RIGHT + 6, top + 1, 1], [RIGHT + 9, top + 13, 2], [LEFT - 10, top + 9, 3], [LEFT + 8, top - 8, 2]] as const) spark(picture, x, y, (beat + phase) % 4);
      return;
    }
    case "confetti": {
      for (const [across, rise, ink] of CONFETTI) {
        const x = Math.round(MIDDLE + over + across * beat);
        const y = Math.round(top - rise * beat + 0.62 * beat * beat);
        if (y > FRAME.ground - 1) continue;
        picture.put(x, y, ink);
        if (beat % 2 === 0) picture.put(x + 1, y, ink);
        else picture.put(x, y + 1, ink);
      }
      return;
    }
    case "star": {
      for (const [dx, dy] of [[-9, 4], [-7, -2], [8, -6], [24, -2], [27, 6], [28, 14]] as const) spark(picture, LEFT + dx, top + dy, beat % 4);
      return;
    }
    case "zzz": {
      const step = beat % 6;
      if (step >= 1) picture.art(["ZZ", ".Z", "Z.", "ZZ"], MIDDLE + 1 + over, top - 6);
      if (step >= 2) picture.art(["ZZZ", "..Z", ".Z.", "Z..", "ZZZ"], MIDDLE + 5 + over, top - 12);
      if (step >= 3) picture.art(["ZZZZ", "..Z.", ".Z..", "ZZZZ"], MIDDLE + 10 + over, top - 17);
      return;
    }
    case "sweat":
      picture.art([".O.", "OIO", "OOO", ".O."], RIGHT + 2 + over, frame.palm - 1 + (beat % 3));
      return;
    case "dots": {
      // Thoughts, rising out of the cuff.
      const lit = beat % 4;
      for (let index = 0; index < 3; index++) {
        const on = lit === index;
        picture.art(on ? ["YY", "YY"] : ["TT", "TT"], MIDDLE - 5 + index * 4 + over, top - 5 - (on ? 1 : 0));
      }
      return;
    }
    case "dust": {
      const puff = beat % 3;
      const y = FRAME.ground - 2;
      const x = pose.turn >= 0 ? LEFT - 5 - puff * 2 : RIGHT + 5 + puff * 2;
      picture.art(puff === 0 ? ["DD", "DD"] : puff === 1 ? [".D.", "D.D"] : ["D..D"], x, y);
      return;
    }
    case "helper": {
      const step = beat % 2;
      picture.art(
        ["KKKKKKKKK", "KCYCYCYDK", ".KCCCDDK.", "..KKKKK..", ".KLBBBSK.", "KLEBBEBSK", "KLBMMBBSK", "KLKBKBKSK", "KLKLKLKSK", step ? "KBK.K.KBK" : ".KLK.KSK.", step ? ".K.....K." : "..K...K.."],
        RIGHT + 5, FRAME.ground - 11 - (step ? 1 : 0),
      );
      return;
    }
    default:
      return;
  }
}

function spark(picture: Picture, x: number, y: number, size: number): void {
  const art: ReadonlyArray<ReadonlyArray<string>> = [["Y"], [".J.", "JYJ", ".J."], ["..J..", "..J..", "JJYJJ", "..J..", "..J.."], [".J.", "J.J", ".J."]];
  const rows = art[size]!;
  const half = Math.floor(rows.length / 2);
  picture.art(rows, x - half, y - half);
}

/** The picture turned by quarters around a point, every pixel kept. */
function turned(picture: Picture, quarters: 1 | 2 | 3, x: number, y: number): Picture {
  const next = new Picture(picture.width, picture.height);
  for (let py = 0; py < picture.height; py++) {
    for (let px = 0; px < picture.width; px++) {
      const ink = picture.at(px, py);
      if (ink === "." || ink === "U") continue;
      const [dx, dy] = [px - x, py - y];
      const [tx, ty] = quarters === 1 ? [-dy, dx] : quarters === 2 ? [-dx, -dy] : [dy, -dx];
      next.put(x + tx, y + ty, ink);
    }
  }
  return next;
}
