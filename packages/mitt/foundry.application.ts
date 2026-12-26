import { FileFoundryDataAdapter, defineApplication } from "glove-foundry";
import { statePath } from "./src/state/paths.js";

/**
 * Projects, sessions, approvals and run history, in the daemon's data
 * directory (one JSON file). One daemon runs one Foundry runtime on one
 * machine, which is what this adapter is for. The daemon checks every
 * request's token before Foundry sees it.
 */
export const data = new FileFoundryDataAdapter({ file: statePath("foundry.json") });

export default defineApplication({
  name: "Mitt",
  data,
  // Someone at a terminal answers approvals: give them time to read the diff
  // before the run suspends. A later answer still resumes the run.
  approvals: { waitMs: 30 * 60_000 },
});
