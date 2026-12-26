"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { driverOf } from "./drivers";
import { pictureOf } from "./mitt/canvas";
import { usePreference } from "./preferences";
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

function tell({ session, kind }: News, computer: string | undefined, onOpen: () => void): void {
  const who = `Mitt${computer ? ` on ${computer}` : ""}`;
  try {
    const notification = new Notification(kind === "asks" ? `${who} needs your answer` : `${who} is done`, {
      body: `${session.title || "Untitled session"} · ${session.instance.name}`,
      icon: pictureOf(kind === "asks" ? "ask" : "done", 4),
      // The same from two tabs is one notification.
      tag: `${session.id} ${kind} ${session.updatedAt}`,
    });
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
    for (const item of news) tell(item, computer, () => open.current(item.session));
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
