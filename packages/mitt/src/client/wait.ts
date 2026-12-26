import { setTimeout as sleep } from "node:timers/promises";
import { UnreachableError, type ThreadState } from "mitt-daemon/client";
import { isAway } from "./away.js";
import type { Link } from "./link.js";

export interface WaitOptions {
  /** The longest to wait, in seconds. Default: for as long as it takes. */
  readonly seconds?: number;
  /** Approvals whoever waits knows of and won't answer: they are no reason to stop waiting. */
  readonly known?: ReadonlyArray<string>;
  /** Stops waiting; the session goes on. */
  readonly signal?: AbortSignal;
}

/** The longest one request waits for news: anything on the way may cut off one that takes longer. */
export const WAIT_S = 45;
/** How long a daemon may be away before waiting is given up, and how soon to look again. */
const AWAY_MS = 30_000;
const LOOK_MS = 1_000;

/** Whether a session goes on by itself: it works, or all it waits for is known. */
const goesOn = ({ state, approvals }: ThreadState, known: ReadonlyArray<string>): boolean =>
  state === "working" || (state === "waiting" && approvals.every(({ id }) => known.includes(id)));

/**
 * Waits until a session stops working or needs someone, or the time is up,
 * and answers with how it stands. It goes on past a daemon that starts again.
 * One that was stopped isn't started for this: nothing runs there to wait for.
 */
export async function waitFor(link: Link, sessionId: string, { seconds, known = [], signal }: WaitOptions = {}): Promise<ThreadState> {
  const end = seconds === undefined ? Number.POSITIVE_INFINITY : Date.now() + seconds * 1_000;
  const left = () => Math.max(0, end - Date.now());
  let lostAt: number | undefined;
  for (;;) {
    try {
      const daemon = await link.running();
      if (!daemon) throw new UnreachableError("Mitt isn't running here, so no session is at work. Sending one a message starts it again.", false);
      const state = await daemon.state(sessionId, { wait: Math.min(left() / 1_000, WAIT_S), known, signal });
      lostAt = undefined;
      if (left() === 0 || !goesOn(state, known)) return state;
    } catch (error) {
      if (signal?.aborted || !isAway(error)) throw error;
      lostAt ??= Date.now();
      if (left() === 0 || Date.now() - lostAt >= AWAY_MS) throw error;
      await sleep(Math.min(LOOK_MS, left()), undefined, { signal });
    }
  }
}
