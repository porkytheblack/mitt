import { formatBytes, formatDuration } from "../../units/src/index.js";

/** One line per entry (its name, size and duration), then the total duration. */
export function renderReport(entries) {
  const lines = entries.map((entry) => `${entry.name}: ${formatBytes(entry.bytes)} in ${formatDuration(entry.ms)}`);
  const total = entries.reduce((sum, entry) => sum + entry.ms, 0);
  lines.push(`total: ${formatDuration(total)}`);
  return lines.join("\n");
}
