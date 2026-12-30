import type { Letter } from "../partner";
import { startTimes, type RunMark } from "../placement";
import type { Item } from "../timeline";

// What the daemon knows of calls (mitt/src/voice/), and how one that is over
// stands in the conversation it was begun from.

/** Whether there can be a call, and the one that is on. */
export interface VoiceNow {
  readonly ready: boolean;
  /** Why there can't be one. */
  readonly problem?: string;
  readonly service?: string;
  readonly voice?: { readonly id: string; readonly name: string };
  readonly call?: { readonly id: string; readonly threadId: string };
}

export interface VoiceChoice {
  readonly id: string;
  readonly name: string;
  readonly about?: string;
}

export interface VoiceChoices {
  readonly voices: ReadonlyArray<VoiceChoice>;
  /** There are others, to be found by their name. */
  readonly more?: boolean;
}

export interface StartedCall {
  readonly id: string;
  readonly threadId: string;
  /** Where its line is, after the address of the daemon. */
  readonly path: string;
}

export interface CallLine {
  readonly who: "you" | "it" | "mitt";
  readonly text: string;
  readonly at: string;
}

export interface PastCall {
  readonly id: string;
  readonly startedAt: string;
  readonly endedAt?: string;
  readonly endedBecause?: string;
  readonly lines: ReadonlyArray<CallLine>;
}

/** On the clock: 0:07, 12:30, 1:02:09. */
export function clockOf(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const [hours, minutes] = [Math.floor(seconds / 3_600), Math.floor(seconds / 60) % 60];
  const two = (value: number) => String(value).padStart(2, "0");
  return hours ? `${hours}:${two(minutes)}:${two(seconds % 60)}` : `${minutes}:${two(seconds % 60)}`;
}

/** In passing: "40 s", "4 min", "1 h 5 min". */
export function lengthOf({ startedAt, endedAt }: PastCall): string {
  const seconds = Math.max(1, Math.round((Date.parse(endedAt ?? startedAt) - Date.parse(startedAt)) / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
}

export interface CallLetter {
  readonly kind: "call";
  readonly key: string;
  readonly call: PastCall;
}

/** How the agent is told what was asked for on a call, and how one went (mitt/src/voice/report.ts). */
const FROM_CALL = /<from-call id="([^"]*)"/g;

/** What came first of the agent's hearing of each call, by the key of its letter; undefined where nothing came yet. */
export function firstAfterCalls(items: ReadonlyArray<Item>, letters: ReadonlyArray<Letter>): ReadonlyMap<string, string | undefined> {
  // A letter goes by its item's key, or, where an item makes several, by that and a number.
  const letterOf = new Map([...letters].reverse().flatMap(({ key }) => [[key.replace(/\.\d+$/, ""), key] as const, [key, key] as const]));
  const found = new Map<string, string | undefined>();
  let waiting: string[] = [];
  for (const item of items) {
    const letter = letterOf.get(item.key);
    if (letter !== undefined && waiting.length) {
      for (const id of waiting) found.set(id, letter);
      waiting = [];
    }
    if (item.kind !== "user" || !item.event) continue;
    for (const [, id = ""] of item.text.matchAll(FROM_CALL)) {
      if (found.has(id)) continue;
      found.set(id, undefined);
      waiting.push(id);
    }
  }
  return found;
}

/** The conversation with its calls in it: each before the first thing that came of it, or that the person wrote after they had made it. */
export function withCalls(letters: ReadonlyArray<Letter>, marks: ReadonlyArray<RunMark>, calls: ReadonlyArray<PastCall>, firstAfter: ReadonlyMap<string, string | undefined> = new Map()): ReadonlyArray<Letter | CallLetter> {
  const over = calls.filter(({ endedAt }) => endedAt !== undefined);
  if (!over.length) return letters;
  const starts = startTimes(letters.map((letter) => (letter.kind === "said" ? letter.item.text : undefined)), marks);
  const before = new Map<number, CallLetter[]>();
  // From the last to the first: one made earlier never stands after a later one.
  let latest = letters.length;
  for (const call of [...over].sort((one, other) => Date.parse(other.startedAt) - Date.parse(one.startedAt))) {
    const at = Date.parse(call.startedAt);
    const next = starts.findIndex((start) => start > at);
    const cameOfIt = letters.findIndex(({ key }) => key === firstAfter.get(call.id));
    latest = Math.min(...[next, cameOfIt].filter((index) => index >= 0), latest);
    before.set(latest, [{ kind: "call", key: `call:${call.id}`, call }, ...(before.get(latest) ?? [])]);
  }
  return [...letters, undefined].flatMap((letter, index) => [...(before.get(index) ?? []), ...(letter ? [letter] : [])]);
}
