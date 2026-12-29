"use client";

import { useMemo, useState, type ReactNode } from "react";
import { isRunning, leftBy, nameOf, type SessionCommand } from "@/lib/commands";
import { useComputer } from "@/lib/computer";
import { driverOf } from "@/lib/drivers";
import type { HubStatus } from "@/lib/hub";
import { useReorder } from "@/lib/motion";
import type { Theme } from "@/lib/preferences";
import { urlOf } from "@/lib/routes";
import { groupSessions, isArchived } from "@/lib/session-list";
import { useNow } from "@/lib/time";
import type { DaemonInfo, ListedSession } from "@/lib/types";
import { MittMark } from "../mitt/Mitt";
import { Segmented, Unfold } from "../motion";
import { Icon, NameTile, WorkspaceMark } from "../ui/Icon";
import { Menu } from "../ui/Menu";
import { SessionEnd } from "./SessionEnd";

function SessionRow({
  session,
  current,
  pinned,
  waiting,
  left,
  now,
  onOpen,
  onPin,
  onRename,
  onArchive,
}: {
  session: ListedSession;
  current: boolean;
  pinned: boolean;
  waiting: boolean;
  /** What it has running in the background. */
  left: ReadonlyArray<SessionCommand>;
  now: number;
  onOpen: () => void;
  onPin: () => void;
  onRename: () => void;
  onArchive: (away: boolean) => void;
}) {
  const archived = isArchived(session);
  const state = waiting ? "waiting" : session.running ? "running" : undefined;
  const driver = driverOf(session.settings);
  return (
    <div className="session" data-row={session.id} data-current={current ? "" : undefined} data-state={state}>
      <a
        href={urlOf({ kind: "session", projectId: session.instance.id, sessionId: session.id })}
        className="session-link"
        aria-current={current ? "page" : undefined}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey) return;
          event.preventDefault();
          onOpen();
        }}
      >
        <NameTile name={session.instance.name} />
        <span className="session-text">
          <span className="session-title">{session.title || "Untitled session"}</span>
          <span className="session-about">
            <span>{session.instance.name}</span>
            <WorkspaceMark workspace={session.workspace} />
            {left.length ? (
              <span className="workspace-mark session-left" title={`Running in the background: ${left.map(nameOf).join(", ")}`}>
                <Icon name="terminal" />
                <span className="aside">Something runs in the background</span>
              </span>
            ) : null}
            {driver ? (
              <span className="session-from" title={`${driver} started it`}>
                from {driver}
              </span>
            ) : null}
          </span>
        </span>
        <SessionEnd session={session} waiting={waiting} now={now} />
      </a>
      <Menu
        label="Session actions"
        className="session-menu"
        items={[
          { label: pinned ? "Unpin" : "Pin to the top", icon: "arrowUp", run: onPin },
          { label: "Rename", icon: "pencil", run: onRename },
          // One with something going on in it stays in sight.
          ...(state ? [] : [{ label: archived ? "Take out of the archive" : "Archive", icon: "box", run: () => onArchive(!archived) } as const]),
        ]}
      />
    </div>
  );
}

/** The daemon behind the page, as a dot and a word. */
function DaemonStatus({ daemon, hub, onOpen }: { daemon: DaemonInfo | undefined; hub: HubStatus; onOpen: () => void }) {
  const lost = hub === "retrying";
  return (
    <button
      type="button"
      className="daemon"
      onClick={onOpen}
      title={daemon ? `Process ${daemon.pid}, running since ${new Date(daemon.startedAt).toLocaleString()}` : undefined}
    >
      <span className="dot" data-tone={lost ? "sun" : daemon ? "ok" : undefined} aria-hidden />
      {lost ? "Reconnecting…" : daemon ? "Daemon running" : "Daemon"}
    </button>
  );
}

const THEMES = [
  { value: "light", label: <Icon name="sun" />, title: "Light" },
  { value: "dark", label: <Icon name="moon" />, title: "Dark" },
  { value: "system", label: "Auto", title: "Follow the system" },
] as const;

export interface SidebarProps {
  /** The person's own agent, over what the projects have. */
  readonly partner: ReactNode;
  readonly sessions: ReadonlyArray<ListedSession> | undefined;
  readonly currentId: string | null;
  readonly pinned: ReadonlySet<string>;
  readonly waiting: ReadonlySet<string>;
  /** What sessions left running, by session. */
  readonly commands: ReadonlyMap<string, ReadonlyArray<SessionCommand>>;
  readonly daemon: DaemonInfo | undefined;
  readonly hub: HubStatus;
  readonly onHome: () => void;
  readonly onNew: () => void;
  readonly onOpen: (session: ListedSession) => void;
  readonly onPin: (id: string) => void;
  readonly onRename: (session: ListedSession) => void;
  readonly onArchive: (session: ListedSession, away: boolean) => void;
  readonly theme: Theme;
  readonly onTheme: (theme: Theme) => void;
  readonly onSettings: () => void;
  readonly onDaemon: () => void;
}

/** Every project's sessions, the newest first, with what needs the person at a glance. */
export function Sidebar({ partner, sessions, currentId, pinned, waiting, commands, daemon, hub, onHome, onNew, onOpen, onPin, onRename, onArchive, theme, onTheme, onSettings, onDaemon }: SidebarProps) {
  const now = useNow(30_000);
  const computer = useComputer();
  const [query, setQuery] = useState("");
  const [archiveOpen, setArchiveOpen] = useState(false);
  const looking = query.trim() !== "";

  const { groups, archived } = useMemo(() => groupSessions(sessions ?? [], { pinned, waiting, query, now }), [sessions, pinned, waiting, query, now]);
  const list = useReorder<HTMLElement>(groups.map((group) => `${group.heading}:${group.sessions.map((session) => session.id).join(",")}`).join(";"));
  const row = (session: ListedSession) => (
    <SessionRow
      key={session.id}
      session={session}
      current={session.id === currentId}
      pinned={pinned.has(session.id)}
      waiting={waiting.has(session.id)}
      left={leftBy(commands, session.id).filter(isRunning)}
      now={now}
      onOpen={() => onOpen(session)}
      onPin={() => onPin(session.id)}
      onRename={() => onRename(session)}
      onArchive={(away) => onArchive(session, away)}
    />
  );

  return (
    <>
      <div className="side-head">
        <button type="button" className="wordmark" onClick={onHome} title="Home">
          <MittMark />
          Mitt
        </button>
        {computer ? (
          <span className="pill computer" data-tone="blue" title={`This page shows Mitt on ${computer}, not on the computer in front of you`}>
            {computer}
          </span>
        ) : null}
        <button type="button" className="icon-button" onClick={onNew} aria-label="New session" title="New session (⌘⇧O)">
          <Icon name="plus" />
        </button>
      </div>
      {partner}
      <label className="side-search">
        <Icon name="search" />
        <input
          value={query}
          placeholder="Find a session"
          aria-label="Find a session by title or project"
          spellCheck={false}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !query) return;
            event.preventDefault();
            event.stopPropagation();
            setQuery("");
          }}
        />
      </label>
      <nav className="sessions" ref={list} aria-label="Sessions">
        {groups.map((group) => (
          <div className="session-group" key={group.heading}>
            <h2 className="group-label">{group.heading}</h2>
            {group.sessions.map(row)}
          </div>
        ))}
        {sessions?.length === 0 ? <p className="side-empty">Sessions you start show up here, from this page or the terminal.</p> : null}
        {looking && groups.length + archived.length === 0 ? <p className="side-empty">No session matches “{query.trim()}”.</p> : null}
        {archived.length ? (
          <div className="session-group">
            {looking ? (
              <h2 className="group-label">Archived</h2>
            ) : (
              <h2>
                <button type="button" className="archive" aria-expanded={archiveOpen} onClick={() => setArchiveOpen(!archiveOpen)}>
                  Archived
                  <span className="archive-count">{archived.length}</span>
                  <span className="chevron" aria-hidden />
                </button>
              </h2>
            )}
            {/* Who looks for a session means these too. */}
            <Unfold open={archiveOpen || looking}>{archived.map(row)}</Unfold>
          </div>
        ) : null}
      </nav>
      <div className="side-foot">
        <button type="button" className="side-action" onClick={onSettings} title="Settings (⌘,)">
          <Icon name="sliders" />
          Settings
        </button>
        <div className="side-low">
          <DaemonStatus daemon={daemon} hub={hub} onOpen={onDaemon} />
          <Segmented segments={THEMES} value={theme} onChange={onTheme} label="Appearance" className="themes" />
        </div>
      </div>
    </>
  );
}
