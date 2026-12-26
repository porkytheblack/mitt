import { setTimeout as sleep } from "node:timers/promises";
import type { DaemonClient, ThreadState, WaitingApproval } from "mitt-daemon/client";
import { askAgain } from "./away.js";
import { TurnEvents, type EventHandlers } from "./turn-events.js";
import { WAIT_S } from "./wait.js";

export interface FollowHandlers extends EventHandlers {
  /** A call waits for an answer; each is told once. Whoever answers it, the turn goes on. */
  onApproval?(approval: WaitingApproval): Promise<void> | void;
}

/** How long a turn's last events may take to arrive once it is over. */
const LAST_EVENTS_MS = 2_000;
/** How soon to look again for a turn that is about to start. */
const LOOK_MS = 200;

/** Whether a session hasn't stopped: it works, or waits to go on. */
const isAtWork = ({ state }: ThreadState): boolean => state === "working" || state === "waiting";

/**
 * Follows a session until it stops, or waits for an answer `onApproval` didn't
 * give: what it reports goes to the handlers as it happens. A message that
 * came too late for one turn starts the next, which is followed too. Answers
 * with how the session stands then.
 */
export async function follow(daemon: DaemonClient, sessionId: string, handlers: FollowHandlers, signal?: AbortSignal): Promise<ThreadState> {
  const told = new Set<string>();
  /** The turns followed so far: what waits from before them is not part of this. */
  const turns = new Set<string>();
  const tell = async (approvals: ReadonlyArray<WaitingApproval>): Promise<boolean> => {
    const news = approvals.filter(({ id, runId }) => turns.has(runId) && !told.has(id));
    for (const approval of news) {
      told.add(approval.id);
      await handlers.onApproval?.(approval);
    }
    return news.length > 0;
  };

  for (;;) {
    signal?.throwIfAborted();
    const state = await askAgain(() => daemon.state(sessionId, { signal }), signal);
    if (!isAtWork(state)) return state;
    if (state.run && !state.run.finishedAt) {
      turns.add(state.run.id);
      await followTurn(daemon, sessionId, state.run.id, handlers, tell, signal);
    } else if (state.state === "working") await sleep(LOOK_MS);
    // A turn ends when it has waited long for an answer, and another goes on from there once it has one.
    else if (!(await tell(state.approvals))) return state;
  }
}

/** Follows one turn to its end, with `tell` for the calls that wait. */
async function followTurn(
  daemon: DaemonClient,
  sessionId: string,
  runId: string,
  handlers: EventHandlers,
  tell: (approvals: ReadonlyArray<WaitingApproval>) => Promise<unknown>,
  signal: AbortSignal | undefined,
): Promise<void> {
  const over = new AbortController();
  const until = signal ? AbortSignal.any([signal, over.signal]) : over.signal;
  const events = new TurnEvents(handlers);
  const reporting = (async () => {
    for await (const event of daemon.runEvents(runId, until)) events.handle(event);
  })();
  const asking = (async () => {
    const seen = new Set<string>();
    while (!until.aborted) {
      const state = await askAgain(() => daemon.state(sessionId, { wait: WAIT_S, known: [...seen], signal: until }), until);
      if (!isAtWork(state) || state.run?.id !== runId || state.run.finishedAt) return;
      for (const { id } of state.approvals) seen.add(id);
      await tell(state.approvals);
    }
  })().catch((error: unknown) => {
    if (!until.aborted) throw error;
  });
  try {
    await Promise.race([reporting, asking.then(() => sleep(LAST_EVENTS_MS, undefined, { signal: until }).catch(() => undefined))]);
  } finally {
    over.abort();
  }
  // Whoever is asked for an answer may still be thinking: the turn waits for it, even one that has ended meanwhile.
  await Promise.all([reporting, asking]);
}
