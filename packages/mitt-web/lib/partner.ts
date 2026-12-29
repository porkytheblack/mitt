import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { useConversation } from "./chat";
import type { Unsent } from "./conversation";
import type { EventHub } from "./hub";
import type { Place } from "./routes";
import type { Item, NoteItem, ToolItem, UserItem } from "./timeline";

// The person's own agent. It has one conversation, of which the page shows
// what the two of them say to each other: the person's messages, and what the
// agent sent them. The rest is that it is busy.

/** What it is called in the daemon (mitt/src/protocol.ts). */
const AGENT = "partner";
const SEND_MESSAGE = "send_message";

export interface PartnerView {
  readonly threadId: string;
  readonly name: string;
  /** What it calls the person. */
  readonly person?: string;
  readonly timeZone: string;
  /** When the morning brief comes: "08:00". */
  readonly brief: string;
  readonly briefOn: boolean;
}

/** `null` goes back to the default. */
export interface PartnerChange {
  readonly name?: string;
  readonly person?: string | null;
  readonly timeZone?: string;
  readonly brief?: string;
  readonly briefOn?: boolean;
}

/** A session one of its messages is about. */
export interface LetterSession {
  readonly projectId: string;
  readonly id: string;
  readonly title?: string;
}

export type Letter =
  | { readonly kind: "said"; readonly key: string; readonly item: UserItem }
  | { readonly kind: "sent"; readonly key: string; readonly text: string; readonly session?: LetterSession; readonly live: boolean }
  | { readonly kind: "note"; readonly key: string; readonly item: NoteItem };

function sentBy({ key, name, input, result, startedAt }: ToolItem): Letter[] {
  // One that is still on its way may yet be refused.
  if (name !== SEND_MESSAGE || result?.status !== "success" || typeof input.text !== "string") return [];
  const { session } = (result.data ?? {}) as { readonly session?: LetterSession };
  return [{ kind: "sent", key, text: input.text, ...(session ? { session } : {}), live: startedAt !== undefined }];
}

/** The conversation as the two of them have it. */
export const lettersOf = (items: ReadonlyArray<Item>): Letter[] =>
  items.flatMap((item): Letter[] => {
    if (item.kind === "tool") return sentBy(item);
    if (item.kind === "note") return [{ kind: "note", key: item.key, item }];
    // What it was told of its sessions, or put on the clock itself, isn't the person's.
    return item.kind === "user" && !item.event && !item.indirect ? [{ kind: "said", key: item.key, item }] : [];
  });

const SEEN = "mitt:partner-seen";

/** How many of its messages came since the person last looked, on this browser. */
function useUnread(sent: number, { ready, isOpen }: { readonly ready: boolean; readonly isOpen: boolean }): number {
  const [seen, setSeen] = useState<number>();
  useEffect(() => {
    if (!ready) return;
    const look = () => {
      const kept = localStorage.getItem(SEEN);
      // On a browser that never showed them, what there is already isn't news.
      const looking = kept === null || (isOpen && document.visibilityState === "visible");
      if (looking && kept !== String(sent)) localStorage.setItem(SEEN, String(sent));
      setSeen(looking ? sent : Number(kept));
    };
    look();
    document.addEventListener("visibilitychange", look);
    window.addEventListener("storage", look);
    return () => {
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("storage", look);
    };
  }, [sent, ready, isOpen]);
  return seen === undefined ? 0 : Math.max(0, sent - seen);
}

export interface Partner {
  /** Undefined until the daemon answered; null for a daemon that has none. */
  readonly view: PartnerView | null | undefined;
  readonly letters: ReadonlyArray<Letter>;
  readonly loading: boolean;
  readonly problem: string | undefined;
  readonly busy: boolean;
  /** How many of its messages the person hasn't seen. */
  readonly unread: number;
  readonly send: (text: string) => void;
  readonly stop: () => void;
  readonly change: (change: PartnerChange) => Promise<void>;
}

/** The conversation with it, followed all the time the page is open. */
export function usePartner(hub: EventHub, { isOpen, onUnsent }: { readonly isOpen: boolean; readonly onUnsent: (message: Unsent) => void }): Partner {
  const [view, setView] = useState<PartnerView | null>();
  const known = useRef(false);
  const read = useCallback(() => {
    api.partner().then(
      (next) => {
        known.current = true;
        setView(next);
      },
      // One that was there is still there when the daemon doesn't answer for a moment.
      () => !known.current && setView(null),
    );
  }, []);
  useEffect(() => {
    read();
    return hub.onReset(read);
  }, [read, hub]);

  const threadId = view?.threadId;
  const place = useMemo<Place>(() => (threadId ? { kind: "session", projectId: AGENT, sessionId: threadId } : { kind: "home" }), [threadId]);
  // It may have changed what it goes by, when it was asked to.
  const { state, controller } = useConversation(place, hub, { onCreated: () => undefined, onSettled: read, onUnsent });
  const letters = useMemo(() => lettersOf(state.items), [state.items]);
  const ready = state.id !== null && !state.loading;
  const unread = useUnread(useMemo(() => letters.filter(({ kind }) => kind === "sent").length, [letters]), { ready, isOpen });

  return {
    view,
    letters,
    loading: !ready,
    problem: state.error,
    busy: state.running,
    unread,
    send: useCallback((text) => {
      // Without its thread a message would begin a session.
      if (controller.current?.id) void controller.current.send(text, "build");
    }, [controller]),
    stop: useCallback(() => void controller.current?.stop(), [controller]),
    change: useCallback(async (change) => setView(await api.setPartner(change)), []),
  };
}
