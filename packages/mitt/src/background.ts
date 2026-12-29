import type { CommandEnd, CommandInfo, StoppedBy } from "mitt-daemon/plugins/commands";

/*
 * The commands a session leaves running, in words: for its own agent, and
 * for whoever drives the session.
 */

/** Where one can be reached from this computer. */
export const addressesOf = ({ ports }: Pick<CommandInfo, "ports">): string[] => ports.map((port) => `http://localhost:${port}`);

const STOPPED: Readonly<Record<StoppedBy, string>> = {
  person: "the user stopped it",
  agent: "stopped",
  daemon: "it was stopped as Mitt was",
  idle: "it was stopped after the session had rested for a while",
};

/** How one ended: `exit code 1`. */
export function endOf({ code, signal, by, leftRunning, problem }: CommandEnd): string {
  if (by) return STOPPED[by];
  if (problem) return `it was lost: ${problem}`;
  return `${signal ? `killed by ${signal}` : `exit code ${code}`}${leftRunning ? "; what it had left running was stopped" : ""}`;
}

/** How long something has gone on, roughly: `3 minutes`. */
export function since(at: string, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(at)) / 1_000));
  if (seconds < 2) return "a moment";
  if (seconds < 90) return `${seconds} seconds`;
  if (seconds < 90 * 60) return `${Math.round(seconds / 60)} minutes`;
  return seconds < 36 * 3_600 ? `${Math.round(seconds / 3_600)} hours` : `${Math.round(seconds / 86_400)} days`;
}

/** How one stands: `running for 3 minutes, at http://localhost:5173`. */
export function standingOf(command: CommandInfo): string {
  if (command.ended) return endOf(command.ended);
  const addresses = addressesOf(command);
  return `running for ${since(command.startedAt)}${addresses.length ? `, at ${addresses.join(" and ")}` : ""}`;
}
