import { REST, type Leg, type Legs, type Pose } from "./draw";

// What the glove does, as short reels of poses. A mood is something true of
// the session (it reads, it runs a command, it waits on you) or something the
// person did (dropped a file, clicked it). Loops play until the mood changes;
// the rest play once and hand over to `then`.

export type Mood =
  | "idle" | "watch" | "hello" | "walk" | "stretch" | "glance" | "wiggle"
  | "think" | "talk" | "read" | "edit" | "run" | "browse" | "check" | "help"
  | "ask" | "done" | "fail" | "sleep" | "nap"
  | "catch" | "caught" | "give" | "shy" | "five" | "giggle" | "held" | "fall" | "land"
  // A small thing it does when nobody asks: each glove has its own.
  | "habit"
  // The stories, and the parts of the longer ones. See stories.ts.
  | "yoyo" | "hammer" | "swat" | "drive" | "rev" | "ride" | "throw" | "climb" | "perch" | "flight" | "flag" | "rain";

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

export const f = (ms: number, pose: Partial<Pose> = {}): Frame => ({ pose, ms });
export const all = (base: Partial<Pose>, frames: ReadonlyArray<Frame>): Frame[] => frames.map((frame) => ({ ms: frame.ms, pose: { ...base, ...frame.pose } }));

const DOWN: Leg = [0, 0];
/** Standing, with the fingers named here lifted this much. */
export const raised = (ups: Readonly<Record<number, number>>): Legs => [0, 1, 2, 3].map((index): Leg => (ups[index] ? [0, ups[index]!] : DOWN)) as unknown as Legs;
/** An open hand's fingers, each its own length: how it looks off the ground. */
export const HAND: Legs = [[0, 2], [0, 0], [0, 1], [0, 3]];

/** A step to the right: two fingers on the ground pass under it while the other two swing forward. */
export const gait = (stride: number, up: number): readonly [Legs, Legs, Legs, Legs] => [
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
export const FLAT = { stand: -7, splay: 3, squash: 2 } as const;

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
  // Claps the dust off itself.
  habit: {
    still: 1,
    free: false,
    then: "idle",
    frames: [f(170, { thumb: "in", look: [-1, 1] }), f(90, { thumb: "out", prop: "dust", beat: 1, look: [-1, 1], turn: 1 }), f(130, { thumb: "in", look: [-1, 1] }), f(90, { thumb: "out", prop: "dust", beat: 2, look: [-1, 1], turn: 1 }), f(420, { thumb: "out", eyes: "happy" })],
  },

  // ── Stories ───────────────────────────────────────────────────────────────
  // Down the string and back, twice; then around the world, and it is as surprised as you are.
  yoyo: {
    still: 3,
    free: false,
    then: "idle",
    frames: [
      f(260, { thumb: "hi", prop: "yoyo", beat: 0, look: [-1, 0] }),
      ...[0, 1, 2].flatMap(() => [0, 1, 2, 3, 4, 5, 4, 5, 6, 7].map((beat, index) => f(index > 2 && index < 8 ? 105 : 62, { thumb: "hi", prop: "yoyo", beat, look: [-1, beat > 1 && beat < 7 ? 1 : 0], mouth: "smile", stand: beat > 2 && beat < 6 ? -1 : 0 }))),
      f(300, { thumb: "hi", prop: "yoyo", beat: 0, look: [-1, 0], mouth: "tongue", stand: -3, squash: 1 }),
      ...[0, 1].flatMap(() => [3, 8, 9, 10, 11, 12, 13, 12, 11, 10, 9, 8].map((beat) => f(66, { thumb: "hi", prop: "yoyo", beat, eyes: "wide", look: [-1, beat > 9 ? -1 : 0], mouth: "o" }))),
      f(120, { thumb: "hi", prop: "yoyo", beat: 1, mouth: "grin", stand: -3 }),
      f(900, { thumb: "up", prop: "sparkle", beat: 1, eyes: "happy", mouth: "grin" }),
    ],
  },
  // Three blows and the nail is in. It looks along it with one eye, and gives it a last tap.
  hammer: {
    still: 2,
    free: false,
    then: "idle",
    frames: all({ gear: true, look: [-1, 1] }, [
      f(700, { thumb: "hi", prop: "hammer", beat: 0, mouth: "tongue" }),
      ...[0, 1, 2].flatMap((deep) => [
        f(300, { thumb: "hi", prop: "hammer", beat: deep * 10, mouth: "tongue", stand: 2, tilt: 1 }),
        f(60, { thumb: "out", prop: "hammer", beat: deep * 10 + 1, mouth: "flat" }),
        f(90, { thumb: "hold", prop: "hammer", beat: deep * 10 + 2, mouth: "flat", stand: -4, squash: 2, tilt: -2 }),
        f(170, { thumb: "hold", prop: "hammer", beat: deep * 10 + 2, mouth: "flat", stand: -2, tilt: -1 }),
      ]),
      f(1_000, { thumb: "hi", prop: "hammer", beat: 20, eyes: "squint", mouth: "flat", stand: -4, tilt: -2 }),
      f(70, { thumb: "out", prop: "hammer", beat: 21, eyes: "squint" }), f(150, { thumb: "hold", prop: "hammer", beat: 22, eyes: "shut", stand: -2 }),
      f(1_000, { thumb: "up", eyes: "happy", mouth: "grin", prop: "sparkle", beat: 2 }),
    ]),
  },
  // A bug comes up over the ledge. It waits, waits, and lands on it with both feet.
  swat: {
    still: 24,
    free: false,
    then: "idle",
    frames: [
      ...[0, 1, 2].map((beat) => f(230, { prop: "bug", beat, look: [1, 1], turn: 1 })),
      f(300, { prop: "bug", beat: 2, eyes: "wide", mouth: "o", look: [1, 1], turn: 1, lift: 1 }),
      ...[3, 2, 3, 4, 3, 4].map((beat) => f(170, { prop: "bug", beat, eyes: "squint", mouth: "flat", look: [1, 1], turn: 1, stand: -3, tilt: 2 })),
      ...[0, 1, 2, 3].map((index) => f(90, { prop: "bug", beat: 4, eyes: "squint", mouth: "tongue", look: [1, 1], stand: -5, squash: 1, tilt: index % 2 ? 1 : -1 })),
      f(80, { prop: "bug", beat: 7, lift: 6, legs: HAND, eyes: "wide", mouth: "grin", look: [0, 1] }), f(80, { prop: "bug", beat: 8, lift: 10, legs: HAND, eyes: "wide", mouth: "grin", look: [0, 1] }), f(110, { prop: "bug", beat: 9, lift: 12, legs: HAND, eyes: "wide", mouth: "grin", look: [0, 1] }), f(70, { prop: "bug", beat: 9, lift: 6, legs: HAND, eyes: "squint", mouth: "grin", look: [0, 1] }),
      ...[20, 21, 22, 23].map((beat, index) => f(75, { prop: "bug", beat, stand: index < 2 ? -7 : -4, squash: index < 2 ? 3 : 1, splay: 2.4, eyes: "shut", mouth: "grin", thumb: "out" })),
      f(700, { prop: "bug", beat: 24, legs: [[-3, 4], [0, 0], [0, 0], [0, 0]], tilt: 1, look: [-1, 1], mouth: "flat" }),
      f(650, { prop: "bug", beat: 24, legs: [[0, 0], [0, 0], [0, 0], [3, 4]], tilt: -1, look: [1, 1], mouth: "flat" }),
      f(1_100, { prop: "bug", beat: 24, thumb: "up", eyes: "happy", mouth: "grin" }),
      f(120, { prop: "dust", beat: 1, thumb: "out", turn: 1 }), f(120, { prop: "dust", beat: 2, thumb: "down", turn: 1 }), f(300, { eyes: "happy" }),
    ],
  },
  // Takes the wheel, and drives along the ledge and back.
  drive: {
    still: 0,
    free: false,
    then: "idle",
    frames: all({ prop: "wheel", gear: true, thumb: "out" }, [
      f(700, { mouth: "smile" }),
      ...[0, 0, 1, 2, 2, 1, 0, 0, 3, 4, 4, 3].flatMap((beat, index, turns) => (index === turns.length - 1 ? [0, 1] : [0]).map(() => f(150, { beat, tilt: beat === 0 ? 0 : beat < 3 ? -2 : 2, lift: index % 2, mouth: beat % 2 ? "o" : "grin" }))),
      ...[0, 1, 2, 2, 1, 0, 3, 4, 4, 4, 3, 0, 1, 0, 3, 0].map((beat, index) => f(150, { beat, tilt: beat === 0 ? 0 : beat < 3 ? -3 : 3, lift: index % 2, mouth: "grin", eyes: index > 6 && index < 10 ? "wide" : "open" })),
      f(130, { stand: -4, squash: 2, tilt: 3, eyes: "shut", mouth: "flat" }), f(700, { eyes: "happy", mouth: "grin", thumb: "hi" }),
    ]),
  },
  // Sits on the grip of a motorbike and gives it some, three times, each louder.
  rev: {
    still: 9,
    free: false,
    then: "ride",
    frames: all({ prop: "bike", gear: true }, [
      f(500, { mouth: "flat" }), f(300, { mouth: "smile", thumb: "hi" }),
      ...[1, 2, 3].flatMap((round) => [
        f(160, { stand: -2, tilt: -2, mouth: "flat" }),
        ...Array.from({ length: 5 + round * 2 }, (_, index) => f(46, { beat: 4 + (index % 4), lift: index % 2, tilt: 2 + (index % 2), stand: -1, mouth: round > 1 ? ("grin" as const) : ("flat" as const), thumb: "out" })),
        f(300, { beat: 1, mouth: "smile" }), f(140, { beat: 2, mouth: "smile" }),
      ]),
    ]),
  },
  // And it is off, along the ledge.
  ride: { still: 0, free: false, then: "idle", frames: all({ prop: "bike", gear: true, thumb: "out", mouth: "grin" }, [...Array.from({ length: 56 }, (_, index) => f(60, { beat: 4 + (index % 4), lift: index % 2, tilt: index < 8 ? -3 : -1 })), f(160, { stand: -3, squash: 2, tilt: 3 }), f(700, { thumb: "up", eyes: "happy" })]) },
  // Climbing a message: it throws a line, goes up hand over hand, reads, and lets go.
  throw: { still: 1, free: false, then: "climb", frames: all({ look: [0, -1] }, [f(420, { thumb: "out", mouth: "o" }), f(160, { thumb: "down", stand: -4, squash: 1, mouth: "flat" }), f(420, { thumb: "up", stand: 2, mouth: "o" }), f(200, { thumb: "up", stand: -2, mouth: "tongue" })]) },
  climb: {
    still: 0,
    free: false,
    frames: all({ look: [0, -1], splay: 0.3 }, [
      f(130, { thumb: "up", legs: [[2, 4], [0, 0], [0, 2], [-2, 6]], tilt: -1, mouth: "tongue" }), f(130, { thumb: "hi", legs: [[2, 2], [0, 2], [0, 4], [-2, 4]], mouth: "tongue" }),
      f(130, { thumb: "out", legs: [[2, 0], [0, 4], [0, 6], [-2, 2]], tilt: 1, mouth: "tongue" }), f(130, { thumb: "hi", legs: [[2, 2], [0, 2], [0, 4], [-2, 4]], mouth: "tongue" }),
    ]),
  },
  perch: {
    still: 2,
    free: false,
    then: "idle",
    frames: [
      f(200, { stand: -5, squash: 2, eyes: "shut" }), f(500, { eyes: "happy", mouth: "grin", thumb: "up" }),
      ...[0, 1, 2, 3, 0, 1, 2, 3].map((beat, index) => f(400, { thumb: "hold" as const, prop: "lens" as const, beat, mouth: "o" as const, stand: -3, tilt: -2, look: [index % 4 < 2 ? -1 : 1, 1] as const })),
      f(500, { look: [0, 1], mouth: "o" }), f(120, { stand: -2 }), f(120), f(120, { stand: -2 }), f(500, { eyes: "happy", mouth: "smile" }), f(260, { look: [0, 1], eyes: "wide", mouth: "o" }), f(260, { stand: -6, squash: 2, look: [0, 1], mouth: "flat" }),
    ],
  },
  // Up, once round over the message box, and down again.
  flight: {
    still: 0,
    free: false,
    then: "idle",
    frames: all({ prop: "plane", gear: true, thumb: "out", stand: -5, splay: 0.4 }, [
      ...Array.from({ length: 10 }, (_, index) => f(70, { beat: index, lift: index % 2, mouth: "flat" })),
      ...Array.from({ length: 110 }, (_, index) => f(70, { beat: index, lift: 1, mouth: "grin", thumb: index % 50 > 36 ? ("hi" as const) : ("out" as const), eyes: index % 50 > 36 ? ("happy" as const) : ("open" as const) })),
      f(110, { squash: 1, mouth: "o" }), f(110, { lift: 1, mouth: "o" }), f(700, { mouth: "grin", eyes: "happy", thumb: "up" }),
    ]),
  },
  // One small step: it hops, plants a flag, and salutes it.
  flag: {
    still: 14,
    free: false,
    then: "idle",
    frames: [
      f(240, { stand: -5, squash: 2 }), ...[2, 5, 7, 8, 8, 7, 5, 2].map((lift, index) => f(130, { lift, legs: HAND, mouth: "o", eyes: "wide", ...(index > 3 ? { prop: "flag" as const, beat: 0 } : {}) })),
      f(200, { stand: -3, squash: 1, prop: "flag", beat: 1, eyes: "shut" }),
      ...Array.from({ length: 14 }, (_, index) => f(190, { prop: "flag", beat: index + 1, thumb: index > 2 ? ("hi" as const) : ("down" as const), look: [1, -1], mouth: index > 2 ? ("smile" as const) : ("flat" as const), stand: 1 })),
      f(700, { prop: "flag", beat: 2, eyes: "happy", mouth: "grin", thumb: "up" }),
    ],
  },
  // It reads everything at once: the code goes up out of its cuff in the dark.
  rain: {
    still: 8,
    free: false,
    then: "idle",
    frames: all({ prop: "code" }, [
      f(300, { cuff: 3, prop: undefined }), f(500, { cuff: 5, look: [1, 0], prop: undefined }),
      ...Array.from({ length: 44 }, (_, index) => f(95, { beat: index, gear: true, mouth: index > 34 ? ("grin" as const) : ("flat" as const), look: [index % 8 < 4 ? -1 : 1, 0], thumb: index % 12 < 6 ? ("hold" as const) : ("out" as const), legs: raised({ [index % 4]: 2 }) })),
      f(900, { gear: true, mouth: "grin", thumb: "up", prop: "sparkle", beat: 1 }),
    ]),
  },
};

/** How long a reel takes to play through once. */
export function lengthOf(reel: Reel): number {
  return reel.frames.reduce((total, frame) => total + frame.ms, 0);
}

/** Where a reel is after `elapsed` ms: its pose, when that pose ends, and whether a reel that plays once is over. */
export function poseAt(reel: Reel, elapsed: number): { readonly pose: Pose; readonly until: number; readonly over: boolean } {
  const length = lengthOf(reel);
  const over = Boolean(reel.then) && elapsed >= length;
  let rest = over ? length - 1 : elapsed % length;
  for (const frame of reel.frames) {
    if (rest < frame.ms) return { pose: { ...REST, ...frame.pose }, until: elapsed + frame.ms - rest, over };
    rest -= frame.ms;
  }
  return { pose: REST, until: elapsed + 1_000, over };
}

export function stillOf(reel: Reel): Pose {
  return { ...REST, ...reel.frames[reel.still]!.pose };
}
