import { Effect } from "effect";
import type { FoundryApproval, FoundryDataAdapter, FoundryEventRecord } from "glove-foundry";

/** An answer the turn that asked didn't take in: Foundry owes the thread a turn for it. */
const isOwed = ({ status, settledInRun, resumedAt }: FoundryApproval) => (status === "approved" || status === "denied") && !settledInRun && !resumedAt;

/** The approval an event brings the answer to, if it does. */
const approvalOf = ({ event }: FoundryEventRecord) => (event.metadata?.approval as { readonly id?: string } | undefined)?.id;

/**
 * Voids what a thread had been sent `by` then, and any answer to what it had
 * asked by then, that no turn has taken in. Foundry keeps both until one has,
 * and starts a turn for them: when the one under way ends, and again whenever
 * the daemon starts. So a thread someone had stopped would go on by itself,
 * with a call that was allowed just before if there was one. What was sent for
 * a later turn, and doesn't start one, stays.
 *
 * Answers with one entry for each thing voided: the turn it had been handed
 * to, or undefined.
 */
export async function voidUnread(data: FoundryDataAdapter, threadId: string, by: string): Promise<Array<string | undefined>> {
  const approvals = await Effect.runPromise(data.listApprovals?.() ?? Effect.succeed([]));
  const asked = approvals.filter(({ conversationId, requestedAt }) => conversationId === threadId && requestedAt <= by);
  const owed = asked.filter(isOwed);
  for (const approval of owed) await Effect.runPromise(data.putApproval!({ ...approval, settledInRun: true }));

  const askedFor = new Set<string | undefined>(asked.map(({ id }) => id));
  const events = await Effect.runPromise(data.listEvents?.() ?? Effect.succeed([]));
  const unread = events
    .filter(({ target, status, policy }) => target.conversationId === threadId && status === "pending" && policy.whenIdle !== "defer")
    .filter((record) => record.createdAt <= by || askedFor.has(approvalOf(record)));
  for (const record of unread) await Effect.runPromise(data.putEvent!({ ...record, status: "expired" }));
  return [...owed.map(() => undefined), ...unread.map(({ runId }) => runId)];
}
