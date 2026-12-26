import type { FoundryEvent } from "glove-foundry";
import { cut } from "../text.js";
import type { ThreadState } from "./state.js";

/** The most of one text in a tool's input: enough to say what is being done. */
const MAX_TEXT = 500;

/** The tool a run is using, from what it has reported: the last one that started and isn't done. */
export function doingOf(events: ReadonlyArray<FoundryEvent>): ThreadState["doing"] {
  const done = new Set<unknown>();
  for (const { type, data, timestamp } of [...events].reverse()) {
    const { uid, name, input } = (data ?? {}) as Readonly<Record<string, unknown>>;
    if (type === "agent.tool_use_result") done.add(uid);
    if (type === "agent.tool_use_start" && !done.has(uid)) return { tool: String(name), input: shortened(input), since: timestamp };
  }
  return undefined;
}

/** A tool's input with its long texts cut, such as the file it writes. */
function shortened(value: unknown): unknown {
  if (typeof value === "string") return cut(value, MAX_TEXT);
  if (Array.isArray(value)) return value.slice(0, 50).map(shortened);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, shortened(inner)]));
  return value;
}
