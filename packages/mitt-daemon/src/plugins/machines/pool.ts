import { InTurn } from "../../in-turn.js";

export interface PoolLimits {
  /** How many may be awake at once. */
  readonly atOnce: number;
  /** How long one that nobody uses stays awake. */
  readonly idleMs: number;
}

export interface PoolOptions {
  /** Puts one to sleep. Its place is free afterwards, however that went. */
  sleep(key: string): Promise<void>;
  /** One has to wait for a place. */
  waits?(key: string): void;
}

/** What one that is awake takes up, or one that is on its way there. */
interface Place {
  uses: number;
  /** Unset until it has been used. */
  idleSince?: number;
  idle?: NodeJS.Timeout;
}

/** One that waits for a place, and how it is given it. */
interface Waiting {
  readonly key: string;
  readonly give: (place: Place) => void;
}

/**
 * Keeps no more awake at once than may be. Whoever needs one that is asleep
 * takes the place of the one that has been idle the longest, or waits for one
 * to become idle, first come, first served. One that nobody uses goes to sleep
 * after a while of its own accord.
 */
export class Pool {
  /** Set before each use, since the person can change them. */
  limits: PoolLimits = { atOnce: 1, idleMs: 60_000 };
  private readonly places = new Map<string, Place>();
  private readonly queue: Waiting[] = [];
  /** What happens to one happens one after another: none is woken while it is being put to sleep. */
  private readonly lanes = new InTurn();

  constructor(private readonly options: PoolOptions) {}

  /** How many are awake. */
  get awake(): number {
    return this.places.size;
  }

  isAwake(key: string): boolean {
    return this.places.has(key);
  }

  isUsed(key: string): boolean {
    return (this.places.get(key)?.uses ?? 0) > 0;
  }

  /**
   * Keeps `key` awake until what this returns is called. `wake` makes sure
   * that it is, each time: it may have gone without anyone here knowing.
   * Rejects when `signal` aborts before there is a place for it.
   */
  use(key: string, wake: () => Promise<void>, signal: AbortSignal): Promise<() => void> {
    return this.lanes.run(key, async () => {
      const place = this.places.get(key) ?? (await this.place(key, signal));
      const done = this.enter(key, place);
      try {
        await wake();
      } catch (error) {
        if (place.uses === 1) this.vacate(key);
        else done();
        throw error;
      }
      return done;
    });
  }

  /** Keeps `key` awake as `use` does if it is awake now, and gives nothing when it isn't: it is neither woken nor waited for. */
  keep(key: string): Promise<(() => void) | undefined> {
    return this.lanes.run(key, async () => {
      const place = this.places.get(key);
      return place && this.enter(key, place);
    });
  }

  /** Counts one that is awake though nobody here woke it. */
  found(key: string): void {
    if (this.places.has(key)) return;
    const place: Place = { uses: 0 };
    this.places.set(key, place);
    this.enter(key, place)();
  }

  /** Puts one to sleep now, unless it is used. Says whether it sleeps. */
  rest(key: string): Promise<boolean> {
    return this.retire(key, async () => {
      if (this.places.has(key)) await this.options.sleep(key);
    });
  }

  /** Does something with one that nobody uses, after which it isn't awake any more. Says whether it could. */
  retire(key: string, work: () => Promise<void>): Promise<boolean> {
    return this.lanes.run(key, async () => {
      if (this.isUsed(key)) return false;
      clearTimeout(this.places.get(key)?.idle);
      try {
        await work();
      } finally {
        this.vacate(key);
      }
      return true;
    });
  }

  /** Puts all to sleep, used or not, once what is happening to them is over. */
  async stop(): Promise<void> {
    await Promise.allSettled(
      [...this.places.keys()].map((key) =>
        this.lanes.run(key, async () => {
          const place = this.places.get(key);
          if (!place) return;
          clearTimeout(place.idle);
          await this.options.sleep(key);
          this.places.delete(key);
        }),
      ),
    );
  }

  /** A place for `key`, once there is one. */
  private place(key: string, signal: AbortSignal): Promise<Place> {
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      const giveUp = () => {
        this.queue.splice(this.queue.indexOf(waiting), 1);
        reject(signal.reason);
      };
      const waiting: Waiting = {
        key,
        give: (place) => {
          signal.removeEventListener("abort", giveUp);
          resolve(place);
        },
      };
      signal.addEventListener("abort", giveUp, { once: true });
      this.queue.push(waiting);
      this.serve();
      if (this.queue.includes(waiting)) this.options.waits?.(key);
    });
  }

  /** Gives what is free to those that wait. When there is nothing, the idlest one makes room. */
  private serve(): void {
    while (this.queue.length > 0 && this.places.size < this.limits.atOnce) {
      const { key, give } = this.queue.shift()!;
      const place: Place = { uses: 0 };
      this.places.set(key, place);
      give(place);
    }
    if (this.queue.length === 0) return;
    const [idlest] = [...this.places].filter(([, { uses, idleSince }]) => uses === 0 && idleSince !== undefined).sort(([, a], [, b]) => a.idleSince! - b.idleSince!);
    if (idlest) void this.rest(idlest[0]).catch(() => undefined);
  }

  /** One more uses it, until what this returns is called. */
  private enter(key: string, place: Place): () => void {
    place.uses++;
    clearTimeout(place.idle);
    let over = false;
    return () => {
      if (over) return;
      over = true;
      if (--place.uses > 0) return;
      place.idleSince = Date.now();
      place.idle = setTimeout(() => void this.rest(key).catch(() => undefined), this.limits.idleMs).unref();
      this.serve();
    };
  }

  private vacate(key: string): void {
    this.places.delete(key);
    this.serve();
  }
}
