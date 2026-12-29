import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import type { Attachment } from "./attachments";
import { useConversation } from "./chat";
import type { ConversationState, Unsent } from "./conversation";
import { driverOf } from "./drivers";
import type { EventHub } from "./hub";
import type { Output } from "./results";
import type { Place } from "./routes";
import type { SuggestedServer } from "./setup";
import { suggestedBy } from "./suggested-server";
import { terminalFetch } from "./terminals";
import { isWaiting, type Item, type NoteItem, type TextItem, type ToolItem, type UserItem } from "./timeline";
import type { ListedSession, Thinking } from "./types";

// The person's own agent. It has one conversation, of which the page shows
// what the two of them say to each other: the person's messages, what the agent
// sent them, and what it opened for them. When a turn had neither of these, its
// last words are its message. The rest is that it is busy.

/** What it is called in the daemon (mitt/src/protocol.ts). */
const AGENT = "partner";
const SEND_MESSAGE = "send_message";
const OPEN_TERMINAL = "glove_terminal_open";
/** Its last words in a turn that the person needn't know of. */
const NOTHING_TO_TELL = /^\(?nothing\)?\.?$/i;
/** The notes that send it back within a turn, for want of an answer or for a link that leads nowhere. Any other begins one. */
const UNANSWERED = "unanswered";
const DEAD_LINK = "dead-link";

export interface PartnerView {
  readonly threadId: string;
  readonly name: string;
  /** What it calls the person. */
  readonly person?: string;
  readonly timeZone: string;
  /** When the morning brief comes: "08:00". */
  readonly brief: string;
  readonly briefOn: boolean;
  /** `provider/model`, when it has one of its own. Otherwise it goes by the one for new sessions, as with `thinking`. */
  readonly model?: string;
  readonly thinking?: Thinking;
  readonly initiative: Initiative;
  /** Whether it answers what its sessions ask when that is plainly what the person wants. */
  readonly answers: boolean;
  /** How the person wants it to work, in their words. */
  readonly instructions?: string;
}

/** What it does once something is done: takes the next step by itself, offers it, or neither. */
export type Initiative = "act" | "offer" | "none";

/** One of the short entries it keeps of the person. */
export interface Remembered {
  readonly id: string;
  readonly section: string;
  readonly title?: string;
  readonly content: string;
  readonly updatedAt: string;
}

/** `null` goes back to the default. */
export interface PartnerChange {
  readonly name?: string;
  readonly person?: string | null;
  readonly timeZone?: string;
  readonly brief?: string;
  readonly briefOn?: boolean;
  readonly model?: string | null;
  readonly thinking?: Thinking | null;
  readonly initiative?: Initiative;
  readonly answers?: boolean;
  readonly instructions?: string | null;
}

/** A session one of its messages is about. */
export interface LetterSession {
  readonly projectId: string;
  readonly id: string;
  readonly title?: string;
}

/** An approval it asked the person for, and why the session asks. */
export interface LetterAsk {
  readonly id: string;
  readonly reason?: string;
}

export type Letter =
  | { readonly kind: "said"; readonly key: string; readonly item: UserItem }
  | {
      readonly kind: "sent";
      readonly key: string;
      readonly text: string;
      readonly session?: LetterSession;
      /** What that session made, which came with it. */
      readonly files: ReadonlyArray<Output>;
      /** What that session waited for then. */
      readonly asks: ReadonlyArray<LetterAsk>;
      /** What that session's project may not run then, by its trust keys. */
      readonly untrusted: ReadonlyArray<string>;
      readonly live: boolean;
    }
  | {
      /** Something to look at, choose from or fill in. */
      readonly kind: "terminal";
      readonly key: string;
      /** Where the daemon has it. */
      readonly url: string;
      /** What it was called when it was opened. */
      readonly title?: string;
      readonly live: boolean;
    }
  /** An MCP server for them to add. */
  | { readonly kind: "server"; readonly key: string; readonly suggested: SuggestedServer; readonly live: boolean }
  | { readonly kind: "note"; readonly key: string; readonly item: NoteItem };

function sentBy({ key, name, input, result, startedAt }: ToolItem): Letter[] {
  // One that is still on its way may yet be refused.
  if (name !== SEND_MESSAGE || result?.status !== "success" || typeof input.text !== "string") return [];
  const { session, files = [], asks = [], untrusted = [] } = (result.data ?? {}) as {
    readonly session?: LetterSession;
    readonly files?: ReadonlyArray<Output>;
    readonly asks?: ReadonlyArray<LetterAsk>;
    readonly untrusted?: ReadonlyArray<{ readonly key: string }>;
  };
  return [{ kind: "sent", key, text: input.text, ...(session ? { session } : {}), files, asks, untrusted: untrusted.map((item) => item.key), live: startedAt !== undefined }];
}

function openedBy({ key, input, result, startedAt }: ToolItem): Letter[] {
  const { terminal } = (result?.status === "success" ? result.renderData ?? {} : {}) as { readonly terminal?: { readonly url: string } };
  return terminal ? [{ kind: "terminal", key, url: terminal.url, ...(typeof input.title === "string" ? { title: input.title } : {}), live: startedAt !== undefined }] : [];
}

function lettersBy(tool: ToolItem): Letter[] {
  const suggested = suggestedBy(tool);
  if (suggested) return [{ kind: "server", key: tool.key, suggested, live: tool.startedAt !== undefined }];
  return tool.name === OPEN_TERMINAL ? openedBy(tool) : sentBy(tool);
}

/** The last words of every turn that put nothing before the person: those are its message, so none is lost for not being sent. */
function lastWordsOf(items: ReadonlyArray<Item>, running: boolean): ReadonlySet<Item> {
  const found = new Set<Item>();
  let told = false;
  let words: TextItem | undefined;
  /** What it had said before it was asked for an answer, which it had given. */
  let answer: TextItem | undefined;
  const end = () => {
    const last = answer ?? words;
    if (!told && last && !NOTHING_TO_TELL.test(last.text.trim())) found.add(last);
    told = false;
    words = answer = undefined;
  };
  for (const item of items) {
    if (item.kind === "text") words = item;
    else if (item.kind === "tool") {
      words = undefined;
      told ||= lettersBy(item).length > 0;
    } else if (item.kind === "mitt-note" && item.note.kind === UNANSWERED) answer ??= words;
    else if (item.kind === "mitt-note" && item.note.kind === DEAD_LINK) words = undefined;
    else if (item.kind === "mitt-note" || (item.kind === "user" && !isWaiting(item))) end();
  }
  // Until the turn is over there may be more to come.
  if (!running) end();
  return found;
}

const saidBy = ({ key, text, streaming }: TextItem): Letter => ({ kind: "sent", key, text, files: [], asks: [], untrusted: [], live: streaming !== undefined });

type FromIt = Extract<Letter, { kind: "sent" | "terminal" | "server" }>;
/** Whether it is from the agent, for the person to see. */
export const isFromIt = (letter: Letter): letter is FromIt => letter.kind === "sent" || letter.kind === "terminal" || letter.kind === "server";

/** One of its own, where there is only room for words. */
export function wordsOf(letter: FromIt): string {
  if (letter.kind === "sent") return letter.text;
  return letter.kind === "terminal" ? (letter.title ?? "Something for you to look at") : `${letter.suggested.name}, for you to add`;
}

/** The conversation as the two of them have it. `running`: a turn is under way. */
export function lettersOf(items: ReadonlyArray<Item>, running = false): Letter[] {
  const lastWords = lastWordsOf(items, running);
  return items.flatMap((item): Letter[] => {
    if (item.kind === "tool") return lettersBy(item);
    if (item.kind === "text") return lastWords.has(item) ? [saidBy(item)] : [];
    if (item.kind === "note") return [{ kind: "note", key: item.key, item }];
    // What it was told of its sessions, or put on the clock itself, isn't the person's.
    return item.kind === "user" && !item.event && !item.indirect ? [{ kind: "said", key: item.key, item }] : [];
  });
}

const DOING: Readonly<Record<string, string>> = {
  [SEND_MESSAGE]: "Writing to you",
  [OPEN_TERMINAL]: "Putting something together for you",
  glove_terminal_update: "Changing what it showed you",
  glove_terminal_check: "Looking at what you chose",
  glove_terminal_answer: "Filling in what you said",
  mitt_projects: "Looking at your projects",
  mitt_start: "Giving a session its work",
  mitt_send: "Writing to a session",
  mitt_look: "Looking at a session",
  mitt_read: "Reading what a session did",
  mitt_output: "Reading what a session made",
  mitt_answer: "Answering a session",
  mitt_stop: "Stopping a session",
  find_servers: "Looking for a server",
  suggest_server: "Getting a server ready for you",
  repositories: "Looking at your repositories",
  open_repository: "Getting a repository",
  remind: "Putting it on the clock",
  reminders: "Looking at your reminders",
  forget_reminder: "Taking it off the clock",
  set_preferences: "Changing what it goes by",
  glove_context_set: "Making a note",
  glove_context_unset: "Forgetting a note",
};

/** What it is at, for as long as it is busy. */
export function doingOf(items: ReadonlyArray<Item>): string {
  const last = items[items.length - 1];
  return (last?.kind === "tool" && !last.result && DOING[last.name]) || "Thinking";
}

/** The sessions at work for it, but for those its messages show since the person last wrote. */
export function workingFor(name: string, sessions: ReadonlyArray<ListedSession>, letters: ReadonlyArray<Letter>): ListedSession[] {
  const latest = letters.slice(letters.findLastIndex(({ kind }) => kind === "said") + 1);
  const shown = new Set(latest.map((letter) => (letter.kind === "sent" ? letter.session?.id : undefined)));
  return sessions.filter(({ id, running, settings }) => running && driverOf(settings) === name && !shown.has(id));
}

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
  readonly state: ConversationState;
  readonly loading: boolean;
  /** How many of its messages the person hasn't seen. */
  readonly unread: number;
  readonly send: (text: string, attachments: ReadonlyArray<Attachment>) => void;
  readonly stop: () => void;
  /** How what it opened is read and answered. */
  readonly terminals: typeof fetch;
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
  const letters = useMemo(() => lettersOf(state.items, state.running), [state.items, state.running]);
  const ready = state.id !== null && !state.loading;
  const unread = useUnread(useMemo(() => letters.filter(isFromIt).length, [letters]), { ready, isOpen });

  return {
    view,
    letters,
    state,
    loading: !ready,
    unread,
    send: useCallback((text, attachments) => {
      // Without its thread a message would begin a session.
      if (controller.current?.id) void controller.current.send(text, "build", { attachments, keep: true });
    }, [controller]),
    stop: useCallback(() => void controller.current?.stop(), [controller]),
    terminals: useMemo(() => terminalFetch(hub), [hub]),
    change: useCallback(async (change) => setView(await api.setPartner(change)), []),
  };
}
