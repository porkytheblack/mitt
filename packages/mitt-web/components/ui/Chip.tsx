"use client";

import type { ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

/** A small label that can open something: where a session works, and with what. */
export function Chip({
  icon,
  children,
  mark,
  title,
  tone,
  tray,
  onClick,
}: {
  icon?: IconName;
  /** Cut short where there isn't room for it. */
  children: ReactNode;
  /** A word about it, which is always there whole. */
  mark?: string | undefined;
  title?: string;
  tone?: "sun";
  /** The tray it opens: that tray grows from it, however it was opened. */
  tray?: string;
  onClick?: (from: HTMLElement) => void;
}) {
  const content = (
    <>
      {icon ? <Icon name={icon} /> : null}
      <span className="chip-text">{children}</span>
      {mark ? <span className="chip-mark">{mark}</span> : null}
    </>
  );
  return onClick ? (
    <button type="button" className="chip" data-tone={tone} data-tray={tray} title={title} onClick={(event) => onClick(event.currentTarget)}>
      {content}
    </button>
  ) : (
    <span className="chip" data-tone={tone} title={title}>
      {content}
    </span>
  );
}
