import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { api } from "./api";
import { ConversationController, type ConversationHooks, type ConversationState } from "./conversation";
import { draftOf, keepDraft, withBack } from "./drafts";
import type { EventHub } from "./hub";
import type { Place } from "./routes";
import type { ListedSession, Session } from "./types";
import type { Withdrawing } from "./withdrawing";

const IDLE: ConversationState = { id: null, items: [], loading: false, running: false, waiting: false, marks: [], notices: [] };
const noSubscribe = () => () => undefined;
const idle = () => IDLE;

export interface ChatHooks extends Omit<ConversationHooks, "onCreated"> {
  /** `isShown`: the person is still where they wrote its first message, which may have waited a while for the project to be here. */
  onCreated(session: ListedSession, isShown: boolean): void;
}

export interface Chat {
  readonly state: ConversationState;
  readonly controller: RefObject<ConversationController | null>;
  /**
   * An empty page for the next session. A first message that still waits for
   * its project goes on by itself, and is where it belongs once that is here.
   * Answers whether there was one.
   */
  readonly renew: () => boolean;
  /** Brings back the last message that wasn't read, to change it; false when there is none. */
  readonly recall: () => boolean;
  readonly withdrawing: Withdrawing;
}

/** The conversation on screen: one controller for each session, kept while the address catches up with one it just made. */
export function useConversation(place: Place, hub: EventHub, hooks: ChatHooks): Chat {
  const sessionId = place.kind === "session" ? place.sessionId : null;
  const projectId = place.kind === "session" ? place.projectId : null;
  const latest = useRef(hooks);
  latest.current = hooks;
  const controller = useRef<ConversationController | null>(null);
  const [shown, setShown] = useState<ConversationController | null>(null);

  const show = useCallback(
    (session: { readonly projectId: string; readonly sessionId: string } | null) => {
      controller.current?.dispose();
      const made = new ConversationController(session, hub, {
        onCreated: (session) => latest.current.onCreated(session, controller.current === made),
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
    },
    [hub],
  );
  useEffect(() => {
    if (controller.current && controller.current.id === sessionId) return;
    show(sessionId && projectId ? { projectId, sessionId } : null);
  }, [sessionId, projectId, show]);
  const renew = useCallback(() => {
    const { id, items } = controller.current?.getState() ?? IDLE;
    if (id || items.length === 0) return false;
    show(null);
    return true;
  }, [show]);
  const recall = useCallback(() => controller.current?.recall() ?? false, []);
  const withdrawing = useMemo<Withdrawing>(
    () => ({
      edit: (key) => void controller.current?.withdraw(key, true),
      remove: (key) => void controller.current?.withdraw(key, false),
    }),
    [],
  );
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

  return { state: useSyncExternalStore(shown?.subscribe ?? noSubscribe, shown?.getState ?? idle, idle), controller, renew, recall, withdrawing };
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
