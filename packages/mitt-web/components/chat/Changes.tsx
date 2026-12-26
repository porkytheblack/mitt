"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { unifiedLines, type DiffLine } from "@/lib/diff";
import type { FileChange, Session, TurnRecord } from "@/lib/types";
import { Ticker, Unfold } from "../motion";
import { Icon, Tile } from "../ui/Icon";
import { Tray, useAsItOpens, useTray, type TrayState } from "../ui/Tray";
import { DiffView } from "./Code";

// What a turn changed, from the checkpoint Mitt's daemon took around it:
// a card at the end of the turn's work with its files, their diffs on
// request, and undo.

/** How a file changed, for its badge: a turn's change, or git's for what isn't committed. */
type Change = FileChange["change"] | "untracked";

const BADGE: Record<Change, string> = { added: "A", modified: "M", deleted: "D", untracked: "U" };
/** Files listed before "Show N more". */
const LISTED = 4;
/** Files whose diffs open together with "View changes"; the rest open one by one. */
const OPEN_AT_ONCE = 3;
/** Blocks in a change bar. */
const BLOCKS = 5;

export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function ChangeBadge({ change }: { change: Change }) {
  return (
    <span className="badge" data-change={change} title={change} aria-label={change}>
      {BADGE[change]}
    </span>
  );
}

/** Lines added and removed, and five blocks sharing them out, as a code host shows a file's size of change. */
export function ChangeCount({ added, removed }: { added: number; removed: number }) {
  const total = added + removed;
  if (total === 0) {
    return (
      <span className="count" title="No lines of text changed: a binary or empty file, or only its mode">
        no lines
      </span>
    );
  }
  const green = Math.round((added / total) * BLOCKS);
  return (
    <span className="count">
      {added ? <span className="count-added">+{added}</span> : null}
      {removed ? <span className="count-removed">−{removed}</span> : null}
      <span className="count-bar" aria-hidden>
        {Array.from({ length: BLOCKS }, (_, index) => (
          <span key={index} data-kind={index < green ? "added" : "removed"} />
        ))}
      </span>
    </span>
  );
}

type Diff = { readonly lines: ReadonlyArray<DiffLine>; readonly truncated: boolean } | { readonly error: string };

/** One file's diff in one turn: asked for by path, it is never cut short with other files'. */
function useFileDiff(session: Session, runId: string, path: string): Diff | undefined {
  // Kept with what it is the diff of, so another file's never shows while this one's is read.
  const key = `${session.id}\n${runId}\n${path}`;
  const [read, setRead] = useState<{ readonly key: string; readonly diff: Diff }>();
  const diff = read?.key === key ? read.diff : undefined;
  useEffect(() => {
    if (diff) return;
    let live = true;
    api.diff(session, runId, path).then(
      (answer) => live && setRead({ key, diff: { lines: unifiedLines(answer.diff), truncated: answer.truncated } }),
      (error: unknown) => live && setRead({ key, diff: { error: message(error) } }),
    );
    return () => {
      live = false;
    };
  }, [diff, key, session, runId, path]);
  return diff;
}

/** A file's diff in a turn: the lines, or why there are none. */
export function TurnFileDiff({ session, runId, path }: { session: Session; runId: string; path: string }) {
  const diff = useFileDiff(session, runId, path);
  return !diff ? (
    <p className="quiet">Reading the diff…</p>
  ) : "error" in diff ? (
    <p className="tool-error">Couldn&apos;t read the diff: {diff.error}</p>
  ) : diff.lines.length === 0 ? (
    <p className="quiet">No lines to show: a binary file, or only its mode changed.</p>
  ) : (
    <>
      <DiffView lines={diff.lines} />
      {diff.truncated ? <p className="quiet">The diff is cut short at about 1 MB.</p> : null}
    </>
  );
}

/** A file in the card: its change, and its diff when opened. */
function FileRow({ session, runId, file, open, onToggle }: { session: Session; runId: string; file: FileChange; open: boolean; onToggle: () => void }) {
  return (
    <li>
      <button type="button" className="file-line" aria-expanded={open} onClick={onToggle}>
        <ChangeBadge change={file.change} />
        <span className="file-path">{file.path}</span>
        <ChangeCount added={file.added} removed={file.removed} />
        <span className="chevron" aria-hidden />
      </button>
      <Unfold open={open}>
        <div className="file-diff">
          <TurnFileDiff session={session} runId={runId} path={file.path} />
        </div>
      </Unfold>
    </li>
  );
}

type Undo =
  | { readonly step: "confirm" | "busy" }
  /** Files changed after the turn: nothing was written yet. */
  | { readonly step: "conflicts"; readonly conflicts: ReadonlyArray<string> }
  | { readonly step: "done"; readonly files: ReadonlyArray<string> }
  | { readonly step: "failed"; readonly reason: string };

const UNDO_TITLE: Record<Undo["step"], string> = {
  confirm: "Put back what this turn changed?",
  busy: "Put back what this turn changed?",
  conflicts: "These files changed after that turn",
  done: "Put back",
  failed: "Not undone",
};

/** Asks before putting a turn's files back, and again, more plainly, when that would lose later changes. */
export function UndoTray({ tray, session, record, onChanged }: { tray: TrayState; session: Session; record: TurnRecord; onChanged: () => void }) {
  const [undo, setUndo] = useState<Undo>({ step: "confirm" });
  useAsItOpens(tray, () => setUndo({ step: "confirm" }));
  const putBack = async (force: boolean) => {
    setUndo({ step: "busy" });
    try {
      const result = await api.undo(session, record.runId, force);
      if (result.undone) setUndo({ step: "done", files: result.files });
      else if ("conflicts" in result) setUndo({ step: "conflicts", conflicts: result.conflicts });
      else setUndo({ step: "failed", reason: result.reason });
    } catch (error) {
      setUndo({ step: "failed", reason: message(error) });
    }
    onChanged();
  };
  const conflicts = undo.step === "conflicts" ? undo.conflicts : undefined;
  const busy = undo.step === "busy";
  return (
    <Tray tray={tray} title={UNDO_TITLE[undo.step]} step={busy ? "confirm" : undo.step} direction="right" width={420}>
      {undo.step === "done" ? (
        <p className="tray-text">
          {plural(undo.files.length, "file")} back to how {undo.files.length === 1 ? "it was" : "they were"}. Tell Mitt, so it doesn&apos;t build on the old version.
        </p>
      ) : undo.step === "failed" ? (
        <p className="tray-text">{undo.reason}</p>
      ) : (
        <>
          <p className="tray-text">{conflicts ? "Putting them back anyway loses those later changes." : "Each file goes back to how it was before the turn."}</p>
          <ul className="undo-files">
            {(conflicts ? conflicts.map((path) => ({ path, change: undefined })) : record.files).map((file) => (
              <li key={file.path}>
                {file.change ? <ChangeBadge change={file.change} /> : null}
                <span className="file-path">{file.path}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="tray-actions">
        {undo.step === "done" || undo.step === "failed" ? (
          <button type="button" className="button primary" onClick={tray.close}>
            Done
          </button>
        ) : (
          <>
            <button type="button" className="button" disabled={busy} onClick={tray.close}>
              {conflicts ? "Leave them" : "Cancel"}
            </button>
            <button type="button" className="button primary" data-autofocus disabled={busy} onClick={() => void putBack(Boolean(conflicts))}>
              {busy ? "Putting back…" : conflicts ? "Put them back anyway" : "Undo"}
            </button>
          </>
        )}
      </div>
    </Tray>
  );
}

/** A turn's changes as a card: how many files and lines, its files, then their diffs and undo on request. */
export function TurnChanges({ session, record, onChanged }: { session: Session; record: TurnRecord; onChanged: () => void }) {
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [all, setAll] = useState(false);
  const undo = useTray("undo-turn");
  const added = record.files.reduce((sum, file) => sum + file.added, 0);
  const removed = record.files.reduce((sum, file) => sum + file.removed, 0);
  const undone = Boolean(record.undoneAt);
  const viewing = opened.size > 0;
  const shown = all ? record.files : record.files.slice(0, LISTED);
  const toggle = (path: string) =>
    setOpened((current) => {
      const next = new Set(current);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  const view = () => setOpened(viewing ? new Set() : new Set(record.files.slice(0, OPEN_AT_ONCE).map((file) => file.path)));

  return (
    <div className="changes" data-undone={undone ? "" : undefined}>
      <div className="changes-head">
        <Tile kind="edit" icon="box" />
        <span className="changes-summary">
          {undone ? "Undone: " : "Changed "}
          {plural(record.files.length, "file")}
          <span className="changes-counts">
            {added ? (
              <span className="count-added">
                <Ticker>{`+${added}`}</Ticker>
              </span>
            ) : null}
            {removed ? (
              <span className="count-removed">
                <Ticker>{`−${removed}`}</Ticker>
              </span>
            ) : null}
          </span>
        </span>
        <button type="button" className="button small quiet" aria-expanded={viewing} onClick={view}>
          {viewing ? "Hide" : "View changes"}
        </button>
        {undone ? null : (
          <button type="button" className="button small quiet" onClick={(event) => undo.show(event.currentTarget)}>
            <Icon name="undo" />
            Undo
          </button>
        )}
      </div>
      <ul className="changes-files">
        {shown.map((file) => (
          <FileRow key={file.path} session={session} runId={record.runId} file={file} open={opened.has(file.path)} onToggle={() => toggle(file.path)} />
        ))}
      </ul>
      {record.files.length > shown.length ? (
        <button type="button" className="changes-more" onClick={() => setAll(true)}>
          Show {record.files.length - shown.length} more
        </button>
      ) : null}
      <UndoTray tray={undo} session={session} record={record} onChanged={onChanged} />
    </div>
  );
}
