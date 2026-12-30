import { useEffect, useState } from "react";
import { api } from "../api";
import type { EventHub } from "../hub";
import type { PastCall } from "./calls";

const NONE: ReadonlyArray<PastCall> = [];

/** The calls begun from a conversation, read again whenever one ends. Without a daemon that has them there are none. */
export function useCalls(threadId: string | undefined, hub: EventHub, on: boolean): ReadonlyArray<PastCall> {
  const [found, setFound] = useState<{ readonly of: string; readonly calls: ReadonlyArray<PastCall> }>();
  useEffect(() => {
    if (!on || !threadId) return;
    let gone = false;
    const read = () =>
      api.calls(threadId).then(
        (calls) => !gone && setFound({ of: threadId, calls }),
        // They stay as they were.
        () => undefined,
      );
    void read();
    const forget = hub.subscribe((event) => {
      if (event.type === "mitt.voice" && event.data["conversationId"] === threadId && event.data["phase"] === "ended") void read();
    });
    const reset = hub.onReset(() => void read());
    return () => {
      gone = true;
      forget();
      reset();
    };
  }, [threadId, hub, on]);
  return found && found.of === threadId ? found.calls : NONE;
}
