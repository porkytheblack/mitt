import { frameworkBlock } from "glove-core";
import type { CommandInfo, CommandOutput } from "mitt-daemon/plugins/commands";
import { cut, type DaemonClient } from "mitt-daemon/client";
import { standingOf } from "../../src/background.js";

/** The commands of one session, which the daemon runs. */
export interface ThreadCommands {
  list(signal?: AbortSignal): Promise<ReadonlyArray<CommandInfo>>;
  start(command: string, description?: string): Promise<CommandInfo>;
  /** What one printed since it was last read, after a wait if there is one, or as it ended. */
  read(id: string, options?: { readonly waitMs?: number; readonly signal?: AbortSignal }): Promise<CommandOutput>;
  stop(id: string): Promise<void>;
  /** The agent knows how these ended. */
  told(ids: ReadonlyArray<string>): Promise<void>;
}

/** Those of a thread, in the daemon this leads to. */
export const commandsOf = (daemon: Pick<DaemonClient, "call">, threadId: string): ThreadCommands => ({
  list: async (signal) => (await daemon.call<{ commands: CommandInfo[] }>("commands.list", { threadId }, signal)).commands,
  start: (command, description) => daemon.call("commands.start", { threadId, command, ...(description ? { description } : {}) }),
  read: (id, { waitMs = 0, signal } = {}) => daemon.call("commands.read", { threadId, id, waitMs }, signal),
  stop: async (id) => void (await daemon.call("commands.stop", { threadId, id, by: "agent" })),
  told: async (ids) => void (await daemon.call("commands.told", { threadId, ids })),
});

const MAX_COMMAND = 300;

/**
 * What a session has running beside its work: a dev server, a watcher, a
 * long build. These outlive the turn, so each turn is told what runs, and
 * what ended while nobody looked.
 */
export class Background {
  /** Those that ended which this turn was told of. It is told with every request, and the next turn no more. */
  private readonly news = new Set<string>();

  constructor(readonly commands: ThreadCommands) {}

  /** What runs and what has ended, for the agent to read with every request; nothing when there is nothing. */
  async standing(signal?: AbortSignal): Promise<string | undefined> {
    const known = await this.commands.list(signal).catch(() => []);
    const shown = known.filter(({ id, ended, unread }) => !ended || unread || this.news.has(id));
    if (shown.length === 0) return undefined;
    for (const { id, ended } of shown) if (ended) this.news.add(id);
    const lines = shown.map((one) => `- ${one.id}, ${standingOf(one)}: ${cut(one.command.replace(/\s+/g, " "), MAX_COMMAND)}`);
    return frameworkBlock("background-commands", lines.join("\n"), { note: "What this session left running, as it is now." });
  }

  /** The turn is over. */
  async close(): Promise<void> {
    if (this.news.size) await this.commands.told([...this.news]).catch(() => undefined);
  }
}
