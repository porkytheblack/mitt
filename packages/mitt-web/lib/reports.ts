import { noticeOf, type Notice } from "./notices";
import { runMark, type RunMark } from "./placement";
import { withReviews, type Item, type NoticeItem } from "./timeline";
import { ACTIVE, stringsOf, type MittEvent, type Review, type Run } from "./types";

const REVIEWED = "agent.mitt.review";
const ASKED = "agent.mitt.ask";
const BLOCKED = "agent.mitt.prompt.blocked";

/**
 * Whether what Mitt reported stays with its turn after the run. A retry
 * only matters while it happens; checks or missing results that sent the agent
 * back are in the transcript already, as Mitt's note; and a blocked message
 * has no turn to stay with (it never reached the transcript), so it stays at
 * the end.
 */
const lasting = (notice: Notice) =>
  notice.kind === "checks" || notice.kind === "results" ? notice.outcome !== "retry" : notice.kind !== "retry" && notice.kind !== "prompt-blocked";

/**
 * What a session's runs reported that its transcript doesn't keep: auto mode's
 * decisions, what was offered with a question, Mitt's notices, and which
 * message started which run. The thread shows it with the transcript.
 */
export class Reports {
  /** Auto mode's decisions, by call uid. */
  private readonly reviews = new Map<string, Review>();
  /** The patterns Mitt offered to always allow, by call uid. */
  private readonly asks = new Map<string, ReadonlyArray<string>>();
  /** From runs that are over, by item key. */
  private readonly settled = new Map<string, NoticeItem>();
  private readonly marked = new Map<string, RunMark>();

  /** The runs the person's messages started. */
  get marks(): ReadonlyArray<RunMark> {
    return [...this.marked.values()];
  }

  /** Mitt's notices from runs that are over. */
  get notices(): ReadonlyArray<NoticeItem> {
    return [...this.settled.values()];
  }

  /** The thread with what was said about its calls. */
  over(items: ReadonlyArray<Item>): Item[] {
    return withReviews(items, this.reviews, this.asks);
  }

  mark(run: Run): void {
    const mark = runMark(run);
    if (mark) this.marked.set(run.id, mark);
  }

  /** A run that waited its turn has begun. Answers whether that was news. */
  begun(runId: string, at: string): boolean {
    const mark = this.marked.get(runId);
    if (mark?.startedAt !== Infinity) return false;
    this.marked.set(runId, { ...mark, startedAt: Date.parse(at) });
    return true;
  }

  /** Keeps what an event says about a call. Answers whether it said anything. */
  hear({ type, data }: MittEvent): boolean {
    const uid = typeof data?.uid === "string" ? data.uid : undefined;
    if (!uid) return false;
    if (type === REVIEWED) this.reviews.set(uid, data as unknown as Review);
    else if (type === ASKED) this.asks.set(uid, stringsOf(data.allow));
    else return false;
    return true;
  }

  /** Keeps what a run's events said, read from Foundry's log. Answers whether any of it was news. */
  read(run: Run, events: ReadonlyArray<MittEvent>): boolean {
    // Where a run's own message was blocked it never reached the transcript, which has no turn to report under.
    if (events.some(({ type, data }) => type === BLOCKED && data.messageId === undefined)) return false;
    // A run still going reports its notices live.
    const over = !ACTIVE.has(run.status);
    let news = false;
    for (const event of events) {
      const heard = this.hear(event);
      const kept = over && this.settle(event);
      news ||= heard || kept;
    }
    return news;
  }

  /** A run is over: what stays with its turn once the thread is read from the transcript. */
  keep(reported: ReadonlyArray<NoticeItem>): void {
    for (const item of reported) if (lasting(item.notice)) this.settled.set(item.key, item);
  }

  private settle({ type, data, runId, sequence, timestamp }: MittEvent): boolean {
    const key = `${runId}:${sequence}`;
    const notice = type.startsWith("agent.") ? noticeOf(type.slice("agent.".length), data) : undefined;
    if (!notice || !lasting(notice) || this.settled.has(key)) return false;
    this.settled.set(key, { kind: "notice", key, ...(runId ? { runId } : {}), notice, at: timestamp });
    return true;
  }
}
