import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";

// The few ways things move here. Curves live in styles/tokens.css; these
// read them, so there is one spring for the page and not one a component.

const REDUCED = "(prefers-reduced-motion: reduce)";

const onReduced = (changed: () => void) => {
  const media = window.matchMedia(REDUCED);
  media.addEventListener("change", changed);
  return () => media.removeEventListener("change", changed);
};

export const reducedMotion = (): boolean => typeof window !== "undefined" && window.matchMedia(REDUCED).matches;

/** Whether the person asked their system for less motion. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(onReduced, reducedMotion, () => false);
}

const curves = new Map<string, string>();

/** One of the page's curves, for animations started from code. */
export function curve(name: "spring" | "bounce" | "glide" | "leave"): string {
  let value = curves.get(name);
  if (!value) {
    value = getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim() || "ease-out";
    if (typeof CSS !== "undefined" && !CSS.supports("transition-timing-function", value)) value = "cubic-bezier(0.2, 0.9, 0.3, 1)";
    curves.set(name, value);
  }
  return value;
}

/** Moves an element from where it was to where it now is. */
export function travel(element: Element, from: DOMRect, { duration = 520, easing = curve("glide") } = {}): Animation | undefined {
  if (reducedMotion()) return undefined;
  const to = element.getBoundingClientRect();
  const [dx, dy] = [from.left - to.left, from.top - to.top];
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return undefined;
  return element.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration, easing });
}

/**
 * Keeps something on the page while it leaves. Its closing animation runs on
 * `data-state="closed"`; once that is over it is gone.
 */
export function usePresence<T extends HTMLElement>(open: boolean): { ref: RefObject<T | null>; present: boolean; state: "open" | "closed" } {
  const ref = useRef<T>(null);
  const [present, setPresent] = useState(open);
  if (open && !present) setPresent(true);
  useEffect(() => {
    if (open || !present) return;
    let live = true;
    const gone = () => {
      if (live) setPresent(false);
    };
    // The attribute has just changed, so the browser starts the animation at its next style pass.
    const frame = requestAnimationFrame(() => {
      const running = ref.current?.getAnimations({ subtree: true }).filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity) ?? [];
      void Promise.allSettled(running.map((animation) => animation.finished)).then(gone);
    });
    // A hidden tab runs no frames.
    const timer = setTimeout(gone, 700);
    return () => {
      live = false;
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [open, present]);
  return { ref, present: open || present, state: open ? "open" : "closed" };
}

/**
 * Rows that move to their new places when the list changes. Give each a
 * `data-row` of its own; `order` is anything that changes when they do.
 */
export function useReorder<T extends HTMLElement>(order: string): RefObject<T | null> {
  const list = useRef<T>(null);
  const places = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const now = new Map<string, number>();
    const top = list.current?.getBoundingClientRect().top ?? 0;
    for (const row of list.current?.querySelectorAll<HTMLElement>("[data-row]") ?? []) {
      const id = row.dataset.row!;
      const place = row.getBoundingClientRect().top - top;
      const was = places.current.get(id);
      now.set(id, place);
      if (reducedMotion() || places.current.size === 0) continue;
      if (was === undefined) row.animate([{ opacity: 0, transform: "translateY(-8px)" }, { opacity: 1, transform: "none" }], { duration: 360, easing: curve("spring") });
      else if (Math.abs(was - place) > 1) row.animate([{ transform: `translateY(${was - place}px)` }, { transform: "none" }], { duration: 460, easing: curve("glide") });
    }
    places.current = now;
  }, [order]);
  return list;
}

/** Which way a step went among `steps`, for sliding the next one in from the right side. */
export function useDirection<T>(step: T, steps: ReadonlyArray<T>): "left" | "right" | undefined {
  const last = useRef(step);
  const direction = useRef<"left" | "right">(undefined);
  if (last.current !== step) {
    direction.current = steps.indexOf(step) >= steps.indexOf(last.current) ? "right" : "left";
    last.current = step;
  }
  return direction.current;
}

/** What is open over the page, the newest last: only that one answers Escape and presses outside it. */
const opened: symbol[] = [];

/** Calls `close` for Escape and for a press outside `box`, one open thing at a time. */
export function useDismiss(box: RefObject<HTMLElement | null>, close: () => void, { enabled = true, except }: { enabled?: boolean; except?: HTMLElement | null | undefined } = {}): void {
  const latest = useRef({ close, except });
  latest.current = { close, except };
  useEffect(() => {
    if (!enabled) return;
    const me = Symbol("open");
    opened.push(me);
    const onTop = () => opened[opened.length - 1] === me;
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!onTop() || box.current?.contains(target) || latest.current.except?.contains(target)) return;
      latest.current.close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !onTop()) return;
      event.preventDefault();
      event.stopPropagation();
      latest.current.close();
    };
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      opened.splice(opened.indexOf(me), 1);
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [box, enabled]);
}

/** Whether something is open over the page, so its keys are not the page's. */
export const anythingOpen = (): boolean => opened.length > 0;

/**
 * Counts up while `on`, once every so many milliseconds, for what moves only
 * for looks and only now and then: an endless CSS animation has the browser
 * work out every frame, however seldom one differs from the last. It rests
 * while the person works in another window, and stays at 0 without motion.
 */
export function useBeat(every: number, on: boolean): number {
  const [beat, setBeat] = useState(0);
  const moves = !useReducedMotion() && on;
  useEffect(() => {
    if (!moves) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const go = () => {
      clearInterval(timer);
      if (document.hasFocus()) timer = setInterval(() => setBeat((count) => count + 1), every);
    };
    go();
    window.addEventListener("focus", go);
    window.addEventListener("blur", go);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", go);
      window.removeEventListener("blur", go);
    };
  }, [every, moves]);
  return beat;
}

const FRAME_MS = 100;
const isEndless = (animation: Animation): boolean => animation.effect?.getTiming().iterations === Infinity;

/**
 * Moves the page's endless animations on, ten times a second. The stylesheets
 * leave them paused: running, each has the browser work out sixty frames a
 * second, for as long as Mitt works. Like the beat, they rest while the
 * person is in another window.
 */
export function useEndlessMotion(): void {
  const still = useReducedMotion();
  useEffect(() => {
    if (still) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const rest = () => {
      clearInterval(timer);
      timer = undefined;
    };
    const move = () => {
      const moving = document.getAnimations().filter(isEndless);
      if (moving.length === 0 || !document.hasFocus()) return rest();
      // All are read before any is moved: each would have the browser style the page anew.
      const times = moving.map(({ currentTime }) => Number(currentTime));
      moving.forEach((animation, index) => (animation.currentTime = times[index]! + FRAME_MS));
    };
    const go = () => {
      timer ??= setInterval(move, FRAME_MS);
    };
    go();
    document.addEventListener("animationstart", go);
    window.addEventListener("focus", go);
    return () => {
      rest();
      document.removeEventListener("animationstart", go);
      window.removeEventListener("focus", go);
    };
  }, [still]);
}

/** Whether the page is as narrow as a phone: trays become sheets from the bottom. */
export function useNarrow(width = 720): boolean {
  const query = `(max-width: ${width}px)`;
  const subscribe = useCallback(
    (changed: () => void) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", changed);
      return () => media.removeEventListener("change", changed);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
}
