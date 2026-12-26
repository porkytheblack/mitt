import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import type { EventHub } from "./hub";
import type { Session, TurnRecord } from "./types";

/** The daemon's events that change a session's records: a turn ended, or a client undid one. */
const CHANGED: ReadonlySet<string> = new Set(["daemon.turn.ended", "checkpoints.undone"]);

/**
 * The session's turns that changed files, as the checkpoints plugin keeps
 * them, read again whenever one of its turns ends or is undone, here or by
 * another client (the terminal's /undo).
 */
export function useTurnChanges(session: Session | undefined, hub: EventHub): { records: ReadonlyArray<TurnRecord>; reload: () => void } {
  const [records, setRecords] = useState<ReadonlyArray<TurnRecord>>([]);
  const current = useRef(session);
  current.current = session;

  const reload = useCallback(() => {
    const asked = current.current;
    if (!asked) return;
    api.turns(asked).then(
      (found) => {
        if (current.current?.id === asked.id) setRecords(found);
      },
      // Kept as they were; a daemon without the plugin just shows none.
      () => undefined,
    );
  }, []);

  const id = session?.id;
  useEffect(() => {
    setRecords([]);
    if (!id) return;
    reload();
    const offEvents = hub.subscribe((event) => {
      if (CHANGED.has(event.type) && event.data.threadId === id) reload();
    });
    const offReset = hub.onReset(reload);
    return () => {
      offEvents();
      offReset();
    };
  }, [id, hub, reload]);

  return { records, reload };
}
