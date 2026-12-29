import { isRunning, nameOf, type SessionCommand } from "@/lib/commands";
import { driverOf } from "@/lib/drivers";
import { urlOf } from "@/lib/routes";
import { isArchived } from "@/lib/session-list";
import type { ListedSession } from "@/lib/types";
import { Icon, NameTile, WorkspaceMark } from "../ui/Icon";
import { Menu } from "../ui/Menu";
import { SessionEnd } from "./SessionEnd";

/** What the lists of sessions know and can do, whichever sessions they show. */
export interface SessionRows {
  readonly currentId: string | null;
  readonly pinned: ReadonlySet<string>;
  readonly waiting: ReadonlySet<string>;
  /** What sessions left running, by session. */
  readonly commands: ReadonlyMap<string, ReadonlyArray<SessionCommand>>;
  readonly onOpen: (session: ListedSession) => void;
  readonly onPin: (id: string) => void;
  readonly onRename: (session: ListedSession) => void;
  readonly onArchive: (session: ListedSession, away: boolean) => void;
}

interface SessionRowProps {
  readonly session: ListedSession;
  readonly now: number;
  readonly rows: SessionRows;
  /** The list says already who started it. */
  readonly startedHere?: boolean;
}

export function SessionRow({ session, now, rows: { currentId, pinned, waiting, commands, onOpen, onPin, onRename, onArchive }, startedHere = false }: SessionRowProps) {
  const archived = isArchived(session);
  const isWaiting = waiting.has(session.id);
  const state = isWaiting ? "waiting" : session.running ? "running" : undefined;
  const isCurrent = session.id === currentId;
  const driver = startedHere ? undefined : driverOf(session.settings);
  const left = (commands.get(session.id) ?? []).filter(isRunning);
  return (
    <div className="session" data-row={session.id} data-current={isCurrent ? "" : undefined} data-state={state}>
      <a
        href={urlOf({ kind: "session", projectId: session.instance.id, sessionId: session.id })}
        className="session-link"
        aria-current={isCurrent ? "page" : undefined}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey) return;
          event.preventDefault();
          onOpen(session);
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
        <SessionEnd session={session} waiting={isWaiting} now={now} />
      </a>
      <Menu
        label="Session actions"
        className="session-menu"
        items={[
          { label: pinned.has(session.id) ? "Unpin" : "Pin to the top", icon: "arrowUp", run: () => onPin(session.id) },
          { label: "Rename", icon: "pencil", run: () => onRename(session) },
          // One with something going on in it stays in sight.
          ...(state ? [] : [{ label: archived ? "Take out of the archive" : "Archive", icon: "box", run: () => onArchive(session, !archived) } as const]),
        ]}
      />
    </div>
  );
}
