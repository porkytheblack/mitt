"use client";

import { useState, type ReactNode } from "react";
import type { BackgroundTask } from "@/lib/activity";
import { isRunning, type SessionCommand } from "@/lib/commands";
import type { ChangedFile } from "@/lib/changes";
import { useDirection, usePresence } from "@/lib/motion";
import { PANEL, PANEL_APPS, type PanelApp } from "@/lib/panel";
import { aboutOf, titleOf, type CarryOn, type Results } from "@/lib/results";
import type { RunCounts } from "@/lib/runs";
import type { SessionRepository } from "@/lib/repositories";
import type { SessionSandbox } from "@/lib/sandbox";
import type { Task } from "@/lib/timeline";
import type { GitStatus, Project, Session } from "@/lib/types";
import { FileDiff } from "../chat/Changes";
import { Smooth } from "../motion";
import { ChangedFiles, ChangesApp } from "../panel/ChangesApp";
import { ResultsApp, ResultWhole } from "../panel/ResultsApp";
import { SandboxWhere } from "../panel/SandboxApp";
import { TasksApp } from "../panel/TasksApp";
import { WhereApp } from "../panel/WhereApp";
import { Icon, NameTile, Tile } from "../ui/Icon";

/** What the panel's card holds: an app, or one thing opened from it, which takes more room and has a way back. */
interface Page {
  readonly key: string;
  readonly title: string;
  readonly about: string;
  readonly body: ReactNode;
  readonly back?: { readonly label: string; readonly go: () => void };
}

/** Left to right, for the way pages slide past each other. */
const ORDER = PANEL_APPS.flatMap((app) => [app, `${app}:one`]);

export interface SidePanelProps {
  readonly app: PanelApp | undefined;
  readonly onApp: (app: PanelApp | undefined) => void;
  readonly session: Session;
  readonly project: Project | undefined;
  /** The files it changed. */
  readonly changed: ReadonlyArray<ChangedFile>;
  readonly status: GitStatus | null | undefined;
  /** What it works in, once read, when that is a sandbox: git's status here isn't about it then. */
  readonly sandbox: SessionSandbox | undefined;
  /** How its branch stands at the host of its project, if that has one. */
  readonly repository: SessionRepository | undefined;
  readonly results: Results;
  /** The result shown whole, by id. */
  readonly result: string | undefined;
  readonly onResult: (id: string | undefined) => void;
  /** Begins a session that goes on from one of its results. */
  readonly onCarryOn: CarryOn;
  /** Says what should be handed back, where the daemon keeps that. */
  readonly onExpect: (() => void) | undefined;
  readonly tasks: ReadonlyArray<Task>;
  readonly going: ReadonlyArray<BackgroundTask>;
  readonly commands: ReadonlyArray<SessionCommand>;
  readonly running: boolean;
  /** An approval waits for the person. */
  readonly waiting: boolean;
  readonly counts: RunCounts | undefined;
  /** The project's settings: its servers, skills, permissions. */
  readonly onSettings: () => void;
}

/** The session's panel: a rail of apps, always there, and the open one's card beside it. */
export function SidePanel(props: SidePanelProps) {
  const { app, onApp, session, project, changed, status, sandbox, repository, results, result, onResult, onCarryOn, onExpect, tasks, going, commands, running, waiting, counts, onSettings } = props;
  const inSandbox = session.workspace.kind === "sandbox";
  const [diff, setDiff] = useState<ChangedFile>();
  const { ref, present, state } = usePresence<HTMLDivElement>(app !== undefined);
  // Kept while the card closes.
  const [last, setLast] = useState<PanelApp>(app ?? "changes");
  if (app && app !== last) {
    setLast(app);
    setDiff(undefined);
  }
  const shown = app ?? last;
  const badges: Readonly<Record<PanelApp, number>> = { changes: changed.length, results: results.outputs.length, tasks: going.length + commands.filter(isRunning).length, where: 0 };

  const opened = results.outputs.find((output) => output.id === result);
  const one: Page | undefined =
    shown === "changes" && diff
      ? {
          key: "changes:one",
          title: diff.file.path.slice(diff.file.path.lastIndexOf("/") + 1),
          about: diff.file.path,
          body: <FileDiff of={diff} />,
          back: { label: "Back to the files", go: () => setDiff(undefined) },
        }
      : shown === "results" && opened
        ? {
            key: "results:one",
            title: titleOf(opened),
            about: aboutOf(opened),
            body: <ResultWhole key={opened.id} sessionId={session.id} output={opened} onCarryOn={onCarryOn} />,
            back: { label: "Back to the results", go: () => onResult(undefined) },
          }
        : undefined;
  const bodies: Readonly<Record<PanelApp, () => ReactNode>> = {
    changes: () => (inSandbox ? <ChangedFiles changed={changed} onOpen={setDiff} /> : <ChangesApp changed={changed} status={status} onOpen={setDiff} />),
    results: () => <ResultsApp sessionId={session.id} results={results} onOpen={onResult} onExpect={onExpect} />,
    tasks: () => <TasksApp sessionId={session.id} tasks={tasks} going={going} commands={commands} counts={counts} running={running} waiting={waiting} />,
    where: () =>
      inSandbox ? (
        <SandboxWhere project={project} workspace={session.workspace} known={sandbox} repository={repository} running={running} />
      ) : (
        <WhereApp project={project} session={session} repository={repository} status={status} />
      ),
  };
  const page: Page = one ?? { key: shown, title: PANEL[shown].label, about: PANEL[shown].about, body: bodies[shown]() };
  const direction = useDirection(page.key, ORDER);

  return (
    <aside className="panel" aria-label="Session details">
      <div className="panel-scrim" onClick={() => onApp(undefined)} aria-hidden />
      {present ? (
        <div className="panel-card" ref={ref} data-state={state} data-wide={one ? "" : undefined} inert={!app}>
          <header className="panel-head">
            {page.back ? (
              <button type="button" className="icon-button" aria-label={page.back.label} onClick={page.back.go}>
                <Icon name="back" />
              </button>
            ) : null}
            <div className="panel-heading" key={page.key} data-from={direction}>
              <h2 className="panel-title">{page.title}</h2>
              <p className="panel-about">{page.about}</p>
            </div>
            <button type="button" className="icon-button" aria-label="Close" onClick={() => onApp(undefined)}>
              <Icon name="close" />
            </button>
          </header>
          <Smooth className="panel-smooth">
            <div className="panel-body" key={page.key} data-from={direction}>
              {page.body}
            </div>
          </Smooth>
        </div>
      ) : null}
      <nav className="rail" aria-label="Session details">
        {PANEL_APPS.map((id) => (
          <button
            key={id}
            type="button"
            className="rail-app"
            aria-pressed={id === app}
            aria-label={`${PANEL[id].label}${badges[id] ? `, ${badges[id]}` : ""}`}
            title={`${PANEL[id].label}: ${PANEL[id].about.toLowerCase()}`}
            onClick={() => onApp(id === app ? undefined : id)}
          >
            <Tile kind={PANEL[id].kind} icon={PANEL[id].icon} size="large" />
            {badges[id] ? (
              <span className="rail-badge" key={badges[id]}>
                {badges[id]}
              </span>
            ) : null}
          </button>
        ))}
        {project ? (
          <button type="button" className="rail-app rail-last" onClick={onSettings} aria-label={`${project.name}'s settings`} title={`What Mitt may use in ${project.name}`}>
            <NameTile name={project.name} size="large" />
          </button>
        ) : null}
      </nav>
    </aside>
  );
}
