import { useEffect, useMemo, useState } from "react";
import { useReorder } from "@/lib/motion";
import { isItsSession, type PartnerView } from "@/lib/partner";
import { byTime, groupSessions, isAway, type SessionGroup } from "@/lib/session-list";
import { useNow } from "@/lib/time";
import type { ListedSession } from "@/lib/types";
import { Unfold } from "../motion";
import { Icon } from "../ui/Icon";
import { SessionRow, type SessionRows } from "./SessionRow";

/** What the sessions of the person's own agent are called, wherever they are listed. */
const BACKGROUND = "Background work";

const orderOf = (groups: ReadonlyArray<SessionGroup>): string => groups.map(({ heading, sessions }) => `${heading}:${sessions.map(({ id }) => id).join(",")}`).join(";");

interface ListProps {
  readonly rows: SessionRows;
  readonly now: number;
  /** The list says already who started its sessions. */
  readonly startedHere?: boolean;
}

function Groups({ groups, ...list }: ListProps & { groups: ReadonlyArray<SessionGroup> }) {
  return groups.map(({ heading, sessions }) => (
    <div className="session-group" key={heading}>
      <h2 className="group-label">{heading}</h2>
      {sessions.map((session) => (
        <SessionRow key={session.id} session={session} {...list} />
      ))}
    </div>
  ));
}

/** Sessions that are out of the way under one line, until the person opens it or goes to one of them. */
function Fold({ label, sessions, looking, ...list }: ListProps & { label: string; sessions: ReadonlyArray<ListedSession>; looking: boolean }) {
  const { currentId, waiting } = list.rows;
  const holdsCurrent = sessions.some(({ id }) => id === currentId);
  const [open, setOpen] = useState(holdsCurrent);
  useEffect(() => {
    if (holdsCurrent) setOpen(true);
  }, [holdsCurrent, currentId]);
  // Who looks for a session means these too.
  const isOpen = open || looking;
  return (
    <div className="session-group">
      <h2>
        <button type="button" className="fold" aria-expanded={isOpen} disabled={looking} onClick={() => setOpen(!open)}>
          {label}
          <span className="fold-count">{sessions.length}</span>
          {!isOpen && sessions.some(({ id }) => waiting.has(id)) ? (
            <span className="side-asks" title="One waits for you">
              <span className="aside">One waits for you</span>
            </span>
          ) : null}
          <span className="chevron" aria-hidden />
        </button>
      </h2>
      <Unfold open={isOpen}>
        {sessions.map((session) => (
          <SessionRow key={session.id} session={session} {...list} />
        ))}
      </Unfold>
    </div>
  );
}

function Search({ query, onQuery }: { query: string; onQuery: (query: string) => void }) {
  return (
    <label className="side-search">
      <Icon name="search" />
      <input
        value={query}
        placeholder="Find a session"
        aria-label="Find a session by title or project"
        spellCheck={false}
        onChange={(event) => onQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !query) return;
          event.preventDefault();
          event.stopPropagation();
          onQuery("");
        }}
      />
    </label>
  );
}

interface CodingProps {
  readonly sessions: ReadonlyArray<ListedSession> | undefined;
  /** The person's own agent: undefined until it is read, null when the daemon has none. */
  readonly agent: PartnerView | null | undefined;
  readonly rows: SessionRows;
  readonly isNew: boolean;
  readonly onNew: () => void;
}

/** The coding side: the person's own sessions in every project, and folded up below them what agents started. */
export function CodingSessions({ sessions, agent, rows, isNew, onNew }: CodingProps) {
  const { pinned, waiting } = rows;
  const now = useNow(30_000);
  const [query, setQuery] = useState("");
  const looking = query.trim() !== "";
  const { groups, background, started, archived } = useMemo(
    () => groupSessions(sessions ?? [], { pinned, waiting, query, now, ...(agent ? { isBackground: (session) => isItsSession(session, agent) } : {}) }),
    [sessions, agent, pinned, waiting, query, now],
  );
  const list = useReorder<HTMLElement>(orderOf(groups));
  return (
    <>
      <button type="button" className="side-action side-new" aria-current={isNew ? "page" : undefined} onClick={onNew}>
        <Icon name="plus" />
        New session
        <kbd>⌘⇧O</kbd>
      </button>
      <Search query={query} onQuery={setQuery} />
      <nav className="sessions" ref={list} aria-label="Sessions">
        <Groups groups={groups} rows={rows} now={now} />
        {sessions && !looking && groups.length === 0 ? <p className="side-empty">Sessions you start show up here, from this page or the terminal.</p> : null}
        {looking && groups.length + background.length + started.length + archived.length === 0 ? <p className="side-empty">No session matches “{query.trim()}”.</p> : null}
        {background.length ? <Fold label={BACKGROUND} sessions={background} rows={rows} now={now} looking={looking} startedHere /> : null}
        {started.map(({ by, sessions }) => (
          <Fold key={by} label={`Started by ${by}`} sessions={sessions} rows={rows} now={now} looking={looking} startedHere />
        ))}
        {archived.length ? <Fold label="Archived" sessions={archived} rows={rows} now={now} looking={looking} /> : null}
      </nav>
    </>
  );
}

/** The agent's side: the sessions that work for it. */
export function AgentSessions({ sessions, agent, rows }: { sessions: ReadonlyArray<ListedSession> | undefined; agent: PartnerView; rows: SessionRows }) {
  const { pinned, waiting } = rows;
  const now = useNow(30_000);
  const groups = useMemo(() => byTime((sessions ?? []).filter((session) => isItsSession(session, agent) && !isAway(session, waiting)), pinned, now), [sessions, agent, waiting, pinned, now]);
  const list = useReorder<HTMLElement>(orderOf(groups));
  return (
    <>
      <h2 className="side-title">{BACKGROUND}</h2>
      <nav className="sessions" ref={list} aria-label={BACKGROUND}>
        <Groups groups={groups} rows={rows} now={now} startedHere />
        {sessions && groups.length === 0 ? <p className="side-empty">Ask for work on a project, and the session that does it shows up here.</p> : null}
      </nav>
    </>
  );
}
