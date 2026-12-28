"use client";

import { useCallback, useLayoutEffect, useRef, type CSSProperties, type HTMLAttributes, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDismiss, useNarrow, usePresence } from "@/lib/motion";

const EDGE = 12;
const GAP = 8;

/** The side with more room, its edge by the control's own, and the point it grows from. */
function placeBy(from: DOMRect, width: number): CSSProperties {
  const page = { width: window.innerWidth, height: window.innerHeight };
  const above = from.top > page.height - from.bottom;
  const wanted = from.left + from.width / 2 > page.width / 2 ? from.right - width : from.left;
  const left = Math.max(EDGE, Math.min(wanted, page.width - width - EDGE));
  const origin = Math.max(20, Math.min(from.left + from.width / 2 - left, width - 20));
  return {
    left,
    width,
    transformOrigin: `${origin}px ${above ? "100%" : "0%"}`,
    ...(above ? { bottom: page.height - from.top + GAP, maxHeight: from.top - GAP - EDGE } : { top: from.bottom + GAP, maxHeight: page.height - from.bottom - GAP - EDGE }),
  };
}

const FOCUSABLE = "button:not(:disabled), [href], input:not(:disabled), textarea:not(:disabled), select, [tabindex]:not([tabindex='-1'])";

/** Tab stays inside what is open. */
function trap(event: KeyboardEvent<HTMLElement>): void {
  if (event.key !== "Tab") return;
  const stops = [...event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((element) => element.tabIndex >= 0 && element.offsetParent !== null);
  const [first, last] = [stops[0], stops[stops.length - 1]];
  if (!first || !last) return;
  const at = document.activeElement;
  if (event.shiftKey ? at === first || at === event.currentTarget : at === last) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

export interface FloatingProps extends Omit<HTMLAttributes<HTMLDivElement>, "onKeyDown"> {
  readonly open: boolean;
  /** The control it opens from: it grows out of it, stays by it, and gives focus back to it. */
  readonly from: HTMLElement | null;
  readonly onClose: () => void;
  readonly width: number;
  /** Names what it holds now, when that changes while it is open. */
  readonly step?: string;
  /** On a narrow page it is a sheet from the bottom. */
  readonly sheet?: boolean;
  readonly onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
  readonly children: ReactNode;
}

/** Something that opens over the page from a control, and goes back into it. */
export function Floating({ open, from, onClose, width, step, sheet = false, className, onKeyDown, children, ...rest }: FloatingProps) {
  const { ref, present, state } = usePresence<HTMLDivElement>(open);
  const narrow = useNarrow() && sheet;
  const back = useRef<HTMLElement | null>(null);
  useDismiss(ref, onClose, { enabled: open, except: from });

  const place = useCallback(() => {
    const element = ref.current;
    if (!element) return;
    element.removeAttribute("style");
    element.toggleAttribute("data-centred", !narrow && !from?.isConnected);
    if (narrow) return;
    const across = Math.min(width, window.innerWidth - 2 * EDGE);
    // Opened by a key, with nothing on the page to grow from: it stands in the middle.
    const style: CSSProperties = from?.isConnected ? placeBy(from.getBoundingClientRect(), across) : { width: across };
    for (const [name, value] of Object.entries(style)) (element.style as unknown as Record<string, string>)[name] = typeof value === "number" ? `${value}px` : String(value);
    // How tall what it holds can be, for what fills the room there is.
    if (style.maxHeight !== undefined) element.style.setProperty("--room", `${style.maxHeight}px`);
  }, [from, narrow, width, ref]);

  useLayoutEffect(() => {
    if (!present) return;
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [present, place]);

  // Focus comes back as it closes, unless it went somewhere else meanwhile.
  useLayoutEffect(() => {
    if (!open) return;
    back.current = from ?? (document.activeElement as HTMLElement | null);
    const box = ref.current;
    return () => {
      const at = document.activeElement;
      if (!at || at === document.body || box?.contains(at)) back.current?.focus({ preventScroll: true });
    };
  }, [open, from, ref]);

  // It goes in as it opens, and to the next step when nothing there has it yet.
  useLayoutEffect(() => {
    const [box, at] = [ref.current, document.activeElement];
    if (open && (at === box || !box?.contains(at))) (box?.querySelector<HTMLElement>("[data-autofocus]") ?? box)?.focus({ preventScroll: true });
  }, [open, from, step, ref]);

  if (!present) return null;
  return createPortal(
    <div className="floating-layer" data-sheet={narrow ? "" : undefined} data-state={state}>
      <div
        {...rest}
        ref={ref}
        className={`floating ${className ?? ""}`}
        data-state={state}
        tabIndex={-1}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (!event.defaultPrevented) trap(event);
          // The page's own keys are not for what is under it.
          event.stopPropagation();
        }}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}
