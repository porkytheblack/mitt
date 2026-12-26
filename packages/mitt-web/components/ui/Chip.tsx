"use client";

import type { ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

/** A small label that can open something: where a session works, and with what. */
export function Chip({
  icon,
  children,
  title,
  tone,
  pressed,
  tray,
  onClick,
}: {
  icon?: IconName;
  children: ReactNode;
  title?: string;
  tone?: "sun";
  /** For one that switches something on and off. */
  pressed?: boolean;
  /** The tray it opens: that tray grows from it, however it was opened. */
  tray?: string;
  onClick?: (from: HTMLElement) => void;
}) {
  const content = (
    <>
      {icon ? <Icon name={icon} /> : null}
      <span className="chip-text">{children}</span>
    </>
  );
  return onClick ? (
    <button type="button" className="chip" data-tone={tone} data-tray={tray} aria-pressed={pressed} title={title} onClick={(event) => onClick(event.currentTarget)}>
      {content}
    </button>
  ) : (
    <span className="chip" data-tone={tone} title={title}>
      {content}
    </span>
  );
}
