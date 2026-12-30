import { useEffect, useRef, type RefObject } from "react";
import { curve, reducedMotion } from "./motion";

/** How far two fingers go before it counts. */
const FAR = 110;
/** How far what is under them goes with them, at most. */
const GIVE = 26;
/** Without a move for this long, the fingers are off. */
const OFF_MS = 140;

export interface Swipe {
  /** Undefined where there is nothing on that side. */
  readonly before: (() => void) | undefined;
  readonly after: (() => void) | undefined;
}

/** Two fingers sideways on a trackpad, over the closest `around` that holds `inside`: it gives a little, and past a point goes to what is on that side. */
export function useSwipe(inside: RefObject<HTMLElement | null>, around: string, swipe: Swipe): void {
  const latest = useRef(swipe);
  latest.current = swipe;
  useEffect(() => {
    const box = inside.current?.closest<HTMLElement>(around);
    if (!box) return;
    let went = 0;
    // One gesture goes one way once, and the push after it isn't another.
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const rest = () => {
      if (went && !reducedMotion()) box.animate([{ translate: box.style.translate || "0" }, { translate: "0" }], { duration: 420, easing: curve("spring") });
      box.style.removeProperty("translate");
      went = 0;
      done = false;
    };
    const onWheel = (event: WheelEvent) => {
      // Up and down is the list's own.
      if (!went && Math.abs(event.deltaX) <= Math.abs(event.deltaY) * 1.5) return;
      if (event.ctrlKey || event.shiftKey || !event.deltaX) return;
      const { before, after } = latest.current;
      if (!before && !after) return;
      // Or the browser goes back a page.
      event.preventDefault();
      clearTimeout(timer);
      timer = setTimeout(rest, OFF_MS);
      if (done) return;
      went += event.deltaX;
      const go = went > 0 ? after : before;
      if (go && Math.abs(went) > FAR) {
        done = true;
        return go();
      }
      if (!reducedMotion()) box.style.translate = `${-Math.sign(went) * GIVE * (1 - Math.exp(-Math.abs(went) / FAR)) * (go ? 1 : 0.35)}px`;
    };
    box.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      clearTimeout(timer);
      box.removeEventListener("wheel", onWheel);
      box.style.removeProperty("translate");
    };
  }, [inside, around]);
}
