import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { MittHandle } from "@/components/mitt/MittStage";
import type { Mood } from "./mitt/moods";
import type { ConversationState } from "./conversation";
import { outputOf } from "./results";
import type { Item } from "./timeline";
import { moodOf } from "./work";

// What the glove makes of a session: the mood it works in, and the moments
// it marks. The small ones are quiet; only longer work ends in confetti.

/** A mood stays this long, so quick calls one after another don't make it flicker. */
const HOLD_MS = 600;
/** Work this long ends in confetti. */
const LONG_WORK_MS = 90_000;

const THANKS = /\b(thanks|thank you|thx|ty|good job|nice one|well done|love it)\b/i;
const FIVE = /\bhigh[- ]?five\b|✋|🙌|🧤/i;

/** The mood, held for a moment before it changes to another working one. */
export function useMood(state: ConversationState, writing: boolean): Mood {
  const wanted = moodOf({ running: state.running, waiting: state.waiting, items: state.items, writing });
  const [mood, setMood] = useState<Mood>(wanted);
  const since = useRef(0);
  useEffect(() => {
    if (wanted === mood) return;
    // Someone it waits for, or the end of the work, doesn't wait.
    const left = state.running && !state.waiting ? HOLD_MS - (performance.now() - since.current) : 0;
    const timer = setTimeout(
      () => {
        since.current = performance.now();
        setMood(wanted);
      },
      Math.max(0, left),
    );
    return () => clearTimeout(timer);
  }, [wanted, mood, state.running, state.waiting]);
  return mood;
}

const lastSaid = (items: ReadonlyArray<Item>): string | undefined => {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]!;
    if (item.kind === "user" && !item.event) return item.text;
  }
  return undefined;
};

/** Whether the work that just ended went wrong. */
const endedBadly = (items: ReadonlyArray<Item>): boolean => {
  const last = items[items.length - 1];
  return last?.kind === "note" && last.tone === "error";
};

/** How many times something was handed over. */
const handedOver = (items: ReadonlyArray<Item>): number => items.reduce((count, item) => (item.kind === "tool" && outputOf(item) ? count + 1 : count), 0);

/** Marks what is handed over as it comes, a run's end, and being thanked. */
export function useMoments(state: ConversationState, mitt: RefObject<MittHandle | null>): void {
  const began = useRef<{ readonly id: string | null; readonly at: number }>(undefined);
  const { running, id, items, error, loading } = state;
  const latest = useRef(items);
  latest.current = items;
  useEffect(() => {
    if (running) {
      began.current ??= { id, at: performance.now() };
      const said = lastSaid(latest.current) ?? "";
      if (FIVE.test(said)) mitt.current?.play("five");
      else if (THANKS.test(said)) mitt.current?.play("giggle");
      return;
    }
    const run = began.current;
    began.current = undefined;
    // A session created by its first message gets its id while it runs.
    if (!run || (run.id !== null && run.id !== id)) return;
    if (error || endedBadly(latest.current)) return mitt.current?.play("fail");
    mitt.current?.play("done");
    if (performance.now() - run.at > LONG_WORK_MS) mitt.current?.cheer();
  }, [running, id, error, mitt]);

  // What a session handed over before it was opened isn't news.
  const count = useMemo(() => handedOver(items), [items]);
  const seen = useRef({ id, loading, count });
  useEffect(() => {
    const was = seen.current;
    seen.current = { id, loading, count };
    if (count > was.count && !was.loading && (was.id === id || was.id === null)) mitt.current?.play("give");
  }, [id, loading, count, mitt]);
}
