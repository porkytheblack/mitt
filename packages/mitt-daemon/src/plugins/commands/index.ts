import { InvalidRequestError } from "../../errors.js";
import { paramsOf, threadIdOf } from "../../params.js";
import type { DaemonPlugin } from "../../plugin.js";
import type { StoppedBy } from "./command.js";
import { Commands, type CommandsOptions } from "./commands.js";

export type { CommandEnd, CommandInfo, StoppedBy } from "./command.js";
export type { CommandOutput, CommandsOptions } from "./commands.js";

const IDLE_MS = 30 * 60_000;
/** The longest one answer is waited for. */
const MAX_WAIT_MS = 60_000;

/**
 * Commands that threads leave running: a dev server, a watcher, a long
 * build. A run starts one in its thread's workspace, and it goes on after
 * the turn, until it ends, someone stops it or the daemon stops. What it
 * prints is kept, for the agent's next turn and for whoever watches. What an
 * agent may run is the app's to decide, not the plugin's. Methods:
 *
 * - `list({ threadId? })`: a thread's commands or all, oldest first, with the ports they listen on;
 * - `start({ threadId, command, description? })`: runs one with bash;
 * - `read({ threadId, id, waitMs? })`: `{ command, output }`, what it printed since the agent last read;
 * - `told({ threadId, ids })`: the agent knows how these ended, so they are no news any more;
 * - `tail({ threadId, id })`: the same with the end of all it printed, which leaves what the agent has read as it is;
 * - `stop({ threadId, id?, by? })`: stops one, or all of the thread. `by` is "person" unless the agent does.
 *
 * Emits `commands.changed` with what `list` says of a command.
 */
export function commandsPlugin(options: CommandsOptions = {}): DaemonPlugin {
  let commands: Commands | undefined;
  let sweep: NodeJS.Timeout | undefined;
  /** Turns running per thread. */
  const turns = new Map<string, number>();
  /** When a thread last had a use for what it runs. */
  const used = new Map<string, number>();
  const started = (): Commands => {
    if (!commands) throw new Error("The commands plugin hasn't started.");
    return commands;
  };
  const stopIdle = async () => {
    const { elsewhereIdleMs = IDLE_MS } = options;
    for (const threadId of started().elsewhere) {
      if (!turns.get(threadId) && Date.now() - (used.get(threadId) ?? 0) > elsewhereIdleMs) await started().stopAll(threadId, "idle");
    }
  };

  return {
    name: "commands",
    async start(context) {
      commands = new Commands(context, options);
      await commands.open();
      sweep = setInterval(() => void stopIdle(), Math.min(options.elsewhereIdleMs ?? IDLE_MS, 60_000)).unref();
    },
    async stop() {
      clearInterval(sweep);
      await commands?.close();
    },
    keeps: async ({ threadId }) => (threadId ? started().keeps(threadId) : []),
    async release({ threadId }) {
      if (!threadId) return;
      used.delete(threadId);
      await started().forget(threadId);
    },
    async onTurnStart({ threadId }) {
      turns.set(threadId, (turns.get(threadId) ?? 0) + 1);
    },
    async onTurnEnd({ threadId }) {
      const left = (turns.get(threadId) ?? 1) - 1;
      if (left > 0) turns.set(threadId, left);
      else turns.delete(threadId);
      used.set(threadId, Date.now());
    },
    async threadState(threadId) {
      const running = started().list(threadId).filter(({ ended }) => !ended);
      return running.length ? { commands: running } : {};
    },
    methods: {
      async list(params) {
        const { threadId } = paramsOf("commands.list", params ?? {});
        return { commands: started().list(threadId === undefined ? undefined : threadIdOf(threadId)) };
      },
      async start(params) {
        const { threadId, command, description } = paramsOf("commands.start", params);
        if (typeof command !== "string" || !command.trim()) throw new InvalidRequestError('commands.start: "command" must be a command line.');
        if (description !== undefined && typeof description !== "string") throw new InvalidRequestError('commands.start: "description" must be a text.');
        used.set(threadIdOf(threadId), Date.now());
        return started().start(threadIdOf(threadId), { command, ...(description?.trim() ? { description: description.trim() } : {}) });
      },
      async read(params, { signal }) {
        const { threadId, id, waitMs = 0 } = paramsOf("commands.read", params);
        if (typeof waitMs !== "number" || !(waitMs >= 0 && waitMs <= MAX_WAIT_MS)) throw new InvalidRequestError(`commands.read: "waitMs" must be from 0 to ${MAX_WAIT_MS}.`);
        return started().read(threadIdOf(threadId), idOf(id), { waitMs, signal });
      },
      async told(params) {
        const { threadId, ids } = paramsOf("commands.told", params);
        if (!Array.isArray(ids)) throw new InvalidRequestError('commands.told: "ids" must be a list.');
        await started().told(threadIdOf(threadId), ids.map(idOf));
        return {};
      },
      async tail(params) {
        const { threadId, id } = paramsOf("commands.tail", params);
        return started().tail(threadIdOf(threadId), idOf(id));
      },
      async stop(params) {
        const { threadId, id, by = "person" } = paramsOf("commands.stop", params);
        if (by !== "person" && by !== "agent") throw new InvalidRequestError('commands.stop: "by" must be "person" or "agent".');
        const thread = threadIdOf(threadId);
        if (id === undefined) await started().stopAll(thread, by satisfies StoppedBy);
        else await started().stop(thread, idOf(id), by);
        return { commands: started().list(thread) };
      },
    },
  };
}

function idOf(value: unknown): string {
  if (typeof value !== "string" || !/^bg\d+$/.test(value)) throw new InvalidRequestError('"id" must be the id of a background command, like bg1.');
  return value;
}
