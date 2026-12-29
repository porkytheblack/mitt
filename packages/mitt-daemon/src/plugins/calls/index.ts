import { InvalidRequestError } from "../../errors.js";
import { paramsOf, threadIdOf } from "../../params.js";
import type { DaemonPlugin } from "../../plugin.js";

/** How long a run waits for one answer before it asks again. */
const WAIT_MS = 50_000;

interface Call {
  stopped: boolean;
  /** Those who wait to hear of it. */
  readonly waiting: Set<() => void>;
}

/**
 * Stops one thing a turn is doing (a command that hangs, a subagent on the
 * wrong track) while the turn goes on. A run asks after each of its calls
 * that can be stopped; whoever watches the thread stops one by the id it has
 * on the turn's events. Methods:
 *
 * - `stop({ threadId, callUid })`: `{ stopping }`, false when no run waits to hear of that call;
 * - `stopped({ threadId, callUid })`: `{ stopped }`, once someone stops it, or false after a while: ask again.
 */
export function callsPlugin({ waitMs = WAIT_MS }: { readonly waitMs?: number } = {}): DaemonPlugin {
  /** The calls runs ask after, by thread and id. They are nothing to keep: a call ends with its run, and that with the daemon. */
  const calls = new Map<string, Call>();
  const keyOf = (method: string, params: unknown): string => {
    const { threadId, callUid } = paramsOf(method, params);
    if (typeof callUid !== "string" || !callUid || callUid.length > 256) throw new InvalidRequestError(`${method}: "callUid" must be the id of a call.`);
    return `${threadIdOf(threadId)}/${callUid}`;
  };

  return {
    name: "calls",
    methods: {
      async stop(params) {
        const call = calls.get(keyOf("calls.stop", params));
        if (!call) return { stopping: false };
        call.stopped = true;
        for (const hear of call.waiting) hear();
        return { stopping: true };
      },
      async stopped(params, { signal }) {
        const key = keyOf("calls.stopped", params);
        const call = calls.get(key) ?? { stopped: false, waiting: new Set() };
        calls.set(key, call);
        await new Promise<void>((resolve) => {
          const heard = () => {
            clearTimeout(timer);
            signal.removeEventListener("abort", heard);
            call.waiting.delete(heard);
            resolve();
          };
          const timer = setTimeout(heard, waitMs);
          signal.addEventListener("abort", heard, { once: true });
          call.waiting.add(heard);
          if (call.stopped || signal.aborted) heard();
        });
        // Between two questions of one run the call is still known, for a moment.
        if (call.waiting.size === 0) setTimeout(() => call.waiting.size === 0 && calls.get(key) === call && calls.delete(key), signal.aborted ? 0 : 5_000).unref();
        return { stopped: call.stopped };
      },
    },
  };
}
