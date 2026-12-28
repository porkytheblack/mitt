"use client";

import { useState, type CSSProperties } from "react";
import type { Arrival } from "@/lib/repositories";
import { Icon } from "../ui/Icon";
import { Strip } from "./Strip";

/** A repository on its way here, over the message box: how far it is, or why it doesn't come. */
export function ArrivalStrip({ arrival, onAgain, onGiveUp }: { arrival: Arrival | undefined; onAgain: () => void; onGiveUp: () => void }) {
  // Kept while the strip folds away.
  const [last, setLast] = useState(arrival);
  if (arrival && arrival !== last) setLast(arrival);
  if (!last) return null;
  const { id, step, done, problem } = last;
  return (
    <Strip
      shown={arrival !== undefined}
      about="Repository"
      className="arrival"
      line={
        problem ? (
          <>
            <Icon name="globe" />
            <span className="strip-label" role="status">
              <strong>{id}</strong> couldn&apos;t be copied
            </span>
          </>
        ) : (
          <>
            <span className="dot dot-live" data-tone="ok" aria-hidden />
            <span className="strip-label" role="status">
              {step} <strong>{id}</strong>
            </span>
            <span className="strip-count">{Math.round(done * 100)} %</span>
            <span className="arrival-bar" style={{ "--done": done } as CSSProperties} aria-hidden />
          </>
        )
      }
      action={
        <>
          {problem ? (
            <button type="button" className="button small" onClick={onAgain}>
              Try again
            </button>
          ) : null}
          <button type="button" className="button small quiet" onClick={onGiveUp}>
            {problem ? "Never mind" : "Cancel"}
          </button>
        </>
      }
      problem={problem}
    />
  );
}
