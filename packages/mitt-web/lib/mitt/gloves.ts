import { CUFF, LEFT, MIDDLE, RIGHT, type Dress, type Frame, type Pose } from "./draw";
import type { Inks, Picture } from "./ink";
import { all, f, FLAT, gait, HAND, raised, REELS, type Mood, type Reel } from "./moods";

// The gloves the person can choose from. They share one rig and one job, so
// a mood means the same on each; what differs is who does it. A glove is its
// paint, what it wears, how it passes the time, and its own way with some of
// the moods. What it doesn't do its own way, it does as Mitt does.

export type GloveId = "mitt" | "leather" | "biker" | "astronaut" | "hacker" | "pilot";

/** What it is like when it is left to itself. */
export interface Temper {
  /** Its walk, in its own pixels a second. */
  readonly pace: number;
  /** What pulls it down when it is let go, in pixels a second a second, and the fastest it falls. */
  readonly gravity: number;
  readonly fastest: number;
  /** Quiet this long, it naps: milliseconds. */
  readonly sleepAfter: number;
  /** How long it can do nothing: 1 is Mitt, less is restless. */
  readonly patience: number;
  /** How likely each of the things it does by itself is, out of the sum of them. */
  readonly odds: Readonly<Record<"walk" | "glance" | "wiggle" | "habit" | "stretch", number>>;
}

export interface Glove {
  readonly id: GloveId;
  readonly name: string;
  readonly kind: string;
  /** Who it is, in a line. */
  readonly about: string;
  readonly inks: Inks;
  readonly dress: Dress;
  readonly temper: Temper;
  readonly ways: Readonly<Partial<Record<Mood, Reel>>>;
  /** The colour of the line it climbs by. Without one, it needs none. */
  readonly rope?: string;
}

const EASY: Temper = { pace: 18, gravity: 300, fastest: 600, sleepAfter: 80_000, patience: 1, odds: { walk: 42, glance: 24, wiggle: 16, habit: 8, stretch: 10 } };

/** Puts a row of art on its palm, unless its cuff is pulled down over that row. */
const onPalm = (picture: Picture, frame: Frame, row: number, x: number, art: string): void => {
  const y = frame.palm + row;
  if (y >= frame.cuff + CUFF - 1 && y < frame.hip) picture.art([art], LEFT + x + frame.shift(y), y);
};
/** Puts a row of art on its cuff, `row` counted from its rim. */
const onCuff = (picture: Picture, frame: Frame, row: number, x: number, art: string): void => picture.art([art], LEFT + x + frame.shift(frame.cuff + row), frame.cuff + row);

/** A walk that is a row of small slow hops. */
const HOPS = gait(2, 2);
const hop = (ms: number, high: number, pose: Partial<Pose> = {}): Reel["frames"] =>
  [0, 0.6, 0.9, 1, 0.9, 0.6, 0].map((share, index) => f(index === 0 || index === 6 ? ms * 1.4 : ms, { ...pose, legs: index === 0 || index === 6 ? HOPS[0] : HAND, lift: Math.round(high * share), stand: index === 6 ? -2 : 0, thumb: share > 0.8 ? "hi" : "out" }));

/** Its little finger and its first up, the two between them folded. */
const HORNS = [[-1, 0], [0, 6], [0, 6], [1, 0]] as const;

const mitt: Glove = {
  id: "mitt",
  name: "Mitt",
  kind: "The work glove",
  about: "Steady and glad to help. Brings its own hammer.",
  inks: {},
  dress: { gear: ["KKKKKKK...KKKKKKK", "KIIIIIKKKKKIIIIIK", "KIe.eIK...KIe.eIK", "KIeeeIK...KIeeeIK", "KIIIIIK...KIIIIIK", ".KKKKK.....KKKKK."] },
  temper: EASY,
  ways: {},
  rope: "#c9a45c",
};

const leather: Glove = {
  id: "leather",
  name: "Nappa",
  kind: "The leather glove",
  about: "Smooth, unhurried and a little vain. Made for driving, and likes you to know it.",
  inks: { K: "#33120d", L: "#c4664a", B: "#98402d", S: "#6f2a1e", H: "#f0b598", T: "#4d1a12", C: "#b4553c", D: "#82351f", X: "#f3ddb6", P: "#d9705a", M: "#33120d", G: "#33120d", e: "#260b07", p: "#f3ddb6", q: "#c9ac7c" },
  dress: {
    // Holes over its knuckles, and a strap with a brass button.
    knuckle: ".KK.",
    palm: (picture, _, frame) => {
      onPalm(picture, frame, 10, 3, "p.p.p.p.p.p.p");
    },
    cuff: (picture, _, frame) => {
      onCuff(picture, frame, 5, 2, "KKKKKKKKKKKKKKK");
      onCuff(picture, frame, 4, 3, "KBBBBBBBBBLLK");
      onCuff(picture, frame, 4, 12, "YJ");
      onCuff(picture, frame, 5, 12, "qY");
    },
    gear: ["KKKKKKK...KKKKKKK", "KFFGGGKKKKKFFGGGK", "KFGGGGK...KFGGGGK", ".KGGGK.....KGGGK.", "..KKK.......KKK.."],
  },
  temper: { ...EASY, pace: 13, patience: 1.4, sleepAfter: 100_000, odds: { walk: 30, glance: 18, wiggle: 14, habit: 30, stretch: 8 } },
  rope: "#6f2a1e",
  ways: {
    // Polishes its button, and looks at how it shines.
    habit: {
      still: 4,
      free: false,
      then: "idle",
      frames: [f(300, { thumb: "up", look: [0, -1] }), ...[1, -1, 1, -1, 1].map((tilt) => f(120, { thumb: "up", tilt, eyes: "shut" as const, cuff: 1 })), f(900, { thumb: "hi", prop: "sparkle", beat: 1, eyes: "happy", tilt: 1 }), f(300, { thumb: "out" })],
    },
    // Lifts its cuff to you, as one would a hat.
    hello: {
      still: 3,
      free: false,
      then: "idle",
      frames: [f(200, { thumb: "hi" }), f(120, { thumb: "up", cuff: -1 }), f(140, { thumb: "up", cuff: -3, eyes: "happy" }), f(700, { thumb: "up", cuff: -3, eyes: "happy", tilt: 2, stand: -2 }), f(140, { thumb: "up", cuff: -1, eyes: "happy" }), f(400, { thumb: "hi", eyes: "happy" })],
    },
    // Thinks with a finger to its chin, for the look of it.
    think: {
      still: 0,
      free: false,
      frames: all({ prop: "dots", mouth: "flat" }, [0, 1, 2, 3].flatMap((beat) => [f(520, { beat, thumb: "hold", look: beat < 2 ? [1, -1] : [-1, -1], tilt: beat < 2 ? 1 : 0 }), f(130, { beat, thumb: "hold", eyes: "blink", tilt: 1 })])),
    },
    // Takes a bow.
    done: {
      still: 5,
      free: false,
      then: "idle",
      frames: all({ eyes: "happy", mouth: "smile" }, [f(160, { stand: 2, thumb: "hi" }), f(260, { stand: 2, thumb: "hi", prop: "sparkle", beat: 0 }), f(110, { stand: -2, tilt: 2, thumb: "out", eyes: "shut" }), f(110, { stand: -5, tilt: 4, thumb: "out", eyes: "shut" }), f(520, { stand: -7, tilt: 5, squash: 2, thumb: "out", eyes: "shut" }), f(120, { stand: -2, tilt: 2, thumb: "out" }), f(1_000, { stand: 1, thumb: "up", prop: "sparkle", beat: 1 }), f(200, { thumb: "out" })]),
    },
    // Won't be tickled. Is.
    giggle: { still: 5, free: false, then: "idle", frames: [f(420, { eyes: "shut", mouth: "flat", stand: 1 }), f(120, { eyes: "squint", mouth: "flat", tilt: 1 }), f(120, { eyes: "squint", mouth: "gulp", tilt: -1 }), ...[0, 1, 2, 3, 4, 5].map((index) => f(90, { thumb: "in" as const, eyes: "happy" as const, mouth: "grin" as const, tilt: index % 2 ? 1 : -1, stand: index % 2 ? 0 : -2 })), f(400, { eyes: "shut", mouth: "flat", stand: 1 })] },
  },
};

const biker: Glove = {
  id: "biker",
  name: "Diesel",
  kind: "The biker glove",
  about: "All studs and noise, soft inside. Can't sit still, hates being tickled.",
  inks: { K: "#121116", L: "#77747f", B: "#4a4751", S: "#312f37", H: "#c9c6d2", T: "#1e1c22", C: "#3b3841", D: "#26242b", X: "#ee4b4b", P: "#8d4f58", M: "#e9e4da", G: "#121116", F: "#312f37", e: "#f6f1e6", w: "#121116", p: "#ee4b4b", q: "#a82c2c" },
  dress: {
    // Studs on its knuckles, a chrome zip up its cuff.
    knuckle: ".IA.",
    palm: (picture, _, frame) => {
      onPalm(picture, frame, 10, 1, ".pp..pp...pp..pp.");
      onPalm(picture, frame, 11, 1, ".qq..qq...qq..qq.");
    },
    cuff: (picture, _, frame) => {
      for (let row = 2; row < 7; row++) onCuff(picture, frame, row, 13 - Math.floor(row / 2), row % 2 ? "NA" : "AI");
      onCuff(picture, frame, 7, 10, "AK");
    },
    gear: ["KKKKKKKKKKKKKKKKK", "KNIGGGK.K.KNIGGGK", "KIGGGGK...KIGGGGK", "KGGGGK.....KGGGGK", ".KKKK.......KKKK."],
  },
  temper: { ...EASY, pace: 27, gravity: 420, patience: 0.6, odds: { walk: 34, glance: 12, wiggle: 24, habit: 26, stretch: 4 } },
  rope: "#8d8a96",
  ways: {
    // A riff only it can hear.
    habit: {
      still: 1,
      free: false,
      then: "idle",
      frames: [...[0, 1, 2, 3, 4, 5].flatMap((beat) => [f(110, { stand: -4, squash: 2, tilt: -1, eyes: "shut" as const, mouth: "flat" as const, legs: raised({ 3: beat % 2 ? 3 : 0 }) }), f(150, { stand: 1, tilt: 2, eyes: "shut" as const, mouth: beat > 3 ? ("grin" as const) : ("flat" as const), thumb: "out" as const })]), f(400, { eyes: "open" })],
    },
    // A nod. That's a lot, from it.
    hello: { still: 1, free: false, then: "idle", frames: [f(260, { mouth: "flat", eyes: "squint" }), f(420, { mouth: "flat", stand: 2, tilt: -1, eyes: "squint", thumb: "hi" }), f(160, { mouth: "flat", stand: -1 }), f(700, { mouth: "smile", thumb: "hi", gear: true })] },
    // Doesn't run: stamps.
    run: { still: 1, free: false, frames: [0, 1, 0, 1].flatMap((side, step) => [f(110, { legs: side ? raised({ 0: 5, 1: 5 }) : raised({ 2: 5, 3: 5 }), tilt: side ? 2 : -2, eyes: "squint", mouth: "flat", thumb: "out" }), f(80, { stand: -3, squash: 1, eyes: "squint", mouth: step === 3 ? "grin" : "flat", prop: "dust", beat: step, turn: side ? 1 : -1 })]) },
    // Up, over, and horns.
    done: {
      still: 4,
      free: false,
      then: "idle",
      frames: all({ eyes: "squint", mouth: "grin", splay: 2, thumb: "out" }, [f(150, { stand: -7, squash: 2, splay: 1.5 }), f(70, { lift: 5, legs: HAND }), f(70, { lift: 8, spin: 1, legs: HAND }), f(90, { lift: 9, spin: 2, legs: HAND }), ...[0, 1, 2, 3, 4].map((beat) => f(130, { lift: beat % 2 ? 7 : 9, spin: 2 as const, legs: HORNS, prop: "star" as const, beat })), f(75, { lift: 6, spin: 3, legs: HAND }), f(75, { lift: 2, legs: HAND }), f(150, { stand: -7, squash: 3 }), f(700, { thumb: "up", splay: 1 })]),
    },
    giggle: { still: 4, free: false, then: "idle", frames: [f(500, { eyes: "squint", mouth: "flat" }), ...[0, 1, 2, 3].map((index) => f(70, { eyes: "squint" as const, mouth: "frown" as const, tilt: index % 2 ? 1 : -1 })), ...[0, 1, 2, 3, 4, 5].map((index) => f(85, { thumb: "in" as const, eyes: "happy" as const, mouth: "grin" as const, tilt: index % 2 ? 2 : -2, stand: index % 2 ? 0 : -3 })), f(700, { eyes: "squint", mouth: "flat", look: [1, 0] })] },
    // Lands on its feet, and dares you to say otherwise.
    land: { still: 1, free: false, then: "idle", frames: [f(130, { stand: -8, splay: 3, squash: 4, eyes: "shut", mouth: "flat", prop: "dust", beat: 1, turn: 1 }), f(120, { stand: -5, splay: 2, squash: 1, eyes: "squint", mouth: "flat", prop: "dust", beat: 2, turn: 1 }), f(600, { eyes: "squint", mouth: "flat", thumb: "out" })] },
  },
};

const astronaut: Glove = {
  id: "astronaut",
  name: "Luna",
  kind: "The astronaut's glove",
  about: "Quiet, curious, never in a hurry. Hasn't got used to gravity, and doesn't mean to.",
  inks: { K: "#36455c", L: "#ffffff", B: "#e8edf4", S: "#b9c5d6", H: "#ffffff", T: "#93a4bb", C: "#f6f8fb", D: "#c2cddc", X: "#ef5a3c", P: "#f5b3a6", M: "#36455c", G: "#5b6b84", F: "#93a4bb", e: "#22304a", p: "#3f86e8", q: "#2a5fb4" },
  dress: {
    // Blue rubber on its finger tips, a ring that locks at its wrist, and a small screen.
    tips: { ink: "p", rows: 3 },
    knuckle: "SSSS",
    palm: (picture, _, frame) => {
      onPalm(picture, frame, 0, 3, "NAIAAAAAAAAN");
      onPalm(picture, frame, 1, 2, "NAIAAAAAAAAAAAN");
    },
    cuff: (picture, _, frame) => {
      onCuff(picture, frame, 3, 0, "pppppppppppppppppqq");
      onCuff(picture, frame, 4, 1, "XXXXXXXXXXXXXXXXX");
    },
    gear: [".KKKKKKKKKKKKKKK.", "KYJJYYYYYYYYYYYYK", "KJJYYYYYYYYYYYYYK", "KJYYYYYYYYYYYYYYK", "KYYYYYYYYYYYYYYYK", ".KKKKKKKKKKKKKKK."],
  },
  temper: { ...EASY, pace: 15, gravity: 46, fastest: 74, patience: 1.3, odds: { walk: 40, glance: 18, wiggle: 6, habit: 28, stretch: 8 } },
  ways: {
    walk: { still: 0, free: false, frames: hop(105, 6) },
    // Forgets itself, and is off the ground.
    habit: { still: 5, free: false, then: "idle", frames: all({ legs: HAND, splay: 1.4 }, [1, 2, 3, 5, 6, 7, 8, 8, 8, 7, 6, 5, 3, 2, 1].map((lift, index) => f(200, { lift, tilt: [0, 1, 1, 2, 2, 1, 0, -1, -1, -2, -1, -1, 0, 0, 0][index]!, thumb: index % 6 < 3 ? "out" : "hi", eyes: index > 8 && index < 11 ? "wide" : "open", look: [0, index > 8 ? 1 : -1], mouth: index > 8 && index < 11 ? "o" : "smile" }))) },
    hello: { still: 2, free: false, then: "idle", frames: [f(300, { gear: true }), f(200, { thumb: "hi", gear: true }), ...[0, 1, 2].flatMap(() => [f(260, { thumb: "hi", tilt: 1, eyes: "happy", lift: 2, legs: HAND }), f(260, { thumb: "out", tilt: -1, eyes: "happy", lift: 1, legs: HAND })]), f(300, { eyes: "happy" })] },
    run: { still: 2, free: false, frames: hop(70, 8, { turn: 1, tilt: 1, mouth: "grin" }) },
    // Over backwards, slowly, all the way round.
    done: {
      still: 4,
      free: false,
      then: "idle",
      frames: all({ eyes: "happy", mouth: "grin", legs: HAND, splay: 2 }, [f(220, { stand: -7, squash: 2, legs: raised({}) }), f(150, { lift: 4 }), f(190, { lift: 8 }), f(280, { lift: 9, spin: 3 }), f(360, { lift: 10, spin: 2, prop: "star", beat: 2 }), f(280, { lift: 9, spin: 1 }), f(190, { lift: 7 }), f(170, { lift: 4 }), f(170, { lift: 2 }), f(200, { stand: -3, legs: raised({}) }), f(800, { thumb: "up", legs: raised({}), splay: 1 })]),
    },
    sleep: { still: 3, free: false, frames: [1, 2, 2, 3, 3, 2, 2, 1].map((lift, index) => f(620, { eyes: "shut", mouth: "flat", stand: -6, lift, legs: HAND, splay: 1.6, tilt: index < 4 ? 1 : 0, prop: "zzz", beat: index % 6 })) },
    fall: { still: 0, free: false, frames: all({ splay: 1.8, legs: HAND, eyes: "open", mouth: "smile" }, [f(320, { tilt: 1, thumb: "hi", look: [1, 1] }), f(320, { thumb: "out" }), f(320, { tilt: -1, thumb: "hi", look: [-1, 1] }), f(320, { thumb: "out" })]) },
    land: { still: 0, free: false, then: "idle", frames: [f(160, { stand: -4, squash: 1, prop: "dust", beat: 1, turn: 1 }), f(140, { stand: -2, lift: 2, legs: HAND }), f(140, { lift: 1, legs: HAND }), f(200, { stand: -2, eyes: "happy" }), f(300, { eyes: "happy" })] },
    // It has no use for a rope.
    throw: { still: 1, free: false, then: "climb", frames: [f(420, { look: [0, -1], mouth: "o", thumb: "hi" }), f(260, { stand: -5, squash: 2, look: [0, -1] })] },
    climb: { still: 0, free: false, frames: [0, 1, 2, 3, 4, 5].map((beat) => f(80, { prop: "jets", beat, lift: 6, legs: HAND, splay: 1.4, look: [0, -1], thumb: "down", tilt: beat < 3 ? 1 : -1 })) },
  },
};

const HACKING = all({ prop: "keys", look: [0, 1], gear: true, cuff: 1 }, [
  ...[[1, 3], [0, 2], [0, 3], [1, 2], [2, 3], [0, 1], [1, 3], [0, 2]].flatMap(([one, two], index) => [f(46, { legs: raised({ [one!]: 3, [two!]: 2 }), mouth: "flat" }), f(46, { legs: raised({ [two!]: 3, [(one! + 2) % 4]: 2 }), mouth: "flat", tilt: index % 4 === 0 ? 1 : 0 })]),
  f(420, { mouth: "flat" }), f(120, { mouth: "grin", thumb: "out" }), f(60, { legs: raised({ 3: 4 }), mouth: "grin", tilt: -1 }), f(240, { mouth: "grin", stand: -2, tilt: 1 }),
]);

const hacker: Glove = {
  id: "hacker",
  name: "Null",
  kind: "The hacker glove",
  about: "Up all night, hood up, knows a faster way. Watches the pointer more than it lets on.",
  inks: { K: "#120d1f", L: "#6a5a96", B: "#43376a", S: "#2d2450", H: "#a99bd6", T: "#2f9e63", C: "#30333f", D: "#1f212b", X: "#49f59a", P: "#6d4a86", M: "#49f59a", G: "#0b0912", F: "#2d2450", e: "#8dffc4", w: "#120d1f", p: "#49f59a", q: "#259b60", g: "#49f59a", J: "#c9ffe2" },
  dress: {
    // Lines of light along its back to each finger tip, and a hood for a cuff.
    tips: { ink: "g", rows: 1 },
    knuckle: ".g..",
    palm: (picture, _, frame) => {
      onPalm(picture, frame, 10, 2, "g.ggg.....ggg.g");
      onPalm(picture, frame, 11, 2, "g...g.....g...g");
    },
    cuff: (picture, _, frame) => {
      onCuff(picture, frame, 6, 6, "p.....p");
      onCuff(picture, frame, 7, 6, "p.....p");
      onCuff(picture, frame, 8, 6, "W......");
    },
    gear: ["KKKKKKKKKKKKKKKKK", "KqggggggggggggggK", "KgWWggggggggggggK", "KqqqqqqqqqqqqqqqK", ".KKKKKKKKKKKKKKK."],
  },
  temper: { ...EASY, pace: 24, sleepAfter: 260_000, patience: 0.85, odds: { walk: 22, glance: 26, wiggle: 20, habit: 30, stretch: 2 } },
  rope: "#259b60",
  ways: {
    // Hood down. Left. Right. Nobody saw.
    habit: { still: 1, free: false, then: "idle", frames: [f(110, { cuff: 2 }), f(520, { cuff: 3, eyes: "squint", look: [-1, 0], mouth: "flat", stand: -3 }), f(520, { cuff: 3, eyes: "squint", look: [1, 0], turn: 1, mouth: "flat", stand: -3 }), f(700, { cuff: 5, stand: -4 }), f(120, { cuff: 3, eyes: "wide", stand: -3 }), f(400, { mouth: "smile" })] },
    hello: { still: 3, free: false, then: "idle", frames: [f(500, { cuff: 6, stand: -3 }), f(260, { cuff: 3, eyes: "wide", look: [1, 0], stand: -2 }), f(160, { cuff: 1 }), f(300, { thumb: "hi", mouth: "smile" }), f(140, { thumb: "hi", eyes: "blink" }), f(500, { thumb: "hi", mouth: "smile" })] },
    think: { still: 0, free: false, frames: all({ prop: "code", mouth: "flat", stand: -1 }, Array.from({ length: 16 }, (_, beat) => f(150, { beat, cuff: 1, look: [beat % 8 < 4 ? 1 : -1, -1] }))) },
    edit: { still: 1, free: false, frames: HACKING },
    // Puts its shades on. Says nothing.
    done: { still: 4, free: false, then: "idle", frames: [f(500, { mouth: "flat", look: [0, 1] }), f(300, { mouth: "flat", thumb: "hold" }), f(160, { mouth: "flat", thumb: "hi" }), f(420, { gear: true, mouth: "flat", stand: 1 }), f(1_300, { gear: true, mouth: "grin", stand: 1, thumb: "up", prop: "sparkle", beat: 1 }), f(260, { mouth: "smile" })] },
    sleep: { still: 3, free: false, frames: [1, 2, 3, 3, 4, 5].map((beat, index) => f(640, { ...FLAT, cuff: index === 4 ? 2 : 4, eyes: index === 4 ? "squint" : "shut", mouth: "flat", squash: index % 2 ? 2 : 1, prop: "zzz", beat })) },
  },
};

const pilot: Glove = {
  id: "pilot",
  name: "Ace",
  kind: "The pilot's glove",
  about: "Straight out of an old film: goggles, a red scarf, and no idea of danger.",
  inks: { K: "#26150c", L: "#a87145", B: "#7d4d2e", S: "#583320", H: "#dba877", T: "#3f2415", C: "#fbf1dc", D: "#dcc6a0", X: "#e0b56a", P: "#d0684e", M: "#26150c", F: "#583320", e: "#1b0d06", p: "#e04432", q: "#a42a20" },
  dress: {
    // Sheepskin round its cuff, goggles pushed up on it, and the scarf.
    cuff: (picture, pose, frame) => {
      const { cuff: top } = frame;
      // The wool, in lumps past the edge of it.
      for (const [row, x, art] of [[1, -2, "KCC"], [2, -3, "KCCD"], [3, -2, "KCCC"], [1, 18, "CCK"], [2, 17, "CDCK"], [3, 17, "DCK"]] as const) onCuff(picture, frame, row, x, art);
      onCuff(picture, frame, 3, 2, "CDCCDCCDCCDCCDC");
      if (!pose.gear) picture.art([".KKKKK.KKKKK.", "KYIIIYKYIIIYK", "KYIOIYKYIOIYK", ".KKKKK.KKKKK."], MIDDLE - 6 + frame.shift(top + 2) + pose.turn, top + 1);
      const wrist = top + CUFF - 1;
      const lean = frame.shift(wrist);
      picture.run(LEFT + 2 + lean, RIGHT - 2 + lean, wrist - 1, "p");
      picture.run(LEFT + 1 + lean, RIGHT - 1 + lean, wrist, "p");
      picture.run(LEFT + 3 + lean, RIGHT - 3 + lean, wrist + 1, "q");
      // Its end flies out behind, more so off the ground.
      if (pose.prop === "plane") return picture.art(pose.beat % 2 ? ["....ppK", "KKKpppK", "Kppppq.", "KqqKK.."] : ["KK..ppK", "KppKppK", ".Kpppq.", "..KqK.."], LEFT - 5 + lean, wrist - 2);
      const wind = pose.lift > 1 || pose.prop === "chute";
      picture.art(wind ? ["Kpp", "KKppKKKK", ".KpppppK", "..KKqqKK"] : ["pK..", "ppK.", "KppK", ".KpK", ".KqK", "..K."], RIGHT - 1 + lean, wrist - (wind ? 2 : 0));
    },
    gear: [".KKKKKK...KKKKKK.", "KYIIIIYKKKYIIIIYK", "KYIeeIYKKKYIeeIYK", "KYIeeIYK.KYIeeIYK", ".KYIIYK...KYIIYK.", "..KKKK.....KKKK.."],
  },
  temper: { ...EASY, pace: 22, gravity: 90, fastest: 62, patience: 0.9, odds: { walk: 36, glance: 20, wiggle: 10, habit: 26, stretch: 8 } },
  rope: "#e9dcc0",
  ways: {
    // Sees something up there. It is always something.
    habit: { still: 2, free: false, then: "idle", frames: [f(300, { look: [1, -1], turn: 1 }), f(120, { gear: true, stand: 1 }), f(700, { gear: true, stand: 2, thumb: "hi", tilt: 1, turn: 1, mouth: "o" }), f(600, { gear: true, stand: 2, thumb: "hi", tilt: -1, turn: -1, mouth: "o" }), f(300, { mouth: "smile", thumb: "out" })] },
    // Salutes.
    hello: { still: 2, free: false, then: "idle", frames: [f(160, { stand: -3, squash: 1 }), f(110, { stand: 2, thumb: "out" }), f(900, { stand: 2, thumb: "up", eyes: "shut", mouth: "smile" }), f(120, { stand: 2, thumb: "hi" }), f(400, { eyes: "happy", mouth: "grin", thumb: "out" })] },
    browse: { still: 0, free: false, frames: REELS.browse.frames.map(({ ms, pose }) => f(ms, { ...pose, gear: true, mouth: "grin" })) },
    // A victory roll, twice.
    done: {
      still: 2,
      free: false,
      then: "idle",
      frames: all({ eyes: "happy", mouth: "grin", splay: 2, thumb: "out" }, [f(140, { stand: -7, squash: 2, splay: 1.5 }), f(70, { lift: 5, legs: HAND }), ...[0, 1, 2, 3, 0, 1, 2, 3].map((spin, index) => f(75, { lift: 8, spin: spin as Pose["spin"], legs: HAND, prop: "star", beat: index })), f(75, { lift: 6, legs: HAND }), f(75, { lift: 2, legs: HAND }), f(140, { stand: -5, squash: 2 }), f(900, { stand: 2, splay: 1, thumb: "up", eyes: "shut", mouth: "smile" })]),
    },
    // Being picked up is the best part of its day.
    held: { still: 0, free: false, frames: all({ squash: -1, eyes: "happy", mouth: "grin", splay: 1.6 }, [f(130, { tilt: -2, legs: HAND, thumb: "hi" }), f(130, { tilt: -1, thumb: "out" }), f(130, { tilt: 1, legs: HAND, thumb: "hi" }), f(130, { tilt: 2, thumb: "out" })]) },
    // Comes down as a pilot should.
    fall: { still: 0, free: false, frames: all({ prop: "chute", squash: -1, splay: 0.8, thumb: "up", mouth: "smile", look: [0, 1] }, [f(300, { beat: 0, tilt: 1, legs: HAND }), f(300, { beat: 1, tilt: -1 })]) },
    land: { still: 1, free: false, then: "idle", frames: [f(150, { stand: -5, squash: 2, eyes: "shut" }), f(700, { stand: 2, thumb: "up", eyes: "happy", mouth: "grin" })] },
  },
};

export const GLOVES: ReadonlyArray<Glove> = [mitt, leather, biker, astronaut, hacker, pilot];
export const MITT = mitt;

/** The one kept under this name, or Mitt. */
export const gloveOf = (id: string | null | undefined): Glove => GLOVES.find((glove) => glove.id === id) ?? MITT;

/** How this glove does something. */
export const wayOf = (glove: Glove, mood: Mood): Reel => glove.ways[mood] ?? REELS[mood];
