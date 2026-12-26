import { useEffect, useState } from "react";
import { api } from "./api";
import type { EventHub } from "./hub";
import type { GitStatus } from "./types";

/** Daemon events after which a workspace's files may differ: a turn ended, or one was undone. */
const CHANGED: ReadonlySet<string> = new Set(["daemon.turn.ended", "checkpoints.undone"]);

/**
 * The git state of a session's workspace (the project's folder, or its
 * worktree), read again after each turn, each undo, and when the window
 * comes back into focus, since the person may have committed meanwhile.
 * Undefined until read; null when it couldn't be (no git plugin, say).
 */
export function useGitStatus(root: string | undefined, hub: EventHub): GitStatus | null | undefined {
  const [status, setStatus] = useState<GitStatus | null>();

  useEffect(() => {
    setStatus(undefined);
    if (!root) return;
    let live = true;
    const read = () => {
      api.gitStatus(root).then(
        (found) => live && setStatus(found),
        () => live && setStatus(null),
      );
    };
    read();
    const offEvents = hub.subscribe((event) => {
      // Another session's turn changes only its own workspace.
      if (CHANGED.has(event.type) && (typeof event.data.root !== "string" || event.data.root === root)) read();
    });
    window.addEventListener("focus", read);
    return () => {
      live = false;
      offEvents();
      window.removeEventListener("focus", read);
    };
  }, [root, hub]);

  return status;
}
