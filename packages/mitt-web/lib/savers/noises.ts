import type { Pose } from "../mitt/draw";
import type { Mood } from "../mitt/moods";

// What is heard of a scene. The scenes only say what happened; how it sounds,
// and on which note, is the music's to say (../sound).

export type Noise =
  // The glove's own.
  | "step" | "hammer" | "tap" | "buzz" | "squash" | "yoyo" | "spin" | "motor" | "rev" | "ride" | "plane" | "throw" | "climb" | "land"
  | "hello" | "glad" | "giggle" | "key" | "page" | "snore" | "flag" | "code" | "leap"
  // The worlds'.
  | "whistle" | "joint" | "bubble" | "whale" | "chime" | "marble" | "bell" | "clank" | "drop" | "thunder" | "neon" | "bird" | "gull" | "owl" | "sprout" | "crane" | "set" | "comet" | "cat" | "horn" | "splash" | "steam"
  // And of what one is at the wheel of.
  | "whoosh" | "pass" | "lamp" | "wiper" | "tick"
  | Handiwork;

/** What is heard where somebody works with their hands. No music goes with it, so it sounds as it does, on no note. */
export type Handiwork =
  | "door" | "order" | "thanks" | "laugh" | "grind" | "tamp" | "lock" | "pump" | "pour" | "froth" | "knock" | "cup" | "clink" | "ice" | "coin"
  | "whisk" | "cream" | "shake" | "wipe" | "chair" | "tram" | "sip" | "switch" | "purr"
  // Somebody speaks to one by radio, and what is heard where there is no air: oneself.
  | "radio" | "breath" | "quindar" | "drill" | "latch" | "tape" | "crunch" | "thud"
  // On the bridge of a ship.
  | "blip" | "swoosh" | "alarm" | "warp" | "engine"
  // Over a board, with a knife.
  | "slice" | "chop" | "pat" | "torch" | "bowl"
  // With ink and paper, and with keys.
  | "type" | "ding" | "zip" | "crumple" | "scratch" | "feed" | "fire" | "tock"
  | "keys" | "click" | "ping" | "squeak" | "plug"
  // These two go on, as "engine" and "fire" do: `loud` is how much of it there is from now on. The voices of those who are there, and the rain on the windows.
  | "murmur" | "shower";

export interface Heard {
  /** 0 to 1; 1 unless said. */
  readonly loud?: number;
  /** -1 is all the way left, 1 all the way right. */
  readonly side?: number;
  /** Which step of the chord, for what has a note: 0 is its root. */
  readonly step?: number;
  /** For how many seconds, where it can go on. */
  readonly long?: number;
  /** How high a voice is: 1 is in the middle. */
  readonly high?: number;
  /** Which of its kinds, where that matters. */
  readonly kind?: number;
}
export type Say = (noise: Noise, how?: Heard) => void;

/** What it sounds like to go from one pose to the next. */
export function noiseOf(mood: Mood, pose: Pose, was: Pose | undefined): [Noise, Heard?] | undefined {
  const beat = pose.beat;
  const fresh = was?.beat !== beat || was?.prop !== pose.prop;
  switch (mood) {
    case "walk":
      return pose.legs !== was?.legs && !pose.stand ? ["step", { loud: 0.4 }] : undefined;
    case "hammer":
      return pose.prop === "hammer" && beat % 10 === 2 && fresh ? ["hammer", { loud: beat === 22 ? 0.5 : 0.8 + beat / 60 }] : pose.prop === "sparkle" && fresh ? ["glad", { loud: 0.5 }] : undefined;
    case "swat":
      return pose.prop !== "bug" || !fresh ? undefined : beat === 0 ? ["buzz"] : beat === 20 ? ["squash"] : undefined;
    case "yoyo":
      return pose.prop !== "yoyo" || !fresh ? (pose.prop === "sparkle" && fresh ? ["glad", { loud: 0.6 }] : undefined) : beat === 1 ? ["yoyo", { loud: 0.7 }] : beat === 8 && was?.beat === 3 ? ["spin"] : undefined;
    case "drive":
      return pose.prop === "wheel" && was?.prop !== "wheel" ? ["motor"] : undefined;
    case "rev":
      return beat === 4 && was !== undefined && was.beat < 4 ? ["rev"] : undefined;
    case "ride":
      return was?.prop !== "bike" ? ["ride"] : undefined;
    case "flight":
      return was?.prop !== "plane" ? ["plane"] : undefined;
    case "throw":
      return pose.thumb === "up" && was?.thumb !== "up" ? ["throw"] : undefined;
    case "climb":
      return pose.thumb !== was?.thumb && pose.thumb !== "hi" ? ["climb", { loud: 0.6 }] : undefined;
    case "land":
      return was === undefined ? ["land"] : undefined;
    case "hello":
      return was === undefined ? ["hello"] : undefined;
    case "done":
    case "habit":
      return was === undefined ? ["glad", { loud: mood === "done" ? 1 : 0.4 }] : undefined;
    case "giggle":
    case "five":
      return was === undefined ? [mood === "five" ? "hello" : "giggle"] : undefined;
    case "edit":
      return fresh || pose.legs !== was?.legs ? ["key", { loud: 0.5 }] : undefined;
    case "wiggle":
      return pose.legs !== was?.legs && pose.legs.some(([, up]) => up) ? ["tap", { loud: 0.5 }] : undefined;
    case "read":
    case "perch":
      return pose.prop === "lens" && beat === 0 && fresh ? ["page", { loud: 0.5 }] : undefined;
    case "sleep":
      return fresh && beat === 0 ? ["snore", { loud: 0.4 }] : undefined;
    case "flag":
      return pose.prop === "flag" && beat === 1 && was?.beat === 0 ? ["flag"] : undefined;
    case "rain":
      return pose.prop === "code" && beat % 4 === 0 && fresh ? ["code", { loud: 0.5, step: (beat / 4) % 8 }] : undefined;
    default:
      return undefined;
  }
}

/**
 * What it does over and over in time with the music: how far its blows are
 * apart in the reel, and when the first falls, in milliseconds. Its reel is
 * played a little faster or slower, so that they fall on the beat.
 */
export const RHYTHM: Readonly<Partial<Record<Mood, { readonly every: number; readonly first: number }>>> = {
  walk: { every: 220, first: 0 },
  climb: { every: 260, first: 0 },
  hammer: { every: 620, first: 1_060 },
  wiggle: { every: 104, first: 0 },
  yoyo: { every: 792, first: 322 },
  read: { every: 760, first: 0 },
};
