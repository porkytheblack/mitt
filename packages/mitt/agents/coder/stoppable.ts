import type { IGloveRunnable } from "glove-core";
import type { defineSubagent } from "glove-foundry";
import type { AnyTool } from "./tools/index.js";

type Subagent = ReturnType<typeof defineSubagent>;

/** What the agent reads of a call the person stopped. */
const STOPPED = "The user stopped this, and only this: the rest of your work goes on. Don't start it again unless they ask. If you can't do without it, say so.";

/** Tools whose calls may take long. */
const LONG: ReadonlySet<string> = new Set(["bash", "run_checks"]);
const SUBAGENT_TOOL = "glove_invoke_subagent";

/**
 * Lets the person stop a command or a subagent of the turn while the turn
 * goes on. They stop a call by its id, which the daemon passes on for as
 * long as the call lasts.
 */
export class StoppableCalls {
  /** The call a subagent is at work for: an agent hands work to one at a time. */
  private invoking: string | undefined;

  /** `stopped` resolves with true once the person stops the call with this id. */
  constructor(private readonly stopped: (callUid: string, signal: AbortSignal) => Promise<boolean>) {}

  /** Learns which call a subagent is started by. */
  watch(agent: IGloveRunnable): void {
    agent.addSubscriber({
      record: async (type, data) => {
        const { name, uid } = data as { name?: unknown; uid?: unknown };
        if (type === "tool_use_start" && name === SUBAGENT_TOOL && typeof uid === "string") this.invoking = uid;
      },
    });
  }

  tool(tool: AnyTool): AnyTool {
    if (!LONG.has(tool.name)) return tool;
    return {
      ...tool,
      do: (input, display, glove, signal, selection, call) => this.during(call?.uid, signal, (stoppable) => tool.do(input, display, glove, stoppable, selection, call)),
    };
  }

  subagent(subagent: Subagent): Subagent {
    return {
      ...subagent,
      factory: async (context) => {
        const callUid = this.invoking;
        const child = await subagent.factory(context);
        const work = child.processRequest.bind(child);
        child.processRequest = (request, signal, options) => this.during(callUid, signal, (stoppable) => work(request, stoppable, options));
        return child;
      },
    };
  }

  /** Does the work of a call, which the person can stop as well as the turn it is part of. */
  private async during<T>(callUid: string | undefined, signal: AbortSignal | undefined, work: (signal?: AbortSignal) => Promise<T>): Promise<T> {
    if (!callUid) return work(signal);
    const over = new AbortController();
    const stop = new AbortController();
    void this.stopped(callUid, over.signal).then((yes) => yes && stop.abort(), () => undefined);
    try {
      const result = await work(signal ? AbortSignal.any([signal, stop.signal]) : stop.signal);
      return stop.signal.aborted ? saying(result) : result;
    } catch (error) {
      throw stop.signal.aborted && !signal?.aborted ? new Error(STOPPED) : error;
    } finally {
      over.abort();
    }
  }
}

/** A tool that was stopped says so in its result; the agent should know what to make of it. */
const saying = <T>(result: T): T =>
  typeof result === "object" && result !== null && (result as { status?: unknown }).status === "aborted" ? { ...result, message: STOPPED } : result;
