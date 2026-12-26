import { useEffect, useState } from "react";
import { api } from "./api";
import type { EventHub } from "./hub";

export interface RunCounts {
  readonly finished: number;
  readonly failed: number;
  readonly stopped: number;
}

/**
 * How the session's runs ended, read again after each of its turns, from
 * the daemon's record of them, which outlasts the daemon.
 */
export function useRunCounts(sessionId: string | null, hub: EventHub): RunCounts | undefined {
  const [counts, setCounts] = useState<RunCounts>();

  useEffect(() => {
    setCounts(undefined);
    if (!sessionId) return;
    let live = true;
    const read = () => {
      api.sessionRuns(sessionId).then(
        (mine) => {
          if (!live) return;
          setCounts({
            finished: mine.filter((run) => run.status === "completed").length,
            failed: mine.filter((run) => run.status === "failed").length,
            stopped: mine.filter((run) => run.status === "cancelled").length,
          });
        },
        () => undefined,
      );
    };
    read();
    const offEvents = hub.subscribe((event) => {
      if (event.type === "daemon.turn.ended" && event.data.conversationId === sessionId) read();
    });
    const offReset = hub.onReset(read);
    return () => {
      live = false;
      offEvents();
      offReset();
    };
  }, [sessionId, hub]);

  return counts;
}
