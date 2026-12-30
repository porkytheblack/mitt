import type { Turn } from "./timeline";
import type { Run } from "./types";

// What a turn changed, and what Mitt reported during it, are kept by run.
// A transcript knows nothing of runs and keeps no times, so the page finds a
// run's place in the thread itself: each run a person's message started is
// matched to that message by its words, in order, which gives those turns a
// start time. Anything that happened at a time then belongs to the last run
// that had started by then, and is shown at the end of that run's work:
// after any later turns that were part of it (a message sent into the work,
// an approval answered late) and before the next run's message.

/** A run a person's message started: its words, and when it started (Infinity while it waits its turn). */
export interface RunMark {
  readonly id: string;
  readonly said: string;
  /** `said` is how a longer message began: a turn whose words start with it matches. */
  readonly cut?: true;
  readonly startedAt: number;
}

const normalized = (text: string) => text.replace(/\s+/g, " ").trim();

/** Undefined for a run no message of the person's started (Foundry's, for events), or one that never ran. */
export function runMark(run: Run): RunMark | undefined {
  const message = run.message ?? run.input?.message;
  const said = typeof message === "string" ? message : Array.isArray(message) ? firstText(message) : undefined;
  if (said === undefined || said.startsWith("<events ")) return undefined;
  if (!run.startedAt && run.status !== "pending") return undefined;
  return { id: run.id, said: normalized(said), ...(run.messageCut ? { cut: true as const } : {}), startedAt: run.startedAt ? Date.parse(run.startedAt) : Infinity };
}

/** The typed words of a message with attachments: its first text part (the rest are the files). */
function firstText(parts: ReadonlyArray<unknown>): string {
  const part = parts.find((candidate): candidate is { type: "text"; text: string } =>
    Boolean(candidate && typeof candidate === "object" && (candidate as { type?: unknown }).type === "text"));
  return part?.text ?? "";
}

/** When the run of each of these messages started, where one matches it; NaN for the others, and for what isn't a message. */
export function startTimes(messages: ReadonlyArray<string | undefined>, marks: ReadonlyArray<RunMark>): number[] {
  const ordered = [...marks].sort((a, b) => a.startedAt - b.startedAt);
  let next = 0;
  return messages.map((message) => {
    if (message === undefined) return Number.NaN;
    const said = normalized(message);
    for (let index = next; index < ordered.length; index++) {
      const mark = ordered[index]!;
      if (mark.cut ? !said.startsWith(mark.said) : mark.said !== said) continue;
      next = index + 1;
      return ordered[index]!.startedAt;
    }
    return Number.NaN;
  });
}

/** Groups entries by the key of the turn whose run they belong to, by the time each happened. */
export function placeByTime<T>(turns: ReadonlyArray<Turn>, marks: ReadonlyArray<RunMark>, entries: ReadonlyArray<T>, timeOf: (entry: T) => number): Map<string, T[]> {
  const placed = new Map<string, T[]>();
  if (turns.length === 0) return placed;
  const starts = startTimes(turns.map(({ user }) => (user && !user.event ? user.text : undefined)), marks);
  const stamped = (index: number) => !Number.isNaN(starts[index]!);
  for (const entry of entries) {
    const at = timeOf(entry);
    let run = -1;
    starts.forEach((start, index) => {
      if (start <= at) run = index;
    });
    let end = run + 1;
    while (end < turns.length && !stamped(end)) end++;
    const turn = turns[Math.max(0, end - 1)]!;
    placed.set(turn.key, [...(placed.get(turn.key) ?? []), entry]);
  }
  return placed;
}
