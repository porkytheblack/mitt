"use client";

import { useState } from "react";
import type { TrustState } from "@/lib/types";
import { TrustQuestion, wantsOf } from "../dock/Trust";
import { Unfold } from "../motion";
import { Tile } from "../ui/Icon";

/** What a session's project may not run yet, under the message that tells of it. */
export function LetterTrust({ waiting, project, onAllow, onDismiss }: { waiting: ReadonlyArray<TrustState>; /** Its name, when it is known. */ project: string | undefined; onAllow: (keys: ReadonlyArray<string>) => Promise<void>; onDismiss: (keys: ReadonlyArray<string>) => void }) {
  // Kept while the card folds away.
  const [shown, setShown] = useState(waiting);
  if (waiting.length && waiting !== shown) setShown(waiting);
  if (!shown.length) return null;
  return (
    <Unfold open={waiting.length > 0} className="letter-ask">
      <div className="ask-card">
        <div className="ask-top">
          <Tile kind="check" icon="shield" size="large" />
          <div className="ask-head">
            <h2 className="ask-question">
              {project ?? "The project"} wants to {wantsOf(shown)}
            </h2>
          </div>
        </div>
        <TrustQuestion items={shown} onAllow={onAllow} onDismiss={() => onDismiss(shown.map(({ key }) => key))} />
      </div>
    </Unfold>
  );
}
