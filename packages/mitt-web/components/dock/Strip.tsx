"use client";

import { useState, type ReactNode } from "react";
import { Unfold } from "../motion";
import { Problem } from "../settings/parts";

/**
 * A line over the message box, which opens to more of the same. It folds out
 * of the box's top edge, and back into it once there is nothing to say.
 */
export function Strip({
  shown,
  about,
  className = "",
  line,
  action,
  problem,
  children,
}: {
  shown: boolean;
  /** What it is about, for those who don't see it. */
  about: string;
  className?: string;
  line: ReactNode | ((isOpen: boolean) => ReactNode);
  /** What can be done about it right here, at the line's end. */
  action?: ReactNode;
  /** Why that didn't work. */
  problem?: string | undefined;
  /** What it opens to. */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const said = typeof line === "function" ? line(open) : line;
  return (
    <Unfold open={shown}>
      <section className={`strip ${className}`} aria-label={about} data-open={open ? "" : undefined}>
        <div className="strip-head">
          {children ? (
            <button type="button" className="strip-line" aria-expanded={open} onClick={() => setOpen(!open)}>
              {said}
              <span className="chevron" aria-hidden />
            </button>
          ) : (
            <div className="strip-line">{said}</div>
          )}
          {action}
        </div>
        <Unfold open={problem !== undefined}>
          <Problem>{problem}</Problem>
        </Unfold>
        {children ? <Unfold open={open}>{children}</Unfold> : null}
      </section>
    </Unfold>
  );
}
