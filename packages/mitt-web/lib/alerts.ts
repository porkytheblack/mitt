"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { driverOf } from "./drivers";
import { pictureOf } from "./mitt/canvas";
import { gloveNow } from "./preferences";
import { usePreference } from "./preferences";
import { isFromIt, type Partner } from "./partner";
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
export function usePartnerAlerts({ view, letters, loading }: Partner, { on, computer, onOpen }: { on: boolean; computer: string | undefined; onOpen: () => void }): void {
  const open = useRef(onOpen);
  open.current = onOpen;
  const sent = letters.filter(isFromIt);
  const last = useRef<number>(undefined);
  useEffect(() => {
    if (!view || loading) return;
    const before = last.current ?? sent.length;
    last.current = sent.length;
    if (!on || isLooking()) return;
    for (const [index, letter] of sent.entries()) {
      if (index < before) continue;
      const [body, mood] = letter.kind === "sent" ? [letter.text, "done" as const] : [letter.title ?? "There is something for you to look at.", "ask" as const];
      tell({ title: who(view.name, computer), body, mood, tag: `partner ${index}` }, () => open.current());
    }
  });
}
