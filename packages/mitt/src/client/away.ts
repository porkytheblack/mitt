import { setTimeout as sleep } from "node:timers/promises";
import { DaemonError, UnreachableError } from "mitt-daemon/client";

/*
 * A daemon that doesn't answer may be back in a moment: it starts again, or
 * the network was down. What only asks can be asked again.
 */

/** What something in front of a daemon answers while there is none behind it. */
const NOBODY_THERE = new Set([502, 503, 504]);

/** Whether a request failed because the daemon isn't there, rather than for what it asked. */
export const isAway = (error: unknown): boolean => error instanceof UnreachableError || (error instanceof DaemonError && NOBODY_THERE.has(error.status));

/** How often in a row a question may fail before it is given up, and how long to wait before the next try. */
const MOST_TRIES = 5;
const AGAIN_MS = 250;

/** Asks, and again when nobody was there: a few times, for a connection that broke. */
export async function askAgain<T>(ask: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await ask();
    } catch (error) {
      if (signal?.aborted || !isAway(error) || tries === MOST_TRIES) throw error;
      await sleep(AGAIN_MS * tries, undefined, { signal });
    }
  }
}
