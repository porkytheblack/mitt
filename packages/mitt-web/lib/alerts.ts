"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { driverOf } from "./drivers";
import { pictureOf } from "./mitt/canvas";
import { gloveNow, usePreference } from "./preferences";
import type { ProfilesHere } from "./profiles";
import { isFromIt, wordsOf, type FromIt, type Partner } from "./partner";
import type { ListedSession } from "./types";

/*
 * What happens while the person looks elsewhere, told through their system's
 * notifications: a session waits for their answer, or is done.
 */

/** The sessions at one moment. */
export interface Moment {
  readonly sessions: ReadonlyArray<ListedSession>;
  readonly waiting: ReadonlySet<string>;
}

export interface News {
  readonly session: ListedSession;
  readonly kind: "asks" | "done";
}

/** What there is to tell between two moments. Another agent hears itself when its sessions are done; what they ask is still the person's. */
export function newsBetween(before: Moment, now: Moment): News[] {
  const worked = new Set(before.sessions.filter((session) => session.running).map((session) => session.id));
  return now.sessions.flatMap((session): News[] => {
    if (now.waiting.has(session.id)) return before.waiting.has(session.id) ? [] : [{ session, kind: "asks" }];
    return worked.has(session.id) && !session.running && !driverOf(session.settings) ? [{ session, kind: "done" }] : [];
  });
}

const canTell = () => typeof Notification !== "undefined";
const isLooking = () => document.visibilityState === "visible" && document.hasFocus();

interface Word {
  readonly title: string;
  readonly body: string;
  readonly mood: "ask" | "done";
  /** The same from two tabs is one notification. */
  readonly tag: string;
}

const who = (name: string, computer: string | undefined) => `${name}${computer ? ` on ${computer}` : ""}`;

const wordOf = ({ session, kind }: News, computer: string | undefined): Word => ({
  title: `${who("Mitt", computer)} ${kind === "asks" ? "needs your answer" : "is done"}`,
  body: `${session.title || "Untitled session"} · ${session.instance.name}`,
  mood: kind === "asks" ? "ask" : "done",
  tag: `${session.id} ${kind} ${session.updatedAt}`,
});

function tell({ title, body, mood, tag }: Word, onOpen: () => void): void {
  try {
    const notification = new Notification(title, { body, icon: pictureOf(mood, 4, gloveNow()), tag });
    notification.onclick = () => {
      window.focus();
      onOpen();
      notification.close();
    };
  } catch {
    // Some browsers on phones only let a service worker show one.
  }
}

export interface Alerts {
  readonly on: boolean;
  /** Why the person can't have them: this browser has none, or doesn't let this page. */
  readonly problem: "none" | "blocked" | undefined;
  readonly turn: (on: boolean) => void;
}

/** Tells what is new in the sessions while the page is out of sight, once the person turned that on. */
export function useAlerts({
  sessions,
  waiting,
  computer,
  onOpen,
}: {
  sessions: ReadonlyArray<ListedSession> | undefined;
  waiting: ReadonlySet<string>;
  computer: string | undefined;
  onOpen: (session: ListedSession) => void;
}): Alerts {
  const [wanted, setWanted] = usePreference<"on" | "off">("alerts");
  const [permission, setPermission] = useState<NotificationPermission | "none">("default");
  useEffect(() => setPermission(canTell() ? Notification.permission : "none"), []);
  const on = wanted === "on" && permission === "granted";

  const open = useRef(onOpen);
  open.current = onOpen;
  const last = useRef<Moment>(undefined);
  useEffect(() => {
    if (!sessions) return;
    const now = { sessions, waiting };
    const news = last.current ? newsBetween(last.current, now) : [];
    last.current = now;
    if (!on || isLooking()) return;
    for (const item of news) tell(wordOf(item, computer), () => open.current(item.session));
  }, [sessions, waiting, on, computer]);

  const turn = useCallback(
    (next: boolean) => {
      if (!next) return setWanted("off");
      if (!canTell()) return;
      Notification.requestPermission().then(
        (answer) => {
          setPermission(answer);
          setWanted(answer === "granted" ? "on" : "off");
        },
        () => undefined,
      );
    },
    [setWanted],
  );
  return { on, problem: permission === "none" ? "none" : permission === "denied" ? "blocked" : undefined, turn };
}

/** Tells of what the person's own agent sends while the page is out of sight. `on`: they want to hear of such things. */
export function usePartnerAlerts(
  { view, threadId, letters, loading, unread: { news } }: Partner,
  { on, computer, onOpen }: { on: boolean; computer: string | undefined; onOpen: (threadId: string) => void },
): void {
  const open = useRef(onOpen);
  open.current = onOpen;
  const name = view?.name;
  const tellOf = (letter: FromIt, threadId: string, index: number) =>
    name && tell({ title: who(name, computer), body: wordsOf(letter), mood: letter.kind === "sent" ? "done" : "ask", tag: `partner ${threadId} ${index}` }, () => open.current(threadId));

  // In the conversation on the page: what there is when the person comes to one isn't news.
  const sent = letters.filter(isFromIt);
  const last = useRef<{ readonly threadId: string; readonly sent: number }>(undefined);
  useEffect(() => {
    if (!threadId || loading) return;
    const before = last.current?.threadId === threadId ? last.current.sent : sent.length;
    last.current = { threadId, sent: sent.length };
    if (on && !isLooking()) sent.slice(before).forEach((letter, index) => tellOf(letter, threadId, before + index));
  });
  // And in the others.
  const told = useRef(0);
  useEffect(() => {
    const before = told.current;
    told.current = news.length;
    if (on && !isLooking()) for (const { letter, threadId, index } of news.slice(before)) tellOf(letter, threadId, index);
  });
}

/** Tells when something in a profile the page isn't in begins to wait for the person. */
export function useProfileAlerts(profiles: ProfilesHere | undefined, on: boolean): void {
  const waited = useRef<ReadonlyMap<string, number>>(undefined);
  useEffect(() => {
    if (!profiles) return;
    const before = waited.current;
    waited.current = new Map(profiles.profiles.map(({ id, waiting }) => [id, waiting]));
    if (!before || !on || isLooking()) return;
    for (const { id, name, waiting } of profiles.profiles) {
      // Of this one the page tells itself.
      if (id === profiles.here.id || waiting <= (before.get(id) ?? 0)) continue;
      tell({ title: `${name} needs your answer`, body: waiting === 1 ? "Something waits for you there." : `${waiting} things wait for you there.`, mood: "ask", tag: `profile ${id} ${waiting}` }, () => profiles.go(id));
    }
  }, [profiles, on]);
}
