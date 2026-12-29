import { useCallback, useEffect, useRef, useState } from "react";
import { anythingOpen } from "../motion";
import { preferenceNow } from "../preferences";
import type { SaverId } from "./savers";

// When a saver comes on: when the person asks for one, and by itself once
// they have left the page alone for a while and the agent is still at it.

/** How long nobody touches the page before it comes on, in minutes, or only when asked. */
export type SaverAfter = "3" | "10" | "off";
const LOOK_MS = 5_000;
const TOUCHES = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"] as const;

export interface Shown {
  /** The person asked for it, rather than that it came by itself. */
  readonly byHand: boolean;
  /** Which, when they asked for one. */
  readonly first?: SaverId;
}

export interface SaverState {
  readonly shown: Shown | undefined;
  readonly show: (first?: SaverId) => void;
  readonly hide: () => void;
}

/** When the work began, as far as this page knows. Undefined while there is none. */
export function useSince(running: boolean): number | undefined {
  const [since, setSince] = useState<number>();
  if (running !== (since !== undefined)) setSince(running ? Date.now() : undefined);
  return since;
}

/** `may`: the agent works, and has nothing to ask. */
export function useSaver(may: boolean): SaverState {
  const [shown, setShown] = useState<Shown>();
  // Where the person was on the page, to be there again after it.
  const before = useRef<Element | null>(null);
  const start = useCallback((next: Shown) => {
    before.current = document.activeElement;
    setShown(next);
  }, []);
  useEffect(() => {
    if (!shown && before.current instanceof HTMLElement && document.activeElement === document.body) before.current.focus({ preventScroll: true });
  }, [shown]);
  const waits = may && !shown;
  useEffect(() => {
    if (!waits) return;
    let last = Date.now();
    const touched = () => {
      last = Date.now();
    };
    const timer = setInterval(() => {
      const after = Number(preferenceNow("saver"));
      // Out of sight it isn't looked at, and coming back to the page is a touch.
      if (document.hidden || anythingOpen()) touched();
      else if (after && Date.now() - last >= after * 60_000) start({ byHand: false });
    }, LOOK_MS);
    for (const touch of TOUCHES) window.addEventListener(touch, touched, { capture: true, passive: true });
    return () => {
      clearInterval(timer);
      for (const touch of TOUCHES) window.removeEventListener(touch, touched, { capture: true });
    };
  }, [waits, start]);
  return {
    shown,
    show: useCallback((first) => start({ byHand: true, ...(first ? { first } : {}) }), [start]),
    hide: useCallback(() => setShown(undefined), []),
  };
}
