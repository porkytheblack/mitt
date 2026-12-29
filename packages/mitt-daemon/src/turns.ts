import type { FoundryEvent, FoundryRuntime } from "glove-foundry";
import { NotFoundError } from "./errors.js";
import type { Instances } from "./instances.js";
import type { PluginHost } from "./plugin-host.js";
import type { DaemonEvent, Turn, TurnStatus } from "./plugin.js";
import type { Threads } from "./threads.js";

/** The event clients get when a turn ends, with what each plugin said about it. */
export const TURN_ENDED = "daemon.turn.ended";

/** The runtime's events that end a run, with how it ended. */
export const ENDINGS: Readonly<Record<string, TurnStatus>> = {
  "run.completed": "completed",
  "run.failed": "failed",
  "run.timeout": "failed",
  "run.cancelled": "cancelled",
  "run.skipped": "cancelled",
};

/** The run isn't a live run of the app's agents. */
export class UnknownRunError extends NotFoundError {}

/**
 * Turns in progress. The app's runs report their own start (before they touch
 * a file), the files they change and their end; the daemon also watches its
 * runtime, so a run that dies without reporting still ends its turn.
 */
export class Turns {
  private readonly open = new Map<string, Turn>();
  /** The ends the plugins are still at work on. */
  private readonly ending = new Set<Promise<unknown>>();
  private unsubscribe?: () => void;

  constructor(
    private readonly runtime: FoundryRuntime,
    private readonly instances: Instances,
    private readonly threads: Threads,
    private readonly plugins: PluginHost,
    private readonly emit: (event: DaemonEvent) => void,
  ) {}

  /** Ends turns whose runs finish without saying so. */
  watch(): void {
    this.unsubscribe = this.runtime.observability.subscribe((event: FoundryEvent) => {
      const status = ENDINGS[event.type];
      if (status && event.runId && this.open.has(event.runId)) void this.end(event.runId, status);
    });
  }

  /** Starts the turn of a run that is underway. Starting one already open does nothing. */
  async start(runId: string): Promise<Turn> {
    const open = this.open.get(runId);
    if (open) return open;
    const turn = await this.resolve(runId);
    await this.plugins.turnStart(turn);
    this.open.set(runId, turn);
    return turn;
  }

  /** Notes for the model about files the run just changed. */
  async filesChanged(runId: string, files: ReadonlyArray<string>, signal: AbortSignal): Promise<string[]> {
    const turn = this.open.get(runId) ?? (await this.resolve(runId));
    return this.plugins.filesChanged({ ...turn, files, signal });
  }

  /** Ends a turn and tells clients what the plugins made of it. An unknown or ended run does nothing. */
  async end(runId: string, status: TurnStatus): Promise<Record<string, unknown>> {
    const turn = this.open.get(runId);
    if (!turn) return {};
    this.open.delete(runId);
    const ending = this.finish(turn, status).finally(() => this.ending.delete(ending));
    this.ending.add(ending);
    return ending;
  }

  private async finish(turn: Turn, status: TurnStatus): Promise<Record<string, unknown>> {
    const { runId } = turn;
    const summaries = await this.plugins.turnEnd({ ...turn, status });
    this.emit({
      type: TURN_ENDED,
      runId,
      agentId: turn.workspace.instanceId,
      conversationId: turn.threadId,
      data: { runId, threadId: turn.threadId, root: turn.workspace.root, status, plugins: summaries },
    });
    // What the app shows about the project (its commands, say) may have changed with the turn.
    void this.instances
      .get(turn.workspace.instanceId)
      .then((instance) => this.instances.refreshSummary(instance))
      .catch(() => undefined);
    return summaries;
  }

  /** Ends every open turn, and waits for those that were ending already: the daemon is stopping. */
  async stop(): Promise<void> {
    this.unsubscribe?.();
    for (const runId of [...this.open.keys()]) void this.end(runId, "cancelled");
    await Promise.all(this.ending);
  }

  /** Finds a live run's instance, thread and workspace. Runs of other definitions, or finished ones, are unknown. */
  private async resolve(runId: string): Promise<Turn> {
    const run = await this.runtime.getRun(runId);
    if (!run?.agentId || !run.conversationId || (run.status !== "running" && run.status !== "pending")) {
      throw new UnknownRunError(`No run ${runId} is underway.`);
    }
    const instance = await this.instances.get(run.agentId).catch(() => {
      throw new UnknownRunError(`Run ${runId} isn't a project's.`);
    });
    const thread = await this.threads.thread(instance, run.conversationId);
    return { runId, threadId: thread.id, workspace: this.instances.threadWorkspace(instance, thread) };
  }
}
