import type { MittEvent, Run } from "./types";

// A run that can't reach its model waits and tries again, longer each time
// (mitt/src/models/patience.ts). It says what is in the way and when it tries
// next, and once more, with nothing in it, when it has its model back.

const WAITS = "agent.mitt.model.wait";

const IN_THE_WAY = {
  offline: "This computer is offline.",
  unreachable: "The model's provider can't be reached.",
  busy: "The model's provider is busy.",
  failing: "The model's provider isn't answering.",
};

export interface ModelWait {
  readonly runId: string | undefined;
  readonly trouble: keyof typeof IN_THE_WAY;
  /** When it tries next. */
  readonly until: number;
}

/** What is waited for after this event. */
export function waitAfter(wait: ModelWait | undefined, { type, runId, timestamp, data }: MittEvent): ModelWait | undefined {
  if (type !== WAITS) return wait;
  if (typeof data.trouble !== "string") return undefined;
  const trouble = data.trouble in IN_THE_WAY ? (data.trouble as ModelWait["trouble"]) : "failing";
  return { runId, trouble, until: Date.parse(timestamp) + (Number(data.delayMs) || 0) };
}

export const inTheWay = ({ trouble }: ModelWait): string => IN_THE_WAY[trouble];

/** When it goes on, as far as anyone knows. */
export function goesOn({ trouble, until }: ModelWait, now: number): string {
  const seconds = Math.ceil((until - now) / 1_000);
  if (seconds <= 0) return "Trying again…";
  // It looks for a network all the time, whenever the next try is.
  if (trouble === "offline") return "Goes on as soon as it's back";
  return `Trying again in ${seconds < 90 ? `${seconds} s` : `${Math.round(seconds / 60)} min`}`;
}

/** The run that a session's work ended with, if that didn't get to its end and nothing came after it. */
export function cutOff(runs: ReadonlyArray<Run>): Run | undefined {
  const last = runs.reduce<Run | undefined>((latest, run) => (latest && (latest.createdAt ?? "") > (run.createdAt ?? "") ? latest : run), undefined);
  return last?.status === "failed" ? last : undefined;
}
