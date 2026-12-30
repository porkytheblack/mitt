import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { FoundryRuntime } from "glove-foundry";
import { NotFoundError } from "../errors.js";
import { InTurn } from "../in-turn.js";
import { Records, byThread } from "../records.js";
import type { ThreadState } from "./state.js";
import { LONGEST_WAIT_S } from "./state.js";
import type { Patience } from "./wait.js";

/** Where the news of a thread comes from, as an event's source. */
export const THREAD_NEWS = "daemon:thread";

/** What the news of a thread says of it. How it stands may have changed by the time it is read. */
export interface ThreadNews {
  readonly instanceId: string;
  readonly threadId: string;
  readonly title?: string;
  readonly state: ThreadState["state"];
  /** What waits for an answer, when that is the news: approvals, and what it would use and may not, by its key. */
  readonly approvals: ReadonlyArray<string>;
}

/** Another thread that is to hear of one. */
interface Watch {
  readonly threadId: string;
  /** The thread that is told, and the instance it is of. */
  readonly to: { readonly agentId: string; readonly conversationId: string };
  /** What it was told of already: what waits for an answer, and the turn that ended. */
  readonly told: ReadonlyArray<string>;
  /** The thread stopped short of being done, so there is nothing to look at until its next turn. */
  readonly rests?: true;
}

export interface TellingServices {
  readonly runtime: FoundryRuntime;
  /** A folder of its own: who is to be told outlasts the daemon. */
  readonly dir: string;
  /** How a thread stands, once a turn that isn't in `known` has ended, or it asks for or would use something that isn't. */
  look(threadId: string, waiting: Patience & { readonly known: ReadonlyArray<string>; readonly wants: true }): Promise<ThreadState>;
  log(line: string): void;
}

/** How long to wait before trying again, longer each time. */
const RETRY_MS = 5_000;
const LONGEST_RETRY_MS = 5 * 60_000;

/**
 * Tells one thread's agent how another thread gets on, so whoever gave it work
 * needn't wait: each time it asks for an answer or would use what isn't
 * allowed, and when a turn of it ends. Once it is done, that is the end of it,
 * until the next message sent to it with someone to tell. One that failed or
 * was stopped isn't done: whoever has it go on, its agent hears how that ends.
 */
export class Telling {
  private readonly watches: Records<Watch>;
  /** Changes to each thread's watch, one after another. */
  private readonly changes = new InTurn();
  /** The watches that are looking, each until a turn of its thread ends or a newer watch takes over. */
  private readonly looking = new Map<string, AbortController>();
  private readonly working = new Set<Promise<void>>();
  private readonly unsubscribe: () => void;
  private stopped = false;

  constructor(private readonly services: TellingServices) {
    this.watches = new Records<Watch>(services.dir, byThread);
    this.unsubscribe = services.runtime.observability.subscribe(({ category, data }) => {
      const threadId = category === "run" ? (data as { readonly conversationId?: unknown }).conversationId : undefined;
      if (typeof threadId === "string" && !this.looking.has(threadId)) void this.wake(threadId).catch((error: unknown) => this.failed(threadId, error));
    });
  }

  /** Goes on with what the last daemon was watching. */
  async resume(): Promise<void> {
    for (const watch of await this.watches.all((key, error) => this.failed(key, error))) if (!watch.rests) this.look(watch);
  }

  /** From now on `to` is told of the thread, instead of whoever was. */
  async watch(threadId: string, to: Watch["to"]): Promise<void> {
    await this.changes.run(threadId, async () => {
      const watch = { threadId, to, told: (await this.watches.read(threadId))?.told ?? [] };
      await this.watches.write(watch);
      this.look(watch);
    });
  }

  async stop(): Promise<void> {
    this.unsubscribe();
    this.stopped = true;
    for (const controller of this.looking.values()) controller.abort();
    await Promise.all(this.working);
  }

  /** Something begins or ends in a thread. One that rests may be going on. */
  private wake(threadId: string): Promise<void> {
    return this.changes.run(threadId, async () => {
      const watch = await this.watches.read(threadId);
      if (!watch?.rests) return;
      const awake = { threadId, to: watch.to, told: watch.told };
      await this.watches.write(awake);
      this.look(awake);
    });
  }

  private failed(threadId: string, error: unknown): void {
    this.services.log(`telling of thread ${threadId}: ${error instanceof Error ? error.message : String(error)}`);
  }

  private look(watch: Watch): void {
    if (this.stopped) return;
    this.looking.get(watch.threadId)?.abort();
    const controller = new AbortController();
    this.looking.set(watch.threadId, controller);
    const work = this.follow(watch, controller.signal).finally(() => {
      if (this.looking.get(watch.threadId) === controller) this.looking.delete(watch.threadId);
      this.working.delete(work);
    });
    this.working.add(work);
  }

  /** Looks until a turn of the thread has ended, and tells of what is new on the way. */
  private async follow(watch: Watch, signal: AbortSignal): Promise<void> {
    const { threadId, to } = watch;
    let { told } = watch;
    let retry = RETRY_MS;
    while (!signal.aborted) {
      try {
        const state = await this.services.look(threadId, { ms: LONGEST_WAIT_S * 1_000, signal, known: told, wants: true });
        if (signal.aborted) return;
        const asks = [...state.approvals.map(({ id }) => id), ...(state.untrusted ?? []).flatMap(({ key, wanted }) => (wanted ? [key] : []))];
        const isOver = state.state !== "working" && state.state !== "waiting";
        const news = [...asks, ...(isOver && state.run ? [state.run.id] : [])];
        const isNew = news.some((id) => !told.includes(id));
        if (!isOver && !isNew) continue;
        if (isNew) await this.tell(to, state, asks);
        told = news;
        retry = RETRY_MS;
        await this.changes.run(threadId, async () => {
          if (signal.aborted) return;
          await (state.state === "done" ? this.watches.remove(threadId) : this.watches.write({ threadId, to, told, ...(isOver ? { rests: true } : {}) }));
        });
        if (isOver) return;
      } catch (error) {
        if (signal.aborted) return;
        // The thread is gone, and there is nothing to tell any more.
        if (error instanceof NotFoundError) return this.changes.run(threadId, () => this.watches.remove(threadId));
        this.failed(threadId, error);
        await sleep(retry, undefined, { signal }).catch(() => undefined);
        retry = Math.min(retry * 2, LONGEST_RETRY_MS);
      }
    }
  }

  /** The thread is gone: nobody is told of it any more, and it is told of nothing. */
  async forget(threadId: string): Promise<void> {
    const watches = await this.watches.all(() => undefined);
    const its = watches.filter(({ to }) => to.conversationId === threadId).map((watch) => watch.threadId);
    for (const watched of new Set([threadId, ...its])) {
      await this.changes.run(watched, async () => {
        this.looking.get(watched)?.abort();
        await this.watches.remove(watched);
      });
    }
  }

  /** The same news has the same id, so it is told once however often this is tried. */
  private async tell(to: Watch["to"], { instanceId, threadId, title, state, run }: ThreadState, approvals: ReadonlyArray<string>): Promise<void> {
    const id = createHash("sha256").update(JSON.stringify([threadId, run?.id, state, approvals])).digest("hex").slice(0, 32);
    const news: ThreadNews = { instanceId, threadId, ...(title ? { title } : {}), state, approvals };
    const content = `The thread ${title ? `"${title}"` : threadId} ${state === "waiting" ? "waits for an answer" : state === "working" ? "would use something that isn't allowed" : `is ${state}`}.`;
    await this.services.runtime.emitEvent(to, { id: `thread-news-${id}`, source: THREAD_NEWS, content, metadata: { ...news } }, { whenIdle: "wake" });
  }
}
