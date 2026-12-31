import type { FoundryApproval, FoundryResult, FoundryRuntime } from "glove-foundry";
import type { RunHistory, RunRecord } from "../history/index.js";
import type { Standing } from "./state.js";
import { wasTakenBack } from "./waiting-messages.js";

/** How a thread stands at one moment: enough to tell whether it goes on by itself. */
export interface Look {
  readonly state: Standing;
  /** The turn under way, or the last one. */
  readonly run?: RunRecord;
  /** What waits for an answer, oldest first. */
  readonly approvals: ReadonlyArray<FoundryApproval>;
}

/** Whether a turn is under way: running, or in line behind one that is. */
export const isLive = ({ status }: RunRecord): boolean => status === "pending" || status === "running";

/** How long Foundry may take to start the next turn, when the last one left something for it. */
const NEXT_TURN_MS = 10_000;
/** The same, when it can't be known whether it did. */
const MAYBE_NEXT_TURN_MS = 2_000;

const within = (ms: number, since: string | undefined): boolean => since !== undefined && Date.now() - Date.parse(since) < ms;

/**
 * Looks at threads, often while someone waits for one, so a look reads no
 * transcript. What it goes by outlasts the daemon: the record of runs, and
 * the approvals.
 */
export class Looks {
  /** Threads whose turn a message was sent to that wasn't listening yet, or no longer, and when. */
  private readonly unheard = new Map<string, string>();

  constructor(
    private readonly runtime: FoundryRuntime,
    private readonly history: RunHistory,
  ) {}

  async at(threadId: string): Promise<Look> {
    const [runs, everything] = await Promise.all([this.history.ofConversation(threadId, this.runtime), this.runtime.listApprovals()]);
    const own = everything.filter((approval) => approval.conversationId === threadId);
    const approvals = own.filter(({ status }) => status === "pending");
    const run = runs.find(isLive) ?? runs.filter((one) => !wasTakenBack(this.runtime, one)).at(-1);
    if (!run) return { state: "new", approvals };
    if (isLive(run)) return { state: approvals.some(({ runId }) => runId === run.id) ? "waiting" : "working", run, approvals };
    if (approvals.length) return { state: "waiting", run, approvals };

    // Foundry ends a turn that waits long for an answer, and starts the next one when that is given.
    const asked = own.filter(({ runId, suspendedAt }) => runId === run.id && suspendedAt);
    if (await this.goesOn(threadId, run, asked)) return { state: "working", run, approvals };
    if (run.status === "failed") return { state: "failed", run, approvals };
    return { state: run.status === "cancelled" || asked.length ? "stopped" : "done", run, approvals };
  }

  /** The thread's turns under way: the one that runs, then those in line behind it. */
  async live(threadId: string): Promise<RunRecord[]> {
    return (await this.history.ofConversation(threadId, this.runtime)).filter(isLive);
  }

  /** A message was sent to the thread's turn, and Foundry holds it until one listens. */
  sentUnheard(threadId: string, at: string): void {
    this.unheard.set(threadId, at);
  }

  /** What was held for the thread `by` then is void: no turn is coming for it. */
  holdsNothing(threadId: string, by: string): void {
    const since = this.unheard.get(threadId);
    if (since !== undefined && since <= by) this.unheard.delete(threadId);
  }

  /**
   * Whether the next turn is on its way though nothing shows it yet: the last
   * one waited for an answer that has just been given, or a message was sent
   * to it too late to be read. Whoever waits for the thread would otherwise
   * take the end of that turn for the end of the work.
   */
  private async goesOn(threadId: string, run: RunRecord, asked: ReadonlyArray<FoundryApproval>): Promise<boolean> {
    if (asked.length) return asked.some(({ status, settledInRun, resolvedAt }) => (status === "approved" || status === "denied") && !settledInRun && within(NEXT_TURN_MS, resolvedAt));
    if (this.isHeld(threadId, run)) return true;
    const given = run.status === "cancelled" ? 0 : this.delivered(run.id);
    if (given === 0) return false;
    if (run.status === "failed") return within(MAYBE_NEXT_TURN_MS, run.completedAt);
    const output = (await this.runtime.getRun(run.id))?.output as FoundryResult | undefined;
    return output !== undefined && given > (output.consumedEventIds?.length ?? 0) && within(NEXT_TURN_MS, run.completedAt);
  }

  /** Whether a message sent to the thread is still held: no turn has been handed one since. */
  private isHeld(threadId: string, run: RunRecord): boolean {
    const since = this.unheard.get(threadId);
    if (since === undefined) return false;
    const taken = this.handovers({}).some(({ timestamp, data }) => timestamp >= since && data.conversationId === threadId);
    if (!taken && (within(NEXT_TURN_MS, since) || within(NEXT_TURN_MS, run.completedAt))) return true;
    this.unheard.delete(threadId);
    return false;
  }

  /** How many messages a turn was handed, to start it or while it worked. */
  private delivered(runId: string): number {
    return this.handovers({ runId }).reduce((sum, { data }) => sum + Number(data.count ?? 0), 0);
  }

  /** The times Foundry handed messages to a turn, newest last. */
  private handovers(of: { readonly runId?: string }): Array<{ readonly timestamp: string; readonly data: { readonly conversationId?: unknown; readonly count?: unknown } }> {
    return this.runtime.observability
      .list({ ...of, category: "system", limit: 5_000 })
      .filter(({ type }) => type === "delegation.delivered")
      .map(({ timestamp, data }) => ({ timestamp, data: (data ?? {}) as { conversationId?: unknown; count?: unknown } }));
  }
}
