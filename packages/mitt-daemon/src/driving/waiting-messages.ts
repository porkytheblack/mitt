import { Effect } from "effect";
import type { FoundryEventRecord, FoundryMessageInput, FoundryRuntime } from "glove-foundry";
import { InTurn } from "../in-turn.js";
import type { RunRecord } from "../history/index.js";
import type { Looks } from "./look.js";

/** A message that waits: in the event it was sent in while a turn was under way, or with a run of its own in line. */
export type WaitingMessage = { readonly event: string } | { readonly run: string };

/** What became of taking one back: here it is, whole, or a turn has read it already. */
export type TakenBack = { readonly taken: true; readonly message: FoundryMessageInput } | { readonly taken: false };

/**
 * What a client hears of one that was taken back, among the events of the run
 * it was sent to. One without a `messageId` is the message of that run, which
 * ends as cancelled and never was a turn.
 */
export const TAKEN_BACK_EVENT = "message.taken-back";

/** Whether a run was in line and never began, since its message was taken back. */
export const wasTakenBack = (runtime: FoundryRuntime, { id, status }: Pick<RunRecord, "id" | "status">): boolean =>
  status === "cancelled" && runtime.observability.list({ runId: id, limit: 5_000 }).some(({ type, data }) => type === TAKEN_BACK_EVENT && (data as { messageId?: string }).messageId === undefined);

/** What was decided of a thread's messages: whoever came first has one. */
interface Decided {
  /** By the turn that read it. One that was cut off leaves the message for the next, and it waits again. */
  readonly read: Map<string, string | undefined>;
  readonly taken: Set<string>;
}

/**
 * Messages that no turn has read yet. Whoever sent one may take it back, and
 * a turn says here which one it is about to read. Both are answered one after
 * the other, so a message is never read and taken back.
 */
export class WaitingMessages {
  private readonly asked = new InTurn();
  private readonly decided = new Map<string, Decided>();

  constructor(
    private readonly runtime: FoundryRuntime,
    private readonly looks: Looks,
  ) {}

  /** A turn is about to read a message; false when that was taken back. */
  reads(threadId: string, eventId: string): Promise<boolean> {
    return this.asked.run(threadId, async () => {
      const { read, taken } = this.of(threadId);
      if (taken.has(eventId)) return false;
      const record = (await this.sent(threadId)).find(({ event }) => event.id === eventId);
      if (record?.status === "expired") return false;
      read.set(eventId, await this.turnOf(threadId));
      return true;
    });
  }

  takeBack(threadId: string, which: WaitingMessage): Promise<TakenBack> {
    return this.asked.run(threadId, () => ("run" in which ? this.takeRun(threadId, which.run) : this.takeEvent(threadId, which.event)));
  }

  /** One in line has read its message once it begins. */
  private async takeRun(threadId: string, runId: string): Promise<TakenBack> {
    const run = await this.runtime.getRun(runId);
    if (run?.conversationId !== threadId || run.status !== "pending") return { taken: false };
    const { message = "" } = (run.input ?? {}) as { readonly message?: FoundryMessageInput };
    this.tell(runId, { agentId: run.agentId, conversationId: threadId });
    await this.runtime.cancel(runId);
    return { taken: true, message };
  }

  /**
   * The turn under way may have the event already, and asks before it reads
   * it. Foundry's journal says that nothing is due any more, or the event
   * would start the next turn, also after the daemon starts again.
   */
  private async takeEvent(threadId: string, eventId: string): Promise<TakenBack> {
    const { read, taken } = this.of(threadId);
    const record = (await this.sent(threadId)).find(({ event }) => event.id === eventId);
    const turn = await this.turnOf(threadId);
    if (!record || record.status !== "pending" || (read.has(eventId) && read.get(eventId) === turn)) return { taken: false };
    taken.add(eventId);
    await Effect.runPromise(this.runtime.data.putEvent!({ ...record, status: "expired" }));
    const runId = record.runId ?? turn;
    this.tell(runId, { agentId: record.target.agentId, conversationId: threadId, messageId: eventId });
    return { taken: true, message: record.event.content };
  }

  private tell(runId: string | undefined, data: Readonly<Record<string, unknown>>): void {
    this.runtime.observability.append({ type: TAKEN_BACK_EVENT, category: "extension", ...(runId ? { runId } : {}), data });
  }

  /** The messages sent to a thread, as opposed to what Foundry itself has to tell it. */
  private async sent(threadId: string): Promise<FoundryEventRecord[]> {
    const records = await Effect.runPromise(this.runtime.data.listEvents?.({ conversationId: threadId }) ?? Effect.succeed([]));
    return records.filter(({ target, delivery }) => target.conversationId === threadId && delivery.kind === "agent-message");
  }

  /** The turn under way. */
  private async turnOf(threadId: string): Promise<string | undefined> {
    return (await this.looks.live(threadId))[0]?.id;
  }

  private of(threadId: string): Decided {
    let decided = this.decided.get(threadId);
    if (!decided) this.decided.set(threadId, (decided = { read: new Map(), taken: new Set() }));
    return decided;
  }

  /** The thread is gone. */
  forget(threadId: string): void {
    this.decided.delete(threadId);
  }
}
