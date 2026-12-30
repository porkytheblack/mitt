"use client";

import { useComputer } from "@/lib/computer";
import { CopyButton } from "../chat/Code";
import { Mitt } from "../mitt/Mitt";

/** While the page finds out whether the daemon answers. */
export function Loading() {
  return (
    <div className="splash" aria-busy="true">
      <Mitt mood="walk" scale={3} />
    </div>
  );
}

const START = "mitt daemon start";

/** The daemon isn't there: how to start it. The page carries on by itself once it is. */
export function Offline({ reason, onRetry, onFirst }: { reason: string; onRetry: () => void; /** In a profile that isn't the first: the way to that one. */ onFirst?: () => void }) {
  const computer = useComputer();
  return (
    <div className="splash">
      <div className="offline">
        <Mitt mood="sleep" scale={4} />
        <h1>Mitt is asleep</h1>
        {computer ? (
          <p>This page shows Mitt on {computer}, which isn&apos;t answering. See that it runs there, and that this computer can reach it.</p>
        ) : (
          <>
            <p>This page works through a daemon on your computer, and it isn&apos;t answering. Start it in a terminal:</p>
            <div className="offline-command">
              <code>{START}</code>
              <CopyButton text={START} />
            </div>
          </>
        )}
        <button type="button" className="button primary" onClick={onRetry}>
          Try again
        </button>
        {onFirst ? (
          <button type="button" className="button" onClick={onFirst}>
            Go to your first profile
          </button>
        ) : null}
        <p className="offline-reason">{reason} The page tries again every few seconds.</p>
      </div>
    </div>
  );
}
