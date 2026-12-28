"use client";

import { api } from "@/lib/api";
import { homePath } from "@/lib/describe";
import type { SessionRepository } from "@/lib/repositories";
import { hasWork, sizeOf, STATE_WORD, type SandboxWork, type SessionSandbox } from "@/lib/sandbox";
import type { Project, Workspace } from "@/lib/types";
import { Problem, useSaving } from "../settings/parts";
import { RemoveSandboxTray } from "../trays/SandboxTray";
import { useTray } from "../ui/Tray";
import { PanelRow, RepositoryRow } from "./parts";

/** What of the work is on the branch. */
const workText = (work: SandboxWork): string => {
  if (!hasWork(work)) return "Nothing on it yet";
  return [work.commits ? sizeOf(work) : `${sizeOf(work)}, not committed yet`, work.behind].filter(Boolean).join(". ");
};

/** Where a session with a sandbox works: which one, its branch, and what can be done with it between turns. */
export function SandboxWhere({
  project,
  workspace,
  known,
  repository,
  running,
}: {
  project: Project | undefined;
  workspace: Workspace;
  known: SessionSandbox | undefined;
  repository: SessionRepository | undefined;
  running: boolean;
}) {
  const removing = useTray("remove-sandbox");
  const { busy, problem, run } = useSaving();
  const { detail } = workspace;
  const sandbox = known?.sandbox;
  const canSleep = !running && sandbox?.state === "awake";
  const canGo = canSleep || (!running && sandbox?.state === "asleep");
  return (
    <>
      <ul>
        <PanelRow icon="folder" title={project?.root} sub={project ? `A copy of ${homePath(project.root)}` : undefined}>
          {project?.name ?? "…"}
        </PanelRow>
        <PanelRow icon="sandbox" sub={[sandbox?.where ?? detail?.where, sandbox && STATE_WORD[sandbox.state].toLowerCase()].filter(Boolean).join(", ")}>
          A sandbox of its own
        </PanelRow>
        <PanelRow icon="branch" sub={known ? workText(known.work) : undefined}>
          {known?.work.branch ?? detail?.branch ?? "…"}
        </PanelRow>
        {repository ? <RepositoryRow repository={repository} /> : null}
      </ul>
      {detail?.note ? <p className="panel-note">{detail.note}</p> : null}
      {sandbox && canGo ? (
        <div className="panel-actions">
          {canSleep ? (
            <button type="button" className="button small" disabled={busy} onClick={() => void run(() => api.sleepSandbox(sandbox.threadId))}>
              Put it to sleep
            </button>
          ) : null}
          <button type="button" className="button small" disabled={busy} data-tray="remove-sandbox" onClick={(event) => removing.show(event.currentTarget)}>
            Remove it
          </button>
        </div>
      ) : null}
      <Problem>{problem}</Problem>
      {sandbox ? <RemoveSandboxTray tray={removing} sandbox={sandbox} /> : null}
    </>
  );
}
