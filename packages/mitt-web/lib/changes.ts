import { useCallback, useEffect, useRef, useState } from "react";
import { api, type DiffText } from "./api";
import type { EventHub } from "./hub";
import type { FileChange, Session, TurnRecord } from "./types";

/** A file that changed, and where to read how. */
export interface ChangedFile {
  readonly file: FileChange;
  /** Names its diff, which is the same one for as long as this is. */
  readonly key: string;
  readonly read: () => Promise<DiffText>;
}

/** The files a turn changed. Asked for one at a time, no file's diff is cut short with the others'. */
export const changedIn = (session: Session, { runId, files }: TurnRecord): ChangedFile[] =>
  files.map((file) => ({ file, key: `${session.id}\n${runId}\n${file.path}`, read: () => api.diff(session, runId, file.path) }));

/** Every file the session's turns changed and didn't undo, each once, with the diff of the latest turn that touched it. Records come newest first. */
export function changedBy(session: Session, records: ReadonlyArray<TurnRecord>): ChangedFile[] {
  const latest = new Map<string, ChangedFile>();
  for (const record of records) {
    if (record.undoneAt) continue;
    for (const changed of changedIn(session, record)) if (!latest.has(changed.file.path)) latest.set(changed.file.path, changed);
  }
  return [...latest.values()].sort((a, b) => a.file.path.localeCompare(b.file.path));
}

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
