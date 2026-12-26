import { REST, type Leg, type Legs, type Pose } from "./draw";

// What the glove does, as short reels of poses. A mood is something true of
// the session (it reads, it runs a command, it waits on you) or something the
// person did (dropped a file, clicked it). Loops play until the mood changes;
// the rest play once and hand over to `then`.

export type Mood =
  | "idle" | "watch" | "hello" | "walk" | "stretch" | "glance" | "wiggle"
  | "think" | "talk" | "read" | "edit" | "run" | "browse" | "check" | "help"
  | "ask" | "done" | "fail" | "sleep" | "nap"
  | "catch" | "caught" | "give" | "shy" | "five" | "giggle" | "held" | "fall" | "land";

export interface Frame {
  readonly pose: Partial<Pose>;
  readonly ms: number;
}

export interface Reel {
  readonly frames: ReadonlyArray<Frame>;
  /** What it does after playing once. Absent for a reel that loops. */
  readonly then?: Mood;
  /** The frame that says it best, held when motion is reduced. */
  readonly still: number;
  /** Whether its eyes may follow the pointer or the caret, and blink. */
  readonly free: boolean;
}

const f = (ms: number, pose: Partial<Pose> = {}): Frame => ({ pose, ms });
const all = (base: Partial<Pose>, frames: ReadonlyArray<Frame>): Frame[] => frames.map((frame) => ({ ms: frame.ms, pose: { ...base, ...frame.pose } }));

const DOWN: Leg = [0, 0];
/** Standing, with the fingers named here lifted this much. */
const raised = (ups: Readonly<Record<number, number>>): Legs => [0, 1, 2, 3].map((index): Leg => (ups[index] ? [0, ups[index]!] : DOWN)) as unknown as Legs;
/** An open hand's fingers, each its own length: how it looks off the ground. */
const HAND: Legs = [[0, 2], [0, 0], [0, 1], [0, 3]];

/** A step to the right: two fingers on the ground pass under it while the other two swing forward. */
const gait = (stride: number, up: number): readonly [Legs, Legs, Legs, Legs] => [
  [[stride, 0], [-stride, 0], [stride, 0], [-stride, 0]],
  [[0, 0], [0, up], [0, 0], [0, up]],
  [[-stride, 0], [stride, 0], [-stride, 0], [stride, 0]],
  [[0, up], [0, 0], [0, up], [0, 0]],
];
const WALK = gait(2, 3);
const RUN = gait(3, 4);
/** On the globe the outer fingers reach down round it. */
const ROUND: readonly [Legs, Legs, Legs, Legs] = [
  [[3, -4], [-1, 0], [1, 2], [-3, -2]],
  [[2, 1], [0, 0], [0, 0], [-2, -4]],
  [[3, -2], [-1, 2], [1, 0], [-3, -4]],
  [[2, -4], [0, 0], [0, 0], [-2, 1]],
];
const FLAT = { stand: -7, splay: 3, squash: 2 } as const;

export const REELS: Record<Mood, Reel> = {
  idle: { still: 0, free: true, frames: [f(1300), f(240, { stand: -1 }), f(900, { stand: -1, squash: 1 }), f(240, { stand: -1 })] },
  // Someone is typing: it leans in and follows the caret.
  watch: { still: 0, free: true, frames: [f(620, { stand: -1 }), f(420, { stand: -2 }), f(520, { stand: -1, tilt: 1 }), f(420, { stand: -2 })] },
  hello: {
    still: 3,
    free: false,
    then: "idle",
    frames: all({ eyes: "happy", mouth: "grin" }, [
      f(130, { stand: -5, squash: 2 }),
      f(110, { lift: 5, squash: -1, thumb: "hi", legs: HAND }),
      f(110, { stand: -2, squash: 1, thumb: "hi" }),
      ...[0, 1, 2, 3].flatMap(() => [f(130, { thumb: "hi", tilt: 2 }), f(130, { thumb: "out", tilt: -1 })]),
      f(320, { thumb: "hi" }),
    ]),
  },
  walk: { still: 0, free: false, frames: [f(120, { legs: WALK[0] }), f(100, { legs: WALK[1], stand: 1, thumb: "out" }), f(120, { legs: WALK[2] }), f(100, { legs: WALK[3], stand: 1, thumb: "out" })] },
  stretch: {
    still: 1,
    free: false,
    then: "idle",
    frames: all({ eyes: "shut" }, [
      f(240, { stand: -4, squash: 2 }),
      f(760, { stand: 4, squash: -2, thumb: "up", mouth: "o", splay: 0.6 }),
      f(110, { tilt: 2, thumb: "up", stand: 2 }), f(110, { tilt: -2, thumb: "up", stand: 2 }), f(110, { tilt: 2, stand: 1 }), f(110, { tilt: -1 }),
      f(240, { eyes: "open" }),
    ]),
  },
  glance: { still: 0, free: false, then: "idle", frames: [f(640, { turn: -1, look: [-1, 0] }), f(160), f(640, { turn: 1, look: [1, 0] }), f(160)] },
  // Drums its fingers once along the ledge.
  wiggle: { still: 0, free: true, then: "idle", frames: [3, 2, 1, 0, 3, 2, 1, 0].flatMap((finger, index) => [f(80, { legs: raised({ [finger]: 3 }) }), f(index === 3 ? 260 : 24)]) },
  think: {
    still: 2,
    free: false,
    frames: all({ prop: "dots", mouth: "flat" }, [3, 2, 1, 0, -1, 3, 2, 1, 0, -1].map((finger, index) =>
      f(finger < 0 ? 340 : 105, { ...(finger < 0 ? {} : { legs: raised({ [finger]: 3 }) }), beat: Math.floor(index / 2.5), look: index < 5 ? [1, -1] : [-1, -1] }))),
  },
  talk: {
    still: 0,
    free: true,
    frames: [
      f(130, { mouth: "talk" }), f(110, { mouth: "smile", thumb: "out" }), f(140, { mouth: "talk", thumb: "hi", tilt: 1 }), f(100, { mouth: "o", thumb: "hi" }),
      f(150, { mouth: "talk", thumb: "out" }), f(120, { mouth: "smile", stand: -1 }), f(130, { mouth: "talk", tilt: -1 }), f(200, { mouth: "smile" }),
    ],
  },
  read: { still: 0, free: false, frames: all({ thumb: "hold", prop: "lens", mouth: "o" }, [f(460, { beat: 0 }), f(300, { beat: 1, tilt: 1 }), f(460, { beat: 2, stand: -2 }), f(300, { beat: 3, tilt: -1, stand: -1 })]) },
  // Types on its own small keyboard.
  edit: {
    still: 1,
    free: false,
    frames: all({ prop: "keys", look: [0, 1] }, [
      f(85, { legs: raised({ 1: 3, 3: 2 }), mouth: "tongue" }), f(85, { legs: raised({ 0: 3, 2: 2 }), mouth: "tongue" }), f(85, { legs: raised({ 0: 2, 3: 3 }), mouth: "tongue" }), f(85, { legs: raised({ 1: 2, 2: 3 }), mouth: "tongue" }),
      f(85, { legs: raised({ 0: 3, 1: 2 }), mouth: "tongue" }), f(85, { legs: raised({ 2: 3, 3: 2 }), mouth: "tongue" }), f(85, { legs: raised({ 1: 3, 3: 3 }), mouth: "tongue" }), f(240, { mouth: "smile", eyes: "blink" }),
    ]),
  },
  // Runs a command: runs on the spot.
  run: {
    still: 1,
    free: false,
    frames: [0, 1, 2, 3].map((step) => f(68, { legs: RUN[step]!, stand: step % 2 ? 1 : 0, lift: step % 2 ? 1 : 0, tilt: 2, turn: 1, prop: "dust", beat: step, thumb: step < 2 ? "out" : "down", eyes: "squint", mouth: "grin" })),
  },
  // Browses: walks round the world.
  browse: { still: 0, free: false, frames: [0, 1, 2, 3, 0, 1, 2, 3].map((step, index) => f(130, { legs: ROUND[step]!, prop: "globe", beat: index + 4, splay: 0, stand: -1, thumb: index % 4 < 2 ? "out" : "hi", tilt: [0, 1, 0, -1][step]!, look: [0, 1] })) },
  // The checks run: fingers crossed.
  check: { still: 0, free: false, frames: all({ crossed: true, mouth: "flat" }, [f(420, { eyes: "shut" }), f(110, { eyes: "shut", stand: -1 }), f(110, { eyes: "shut", lift: 1 }), f(110, { eyes: "shut", stand: -1 }), f(460, { eyes: "open", look: [1, 0] })]) },
  help: { still: 0, free: false, frames: all({ prop: "helper", look: [1, 1], turn: 1 }, [f(190, { beat: 0 }), f(150, { beat: 1 }), f(190, { beat: 0, thumb: "out" }), f(150, { beat: 1, thumb: "out" })]) },
  ask: {
    still: 5,
    free: false,
    frames: all({ prop: "ask", thumb: "hi" }, [
      f(120, { stand: -5, squash: 2, eyes: "wide", mouth: "o", thumb: "out" }), f(100, { lift: 4, eyes: "wide", mouth: "o", beat: 1, legs: HAND }), f(90, { lift: 6, eyes: "wide", mouth: "o", beat: 1, legs: HAND }), f(110, { stand: -3, squash: 1, eyes: "wide", mouth: "o" }),
      f(100, { lift: 1, eyes: "wide", mouth: "o", beat: 1 }), f(1200, { mouth: "smile" }), f(150, { mouth: "smile", thumb: "out", tilt: -1 }), f(150, { mouth: "smile", tilt: 1 }), f(150, { mouth: "smile", thumb: "out", tilt: -1 }), f(700, { mouth: "smile", beat: 1 }),
    ]),
  },
  done: {
    still: 11,
    free: false,
    then: "idle",
    frames: all({ eyes: "happy", mouth: "grin", prop: "confetti" }, [
      f(150, { stand: -7, squash: 3, prop: undefined }), f(80, { lift: 4, squash: -1, thumb: "up", legs: HAND, beat: 1 }), f(80, { lift: 8, thumb: "up", legs: HAND, beat: 2 }), f(80, { lift: 9, thumb: "up", legs: HAND, beat: 3 }),
      f(80, { lift: 7, thumb: "up", legs: HAND, beat: 4 }), f(80, { lift: 3, thumb: "up", beat: 5 }), f(110, { stand: -5, squash: 2, thumb: "up", beat: 6 }), f(80, { stand: 1, thumb: "up", beat: 7 }),
      ...[8, 9, 10].map((beat) => f(80, { thumb: "up", beat })), f(900, { thumb: "up", prop: "sparkle", beat: 1 }), f(200, { thumb: "out", prop: undefined }),
    ]),
  },
  // Something failed: it deflates.
  fail: {
    still: 4,
    free: false,
    frames: [
      f(150, { eyes: "wide", mouth: "o", lift: 1 }), f(110, { eyes: "sad", mouth: "frown", stand: -3, splay: 2 }), f(110, { eyes: "sad", mouth: "frown", stand: -6, splay: 2.6, squash: 2 }),
      ...[0, 1, 2].map((beat) => f(420, { eyes: "sad", mouth: "frown", ...FLAT, prop: "sweat", beat })), f(1400, { eyes: "sad", mouth: "frown", ...FLAT }), f(300, { eyes: "shut", mouth: "frown", ...FLAT, squash: 3 }),
    ],
  },
  nap: {
    still: 0,
    free: false,
    then: "sleep",
    frames: [f(500, { eyes: "blink" }), f(240, { mouth: "o", eyes: "shut", stand: 2, squash: -1, thumb: "up" }), f(820, { mouth: "o", eyes: "shut", stand: 3, squash: -1, thumb: "up" }), f(200, { eyes: "blink", stand: -2 }), f(200, { eyes: "blink", stand: -5, splay: 2 }), f(200, { eyes: "shut", ...FLAT, squash: 1 })],
  },
  sleep: { still: 3, free: false, frames: [1, 2, 3, 3, 4, 5].map((beat, index) => f(640, { eyes: "shut", mouth: "flat", ...FLAT, squash: index % 2 ? 2 : 1, prop: "zzz", beat })) },
  catch: { still: 1, free: false, frames: all({ gape: true, thumb: "hi", eyes: "wide", mouth: "grin", look: [0, -1] }, [0, 1, 2, 3].map((step) => f(70, { legs: RUN[step]!, stand: step % 2 ? 1 : 0 }))) },
  // The file goes in at the cuff.
  caught: {
    still: 11,
    free: false,
    then: "idle",
    frames: [
      ...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((beat) => f(50, { thumb: "hi", eyes: "wide" as const, look: [0, -1] as const, mouth: beat > 5 ? ("o" as const) : ("grin" as const), prop: "file" as const, beat })),
      f(120, { stand: -4, squash: 3, eyes: "shut", mouth: "gulp" }), f(140, { stand: -2, squash: 2, eyes: "shut", mouth: "gulp" }), f(110, { lift: 2, eyes: "happy", mouth: "grin", prop: "sparkle", beat: 1, thumb: "up" }),
      f(160, { eyes: "happy", mouth: "grin", prop: "sparkle", beat: 2, thumb: "up" }), f(160, { eyes: "happy", mouth: "grin", prop: "sparkle", beat: 3, thumb: "up" }), f(520, { eyes: "happy" }),
    ],
  },
  // Something is handed over: it comes up out of the cuff, for you to take.
  give: {
    still: 11,
    free: false,
    then: "idle",
    frames: [
      f(130, { stand: -5, squash: 2, eyes: "shut", mouth: "gulp" }),
      f(70, { lift: 1, eyes: "wide", mouth: "o", look: [0, -1], thumb: "hi", prop: "file", beat: 8 }),
      ...[7, 6, 5, 4, 3, 2].map((beat) => f(55, { eyes: "wide" as const, mouth: "o" as const, look: [0, -1] as const, thumb: "hi" as const, prop: "file" as const, beat })),
      ...[1, 2, 1, 2].map((beat) => f(190, { eyes: "happy" as const, mouth: "grin" as const, thumb: "hi" as const, prop: "file" as const, beat, tilt: beat === 1 ? 1 : 0 })),
      f(260, { eyes: "happy", mouth: "grin", thumb: "up", prop: "sparkle", beat: 2 }), f(160, { eyes: "happy", thumb: "out" }),
    ],
  },
  // A key is being typed: it pulls its cuff down over its eyes. It does peek.
  shy: { still: 1, free: false, frames: [f(110, { cuff: 4, thumb: "up" }), f(2300, { cuff: 8, thumb: "up" }), f(90, { cuff: 6, thumb: "up" }), f(460, { cuff: 4, thumb: "up", mouth: "o", look: [1, 0] }), f(90, { cuff: 6, thumb: "up" }), f(1500, { cuff: 8, thumb: "up", stand: -1 })] },
  // A high five: it cartwheels, and its open hand meets yours at the top.
  five: {
    still: 3,
    free: false,
    then: "idle",
    frames: all({ eyes: "happy", mouth: "grin", splay: 2, thumb: "out" }, [
      f(130, { stand: -7, squash: 2, splay: 1.5 }), f(75, { lift: 5, legs: HAND }), f(75, { lift: 8, spin: 1, legs: HAND }), f(120, { lift: 9, spin: 2, legs: HAND, prop: "star", beat: 1 }), f(120, { lift: 9, spin: 2, legs: HAND, prop: "star", beat: 2 }),
      f(80, { lift: 8, spin: 2, legs: HAND, prop: "star", beat: 3 }), f(75, { lift: 6, spin: 3, legs: HAND }), f(75, { lift: 2, legs: HAND }), f(130, { stand: -6, squash: 2 }), f(380, { thumb: "hi" }),
    ]),
  },
  giggle: { still: 0, free: false, then: "idle", frames: [0, 1, 2, 3, 4, 5, 6, 7].map((index) => f(90, { thumb: "in", eyes: "happy", tilt: index % 2 ? 1 : -1, stand: index % 2 ? 0 : -2 })) },
  // Picked up by the cuff: it dangles, and its fingers kick.
  held: {
    still: 0,
    free: true,
    frames: all({ squash: -1, eyes: "wide", mouth: "o", splay: 0.8 }, [
      f(130, { tilt: -2, legs: [[-2, 3], [0, 0], [2, 1], [0, 3]], thumb: "hi" }), f(130, { tilt: -1, legs: [[0, 2], [2, 3], [0, 1], [-2, 4]], thumb: "out" }), f(130, { tilt: 1, legs: [[2, 3], [0, 2], [-2, 0], [0, 1]], thumb: "hi" }), f(130, { tilt: 0, legs: [[0, 4], [-2, 1], [0, 2], [2, 3]], thumb: "out" }),
    ]),
  },
  fall: { still: 0, free: false, frames: all({ squash: -1, eyes: "wide", mouth: "o", splay: 2, thumb: "hi" }, [f(80, { legs: [[-1, 4], [0, 2], [0, 3], [1, 5]] }), f(80, { legs: [[1, 3], [0, 4], [0, 2], [-1, 3]] })]) },
  land: {
    still: 2,
    free: false,
    then: "giggle",
    frames: [f(110, { stand: -8, splay: 3, squash: 4, eyes: "shut", mouth: "flat" }), f(150, { ...FLAT, eyes: "shut", mouth: "flat" }), f(120, { stand: -3, splay: 2, eyes: "dizzy", mouth: "o", tilt: 1 }), f(180, { stand: -2, eyes: "dizzy", mouth: "o", tilt: -1 }), f(180, { stand: -1, eyes: "dizzy", mouth: "o", tilt: 1 })],
  },
};

/** How long a reel takes to play through once. */
export function lengthOf(mood: Mood): number {
  return REELS[mood].frames.reduce((total, frame) => total + frame.ms, 0);
}

/** Where a reel is after `elapsed` ms: its pose, when that pose ends, and whether a reel that plays once is over. */
export function poseAt(mood: Mood, elapsed: number): { readonly pose: Pose; readonly until: number; readonly over: boolean } {
  const reel = REELS[mood];
  const length = lengthOf(mood);
  const over = Boolean(reel.then) && elapsed >= length;
  let rest = over ? length - 1 : elapsed % length;
  for (const frame of reel.frames) {
    if (rest < frame.ms) return { pose: { ...REST, ...frame.pose }, until: elapsed + frame.ms - rest, over };
    rest -= frame.ms;
  }
  return { pose: REST, until: elapsed + 1_000, over };
}

export function stillOf(mood: Mood): Pose {
  const reel = REELS[mood];
  return { ...REST, ...reel.frames[reel.still]!.pose };
}
