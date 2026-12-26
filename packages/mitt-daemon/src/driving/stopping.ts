import type { FoundryRuntime } from "glove-foundry";
import type { Looks } from "./look.js";
import { voidUnread } from "./unread.js";

/**
 * Stops a thread as it is now: its turns end, and what waits for an answer or
 * hasn't been read is void. What comes later isn't meant: a message sent since
 * starts a turn as ever. Answers, once all of that is done, with whether there
 * was anything to stop.
 */
export async function stopThread(runtime: FoundryRuntime, looks: Looks, threadId: string): Promise<boolean> {
  const now = new Date().toISOString();
  // A turn that waited long for an answer has ended, and what it asked is still open.
  const asking = (await looks.at(threadId)).approvals.map(({ runId }) => runId);
  const meant = new Set<string | undefined>();
  const stopped = new Set<string>();
  let anyVoid = false;
  for (;;) {
    // Before the turn ends, or that would start the next one; and again after, in case Foundry was handing it over just then.
    for (const runId of await voidUnread(runtime.data, threadId, now)) {
      anyVoid = true;
      meant.add(runId);
    }
    // One in line would start as the one ahead of it ends, so the last goes first.
    const live = (await looks.live(threadId)).filter(({ id, createdAt }) => createdAt <= now || meant.has(id)).reverse();
    const runs = [...new Set([...live.map(({ id }) => id), ...asking])].filter((id) => !stopped.has(id));
    if (runs.length === 0) break;
    for (const id of runs) {
      await runtime.cancel(id);
      stopped.add(id);
    }
  }
  looks.holdsNothing(threadId, now);
  return anyVoid || stopped.size > 0;
}
