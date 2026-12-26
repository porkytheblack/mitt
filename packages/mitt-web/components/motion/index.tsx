"use client";

import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { curve, reducedMotion, usePresence } from "@/lib/motion";

/** Opens to the height of what is in it, and stays on the page while it folds up again. */
export function Unfold({ open, children, className }: { open: boolean; children: ReactNode; className?: string }) {
  const { ref, present, state } = usePresence<HTMLDivElement>(open);
  if (!present) return null;
  return (
    <div className={`unfold ${className ?? ""}`} ref={ref} data-state={state} inert={!open}>
      <div>{children}</div>
    </div>
  );
}

/** A box that glides to its new height when what is in it changes. */
export function Smooth({ children, className }: { children: ReactNode; className?: string }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const [box, content] = [outer.current, inner.current];
    if (!box || !content) return;
    let last = content.offsetHeight;
    let moving: Animation | undefined;
    const watcher = new ResizeObserver(() => {
      const next = content.offsetHeight;
      const shown = moving?.playState === "running" ? box.getBoundingClientRect().height : last;
      last = next;
      if (Math.abs(shown - next) < 2 || reducedMotion()) return;
      moving?.cancel();
      box.dataset.moving = "";
      const started = box.animate([{ height: `${shown}px` }, { height: `${next}px` }], { duration: 400, easing: curve("glide") });
      moving = started;
      started.onfinish = () => delete box.dataset.moving;
    });
    watcher.observe(content);
    return () => {
      watcher.disconnect();
      moving?.cancel();
    };
  }, []);
  return (
    <div ref={outer} className={`smooth ${className ?? ""}`}>
      <div ref={inner}>{children}</div>
    </div>
  );
}

export interface Segment<T extends string> {
  readonly value: T;
  readonly label: ReactNode;
  readonly title?: string;
}

/** One choice of a few, as a row of words with a thumb that slides to the chosen one. */
export function Segmented<T extends string>({
  segments,
  value,
  onChange,
  label,
  tabs = false,
  className,
}: {
  segments: ReadonlyArray<Segment<T>>;
  value: T;
  onChange: (value: T) => void;
  label: string;
  /** Chooses what is shown below, rather than a setting. */
  tabs?: boolean;
  className?: string;
}) {
  const row = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const place = () => {
      const chosen = row.current?.querySelector<HTMLElement>("[data-chosen]");
      if (!thumb.current) return;
      thumb.current.style.opacity = chosen ? "1" : "0";
      if (!chosen) return;
      thumb.current.style.width = `${chosen.offsetWidth}px`;
      thumb.current.style.transform = `translateX(${chosen.offsetLeft}px)`;
    };
    place();
    const frame = requestAnimationFrame(() => row.current?.setAttribute("data-ready", ""));
    const watcher = new ResizeObserver(place);
    if (row.current) watcher.observe(row.current);
    return () => {
      cancelAnimationFrame(frame);
      watcher.disconnect();
    };
  }, [value, segments]);

  const move = (step: number) => {
    const at = segments.findIndex((segment) => segment.value === value);
    const next = segments[(at + step + segments.length) % segments.length]!;
    onChange(next.value);
    requestAnimationFrame(() => row.current?.querySelector<HTMLElement>("[data-chosen]")?.focus());
  };
  return (
    <div
      ref={row}
      className={`segmented ${className ?? ""}`}
      role={tabs ? "tablist" : "radiogroup"}
      aria-label={label}
      onKeyDown={(event) => {
        if (event.key === "ArrowRight" || event.key === "ArrowDown") move(1);
        else if (event.key === "ArrowLeft" || event.key === "ArrowUp") move(-1);
        else return;
        event.preventDefault();
      }}
    >
      <span className="segmented-thumb" ref={thumb} aria-hidden />
      {segments.map((segment) => {
        const chosen = segment.value === value;
        return (
          <button
            key={segment.value}
            type="button"
            role={tabs ? "tab" : "radio"}
            {...(tabs ? { "aria-selected": chosen } : { "aria-checked": chosen })}
            tabIndex={chosen ? 0 : -1}
            className="segment"
            data-value={segment.value}
            data-chosen={chosen ? "" : undefined}
            title={segment.title}
            onClick={() => onChange(segment.value)}
          >
            {segment.label}
          </button>
        );
      })}
    </div>
  );
}

const DIGITS = Array.from({ length: 10 }, (_, digit) => <i key={digit}>{digit}</i>);

/** A number as text whose digits roll to their next value. */
export function Ticker({ children }: { children: string }) {
  const characters = [...children];
  return (
    <span className="ticker" role="text" aria-label={children}>
      {characters.map((character, index) => {
        // Counted from the right, so a number that gains a digit keeps the others in place.
        const key = characters.length - index;
        return /\d/.test(character) ? (
          <span className="ticker-digit" key={`d${key}`} aria-hidden>
            <span style={{ "--digit": Number(character) } as React.CSSProperties}>{DIGITS}</span>
          </span>
        ) : (
          <span key={`c${key}${character}`} aria-hidden>
            {character}
          </span>
        );
      })}
    </span>
  );
}

/** A word or two that changes in place. */
export function Swap({ children }: { children: string }) {
  return (
    <span className="swap" key={children}>
      {children}
    </span>
  );
}

/** Sends what is in it up from where it came: a message leaving the composer. */
export function Arrive({ from, children, className }: { from: DOMRect | undefined; children: ReactNode; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const start = useRef(from);
  useEffect(() => {
    const [element, origin] = [box.current, start.current];
    if (!element || !origin || reducedMotion()) return;
    const to = element.getBoundingClientRect();
    element.animate(
      [
        { transform: `translate(${origin.left - to.left}px, ${origin.top - to.top}px)`, opacity: 0.4 },
        { opacity: 1, offset: 0.4 },
        { transform: "none", opacity: 1 },
      ],
      { duration: 560, easing: curve("glide") },
    );
  }, []);
  return (
    <div ref={box} className={className}>
      {children}
    </div>
  );
}
