import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, titleFrom } from "./api";
import { splitAttachments, type Attachment } from "./attachments";
import { useConversation } from "./chat";
import type { ConversationState, Unsent } from "./conversation";
import { driverOf, startedIn } from "./drivers";
import type { EventHub } from "./hub";
import { useUnread, type Unread } from "./partner-unread";
import type { Output } from "./results";
import type { Place } from "./routes";
import type { SuggestedServer } from "./setup";
import { suggestedBy } from "./suggested-server";
import { terminalFetch } from "./terminals";
import { fromTranscript, isWaiting, unescapeXml, type Item, type NoteItem, type TextItem, type ToolItem, type UserItem } from "./timeline";
import { isTurnNews, type ListedSession, type Thinking } from "./types";
import type { Withdrawing } from "./withdrawing";

// The person's own agent. Of a conversation with it the page shows what the two
// of them say to each other: the person's messages, what the agent sent them,
// and what it opened for them. When a turn had neither of these, its last words
// are its message, and what the person says is never left without an answer that
// it wrote. The rest is that it is busy. The person can begin a new
// conversation; what it remembers, its reminders and its sessions are the same
// in all of them.

/** What it is called in the daemon (mitt/src/protocol.ts). */
const AGENT = "partner";
const SEND_MESSAGE = "send_message";
const OPEN_TERMINAL = "glove_terminal_open";
const MESSAGE_AGENT = "message_agent";
/** Its last words in a turn that the person needn't know of. */
const NOTHING_TO_TELL = /^(?:\(?nothing\)?\.?)?$/i;
/** The notes that send it back within a turn, for want of an answer or for a link that leads nowhere. Any other begins one. */
const UNANSWERED = "unanswered";
const DEAD_LINK = "dead-link";
/** The note that the person asked it to try again, which begins a turn as a message would. */
const AGAIN = "again";

/** One of the conversations with it. */
export interface PartnerThread {
  readonly id: string;
  /** What the person said first in it. */
  readonly title?: string;
  readonly createdAt: string;
  /** When its latest turn began. */
  readonly updatedAt: string;
  readonly running: boolean;
}

export interface PartnerView {
  /** The conversation the person was in last. */
  readonly threadId: string;
  /** All of them, the latest first. An older daemon has one, and doesn't tell. */
  readonly threads?: ReadonlyArray<PartnerThread>;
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
  /** Whether the agents of the person's other profiles and it can write each other. Absent from an older daemon. */
  readonly others?: boolean;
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

const NO_THREADS: ReadonlyArray<PartnerThread> = [];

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
  readonly others?: boolean;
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

/** The agent of another profile. */
export interface OtherAgent {
  readonly name: string;
  /** The profile's id, and what the person calls it. */
  readonly profile: string;
  readonly in: string;
}

export type Letter =
  | { readonly kind: "said"; readonly key: string; readonly item: UserItem }
  | {
      readonly kind: "sent";
      readonly key: string;
      readonly text: string;
      readonly session?: LetterSession;
      /** What came with it: that session's, or its own, */
      readonly files: ReadonlyArray<Output>;
      /** which the daemon keeps with this thread. */
      readonly keptIn?: string;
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
  /** What it and the agent of another profile wrote each other, which the person can read along with. */
  | {
      readonly kind: "between";
      readonly key: string;
      readonly way: "to" | "from";
      readonly other: OtherAgent;
      readonly text: string;
      /** What went along, by name. */
      readonly files: ReadonlyArray<string>;
      readonly live: boolean;
    }
  /** An MCP server for them to add. */
  | { readonly kind: "server"; readonly key: string; readonly suggested: SuggestedServer; readonly live: boolean }
  | { readonly kind: "note"; readonly key: string; readonly item: NoteItem };

function sentBy({ key, name, input, result, startedAt }: ToolItem): Letter[] {
  // One that is still on its way may yet be refused.
  if (name !== SEND_MESSAGE || result?.status !== "success" || typeof input.text !== "string") return [];
  const { session, files = [], keptIn = session?.id, asks = [], untrusted = [] } = (result.data ?? {}) as {
    readonly session?: LetterSession;
    readonly files?: ReadonlyArray<Output>;
    readonly keptIn?: string;
    readonly asks?: ReadonlyArray<LetterAsk>;
    readonly untrusted?: ReadonlyArray<{ readonly key: string }>;
  };
  return [{ kind: "sent", key, text: input.text, ...(session ? { session } : {}), files, ...(keptIn ? { keptIn } : {}), asks, untrusted: untrusted.map((item) => item.key), live: startedAt !== undefined }];
}

function openedBy({ key, input, result, startedAt }: ToolItem): Letter[] {
  const { terminal } = (result?.status === "success" ? result.renderData ?? {} : {}) as { readonly terminal?: { readonly url: string } };
  return terminal ? [{ kind: "terminal", key, url: terminal.url, ...(typeof input.title === "string" ? { title: input.title } : {}), live: startedAt !== undefined }] : [];
}

/** What it wrote to another agent, once that has it. */
function writtenBy({ key, input, result, startedAt }: ToolItem): Letter[] {
  const to = (result?.status === "success" ? result.data : undefined) as (OtherAgent & { readonly files?: ReadonlyArray<string> }) | undefined;
  if (!to || typeof input.message !== "string") return [];
  return [{ kind: "between", key, way: "to", other: { name: to.name, profile: to.profile, in: to.in }, text: input.message, files: to.files ?? [], live: startedAt !== undefined }];
}

/** How the daemon hands it what another agent wrote (mitt/src/partner/others.ts). */
const FROM_AGENT = /<from-agent profile="([^"]*)" in="([^"]*)" name="([^"]*)" conversation="[^"]*">\n([\s\S]*?)\n<\/from-agent>/g;

/** What other agents wrote to it, among the things it was told. */
function heardIn({ key, text }: UserItem): Letter[] {
  return [...text.matchAll(FROM_AGENT)].map(([, profile = "", where = "", name = "", words = ""], index) => {
    const { text: said, attachments } = splitAttachments(words);
    return { kind: "between", key: `${key}.${index}`, way: "from", other: { name: unescapeXml(name), profile: unescapeXml(profile), in: unescapeXml(where) }, text: said, files: attachments.map((file) => file.name), live: false };
  });
}

/** What a call put before the person. */
function lettersBy(tool: ToolItem): Letter[] {
  const suggested = suggestedBy(tool);
  if (suggested) return [{ kind: "server", key: tool.key, suggested, live: tool.startedAt !== undefined }];
  return tool.name === OPEN_TERMINAL ? openedBy(tool) : sentBy(tool);
}

/** What the person wrote themselves, not what the agent was told of its sessions or had put on the clock. */
const isTheirs = ({ event, indirect }: UserItem): boolean => !event && !indirect;
/** Whether they wait for an answer to it, as they do to what they chose on a terminal. */
const isAsked = (item: UserItem): boolean => isTheirs(item) || item.tap === true;

/**
 * The last words of every turn that put nothing before the person: those are
 * its message, so none is lost for not being sent. One that answers the person
 * and ends without a word for them has the last thing it wrote on the way.
 */
function lastWordsOf(items: ReadonlyArray<Item>, running: boolean): ReadonlySet<Item> {
  const found = new Set<Item>();
  /** The person said something, and has had nothing since. */
  let asked = false;
  let told = false;
  /** What it wrote after all it did. */
  let words: TextItem | undefined;
  /** What it wrote last, whatever it did then. */
  let written: TextItem | undefined;
  /** What it had said before it was asked for an answer, which it had given. */
  let answer: TextItem | undefined;
  const end = () => {
    const last = answer ?? words ?? (asked ? written : undefined);
    if (!told && last) found.add(last);
    asked &&= !told && !last;
    told = false;
    words = written = answer = undefined;
  };
  for (const item of items) {
    if (item.kind === "text") {
      words = NOTHING_TO_TELL.test(item.text.trim()) ? undefined : item;
      written = words ?? written;
    } else if (item.kind === "tool") {
      words = undefined;
      told ||= lettersBy(item).length > 0;
    } else if (item.kind === "mitt-note" && item.note.kind === UNANSWERED) answer ??= words;
    else if (item.kind === "mitt-note" && item.note.kind === DEAD_LINK) words = written = undefined;
    else if (item.kind === "mitt-note") {
      end();
      asked ||= item.note.kind === AGAIN;
    } else if (item.kind === "user" && !isWaiting(item)) {
      end();
      asked ||= isAsked(item);
    }
  }
  // Until the turn is over there may be more to come.
  if (!running) end();
  return found;
}

const saidBy = ({ key, text, streaming }: TextItem): Letter => ({ kind: "sent", key, text, files: [], asks: [], untrusted: [], live: streaming !== undefined });

export type FromIt = Extract<Letter, { kind: "sent" | "terminal" | "server" }>;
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
    if (item.kind === "tool") return item.name === MESSAGE_AGENT ? writtenBy(item) : lettersBy(item);
    if (item.kind === "text") return lastWords.has(item) ? [saidBy(item)] : [];
    if (item.kind === "note") return [{ kind: "note", key: item.key, item }];
    if (item.kind !== "user" || item.indirect) return [];
    // What it was told of its sessions, or put on the clock itself, isn't the person's.
    return isTheirs(item) ? [{ kind: "said", key: item.key, item }] : heardIn(item);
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
  [MESSAGE_AGENT]: "Writing to another agent of yours",
  look_in_on_agent: "Looking in on another agent of yours",
  look_at_picture: "Looking at a picture",
  make_picture: "Making a picture",
  make_video: "Making a video",
  make_speech: "Recording it aloud",
  transcribe: "Listening to a recording",
  glove_invoke_subagent: "Waiting for a helper",
  glove_context_set: "Making a note",
  glove_context_unset: "Forgetting a note",
};

/** What it is at, for as long as it is busy. */
export function doingOf(items: ReadonlyArray<Item>): string {
  const last = items[items.length - 1];
  if (last?.kind === "notice" && last.notice.kind === "retry") return "Trying to reach its model again";
  return (last?.kind === "tool" && !last.result && DOING[last.name]) || "Thinking";
}

/** What it wrote last, once that is whole. */
export function lastLetterOf(letters: ReadonlyArray<Letter>): { readonly key: string; readonly text: string } | undefined {
  const last = letters.findLast(isFromIt);
  return last && { key: last.key, text: wordsOf(last) };
}

/** Whether it started a session, in this conversation if one is named. Sessions from before there were several only have its name. */
export function isItsSession({ settings }: Pick<ListedSession, "settings">, { name, threads = NO_THREADS }: Pick<PartnerView, "name" | "threads">, threadId?: string): boolean {
  const from = startedIn(settings);
  if (from === undefined) return driverOf(settings) === name;
  return threadId === undefined ? threads.some(({ id }) => id === from) : from === threadId;
}

/** The sessions at work for a conversation, but for those its messages show since the person last wrote. */
export function workingFor(its: Pick<PartnerView, "name" | "threads">, threadId: string, sessions: ReadonlyArray<ListedSession>, letters: ReadonlyArray<Letter>): ListedSession[] {
  const latest = letters.slice(letters.findLastIndex(({ kind }) => kind === "said") + 1);
  const shown = new Set(latest.map((letter) => (letter.kind === "sent" ? letter.session?.id : undefined)));
  return sessions.filter((session) => session.running && !shown.has(session.id) && isItsSession(session, its, threadId));
}

/** The last message about each session, by the session's id: that one shows how it stands. */
export const lastAbout = (letters: ReadonlyArray<Letter>): ReadonlyMap<string, string> =>
  new Map(letters.flatMap((letter) => (letter.kind === "sent" && letter.session ? [[letter.session.id, letter.key] as const] : [])));

/** Nothing was ever said in it. */
const isUnused = ({ createdAt, updatedAt }: PartnerThread): boolean => createdAt === updatedAt;

/** The conversations to choose from: those that something was said in, and the one on the page. */
export const conversationsIn = (threads: ReadonlyArray<PartnerThread>, shownId: string): PartnerThread[] => threads.filter((thread) => thread.id === shownId || !isUnused(thread));

/** What a conversation goes by. The one on the page has its first words before the daemon tells of them. */
export function titleIn(thread: PartnerThread | undefined, letters?: ReadonlyArray<Letter>): string {
  const first = letters?.find((letter) => letter.kind === "said");
  const said = first?.item.text || first?.item.attachments?.map(({ name }) => name).join(", ");
  if (thread?.title) return thread.title;
  if (said) return titleFrom(said);
  const from = letters?.find((letter) => letter.kind === "between" && letter.way === "from");
  if (from?.kind === "between") return titleFrom(`From ${from.other.name} in ${from.other.in}`);
  return letters?.length || (thread && !isUnused(thread)) ? "Untitled conversation" : "New conversation";
}

/** Its messages in a conversation that isn't on the page. */
const readFromIt = async (threadId: string): Promise<FromIt[]> => lettersOf(fromTranscript((await api.transcript(AGENT, threadId)).messages)).filter(isFromIt);

/** Run events come in bursts; what it has is read once per burst. */
const SETTLE_MS = 250;

export interface Partner {
  /** Undefined until the daemon answered; null for a daemon that has none. */
  readonly view: PartnerView | null | undefined;
  /** The conversation on the page. */
  readonly threadId: string | undefined;
  readonly letters: ReadonlyArray<Letter>;
  readonly state: ConversationState;
  readonly loading: boolean;
  /** Its messages that the person hasn't seen. */
  readonly unread: Unread;
  /** Goes to another conversation: a new one, unless told which. */
  readonly open: (threadId?: string) => void;
  readonly send: (text: string, attachments: ReadonlyArray<Attachment>) => void;
  /** Brings its last message that wasn't read back to the box; false when there is none. */
  readonly recall: () => boolean;
  /** Takes back messages it hasn't read. */
  readonly withdrawing: Withdrawing;
  readonly stop: () => void;
  /** Has it try again: now, if it waits for its model, or where it was cut off. */
  readonly again: () => void;
  /** How what it opened is read and answered. */
  readonly terminals: typeof fetch;
  readonly change: (change: PartnerChange) => Promise<void>;
}

/** The person's own agent, and the conversation with it that they are in, followed all the time the page is open. */
export function usePartner(hub: EventHub, { isOpen, onUnsent }: { readonly isOpen: boolean; readonly onUnsent: (message: Unsent) => void }): Partner {
  const [view, setView] = useState<PartnerView | null>();
  // Where this page is. In another tab the person may have gone elsewhere since.
  const [threadId, setThreadId] = useState<string>();
  const known = useRef(false);
  const read = useCallback(() => {
    api.partner().then(
      (next) => {
        known.current = true;
        setView(next);
        setThreadId((at) => at ?? next.threadId);
      },
      // One that was there is still there when the daemon doesn't answer for a moment.
      () => !known.current && setView(null),
    );
  }, []);
  // A turn may have changed what it goes by, when it was asked to, and moves its conversation up the list.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    read();
    const offEvents = hub.subscribe((event) => {
      // A thread's time moves on a moment after its turn ends.
      if (event.data.agentId !== AGENT || !(isTurnNews(event.type) || event.type === "conversation.updated")) return;
      clearTimeout(timer);
      timer = setTimeout(read, SETTLE_MS);
    });
    const offReset = hub.onReset(read);
    return () => {
      clearTimeout(timer);
      offEvents();
      offReset();
    };
  }, [read, hub]);

  /** Counts the times the person went somewhere: an answer that comes after the next one is late. */
  const went = useRef(0);
  const open = useCallback((to?: string) => {
    const time = ++went.current;
    if (to) setThreadId(to);
    api.openPartner(to).then(
      (next) => {
        if (time !== went.current) return;
        setView(next);
        setThreadId(next.threadId);
      },
      // Without the daemon there is no new one; the page says that it is away.
      () => undefined,
    );
  }, []);

  const place = useMemo<Place>(() => (threadId ? { kind: "session", projectId: AGENT, sessionId: threadId } : { kind: "home" }), [threadId]);
  const { state, controller, recall, withdrawing } = useConversation(place, hub, { onCreated: () => undefined, onSettled: () => undefined, onUnsent });
  const letters = useMemo(() => lettersOf(state.items, state.running), [state.items, state.running]);
  // Just after the person went to another, the last one is still here.
  const ready = threadId !== undefined && state.id === threadId && !state.loading;
  const sent = useMemo(() => letters.filter(isFromIt).length, [letters]);
  const unread = useUnread(view?.threads ?? NO_THREADS, { id: threadId, sent, ready, isOpen }, readFromIt);

  return {
    view,
    threadId,
    letters,
    state,
    loading: !ready,
    unread,
    open,
    send: useCallback((text, attachments) => {
      // Without its thread a message would begin a session.
      if (controller.current?.id) void controller.current.send(text, "build", { attachments, keep: true });
    }, [controller]),
    recall,
    withdrawing,
    stop: useCallback(() => void controller.current?.stop(), [controller]),
    again: useCallback(() => void controller.current?.again(), [controller]),
    terminals: useMemo(() => terminalFetch(hub), [hub]),
    change: useCallback(async (change) => setView(await api.setPartner(change)), []),
  };
}
