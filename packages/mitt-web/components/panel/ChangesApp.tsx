import { useState } from "react";
import type { FileChange, GitStatus, TurnRecord } from "@/lib/types";
import { ChangeBadge, ChangeCount } from "../chat/Changes";
import { Segmented } from "../motion";
import { PanelEmpty } from "./parts";

/** A file the session changed, with the latest turn that touched it: the one its diff is shown for. */
export interface ChangedFile {
  readonly file: FileChange;
  readonly runId: string;
}

/** Every file the session's turns changed and didn't undo, each once, with its latest turn. Records come newest first. */
export function changedBy(records: ReadonlyArray<TurnRecord>): ChangedFile[] {
  const seen = new Map<string, ChangedFile>();
  for (const record of records) {
    if (record.undoneAt) continue;
    for (const file of record.files) if (!seen.has(file.path)) seen.set(file.path, { file, runId: record.runId });
  }
  return [...seen.values()].sort((a, b) => a.file.path.localeCompare(b.file.path));
}

const VIEWS = [
  { value: "session", label: "This session" },
  { value: "git", label: "Uncommitted" },
] as const;

/** The files this session changed, or all git sees uncommitted there. */
export function ChangesApp({ changed, status, onOpen }: { changed: ReadonlyArray<ChangedFile>; status: GitStatus | null | undefined; onOpen: (item: ChangedFile) => void }) {
  const [view, setView] = useState<"session" | "git">("session");
  const files = status?.files ?? [];
  return (
    <>
      <Segmented tabs segments={VIEWS} value={view} onChange={setView} label="Which changes" className="panel-views" />
      {view === "session" ? (
        changed.length ? (
          <ul>
            {changed.map((item) => (
              <li key={item.file.path}>
                <button type="button" className="file-line" onClick={() => onOpen(item)} title={`See what changed in ${item.file.path}`}>
                  <ChangeBadge change={item.file.change} />
                  <span className="file-path">{item.file.path}</span>
                  <ChangeCount added={item.file.added} removed={item.file.removed} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <PanelEmpty>Files this session changes show up here.</PanelEmpty>
        )
      ) : status === undefined ? (
        <PanelEmpty>Reading git…</PanelEmpty>
      ) : status === null ? (
        <PanelEmpty>Git couldn&apos;t be asked about this folder.</PanelEmpty>
      ) : !status.repository ? (
        <PanelEmpty>This folder isn&apos;t a git repository.</PanelEmpty>
      ) : files.length ? (
        <ul>
          {files.map((file) => (
            <li key={file.path} className="file-line">
              <ChangeBadge change={file.change} />
              <span className="file-path">{file.path}</span>
              <ChangeCount added={file.added} removed={file.removed} />
            </li>
          ))}
        </ul>
      ) : (
        <PanelEmpty>Everything is committed.</PanelEmpty>
      )}
    </>
  );
}
