import { useCallback, useEffect, useMemo, useState } from "react";
import type { FromIt, PartnerThread } from "./partner";
import { keptIn } from "./profile";

/*
 * How many of the agent's messages the person hasn't seen, in each of their
 * conversations. What was seen is kept in this browser. The conversation on
 * the page is followed as it goes; another one is read once after each turn.
 */

const KEY = keptIn("mitt:partner-seen");
/** The conversation there was before there could be several. Of that one only a number was kept. */
const FIRST = "partner-thread";

/** What this browser knows of a conversation. */
interface Count {
  /** The messages there are from the agent. */
  readonly sent: number;
  /** How many of them the person has seen. */
  readonly seen: number;
  /** The turn up to which another conversation was read: its `updatedAt` then. */
  readonly at?: string;
}
export type Counts = Readonly<Record<string, Count>>;

export function countsFrom(kept: string | null): Counts {
  try {
    const found: unknown = JSON.parse(kept ?? "{}");
    if (typeof found === "number") return { [FIRST]: { sent: found, seen: found } };
    return typeof found === "object" && found !== null && !Array.isArray(found) ? (found as Counts) : {};
  } catch {
    return {};
  }
}

/** With the conversation on the page as it is now. In a browser that never showed it, what is there already isn't news. */
export function withShown(counts: Counts, id: string, sent: number, isLooking: boolean): Counts {
  const known = counts[id];
  const seen = isLooking || !known ? sent : known.seen;
  return known?.sent === sent && known.seen === seen ? counts : { ...counts, [id]: { ...known, sent, seen } };
}

/** With another conversation as it was read after the turn that began `at`. */
export const withRead = (counts: Counts, id: string, at: string, sent: number): Counts => ({ ...counts, [id]: { sent, seen: counts[id]?.seen ?? sent, at } });

export const unreadIn = (counts: Counts, id: string): number => Math.max(0, (counts[id]?.sent ?? 0) - (counts[id]?.seen ?? 0));

/** Another conversation that had a turn since it was last read. */
export const dueIn = (counts: Counts, threads: ReadonlyArray<PartnerThread>, shownId: string | undefined): PartnerThread | undefined =>
  threads.find(({ id, running, updatedAt }) => id !== shownId && !running && counts[id]?.at !== updatedAt);

const turnOf = ({ id, updatedAt }: Pick<PartnerThread, "id" | "updatedAt">): string => `${id} ${updatedAt}`;

const kept = (): Counts => countsFrom(localStorage.getItem(KEY));

/** One of its messages in a conversation that isn't on the page. */
export interface PartnerNews {
  readonly threadId: string;
  /** Which of its messages there it is. */
  readonly index: number;
  readonly letter: FromIt;
}

export interface Unread {
  readonly in: (threadId: string) => number;
  readonly total: number;
  /** What came in the other conversations since the page opened. */
  readonly news: ReadonlyArray<PartnerNews>;
}

interface Shown {
  readonly id: string | undefined;
  readonly sent: number;
  /** All of it is there. */
  readonly ready: boolean;
  /** It is what the page shows. */
  readonly isOpen: boolean;
}

/** `read` gets the agent's messages in a conversation that isn't on the page. */
export function useUnread(threads: ReadonlyArray<PartnerThread>, shown: Shown, read: (threadId: string) => Promise<ReadonlyArray<FromIt>>): Unread {
  const [counts, setCounts] = useState<Counts>({});
  const [news, setNews] = useState<ReadonlyArray<PartnerNews>>([]);
  /** Goes by what the browser has now: another tab may have written since. */
  const change = useCallback((next: (counts: Counts) => Counts) => {
    const before = kept();
    const after = next(before);
    if (after !== before) localStorage.setItem(KEY, JSON.stringify(after));
    setCounts(after);
  }, []);

  const { id: shownId, sent, ready, isOpen } = shown;
  useEffect(() => {
    if (!ready || !shownId) return;
    const look = () => change((counts) => withShown(counts, shownId, sent, isOpen && document.visibilityState === "visible"));
    look();
    document.addEventListener("visibilitychange", look);
    window.addEventListener("storage", look);
    return () => {
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("storage", look);
    };
  }, [shownId, sent, ready, isOpen, change]);

  // One after the other: each that was read changes the counts, which brings up the next.
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const due = ready ? dueIn(counts, threads.filter((thread) => !failed.has(turnOf(thread))), shownId) : undefined;
  const [dueId, dueAt] = [due?.id, due?.updatedAt];
  useEffect(() => {
    if (!dueId || !dueAt) return;
    let isWanted = true;
    read(dueId).then(
      (letters) => {
        if (!isWanted) return;
        const known = kept()[dueId];
        if (known) setNews((news) => [...news, ...letters.map((letter, index) => ({ threadId: dueId, index, letter })).slice(known.sent)]);
        change((counts) => withRead(counts, dueId, dueAt, letters.length));
      },
      () => isWanted && setFailed((turns) => new Set(turns).add(turnOf({ id: dueId, updatedAt: dueAt }))),
    );
    return () => {
      isWanted = false;
    };
  }, [dueId, dueAt, read, change]);

  return useMemo(() => {
    const ids = new Set([...threads.map(({ id }) => id), ...(shownId ? [shownId] : [])]);
    return { in: (threadId) => unreadIn(counts, threadId), total: [...ids].reduce((sum, id) => sum + unreadIn(counts, id), 0), news };
  }, [counts, threads, shownId, news]);
}
