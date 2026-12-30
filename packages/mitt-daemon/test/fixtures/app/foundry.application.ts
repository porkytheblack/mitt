import { join } from "node:path";
import { FileFoundryDataAdapter, defineApplication } from "glove-foundry";
import { terminalAddress } from "../../../src/client/index.js";
import { LastingQueue } from "../../../src/history/lasting-queue.js";

// The daemon test points this at its temp home before the daemon starts; run processes inherit it.
const dir = process.env.DAEMON_TEST_DATA;
if (!dir) throw new Error("DAEMON_TEST_DATA is not set");

export default defineApplication({
  name: "Fixture",
  data: new FileFoundryDataAdapter({ file: join(dir, "foundry.json") }),
  runQueue: () => LastingQueue.open(dir),
  // Long enough to answer a call while its run waits for it, and short enough to see one that nobody answers.
  approvals: { waitMs: 3_000 },
  terminals: { url: terminalAddress },
});
