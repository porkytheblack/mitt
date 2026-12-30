import { FileFoundryDataAdapter, defineApplication } from "glove-foundry";
import { terminalAddress } from "mitt-daemon/client";
import { PICTURES_HOST } from "./src/protocol.js";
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
  // Work that waits for its turn goes on after a restart. Only the process that works the queue loads it.
  runQueue: async () => (await import("mitt-daemon/lasting-queue")).LastingQueue.open(statePath()),
  // Someone at a terminal answers approvals: give them time to read the diff
  // before the run suspends. A later answer still resumes the run.
  approvals: { waitMs: 30 * 60_000 },
  // What the person's own agent opens for them to choose from or fill in. The daemon serves it, and clients draw it.
  // Its pictures come from the daemon too (agents/partner/pictures.ts), so that looking at one tells no other site.
  terminals: { url: terminalAddress, pictures: [PICTURES_HOST] },
});
