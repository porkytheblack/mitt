import { PERSON_SOURCE } from "./api";
import { messageItem, waitingLast, type Item, type NoticeItem, type UserItem } from "./timeline";
import type { ContentPart, MittEvent, Run } from "./types";

// Messages Mitt hasn't read yet. One sent while it works either joins the
// work, which reads it at its next step, or waits in line with a run of its
// own. Work that ends before it has read one leaves it to the next run, which
// starts for it; should that fail first, the message is left for the run after
// it, whatever begins that. Work that is stopped drops what it hadn't read, and
// a hook of the person's may refuse one, which nothing reads then.

/** Written on this page, so it can go back to the box it came from. */
export const isOurs = ({ key }: Item): boolean => key.startsWith("u:");

/** What the daemon says once somebody took a message back: which one, or without an id that of the run it comes from. */
export const TAKEN_BACK = "message.taken-back";

/** The event a message was sent in, while Mitt hasn't read it. */
export const unreadEvent = (item: Item): string | undefined => (item.kind === "user" ? (item.joining ?? item.left) : undefined);

/** With a run of its own a message is no longer part of the work it was sent into; it waits only while other work goes on. */
const withItsRun = (item: UserItem, queued: boolean): UserItem => ({ ...item, queued, joined: undefined, joining: undefined, left: undefined });

const change = (items: ReadonlyArray<Item>, key: string, to: (item: UserItem) => UserItem): Item[] =>
  items.map((item) => (item.kind === "user" && item.key === key ? to(item) : item));

/** The run this message waited for has begun. */
export const begun = (items: ReadonlyArray<Item>, key: string): Item[] => change(items, key, (item) => withItsRun(item, false));

/** The messages sent into the work that wait no longer now, by the events they came in: Mitt read them, or a hook refused one. */
export function settledBy({ type, data }: MittEvent): ReadonlyArray<unknown> | undefined {
  if (type === "agent.event_injected") return Array.isArray(data.ids) ? data.ids : [];
  return type === "agent.mitt.prompt.blocked" && data.messageId !== undefined ? [data.messageId] : undefined;
}

/** These messages sent into the work wait no longer. */
export const settled = (items: ReadonlyArray<Item>, events: ReadonlyArray<unknown>): Item[] =>
  items.map((item) => (unreadEvent(item) !== undefined && events.includes(unreadEvent(item)) ? { ...item, joining: undefined, left: undefined } : item));

/** Without the message sent into the work that this event says was taken back. */
export const withoutTaken = (items: ReadonlyArray<Item>, { type, data }: MittEvent): ReadonlyArray<Item> =>
  type === TAKEN_BACK && data.messageId !== undefined ? items.filter((item) => unreadEvent(item) !== data.messageId) : items;

/** The run that this message began failed before it had read anything: it is left for the next one, with what was sent in after it. */
export const leftOver = (items: ReadonlyArray<Item>, key: string | undefined): Item[] =>
  items.map((item) =>
    item.kind === "user" && (item.key === key || item.joining !== undefined) ? { ...item, joined: undefined, joining: undefined, left: item.joining ?? item.key.slice(2) } : item);

/**
 * What a run's hooks refused, each message with why. The transcript has none
 * of it, so the page keeps it at the end of the thread. A run that read no
 * message at all has no turn there either: then all it reported comes along.
 */
export function refusedIn(items: ReadonlyArray<Item>, { runId, userKey, hasRead }: { readonly runId: string; readonly userKey?: string; readonly hasRead: boolean }): Item[] {
  const reported = items.filter((item): item is NoticeItem => item.kind === "notice" && item.runId === runId);
  const refusals = reported.flatMap(({ notice }) => (notice.kind === "prompt-blocked" ? [notice] : []));
  if (refusals.length === 0) return [];
  const keys = new Set(refusals.flatMap(({ messageId }) => (messageId === undefined ? [] : [`u:${messageId}`, `q:${messageId}`])));
  if (userKey && !hasRead) keys.add(userKey);
  return items.filter((item) => (item.kind === "user" ? keys.has(item.key) : item.kind === "notice" && item.runId === runId && (!hasRead || item.notice.kind === "prompt-blocked")));
}

/** A message somebody sent into the work from elsewhere, as it came in: what the event says of it is how it begins. */
export function joinedFrom(items: ReadonlyArray<Item>, { id, source, disposition, preview }: Readonly<Record<string, unknown>>): ReadonlyArray<Item> {
  if (source !== PERSON_SOURCE || disposition !== "queued" || typeof id !== "string" || typeof preview !== "string") return items;
  const key = `q:${id}`;
  if (items.some((item) => item.key === key || unreadEvent(item) === id)) return items;
  // Where the beginning ends within what stands for a file, that isn't shown half.
  const { item } = messageItem(key, preview.replace(/<attachment\b[^>]*$/, "…"));
  return item ? waitingLast([...items, { ...item, joined: true, joining: id }]) : items;
}

/** Foundry writes the message of a run that a late one with files started as the JSON of its parts. */
function partsIn(message: unknown): ReadonlyArray<ContentPart> | undefined {
  if (typeof message !== "string" || !message.startsWith('[{"type":')) return Array.isArray(message) ? message : undefined;
  try {
    return JSON.parse(message) as ContentPart[];
  } catch {
    return [];
  }
}

/** What begins a run besides a message to it: an event sent to the conversation, the clock, and an answer on a terminal. */
const INDIRECT: ReadonlySet<string> = new Set(["agent-message", "activation", "terminal"]);

/** A message as it was sent: its text, and the files and pictures that came with it. */
export function messageAsSent(key: string, message: unknown): UserItem | undefined {
  const parts = partsIn(message);
  const text = parts ? parts.flatMap((part) => (part.type === "text" && part.text ? [part.text] : [])).join("\n") : message;
  if (typeof text !== "string" || !(text || parts?.length)) return undefined;
  return messageItem(key, text, parts).item;
}

/** A run's message as an item. */
function sentWith(run: Run): UserItem | undefined {
  const item = messageAsSent(`q:${run.id}`, run.input?.message);
  return item && INDIRECT.has(run.input?.source?.kind ?? "") ? { ...item, indirect: true } : item;
}

/** Whether a run was begun by messages that had come too late for the work before it. */
export const cameLate = (run: Run): boolean => run.input?.source?.kind === "agent-message";

/**
 * The thread with the message a run works on, or will. One the run has read
 * is anywhere in the thread, as the transcript has it; one it hasn't is after
 * everything Mitt said and did, if it was sent from here, and new if it was
 * sent from elsewhere.
 */
export function withMessageOf(run: Run, items: ReadonlyArray<Item>, { hasRead, queued }: { readonly hasRead: boolean; readonly queued: boolean }): { items: ReadonlyArray<Item>; key?: string } {
  // Messages that missed the work they were sent into start a run together, begun with the first.
  const missed = cameLate(run) ? items.find((item) => unreadEvent(item) !== undefined) : undefined;
  if (missed) return { items: change(items, missed.key, (item) => ({ ...item, joined: undefined })), key: missed.key };
  const sent = sentWith(run);
  if (!sent) return { items };
  const answered = hasRead ? -1 : items.findLastIndex((item) => item.kind === "text" || item.kind === "tool");
  const known = items.findLast((item, index): item is UserItem => index > answered && item.kind === "user" && item.text === sent.text);
  if (known) return { items: hasRead ? items : change(items, known.key, (item) => withItsRun(item, queued)), key: known.key };
  return { items: [...items, withItsRun(sent, queued)], key: sent.key };
}

/** Whether this message has what was sent in it: several that are read at once become one. */
const holds = (item: Item, { text, attachments = [] }: UserItem): boolean =>
  item.kind === "user" && item.text.includes(text) && attachments.every(({ name }) => item.attachments?.some((there) => there.name === name));

/**
 * The transcript's thread, with the messages it doesn't have yet: those being
 * sent, and those sent into the work that Mitt hasn't read. "Go on" may have
 * been said before, so one counts as there when it is there as many times.
 */
export function withUnread(stored: ReadonlyArray<Item>, shown: ReadonlyArray<Item>, sending: ReadonlySet<string>): Item[] {
  const times = (items: ReadonlyArray<Item>, sent: UserItem) => items.filter((item) => holds(item, sent)).length;
  const isMissing = (item: Item) => item.kind === "user" && (sending.has(item.key) || (unreadEvent(item) !== undefined && times(stored, item) < times(shown, item)));
  return [...stored, ...shown.filter(isMissing)];
}
