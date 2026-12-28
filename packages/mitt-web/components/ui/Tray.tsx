"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { Smooth } from "../motion";
import { Floating } from "./Floating";
import { Icon } from "./Icon";

/** How far down a sheet is pulled before letting go closes it. */
const LET_GO = 90;

export interface TrayState {
  readonly open: boolean;
  readonly from: HTMLElement | null;
  /** Opens from this control, or from the one that carries the tray's name (`data-tray`). */
  readonly show: (from?: HTMLElement | null) => void;
  readonly close: () => void;
}

export function useTray(name: string): TrayState {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState<HTMLElement | null>(null);
  const show = useCallback(
    (control?: HTMLElement | null) => {
      setFrom(control ?? document.querySelector<HTMLElement>(`[data-tray="${name}"]`));
      setOpen(true);
    },
    [name],
  );
  const close = useCallback(() => setOpen(false), []);
  return useMemo(() => ({ open, from, show, close }), [open, from, show, close]);
}

/** Fills a tray in as it opens, and only then: news from elsewhere doesn't undo what the person is doing in it. */
export function useAsItOpens({ open }: TrayState, fill: () => void): void {
  const latest = useRef(fill);
  latest.current = fill;
  useEffect(() => {
    if (open) latest.current();
  }, [open]);
}

/**
 * A tray: it opens from what was pressed, over what the person was doing,
 * holds one thing, and changes height as that thing changes. A step inside it
 * slides in, and its icon goes back instead of closing. On a narrow page it is
 * a sheet from the bottom that can be pulled down.
 */
export function Tray({
  tray: { open, from, close: onClose },
  title,
  onBack,
  step = "",
  direction,
  width = 400,
  actions,
  children,
}: {
  tray: TrayState;
  title: string;
  /** Set on a step that came from another one. */
  onBack?: (() => void) | undefined;
  /** Names the step on show, so a new one slides in. */
  step?: string;
  direction?: "left" | "right" | undefined;
  width?: number;
  /** Beside the title, at its end. */
  actions?: ReactNode;
  children: ReactNode;
}) {
  const pull = useRef<{ readonly y: number; readonly sheet: HTMLElement }>(undefined);
  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    const sheet = event.currentTarget.closest<HTMLElement>("[data-sheet] > .floating");
    if (!sheet || (event.target as HTMLElement).closest("button, input")) return;
    pull.current = { y: event.clientY, sheet };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    if (pull.current) pull.current.sheet.style.translate = `0 ${Math.max(0, event.clientY - pull.current.y)}px`;
  };
  const onPointerUp = (event: PointerEvent<HTMLElement>) => {
    const held = pull.current;
    pull.current = undefined;
    if (!held) return;
    if (event.clientY - held.y > LET_GO) return onClose();
    held.sheet.style.transition = "translate 0.4s var(--spring)";
    held.sheet.style.translate = "0 0";
    held.sheet.addEventListener("transitionend", () => held.sheet.style.removeProperty("transition"), { once: true });
  };

  return (
    <Floating open={open} from={from} onClose={onClose} width={width} step={step} sheet className="tray" role="dialog" aria-modal="true" aria-label={title}>
      <header className="tray-head" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
        <h2 className="tray-title" key={title}>
          {title}
        </h2>
        {actions}
        <button type="button" className="tray-close" data-back={onBack ? "" : undefined} aria-label={onBack ? "Back" : "Close"} onClick={onBack ?? onClose}>
          <Icon name={onBack ? "back" : "close"} />
        </button>
      </header>
      <Smooth className="tray-smooth">
        <div className="tray-body" key={step} data-from={direction}>
          {children}
        </div>
      </Smooth>
    </Floating>
  );
}
