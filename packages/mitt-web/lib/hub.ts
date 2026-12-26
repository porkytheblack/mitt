import { api } from "./api";
import type { MittEvent } from "./types";

type Listener = (event: MittEvent) => void;
export type HubStatus = "connecting" | "open" | "retrying";

/** How soon a stream that broke off is opened again. */
const RETRY_MS = 1_500;

/**
 * One event stream for the page: everything Mitt's runtime reports, in
 * order, from the moment the page opened. Each run's events go to whoever
 * follows that run; events for a run nobody follows yet are kept a while,
 * since a run's first events can arrive before the request that started it
 * returns.
 */
export class EventHub {
  private source: EventSource | undefined;
  private lastSequence = 0;
  /** When the daemon it listens to was started. At another time it is another daemon. */
  private daemon: string | undefined;
  /** Each start() bumps it; a stream or retry from an older start stands down. */
  private generation = 0;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private readonly all = new Set<Listener>();
  private readonly runs = new Map<string, Set<Listener>>();
  private readonly early = new Map<string, MittEvent[]>();
  private readonly statusListeners = new Set<(status: HubStatus) => void>();
  private readonly resetListeners = new Set<() => void>();
  status: HubStatus = "connecting";

  constructor(private readonly retryMs = RETRY_MS) {}

  async start(): Promise<void> {
    this.stop();
    await this.connect(this.generation);
  }

  stop(): void {
    this.generation++;
    if (this.retry) clearTimeout(this.retry);
    this.source?.close();
    this.source = undefined;
  }

  /** Finds out which daemon is there, then listens from where it left off, or from now on. */
  private async connect(generation: number): Promise<void> {
    const there = await Promise.all([api.daemon(), api.latestEvent()]).catch(() => undefined);
    if (generation !== this.generation) return;
    if (!there) return this.tryAgain(generation);
    const [{ startedAt }, [event]] = there;
    const [before, latest] = [this.daemon, event?.sequence ?? 0];
    this.daemon = startedAt;
    this.lastSequence = before === undefined ? latest : Math.min(this.lastSequence, latest);
    if (before !== undefined && before !== startedAt) for (const listener of this.resetListeners) listener();
    this.open(generation);
  }

  private tryAgain(generation: number): void {
    this.setStatus("retrying");
    this.retry = setTimeout(() => void this.connect(generation), this.retryMs);
  }

  private open(generation: number): void {
    const source = new EventSource(api.eventsUrl(this.lastSequence));
    this.source = source;
    source.onopen = () => this.setStatus("open");
    source.onmessage = (message) => {
      let event: MittEvent;
      try {
        event = JSON.parse(message.data) as MittEvent;
      } catch {
        return;
      }
      if (typeof event.sequence !== "number" || event.sequence <= this.lastSequence) return;
      this.lastSequence = event.sequence;
      this.dispatch(event);
    };
    source.onerror = () => {
      source.close();
      if (generation === this.generation) this.tryAgain(generation);
    };
  }

  private setStatus(status: HubStatus): void {
    this.status = status;
    for (const listener of this.statusListeners) listener(status);
  }

  private dispatch(event: MittEvent): void {
    for (const listener of this.all) listener(event);
    if (!event.runId) return;
    const followers = this.runs.get(event.runId);
    if (followers?.size) {
      for (const listener of followers) listener(event);
      return;
    }
    const kept = this.early.get(event.runId) ?? [];
    if (kept.length < 5_000) kept.push(event);
    this.early.set(event.runId, kept);
    if (this.early.size > 40) this.early.delete(this.early.keys().next().value!);
  }

  /** Every event, as it arrives. */
  subscribe(listener: Listener): () => void {
    this.all.add(listener);
    return () => this.all.delete(listener);
  }

  /** One run's events: any kept from before, then each as it arrives. */
  followRun(runId: string, listener: Listener): () => void {
    const followers = this.runs.get(runId) ?? new Set<Listener>();
    followers.add(listener);
    this.runs.set(runId, followers);
    const kept = this.early.get(runId);
    this.early.delete(runId);
    for (const event of kept ?? []) listener(event);
    return () => {
      followers.delete(listener);
      if (followers.size === 0) this.runs.delete(runId);
    };
  }

  onStatus(listener: (status: HubStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  /** Mitt started again: no event says what became of the work it was at, so what is shown of it is read anew. */
  onReset(listener: () => void): () => void {
    this.resetListeners.add(listener);
    return () => this.resetListeners.delete(listener);
  }
}
