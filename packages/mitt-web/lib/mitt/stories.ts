import type { GloveId } from "./gloves";

// The stories: the rare, longer things the glove does while somebody waits.
// Each has one reason, something true of the work at that moment, so that
// whoever wonders why gets an answer. And each is seldom: a surprise that
// comes every time is a loading animation.

export type Story = "yoyo" | "climb" | "drive" | "rev" | "hammer" | "swat" | "flight" | "flag" | "rain";

/** What in the work gives rise to a story. */
export type Cue =
  /** It thinks, and nothing moves on the page. */
  | "quiet"
  /** One call takes its time. */
  | "slow"
  /** The work has gone on for a while. */
  | "long"
  /** File after file is changed. */
  | "building"
  /** File after file is read. */
  | "digging"
  /** What failed passes now. */
  | "fixed"
  /** Long work ended well. */
  | "landed";

export interface Telling {
  readonly cue: Cue;
  /** Why it does this now, for whoever asks by pointing at it. */
  readonly why: string;
  /** Only this glove has it. */
  readonly of?: GloveId;
  /** The glove that likes it best, and does it more often than the others. */
  readonly best?: GloveId;
}

export const STORIES: Readonly<Record<Story, Telling>> = {
  yoyo: { cue: "quiet", why: "Mitt is thinking it over. No use standing about." },
  climb: { cue: "long", why: "This is taking a while, so up it went to read things over." },
  drive: { cue: "long", why: "A long road, this one. It took the wheel.", best: "leather" },
  rev: { cue: "slow", why: "That command is taking its time. It's giving it some gas.", best: "biker" },
  hammer: { cue: "building", why: "File after file: something is being built here.", best: "mitt" },
  swat: { cue: "fixed", why: "That failed before and passes now. One bug less." },
  flight: { cue: "long", why: "A long haul. It went up to see how far there is to go.", of: "pilot" },
  flag: { cue: "landed", why: "A long way, and it landed.", of: "astronaut" },
  rain: { cue: "digging", why: "So many files. It's reading them all at once.", of: "hacker" },
};

const MINUTE = 60_000;
/** At least this long between two stories, whichever they are. */
export const BETWEEN = 25 * MINUTE;
/** And this long before the same one again. */
export const AGAIN = 20 * 60 * MINUTE;
/** How often a cue comes to a story at all, even when one is due. */
const CHANCE: Readonly<Record<Cue, number>> = { quiet: 0.2, slow: 0.35, long: 0.4, building: 0.35, digging: 0.35, fixed: 0.6, landed: 0.6 };

/** When each was last told, in milliseconds since 1970. */
export type Told = Readonly<Partial<Record<Story, number>>>;

/** Which story this cue comes to, if any. Mostly none. */
export function storyFor(cue: Cue, { glove, told, now, random = Math.random, can = () => true }: { glove: GloveId; told: Told; now: number; random?: () => number; can?: (story: Story) => boolean }): Story | undefined {
  // A clock that was set back doesn't keep it waiting.
  const within = (at: number | undefined, span: number) => at !== undefined && at <= now && now - at < span;
  if (Object.values(told).some((at) => within(at, BETWEEN)) || random() >= CHANCE[cue]) return undefined;
  const open = (Object.keys(STORIES) as Story[]).filter((story) => {
    const { of } = STORIES[story];
    return STORIES[story].cue === cue && (!of || of === glove) && !within(told[story], AGAIN) && can(story);
  });
  const weights = open.map((story) => (STORIES[story].of === glove || STORIES[story].best === glove ? 3 : 1));
  let draw = random() * weights.reduce((sum, weight) => sum + weight, 0);
  return open.find((_, index) => (draw -= weights[index]!) < 0);
}

const KEY = "mitt:stories";

/** Kept in this browser, so a second session or a reload doesn't start over. */
export function readTold(): Told {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return kept && typeof kept === "object" ? (Object.fromEntries(Object.entries(kept).filter(([story, at]) => story in STORIES && typeof at === "number")) as Told) : {};
  } catch {
    return {};
  }
}

export function keepTold(story: Story, now: number): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...readTold(), [story]: now }));
  } catch {
    // Without a place to keep it, it only forgets.
  }
}
