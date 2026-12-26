import { formatBytes } from "../../units/src/index.js";

/** One line per entry: its name, its size and how long it took in milliseconds. */
export function renderReport(entries) {
  return entries.map((entry) => `${entry.name}: ${formatBytes(entry.bytes)} in ${entry.ms}ms`).join("\n");
}
