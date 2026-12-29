import { defineConfig } from "glove-foundry/config";

export default defineConfig({
  server: { port: 4150 },
  // One daemon runs every project's sessions: several can be at work at once,
  // across projects and within one (a session in its own worktree), with the
  // person's own agent beside them.
  execution: { pollIntervalMs: 50, maxConcurrent: 5 },
});
