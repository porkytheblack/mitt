"use client";

import { useState } from "react";
import { lengthOf, type PastCall as Past } from "@/lib/voice/calls";
import { endOf } from "@/lib/voice/words";
import { Unfold } from "../motion";
import { Icon } from "../ui/Icon";

const timeOf = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

/** A call that is over: a line in the conversation, which opens to what was said. */
export function PastCall({ call, agent }: { call: Past; agent: string }) {
  const [open, setOpen] = useState(false);
  const who = { you: "You", it: "Voice", mitt: agent } as const;
  const { lines } = call;
  const end = endOf(call);
  // What it was about is what the person said first.
  const about = lines.find((line) => line.who === "you")?.text ?? lines[0]?.text ?? "Nothing was said";
  return (
    <div className="between call-letter">
      <button type="button" className="between-line" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="call-mark" aria-hidden>
          <Icon name="call" />
        </span>
        <span className="between-who">Call, {lengthOf(call)}</span>
        <span className="between-words">{about}</span>
        <span className="chevron" aria-hidden />
      </button>
      <Unfold open={open}>
        <div className="between-whole">
          <p className="call-when">
            <time dateTime={call.startedAt}>{new Date(call.startedAt).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}, {timeOf(call.startedAt)}</time>
          </p>
          {lines.length ? (
            <ol className="call-said">
              {lines.map((line, index) => (
                <li key={index} data-who={line.who}>
                  <span className="call-who">{who[line.who]}</span>
                  <span>{line.text}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p>Nothing was said.</p>
          )}
          {end ? <p className="call-when">{end}</p> : null}
        </div>
      </Unfold>
    </div>
  );
}
