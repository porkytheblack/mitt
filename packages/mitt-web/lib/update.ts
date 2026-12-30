import { createContext, useContext, useEffect, useRef, useState } from "react";
import { api } from "./api";
import type { EventHub } from "./hub";
import { anythingOpen } from "./motion";
import { IN_PROFILE } from "./profile";

// A page stays open for days, and Mitt is updated under it. It goes on as it
// was then, on its old code, until it is loaded again: by itself while nobody
// looks at it, and otherwise when the person says so.

/** Whether Mitt was updated since this page was loaded. */
export const Updated = createContext(false);
export const useUpdated = (): boolean => useContext(Updated);

export interface Held {
  /** The page is out of sight. */
  readonly hidden: boolean;
  /** A tray or a menu is open over it. */
  readonly open: boolean;
  /** How many boxes have files in them that weren't sent. What is written is kept (lib/drafts.ts), and they aren't. */
  readonly files: number;
  readonly path: string;
}

/** Whether loading the page again takes nothing from the person. In the settings something may be half filled in. */
export const mayReload = ({ hidden, open, files, path }: Held): boolean => hidden && !open && files === 0 && !/^\/settings(?:\/|$)/.test(path.replace(IN_PROFILE, ""));

let boxes = 0;
/** Keeps the page from loading again by itself while a box has files in it. */
export function useHeldFiles(some: boolean): void {
  useEffect(() => {
    if (!some) return;
    boxes++;
    return () => {
      boxes--;
    };
  }, [some]);
}

/** Looks whenever the event stream is there again, as it breaks off when Mitt's web server is started anew. */
export function useUpdateCheck(hub: EventHub): boolean {
  const [updated, setUpdated] = useState(false);
  const own = useRef<string>(undefined);
  useEffect(() => {
    const look = async () => {
      const build = (await api.web())?.build;
      own.current ??= build;
      if (build !== own.current && build !== undefined) setUpdated(true);
    };
    void look();
    return hub.onStatus((status) => {
      if (status === "open") void look();
    });
  }, [hub]);
  useEffect(() => {
    if (!updated) return;
    const reload = () => {
      if (mayReload({ hidden: document.hidden, open: anythingOpen(), files: boxes, path: window.location.pathname })) window.location.reload();
    };
    reload();
    document.addEventListener("visibilitychange", reload);
    return () => document.removeEventListener("visibilitychange", reload);
  }, [updated]);
  return updated;
}
