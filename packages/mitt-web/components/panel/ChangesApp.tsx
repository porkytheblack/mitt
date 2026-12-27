import { useState } from "react";
import type { ChangedFile } from "@/lib/changes";
import type { GitStatus } from "@/lib/types";
import { ChangeBadge, ChangeCount } from "../chat/Changes";
import { Segmented } from "../motion";
import { PanelEmpty } from "./parts";

const VIEWS = [
  { value: "session", label: "This session" },
  { value: "git", label: "Uncommitted" },
] as const;

interface BySession {
  readonly changed: ReadonlyArray<ChangedFile>;
  readonly onOpen: (item: ChangedFile) => void;
}

/** The files a session changed, each opening to how. */
export function ChangedFiles({ changed, onOpen }: BySession) {
  if (changed.length === 0) return <PanelEmpty>Files this session changes show up here.</PanelEmpty>;
  return (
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
  );
}

/** The files this session changed, or all git sees uncommitted there. */
export function ChangesApp({ status, ...session }: BySession & { readonly status: GitStatus | null | undefined }) {
  const [view, setView] = useState<"session" | "git">("session");
  const files = status?.files ?? [];
  return (
    <>
      <Segmented tabs segments={VIEWS} value={view} onChange={setView} label="Which changes" className="panel-views" />
      {view === "session" ? (
        <ChangedFiles {...session} />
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
