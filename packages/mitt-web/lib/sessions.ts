import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import type { EventHub } from "./hub";
import { ARCHIVED_SETTING, isAway } from "./session-list";
import { TERMINAL_EVENTS, type Approval, type ListedSession, type Session } from "./types";

/** As many as the sidebar lists; older ones are a search away in their project. */
const LISTED = 200;
/** Run events come in bursts; the list is read once per burst. */
const SETTLE_MS = 250;

/** Events after which a session may have started or stopped working, or moved up the list. */
const CHANGES = (type: string) =>
  type === "run.dispatched" || type === "run.started" || TERMINAL_EVENTS.has(type) || type === "daemon.turn.ended";

export interface SessionsState {
  /** Every project's sessions, newest first; undefined until read. */
  readonly sessions: ReadonlyArray<ListedSession> | undefined;
  /** The same without those that were put away. */
  readonly listed: ReadonlyArray<ListedSession>;
  /** Sessions with an approval waiting for the person. */
  readonly waiting: ReadonlySet<string>;
  /** What they wait for, by the approval's id. */
  readonly asks: ReadonlyMap<string, Approval>;
  /** Answers one for the person. */
  readonly answer: (approvalId: string, decision: "approve" | "deny") => Promise<void>;
  /** Those that were deleted since the page opened, here or elsewhere. */
  readonly deleted: ReadonlySet<string>;
  readonly refresh: () => void;
  /** Shows a session as it now is (just created, renamed) without waiting for the daemon: in its place, or first. */
  readonly put: (session: ListedSession) => void;
  /** Puts a session away, or takes it out again. */
  readonly archive: (session: Session, away: boolean) => void;
}

const byId = (approvals: ReadonlyArray<Approval>): Map<string, Approval> => new Map(approvals.map((approval) => [approval.id, approval]));

/**
 * The daemon's sessions across every project, kept current from its event
 * stream: read again when a run starts or ends, so each one's "working" mark
 * and place in the list follow what the daemon does, whichever client asked.
 */
export function useSessions(hub: EventHub): SessionsState {
  const [sessions, setSessions] = useState<ReadonlyArray<ListedSession>>();
  const [asks, setAsks] = useState<ReadonlyMap<string, Approval>>(new Map());
  const [deleted, setDeleted] = useState<ReadonlySet<string>>(new Set());
  /** How many came or were answered since the page opened: a list read across one of them is out of date. */
  const news = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const refresh = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      api.sessions(LISTED).then(setSessions, () => undefined);
      // A question also goes without an answer, with a session that is stopped.
      const known = news.current;
      api.pendingApprovals().then((approvals) => (news.current === known ? setAsks(byId(approvals)) : refresh()), () => undefined);
    }, SETTLE_MS);
  }, []);

  useEffect(() => {
    api.sessions(LISTED).then(setSessions, () => setSessions([]));
    api.pendingApprovals().then((approvals) => setAsks((map) => new Map([...byId(approvals), ...map])), () => undefined);
    const offEvents = hub.subscribe((event) => {
      if (CHANGES(event.type)) refresh();
      if (event.type === "thread.removed" && typeof event.data.conversationId === "string") {
        const { conversationId } = event.data;
        setDeleted((ids) => new Set(ids).add(conversationId));
        setSessions((list) => list?.filter(({ id }) => id !== conversationId));
        refresh();
      }
      if (event.type === "agent.foundry.approval.requested") {
        const approval = event.data as unknown as Approval;
        news.current++;
        setAsks((map) => new Map(map).set(approval.id, approval));
      } else if (event.type === "approval.resolved" && typeof event.data.approvalId === "string") {
        const { approvalId } = event.data;
        news.current++;
        setAsks((map) => new Map([...map].filter(([id]) => id !== approvalId)));
      }
    });
    const offReset = hub.onReset(refresh);
    window.addEventListener("focus", refresh);
    return () => {
      offEvents();
      offReset();
      window.removeEventListener("focus", refresh);
      clearTimeout(timer.current);
    };
  }, [hub, refresh]);

  const put = useCallback((session: ListedSession) => {
    setSessions((list = []) =>
      list.some((item) => item.id === session.id) ? list.map((item) => (item.id === session.id ? session : item)) : [session, ...list],
    );
  }, []);

  const archive = useCallback(
    (session: Session, away: boolean) => {
      setSessions((list) => list?.map((item) => (item.id === session.id ? { ...item, settings: { ...item.settings, [ARCHIVED_SETTING]: away } } : item)));
      // Read again either way: it is as the daemon has it, also when that didn't work.
      api.configureSession(session.instanceId, session.id, { [ARCHIVED_SETTING]: away || null }).then(refresh, refresh);
      // What is put away has nothing left running that nobody sees. An older daemon runs nothing.
      if (away) api.stopCommands(session.id).catch(() => undefined);
    },
    [refresh],
  );

  const answer = useCallback((approvalId: string, decision: "approve" | "deny") => api.decide(approvalId, decision).then(() => undefined), []);

  const waiting = useMemo(() => new Set([...asks.values()].map(({ conversationId }) => conversationId)), [asks]);
  const listed = useMemo(() => (sessions ?? []).filter((session) => !isAway(session, waiting)), [sessions, waiting]);
  return { sessions, listed, waiting, asks, answer, deleted, refresh, put, archive };
}
