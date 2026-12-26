import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

/** This close to the end counts as being there. */
const NEAR = 96;

export interface Follow {
  readonly scroller: RefObject<HTMLDivElement | null>;
  readonly content: RefObject<HTMLDivElement | null>;
  /** The person scrolled up: new work arrives out of sight. */
  readonly away: boolean;
  readonly onScroll: () => void;
  /** Back to the end. */
  readonly jump: (how?: ScrollBehavior) => void;
}

/**
 * Whether the end is still followed once the scroller has moved from `before`.
 * Only going up leaves it: a scroll is told a frame late, and what grew in
 * between puts the end further away without anyone having moved.
 */
export function staysAtEnd(was: boolean, before: number, { scrollTop, scrollHeight, clientHeight }: Pick<Element, "scrollTop" | "scrollHeight" | "clientHeight">): boolean {
  if (scrollHeight - scrollTop - clientHeight < NEAR) return true;
  return was && scrollTop >= before;
}

/** Keeps the end of the thread in view while the person is at the end, whatever makes it longer: words, rows, something unfolding. */
export function useFollow(place: string): Follow {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const at = useRef(0);
  const [away, setAway] = useState(false);

  const onScroll = useCallback(() => {
    const element = scroller.current;
    if (!element) return;
    pinned.current = staysAtEnd(pinned.current, at.current, element);
    at.current = element.scrollTop;
    setAway(!pinned.current);
  }, []);
  const jump = useCallback((how: ScrollBehavior = "smooth") => {
    pinned.current = true;
    setAway(false);
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: how });
  }, []);

  // Another session starts at its own end.
  useLayoutEffect(() => {
    pinned.current = true;
    at.current = 0;
    setAway(false);
  }, [place]);
  useEffect(() => {
    const [outer, inner] = [scroller.current, content.current];
    if (!outer || !inner) return;
    const watcher = new ResizeObserver(() => {
      if (pinned.current) outer.scrollTop = outer.scrollHeight;
    });
    watcher.observe(outer);
    watcher.observe(inner);
    return () => watcher.disconnect();
  }, [place]);

  return { scroller, content, away, onScroll, jump };
}
