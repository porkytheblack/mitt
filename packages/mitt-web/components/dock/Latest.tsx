"use client";

import { usePresence } from "@/lib/motion";
import { Icon } from "../ui/Icon";

/** Under the conversation's end, once the person has scrolled away from it. */
export function Latest({ away, running, onJump }: { away: boolean; running: boolean; onJump: () => void }) {
  const { ref, present, state } = usePresence<HTMLButtonElement>(away);
  if (!present) return null;
  return (
    <button type="button" className="jump" ref={ref} data-state={state} onClick={onJump} aria-label="Go to the latest">
      <Icon name="arrowDown" />
      {running ? "Latest" : null}
    </button>
  );
}
