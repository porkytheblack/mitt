import { describe } from "./describe";
import type { Item, ToolItem } from "./timeline";

// What the session's work is doing right now, beyond the next line of the
// thread: the commands still running and the subagents working, each with
// how long it has been going. Read from the items the run's events built,
// so only while the session is working: a stored transcript has no calls
// in progress.

const COMMANDS: ReadonlySet<string> = new Set(["bash", "run_checks"]);
const SUBAGENT = "glove_invoke_subagent";

export interface BackgroundTask {
  readonly key: string;
  readonly kind: "command" | "subagent";
  /** What it is for, as Mitt put it, or what it does. */
  readonly label: string;
  /** What runs, where the label doesn't say. */
  readonly command?: string;
  /** When it started, for its elapsed time; unknown for a call the page didn't see begin. */
  readonly startedAt?: string;
  /** The call's own id, by which it can be stopped. */
  readonly callUid?: string;
}

const working = (item: Item): item is ToolItem => item.kind === "tool" && Boolean(item.running) && (item.approval === undefined || item.approval.status === "approved");

/** The run's calls still going, oldest first. */
export function activeTasks(items: ReadonlyArray<Item>): BackgroundTask[] {
  return items.filter(working).flatMap((tool): BackgroundTask[] => {
    const kind = tool.name === SUBAGENT ? "subagent" : COMMANDS.has(tool.name) ? "command" : undefined;
    if (!kind) return [];
    const line = describe(tool);
    const said = tool.name === "bash" && typeof tool.input.description === "string" ? tool.input.description.trim() : "";
    return [{ key: tool.key, kind, label: said || line.target || line.verb, ...(said ? { command: line.target } : {}), ...(tool.startedAt ? { startedAt: tool.startedAt } : {}), ...(tool.uid ? { callUid: tool.uid } : {}) }];
  });
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "1 subagent working, 1 command running", or undefined with nothing going. */
export function activityLine(tasks: ReadonlyArray<BackgroundTask>): string | undefined {
  const subagents = tasks.filter((task) => task.kind === "subagent").length;
  const commands = tasks.length - subagents;
  const parts = [
    subagents ? `${count(subagents, "subagent", "subagents")} working` : "",
    commands ? `${count(commands, "command", "commands")} running` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : undefined;
}

/** "12s", "4m", "2h 32m". */
export function elapsed(since: string, now: number): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(since)) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
