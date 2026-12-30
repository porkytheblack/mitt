"use client";

import { useState } from "react";
import type { Carried } from "@/lib/results";
import { Icon } from "../ui/Icon";
import { Strip } from "./Strip";

/** What a new session goes on from, over the message box, until it is begun. */
export function CarriedStrip({ from, onForget }: { from: ReadonlyArray<Carried>; onForget: () => void }) {
  // Kept while the strip folds away.
  const [last, setLast] = useState(from);
  if (from.length && from !== last) setLast(from);
  if (last.length === 0) return null;
  return (
    <Strip
      shown={from.length > 0}
      about="What it carries on from"
      className="carried"
      line={
        <>
          <Icon name="link" />
          <span className="strip-label">
            Carries on from <strong>{last.map(({ title }) => title).join(", ")}</strong>
          </span>
        </>
      }
      action={
        <button type="button" className="button small quiet" onClick={onForget}>
          Start without it
        </button>
      }
    />
  );
}
