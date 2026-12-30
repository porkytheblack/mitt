"use client";

import { useRef } from "react";
import { callDesk, type Desk } from "@/lib/voice/call";
import { Strip } from "../dock/Strip";
import { Icon } from "../ui/Icon";

/** Over the box to write in: that a call is being begun, or why there is none. */
export function CallStrip({ desk: { beginning, trouble, call } }: { desk: Desk }) {
  const shown = beginning !== undefined || trouble !== undefined;
  const words = beginning === "asking" ? "Allow the microphone where your browser asks for it" : beginning ? "Calling…" : trouble?.text;
  // Kept while it folds away.
  const last = useRef(words);
  if (words) last.current = words;
  const { without } = trouble ?? {};
  return (
    <Strip
      shown={shown}
      about="Calling"
      className="call-strip"
      line={
        <>
          <Icon name={trouble ? "micOff" : "mic"} />
          <span role="status">{last.current}</span>
        </>
      }
      action={
        beginning ? (
          <button type="button" className="button small" onClick={() => callDesk.giveUp()}>
            Cancel
          </button>
        ) : (
          <>
            {without && !call ? (
              <button type="button" className="button small" title="It speaks, and you write" onClick={() => void callDesk.begin(without.threadId, without.whose, { ears: false })}>
                Call and write
              </button>
            ) : null}
            <button type="button" className="button small" onClick={() => callDesk.dismiss()}>
              OK
            </button>
          </>
        )
      }
    />
  );
}
