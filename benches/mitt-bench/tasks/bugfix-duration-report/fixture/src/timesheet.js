import { parseDuration } from "./duration.js";

/** Total time spent on a list of entries ({ task, spent }), in hours. */
export function totalHours(entries) {
  return entries.reduce((sum, entry) => sum + parseDuration(entry.spent), 0) / 3_600_000;
}
