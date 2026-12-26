import type { Diagnostic } from "./protocol.js";

export interface SettleOptions {
  /** Give up after this long, keeping whatever arrived. */
  readonly waitMs: number;
  /** Settle once nothing new has arrived for the file for this long. */
  readonly quietMs: number;
  readonly signal?: AbortSignal;
}

type Watcher = (diagnostics: ReadonlyArray<Diagnostic>) => void;

/**
 * Where a session's `publishDiagnostics` go, and how a caller waits for a
 * file's. Servers publish when they like, often more than once for one
 * change (syntax first, types later), so a wait takes the latest list and
 * settles once the server has gone quiet about that file.
 */
export class DiagnosticsFeed {
  private readonly watchers = new Map<string, Set<Watcher>>();
  private readonly waits = new Set<() => void>();

  publish(path: string, diagnostics: ReadonlyArray<Diagnostic>): void {
    for (const watcher of this.watchers.get(path) ?? []) watcher(diagnostics);
  }

  /**
   * Resolves with the latest diagnostics published for `path` after this call,
   * or undefined when none came before the deadline, the abort or `close()`.
   * Start waiting before sending the change, so a fast answer isn't missed.
   */
  settled(path: string, options: SettleOptions): Promise<ReadonlyArray<Diagnostic> | undefined> {
    return new Promise((resolve) => {
      let latest: ReadonlyArray<Diagnostic> | undefined;
      let quiet: NodeJS.Timeout | undefined;
      const finish = (): void => {
        clearTimeout(quiet);
        clearTimeout(deadline);
        this.unwatch(path, watch);
        this.waits.delete(finish);
        options.signal?.removeEventListener("abort", finish);
        resolve(latest);
      };
      const watch: Watcher = (diagnostics) => {
        latest = diagnostics;
        clearTimeout(quiet);
        quiet = setTimeout(finish, options.quietMs);
      };
      const deadline = setTimeout(finish, options.waitMs);
      this.watch(path, watch);
      this.waits.add(finish);
      if (options.signal?.aborted) finish();
      else options.signal?.addEventListener("abort", finish, { once: true });
    });
  }

  /** Ends every wait now, with what each has so far: the server is gone. */
  close(): void {
    for (const finish of [...this.waits]) finish();
  }

  private watch(path: string, watcher: Watcher): void {
    const set = this.watchers.get(path) ?? new Set();
    set.add(watcher);
    this.watchers.set(path, set);
  }

  private unwatch(path: string, watcher: Watcher): void {
    const set = this.watchers.get(path);
    set?.delete(watcher);
    if (set?.size === 0) this.watchers.delete(path);
  }
}
