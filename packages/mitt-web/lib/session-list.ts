import { driverOf } from "./drivers";
import type { ListedSession, Session } from "./types";

/*
 * What the lists of sessions show, and under which headings. An archived
 * session keeps everything it has, and is back in the lists as soon as
 * something goes on in it.
 */

/** The setting on a session that was put away, so every client can tell. */
export const ARCHIVED_SETTING = "archived";

export const isArchived = ({ settings }: Pick<Session, "settings">): boolean => settings?.[ARCHIVED_SETTING] === true;

/** Whether a session is left out of the lists: archived, and neither at work nor waiting for the person. */
export const isAway = (session: Pick<ListedSession, "id" | "settings" | "running">, waiting: ReadonlySet<string>): boolean => isArchived(session) && !session.running && !waiting.has(session.id);

const DAY = 86_400_000;
const HEADINGS = ["Pinned", "Today", "Yesterday", "This week", "Earlier"] as const;
type Heading = (typeof HEADINGS)[number];

function whenOf(iso: string, now: number): Heading {
  const today = new Date(now).setHours(0, 0, 0, 0);
  const at = Date.parse(iso);
  if (at >= today) return "Today";
  if (at >= today - DAY) return "Yesterday";
  if (at >= today - 7 * DAY) return "This week";
  return "Earlier";
}

export interface SessionGroup {
  readonly heading: Heading;
  readonly sessions: ReadonlyArray<ListedSession>;
}

export interface GroupedSessions {
  /** Those with something in them: the pinned ones, then by when each session last changed. */
  readonly groups: ReadonlyArray<SessionGroup>;
  readonly archived: ReadonlyArray<ListedSession>;
}

/** The sessions that have every word of `query` in their title, project or who started them, under their headings. */
export function groupSessions(
  sessions: ReadonlyArray<ListedSession>,
  { pinned, waiting, query, now }: { readonly pinned: ReadonlySet<string>; readonly waiting: ReadonlySet<string>; readonly query: string; readonly now: number },
): GroupedSessions {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = sessions.filter((session) => {
    const text = `${session.title ?? ""} ${session.instance.name} ${driverOf(session.settings) ?? ""}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const listed = found.filter((session) => !isAway(session, waiting));
  const headingOf = (session: ListedSession): Heading => (pinned.has(session.id) ? "Pinned" : whenOf(session.updatedAt, now));
  return {
    groups: HEADINGS.map((heading) => ({ heading, sessions: listed.filter((session) => headingOf(session) === heading) })).filter((group) => group.sessions.length > 0),
    archived: found.filter((session) => isAway(session, waiting)),
  };
}
