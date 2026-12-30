import type { Letter } from "../partner";
import { startTimes, type RunMark } from "../placement";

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

/** The conversation with its calls in it: each before the first thing the person wrote after they had made it. */
export function withCalls(letters: ReadonlyArray<Letter>, marks: ReadonlyArray<RunMark>, calls: ReadonlyArray<PastCall>): ReadonlyArray<Letter | CallLetter> {
  const over = calls.filter(({ endedAt }) => endedAt !== undefined);
  if (!over.length) return letters;
  const starts = startTimes(letters.map((letter) => (letter.kind === "said" ? letter.item.text : undefined)), marks);
  const before = new Map<number, CallLetter[]>();
  for (const call of over) {
    const at = Date.parse(call.startedAt);
    const next = starts.findIndex((start) => start > at);
    const place = next < 0 ? letters.length : next;
    before.set(place, [...(before.get(place) ?? []), { kind: "call", key: `call:${call.id}`, call }]);
  }
  return [...letters, undefined].flatMap((letter, index) => [...(before.get(index) ?? []), ...(letter ? [letter] : [])]);
}
