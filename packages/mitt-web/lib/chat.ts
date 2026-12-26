import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { api } from "./api";
import { ConversationController, type ConversationHooks, type ConversationState } from "./conversation";
import { draftOf, keepDraft, withBack } from "./drafts";
import type { EventHub } from "./hub";
import type { Place } from "./routes";
import type { ListedSession, Session } from "./types";

const IDLE: ConversationState = { id: null, items: [], loading: false, running: false, waiting: false, marks: [], notices: [] };
const noSubscribe = () => () => undefined;
const idle = () => IDLE;

/** The conversation on screen: one controller for each session, kept while the address catches up with one it just made. */
export function useConversation(place: Place, hub: EventHub, hooks: ConversationHooks): { state: ConversationState; controller: RefObject<ConversationController | null> } {
  const sessionId = place.kind === "session" ? place.sessionId : null;
  const projectId = place.kind === "session" ? place.projectId : null;
  const latest = useRef(hooks);
  latest.current = hooks;
  const controller = useRef<ConversationController | null>(null);
  const [shown, setShown] = useState<ConversationController | null>(null);

  useEffect(() => {
    const existing = controller.current;
    if (existing && existing.id === sessionId) return;
    existing?.dispose();
    const made = new ConversationController(sessionId && projectId ? { projectId, sessionId } : null, hub, {
      onCreated: (session) => latest.current.onCreated(session),
      onSettled: () => latest.current.onSettled(),
      onUnsent: (message) => {
        if (controller.current === made) return latest.current.onUnsent(message);
        // The person is elsewhere by now: its text waits where it was written.
        const place = made.id ?? "new";
        keepDraft(place, withBack(draftOf(place), message.text));
      },
    });
    controller.current = made;
    setShown(made);
  }, [sessionId, projectId, hub]);
  useEffect(
    () => () => {
      controller.current?.dispose();
      controller.current = null;
    },
    [],
  );
  useEffect(() => hub.onReset(() => void controller.current?.load()), [hub]);

  // A run another client started in this session (the terminal, say) is followed here too.
  useEffect(() => {
    if (!sessionId) return;
    const seen = new Set<string>();
    return hub.subscribe((event) => {
      if ((event.type !== "run.dispatched" && event.type !== "run.started") || !event.runId || seen.has(event.runId)) return;
      // Foundry names the run's conversation; a run of another session is none of this one's.
      if (typeof event.data.conversationId === "string" && event.data.conversationId !== sessionId) return;
      seen.add(event.runId);
      api.run(event.runId).then(
        (run) => controller.current?.adopt(run),
        () => seen.delete(event.runId!),
      );
    });
  }, [sessionId, hub]);

  return { state: useSyncExternalStore(shown?.subscribe ?? noSubscribe, shown?.getState ?? idle, idle), controller };
}

/**
 * The session on screen, as the session list has it, or, for one older than
 * that list goes, as its project's own list does.
 */
export function useSession(place: Place, listed: ReadonlyArray<ListedSession> | undefined): Session | undefined {
  const projectId = place.kind === "session" ? place.projectId : undefined;
  const sessionId = place.kind === "session" ? place.sessionId : undefined;
  const found = listed?.find((session) => session.id === sessionId);
  const [older, setOlder] = useState<Session>();
  useEffect(() => {
    setOlder(undefined);
    if (!projectId || !sessionId || !listed || found) return;
    let live = true;
    api.projectSessions(projectId).then(
      (sessions) => live && setOlder(sessions.find((session) => session.id === sessionId)),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [projectId, sessionId, listed, found]);
  return found ?? (older?.id === sessionId ? older : undefined);
}
