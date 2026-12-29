import { useCallback, useEffect, useRef, useState } from "react";
import { anythingOpen } from "../motion";
import { preferenceNow } from "../preferences";
import type { SaverId } from "./savers";

// When a saver comes on: when the person asks for one, and by itself once
// they have left the page alone for a while and the agent is still at it.

/** How long nobody touches the page before it comes on, in minutes, or only when asked. */
export type SaverAfter = "1" | "3" | "10" | "off";
const LOOK_MS = 5_000;
const MINUTE = 60_000;
/** Whoever sends one away is there, and has something to look at. */
const AWAY_MS = 10 * MINUTE;
const TOUCHES = ["pointerdown", "keydown", "wheel", "touchstart"] as const;

/** Whether one comes on by itself now. `after` is in minutes, and 0 for never. */
export const isTime = ({ now, touched, sentAway = -Infinity, after }: { readonly now: number; readonly touched: number; readonly sentAway?: number | undefined; readonly after: number }): boolean =>
  after > 0 && now - touched >= after * MINUTE && now - sentAway >= AWAY_MS;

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

/** `works`: the agent is at it. `asked`: it waits for an answer, which is no time to begin. */
export function useSaver(works: boolean, asked: boolean): SaverState {
  const [shown, setShown] = useState<Shown>();
  const sentAway = useRef<number>(undefined);
  const latest = useRef({ works, asked });
  latest.current = { works, asked };
  // Where the person was on the page, to be there again after it.
  const before = useRef<Element | null>(null);
  const start = useCallback((next: Shown) => {
    before.current = document.activeElement;
    setShown(next);
  }, []);
  useEffect(() => {
    if (!shown && before.current instanceof HTMLElement && document.activeElement === document.body) before.current.focus({ preventScroll: true });
  }, [shown]);
  const waits = works && !shown;
  useEffect(() => {
    if (!waits) return;
    let last = Date.now();
    const touched = () => {
      last = Date.now();
    };
    // A browser may tell of a pointer that rests, when what is under it changes.
    let spot = "";
    const moved = ({ screenX, screenY }: PointerEvent) => {
      const next = `${screenX} ${screenY}`;
      if (next !== spot) touched();
      spot = next;
    };
    const timer = setInterval(() => {
      // Out of sight it isn't looked at, and coming back to the page is a touch.
      if (document.hidden || anythingOpen()) touched();
      else if (!latest.current.asked && isTime({ now: Date.now(), touched: last, sentAway: sentAway.current, after: Number(preferenceNow("saver")) || 0 })) start({ byHand: false });
    }, LOOK_MS);
    const options = { capture: true, passive: true } as const;
    window.addEventListener("pointermove", moved, options);
    for (const touch of TOUCHES) window.addEventListener(touch, touched, options);
    return () => {
      clearInterval(timer);
      window.removeEventListener("pointermove", moved, options);
      for (const touch of TOUCHES) window.removeEventListener(touch, touched, options);
    };
  }, [waits, start]);
  return {
    shown,
    show: useCallback((first) => start({ byHand: true, ...(first ? { first } : {}) }), [start]),
    hide: useCallback(() => {
      if (latest.current.works) sentAway.current = Date.now();
      setShown(undefined);
    }, []),
  };
}
