import type { FoundryRuntime } from "glove-foundry";

/** What may change how a thread stands: a turn that starts or ends, an answer that is asked for or given, something it would use and may not. */
const TELLING = /^run\.|approval|^delegation\.delivered$|^trust\.changed$/;
/** Looked again this often whatever is heard: some changes show a moment after their event, and some have none. */
const LOOK_EVERY_MS = 1_000;

export interface Patience {
  /** The longest to wait. */
  readonly ms: number;
  /** Aborted when nobody waits any more. */
  readonly signal: AbortSignal;
}

/**
 * Looks until `done` says that what it sees was worth waiting for, or the
 * patience runs out, and answers with the last look. It listens to the
 * runtime from before the first look, so nothing slips in between two.
 */
export async function waitUntil<T>(look: () => Promise<T>, done: (seen: T) => boolean, runtime: FoundryRuntime, { ms, signal }: Patience): Promise<T> {
  const until = Date.now() + ms;
  let heard = false;
  let wake = () => {};
  const listen = () => {
    heard = true;
    wake();
  };
  const unsubscribe = runtime.observability.subscribe(({ type }) => {
    if (TELLING.test(type)) listen();
  });
  signal.addEventListener("abort", listen);
  try {
    for (;;) {
      heard = false;
      const seen = await look();
      const left = until - Date.now();
      if (done(seen) || left <= 0 || signal.aborted) return seen;
      if (!heard) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, Math.min(left, LOOK_EVERY_MS));
          wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
      }
    }
  } finally {
    unsubscribe();
    signal.removeEventListener("abort", listen);
  }
}
