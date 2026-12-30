import { Picture, type Ink } from "./ink";

// The glove as a rig: a pose says where its fingers, thumb, eyes and cuff
// are, and this paints it, pixel by pixel. It goes about upside down, on its
// four fingers: its palm is a face, its thumb an arm, and its open cuff is on
// top, which is where dropped files go in and thoughts come out.

export type Thumb = "out" | "up" | "down" | "hi" | "in" | "hold" | "cup";
export type Eyes = "open" | "blink" | "happy" | "shut" | "wide" | "sad" | "dizzy" | "squint";
export type Mouth = "smile" | "grin" | "flat" | "o" | "talk" | "frown" | "tongue" | "gulp";
export type Prop =
  | "lens" | "keys" | "globe" | "ask" | "sparkle" | "confetti" | "zzz" | "sweat" | "helper" | "file" | "star" | "dots" | "dust"
  | "yoyo" | "wheel" | "bike" | "hammer" | "bug" | "plane" | "flag" | "code" | "chute" | "jets";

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
  /** What it wears over its eyes when it means business: each glove has its own. */
  readonly gear: boolean;
  /** Quarter turns, clockwise: a cartwheel is four. */
  readonly spin: 0 | 1 | 2 | 3;
  readonly prop?: Prop;
  /** Which frame of the prop's own movement. */
  readonly beat: number;
  /** On a call it wears one, whatever else it wears. */
  readonly headset?: boolean;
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
  gear: false,
  spin: 0,
  beat: 0,
};

/** The size of a frame, and the row its finger tips stand on. */
export const FRAME = { width: 48, height: 48, ground: 45 } as const;
/** The part of a frame the glove itself fills, thumb and all: what can be clicked. */
export const BODY_BOX = { left: 8, top: 14, width: 28, height: 32 } as const;

/** Four fingers four pixels wide with a pixel between them. */
export const FINGER = 4;
const BODY = 4 * FINGER + 3;
export const LEFT = 15;
export const RIGHT = LEFT + BODY - 1;
export const MIDDLE = LEFT + (BODY - 1) / 2;
const PALM = 12;
export const CUFF = 8;
const LEG = 10;
/** The globe it walks on, and the keys it types on, raise it this much. */
const GLOBE = 14;
const KEYS = 3;

type Shift = (y: number) => number;

/** Where the parts of a pose are: the row its fingers join its palm, and the palm's and cuff's top rows. */
export interface Frame {
  readonly ground: number;
  readonly hip: number;
  readonly palm: number;
  readonly cuff: number;
  readonly shift: Shift;
}

/** What one glove has that another hasn't, painted over its hide as that is painted. */
export interface Dress {
  /** The ink of its finger tips, and how many rows of each finger that is. */
  readonly tips?: { readonly ink: Ink; readonly rows: number };
  /** On each finger's joint: a stud, a hole. Three pixels wide. */
  readonly knuckle?: string;
  /** On its palm, around the face. */
  readonly palm?: (picture: Picture, pose: Pose, frame: Frame) => void;
  /** On its cuff and wrist. */
  readonly cuff?: (picture: Picture, pose: Pose, frame: Frame) => void;
  /** Over its eyes, centred on its face from the row above them. */
  readonly gear: ReadonlyArray<string>;
}

/** Where a pose's parts are. */
export function frameOf(pose: Pose): Frame {
  const ground = FRAME.ground - raisedBy(pose);
  const hip = ground - LEG - pose.stand;
  const palm = hip - PALM + pose.squash;
  return { ground, hip, palm, cuff: palm - CUFF + pose.cuff, shift: (y) => Math.round((pose.tilt * Math.max(0, hip - y)) / (PALM + CUFF)) };
}

const raisedBy = (pose: Pose): number => pose.lift + (pose.prop === "globe" ? GLOBE : pose.prop === "keys" ? KEYS : 0);

/** Paints a pose. `grounded` adds the shadow it casts; on an edge of the page it casts none. */
export function paint(pose: Pose, grounded = true, dress?: Dress): Picture {
  const picture = new Picture(FRAME.width, FRAME.height);
  const frame = frameOf(pose);

  if (grounded) shadow(picture, raisedBy(pose), pose.splay);
  if (pose.prop && UNDER.has(pose.prop)) prop(picture, pose, frame);
  if (pose.thumb !== "in") thumb(picture, pose, frame);
  fingers(picture, pose, frame, dress);
  body(picture, pose, frame);
  dress?.palm?.(picture, pose, frame);
  face(picture, pose, frame);
  if (pose.gear && dress) gear(picture, pose, frame, dress.gear);
  sleeve(picture, pose, frame);
  dress?.cuff?.(picture, pose, frame);
  if (pose.headset) headset(picture, pose, frame);
  if (pose.thumb === "in") thumb(picture, pose, frame);
  if (pose.prop && !UNDER.has(pose.prop)) prop(picture, pose, frame);
  if (pose.turn < 0 && pose.prop && FACING.has(pose.prop)) return flipped(picture);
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

function fingers(picture: Picture, pose: Pose, frame: Frame, dress: Dress | undefined): void {
  // The far ones first, so a step passes behind the finger beside it.
  const order = pose.crossed ? [3, 2, 1, 0] : [1, 3, 0, 2];
  for (const index of order) {
    const [across, up] = pose.legs[index]!;
    const over = pose.crossed ? (index === 1 ? 6 : index === 2 ? -6 : APART[index]! * 1.6) : APART[index]! * pose.splay;
    finger(picture, LEFT + index * (FINGER + 1), frame, across + over, up, APART[index]! * 0.5 * Math.min(1, pose.splay), dress);
  }
}

/** One finger, from the palm down to a rounded tip, lit on its left, creased at its joint. */
function finger(picture: Picture, x: number, frame: Frame, across: number, up: number, bend: number, dress: Dress | undefined): void {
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
    if (length > 5 && row === Math.floor(length * 0.45)) {
      picture.run(from + 1, to, y, "S");
      if (dress?.knuckle) picture.art([dress.knuckle], from, y);
    }
    if (tip) picture.run(from, to, y, "L");
    if (dress?.tips && row >= length - dress.tips.rows) picture.run(from, to, y, dress.tips.ink);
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
  // Lifted off, there is a wrist under it.
  for (let y = top + CUFF; y < frame.palm; y++) {
    picture.run(LEFT + 3 + dx, RIGHT - 3 + dx, y, "K");
    picture.run(LEFT + 4 + dx, RIGHT - 4 + dx, y, "S");
  }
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
    open: ["eee", "wee", "eee", "eee"],
    wide: ["eee", "wwe", "wee", "eee"],
    blink: ["...", "...", "...", "eee"],
    shut: ["...", "...", "e.e", "eee"],
    happy: ["...", ".e.", "e.e", "e.e"],
    squint: ["...", "eee", "wee", "..."],
    sad: left ? ["..e", "wee", "eee", "eee"] : ["e..", "wee", "eee", "eee"],
    dizzy: ["...", "e.e", ".e.", "e.e"],
  };
  picture.art(art[eyes], x, y);
}

function mouth(picture: Picture, shape: Mouth, middle: number, y: number): void {
  const art: Record<Mouth, ReadonlyArray<string>> = {
    smile: ["M...M", ".MMM."],
    grin: ["eeeee", "eRRRe", ".eee."],
    talk: [".eee.", ".RRR."],
    o: [".ee..", ".ee.."],
    flat: [".....", ".MMM."],
    frown: ["..M..", ".M.M."],
    tongue: [".MMM.", "..RR."],
    gulp: [".MMMM", "....."],
  };
  picture.art(art[shape], middle - 2, y);
}

/** Goggles, a visor, shades: over its eyes, and moving with them. */
function gear(picture: Picture, pose: Pose, frame: Frame, art: ReadonlyArray<string>): void {
  const y = frame.palm + 2 - Math.max(0, Math.floor(pose.squash / 2));
  if (y < frame.cuff + CUFF - 1) return;
  picture.art(art, Math.round(MIDDLE - (art[0]!.length - 1) / 2) + pose.turn * 2 + frame.shift(y), y);
}

/** Over its cuff from ear to ear, with the arm of the microphone before its mouth. The cushions are what it wears. */
function headset(picture: Picture, pose: Pose, frame: Frame): void {
  const ear = frame.palm + 1 - Math.max(0, Math.floor(pose.squash / 2));
  const top = Math.min(frame.cuff, frame.palm - CUFF) - 4;
  const [left, right] = [LEFT - 2, RIGHT + 2];
  for (let y = top + 3; y < ear; y++) {
    const dx = frame.shift(y);
    picture.art(["KN"], left - 1 + dx, y);
    picture.art(["NK"], right + dx, y);
  }
  const over = frame.shift(top);
  picture.run(left + 3 + over, right - 3 + over, top - 1, "K");
  picture.run(left + 1 + over, right - 1 + over, top, "K");
  picture.run(left + 3 + over, right - 3 + over, top, "A");
  picture.run(left + over, right + over, top + 1, "K");
  picture.run(left + 1 + over, right - 1 + over, top + 1, "N");
  picture.art(["KNN"], left - 1 + over, top + 2);
  picture.art(["NNK"], right - 1 + over, top + 2);
  const side = frame.shift(ear + 3);
  const cushion = [".KKK", "KApK", "KApK", "KNpK", "KNqK", "KNqK", ".KKK"];
  picture.art(cushion, left - 2 + side, ear);
  picture.art(cushion.map((row) => [...row].reverse().join("")), right - 1 + side, ear);
  // The arm follows its face round.
  const mouth = MIDDLE + 4 + pose.turn * 2 + frame.shift(ear + 8);
  picture.run(mouth + 1, right + side - 1, ear + 8, "K");
  picture.put(right + side, ear + 7, "K");
  picture.art(["KK", "KK"], mouth - 1, ear + 7);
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
  // Behind an ear, open to whoever speaks from the left.
  cup: { art: ["KKKK......", "KLLBKK....", "KKLBBBK...", "..KLBBBK..", "...KBBBBK.", "...KSBBBBK", "....KSBBBB", ".....KSBBB", "......KSBB", ".......KKS"], at: [-10, -1], tip: [1, 1] },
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
const UNDER: ReadonlySet<Prop> = new Set(["helper", "globe", "keys", "dust", "bike", "jets"]);
/** Props with a front and a back: they turn round with it. */
const FACING: ReadonlySet<Prop> = new Set(["bike", "plane"]);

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
        if (up === 0) picture.run(LEFT + index * (FINGER + 1) + across + Math.round(APART[index]!), LEFT + index * (FINGER + 1) + across + Math.round(APART[index]!) + 3, y, "g");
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
    case "yoyo":
      return yoyo(picture, pose, frame);
    case "wheel":
      return wheel(picture, pose, frame);
    case "bike":
      return bike(picture, pose);
    case "hammer":
      return hammer(picture, pose, frame);
    case "bug":
      return bug(picture, pose);
    case "plane":
      return plane(picture, pose);
    case "flag":
      return flag(picture, pose);
    case "code":
      return code(picture, pose, frame);
    case "chute":
      return chute(picture, pose, frame);
    case "jets":
      return jets(picture, pose);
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

/** A yo-yo out from its thumb: down the string and back up, then once around the world. Where it is, a beat at a time. */
const YOYO: ReadonlyArray<readonly [dx: number, dy: number]> = [[0, 2], [0, 6], [0, 11], [0, 15], [0, 17], [0, 17], [0, 12], [0, 6], [-4, 5], [-5, 0], [-4, -6], [0, -9], [5, -11], [9, -13]];

function yoyo(picture: Picture, pose: Pose, frame: Frame): void {
  const [hx, hy] = [LEFT - 6 + frame.shift(frame.palm + 1), frame.palm + 1];
  const [dx, dy] = YOYO[pose.beat % YOYO.length]!;
  const steps = Math.max(Math.abs(dx), Math.abs(dy));
  for (let step = 0; step < steps; step++) picture.put(Math.round(hx + (dx * step) / steps), Math.round(hy + (dy * step) / steps), "Z");
  // Its two halves catch the light by turns, so it spins.
  picture.art(pose.beat % 2 ? [".KKK.", "KRRJK", "KRYRK", "KJRRK", ".KKK."] : [".KKK.", "KJRRK", "KRYRK", "KRRJK", ".KKK."], hx + dx - 2, hy + dy - 2);
}

/** A steering wheel before it, turned by `beat`: 0 is straight on, 1 and 2 left, 3 and 4 right. Its finger tips hold the rim. */
function wheel(picture: Picture, pose: Pose, frame: Frame): void {
  const [cx, cy, rx, ry] = [MIDDLE + frame.shift(frame.hip), FRAME.ground - pose.lift - 6, 9, 6];
  const angle = [0, -0.45, -0.9, 0.45, 0.9][pose.beat % 5]!;
  const at = (turn: number, reach: number) => [Math.round(cx + Math.cos(turn) * rx * reach), Math.round(cy + Math.sin(turn) * ry * reach)] as const;
  for (const [reach, ink] of [[1.14, "K"], [0.74, "K"], [0.95, "N"]] as const) for (let step = 0; step < 72; step++) picture.put(...at((step / 72) * Math.PI * 2, reach), ink);
  for (const spoke of [0.35, Math.PI - 0.35, Math.PI / 2]) for (let reach = 0.1; reach < 0.8; reach += 0.1) picture.put(...at(spoke + angle, reach), "A");
  // The light on the top of the rim turns with it, so the turn shows.
  for (const lit of [-1.9, -1.6, -1.3]) picture.put(...at(lit + angle, 0.95), "I");
  picture.art([".KKK.", "KAYAK", ".KKK."], cx - 2, cy - 1);
  for (const hand of [Math.PI + 0.25, -0.25]) {
    const [x, y] = at(hand + angle, 1);
    picture.art([".KKK.", "KLBSK", "KLBSK", ".KKK."], x - 2, y - 2);
  }
}

/** The grip of a motorbike, its fork going down behind the ledge. `beat` is how hard it turns: from 4 its lamp is lit. */
function bike(picture: Picture, pose: Pose): void {
  const y = FRAME.ground - 6;
  const { beat } = pose;
  // The fork and the clamp.
  picture.art(["KAANK", "KAANK", "KAANK", "KAANK", "KAANK", "KAANK", "KAANK"], 36, y + 1);
  // The rubber, its end cap, and the bar.
  picture.run(4, 38, y - 1, "K");
  for (let row = 0; row < 4; row++) for (let x = 4; x <= 38; x++) picture.put(x, y + row, x < 6 ? "A" : x === 6 ? "K" : x > 35 ? (row === 0 ? "I" : "A") : x % 3 === 0 ? "K" : row === 0 ? "A" : "N");
  picture.art(["K", "K", "K", "K"], 3, y);
  picture.run(4, 38, y + 4, "K");
  // Its mirror, and its lamp with what that lights.
  picture.art(["KKKKK", "KIIOK", "KKKKK", "..N..", ".N..."], 39, y - 21);
  for (let row = y - 16; row < y - 1; row++) picture.put(40, row, "N");
  const lit = beat >= 4;
  picture.art([".KKKK.", "KAANNK", "KAAKYK", "KAAKYK", "KAANNK", ".KKKK."].map((row) => (lit ? row.replace("KYK", "KJK") : row)), 38, y - 7);
  if (lit) for (const [dx, dy] of [[0, 0], [1, -1], [2, -1], [1, 1], [2, 1], [2, 3], [2, -3]] as const) picture.put(44 + dx, y - 4 + dy, "J");
  // What comes out behind.
  const puff = beat % 4;
  if (puff) picture.art([["ZZ", "ZZ"], [".ZZ.", "Z..Z"], ["Z..Z", ".ZZ."]][puff - 1]!, 8 - puff * 2, y - 2 - puff);
}

/** A hammer in its hand, and the nail it is for. `beat`: up, on its way, down on it; the tens say how deep the nail is. */
function hammer(picture: Picture, pose: Pose, frame: Frame): void {
  const ground = FRAME.ground;
  const swing = pose.beat % 10;
  const deep = Math.min(2, Math.floor(pose.beat / 10));
  const nail = ground - 7 + deep * 2 + (swing === 2 ? 2 : 0);
  picture.run(4, 8, nail, "K");
  picture.run(5, 7, nail + 1, "A");
  for (let y = nail + 2; y <= ground; y++) picture.put(6, y, "N");
  if (swing === 0) picture.art([".KKKKKKK.", "KAIAAAANK", "KAAAAAANK", ".KKKKKKK.", "...KFK...", "...KFK...", "...KFK...", "...KFK..."], 5 + frame.shift(frame.palm), frame.palm - 7);
  else if (swing === 1) picture.art(["..KKK......", ".KAIAK.....", "KAAAAAK....", "KAAAANKK...", ".KANNKFFK..", "..KKK.KFFK.", ".......KFFK"], 2, frame.palm - 1);
  else {
    picture.art([".KKKK......", "KAIANK.....", "KAAANKKKKK.", "KAAANFFFFFK", "KAAANKKKKK.", "KAAANK.....", ".KKKK......"], 4, nail - 6);
    for (const [dx, dy] of [[-4, -1], [6, -2], [-3, -4], [5, 1]] as const) picture.put(6 + dx, nail + dy, "Y");
  }
}

/** A bug: it comes up over the ledge at the right (0 to 2) and walks left. From 20 on it is flat, and what flew off it settles. */
function bug(picture: Picture, pose: Pose): void {
  const ground = FRAME.ground;
  if (pose.beat >= 20) {
    const since = pose.beat - 20;
    picture.art([".V.VV.V.", "VRVVVVRV"], MIDDLE - 4, ground - 1);
    if (since < 4) for (const [dx, dy] of [[-3, -2], [3, -2], [-4, -1], [4, -1], [-2, -3], [2, -3]] as const) picture.put(MIDDLE + dx * (since + 1.6) * 1.1, ground - 1 + dy * (since + 1) + since * since, "V");
    return;
  }
  const up = pose.beat < 3 ? 6 - pose.beat * 2 : 0;
  const x = 39 - Math.max(0, pose.beat - 2) * 2;
  const art = ["K.K.....", ".KKKKK..", "KWKRRRK.", "KKKRKRRK", ".KKKKKK.", pose.beat % 2 ? "K..K..K." : ".K..K..K"];
  art.forEach((row, index) => {
    if (ground - 5 + up + index <= ground) picture.art([row], x, ground - 5 + up + index);
  });
}

/** Its plane from the side, nose to the right; it sits in the middle of it. */
function plane(picture: Picture, pose: Pose): void {
  const y = FRAME.ground - 10 - pose.lift;
  picture.art(
    [
      ".KKK.....................................",
      ".KpqK....................................",
      ".KppqK...........................KKKKKK..",
      "..KppqKKKKKKKKKKKKKKKKKKKKKKKKKKKpppppAK.",
      "KKKpppppppppppppppppppppppppppppppppppAAK",
      "KCCCKppppppCCCCpppppppppppppppppppppppAAK",
      ".KKKqqqqqqqKKKKKKKKKKKKKKKKKqqqqqqqqqqNK.",
      "....KKKqqqqKCCCCCCCCCCCCCCDKqqqqqqqKKKK..",
      ".......KKKKKKKKKKKKKKKKKKKKKKKKKKKK......",
      "..............K..........K...............",
      ".............KAK........KAK..............",
    ],
    4, y,
  );
  // The propeller, edge on and round.
  if (pose.beat % 2) for (const row of [-1, 0, 1, 8, 9]) picture.put(45, y + row + 1, "Z");
  else for (let row = 0; row < 10; row++) picture.put(45, y + row, row === 4 || row === 5 ? "K" : "N");
}

/** A flag beside it: still in its hand at 0, then in the ground, waving. */
function flag(picture: Picture, pose: Pose): void {
  const y = pose.beat === 0 ? 4 : 9;
  for (let row = y; row <= Math.min(FRAME.ground, y + 36); row++) picture.put(38, row, row === y ? "Y" : "N");
  const wave = pose.beat % 3;
  for (let column = 0; column < 7; column++) {
    const down = Math.round(Math.sin((column + wave * 2) * 0.9) * 0.8);
    picture.put(39 + column, y + 1 + down, "K");
    for (let row = 0; row < 5; row++) picture.put(39 + column, y + 2 + row + down, column >= 2 && column <= 4 && row >= 1 && row <= 3 ? "X" : "p");
    picture.put(39 + column, y + 7 + down, "K");
  }
}

/** What it reads, falling upward out of its cuff in columns of lit marks. */
function code(picture: Picture, pose: Pose, frame: Frame): void {
  for (let column = 0; column < 7; column++) {
    const x = LEFT + column * 3 + frame.shift(frame.cuff);
    const head = (pose.beat * 2 + column * 5) % 15;
    for (let tail = 0; tail < 6; tail++) {
      const rise = head - tail * 2;
      if (rise < 0) continue;
      const y = frame.cuff - 2 - rise;
      if (y < 1) continue;
      const wide = (column * 7 + rise * 3 + pose.beat) % 3 !== 0;
      picture.run(x, x + (wide ? 1 : 0), y, tail === 0 ? "W" : tail < 4 ? "g" : "V");
    }
  }
}

/** A parachute, its lines to the rim of its cuff. */
function chute(picture: Picture, pose: Pose, frame: Frame): void {
  const sway = pose.beat % 2;
  picture.art(["........KKKKKKKKKKK........", ".....KKKppppCCCppppKKK.....", "...KKppppppCCCCCppppppKK...", "..KpppCCppCCCCCCCppCCpppK..", ".KpppCCCCpCCCCCCCpCCCCpppK.", ".KppCCCCCCqCCCCCqCCCCCCppK.", ".KKKKqqqqKKqqqqqKKqqqqKKKK."], MIDDLE - 13 + sway, 0);
  const rim = frame.cuff;
  for (const [from, to] of [[-11, -8], [-4, -3], [4, 3], [11, 8]] as const) for (let y = 7; y < rim; y++) picture.put(Math.round(MIDDLE + sway + from + ((to - from) * (y - 7)) / Math.max(1, rim - 7)), y, "Z");
}

/** Small jets under its fingers. */
function jets(picture: Picture, pose: Pose): void {
  const top = FRAME.ground - pose.lift + 1;
  for (let finger = 0; finger < 4; finger++) {
    const x = LEFT + finger * (FINGER + 1) + Math.round(APART[finger]! * pose.splay) + 1;
    const long = (pose.beat + finger) % 3;
    for (let row = 0; row <= long + 1; row++) if (top + row < FRAME.height - 1) picture.run(x, x + (row > long ? 0 : 1), top + row, row === 0 ? "W" : row > long ? "O" : "I");
  }
}

/** The picture the other way round, about its middle. */
function flipped(picture: Picture): Picture {
  const next = new Picture(picture.width, picture.height);
  for (let y = 0; y < picture.height; y++) for (let x = 0; x < picture.width; x++) next.put(2 * MIDDLE - x, y, picture.at(x, y));
  return next;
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
