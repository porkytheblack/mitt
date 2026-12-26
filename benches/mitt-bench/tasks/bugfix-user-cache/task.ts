import { nodeTest, testsAdded } from "../../src/assertions.js";
import type { TaskSpec } from "../../src/tasks.js";

/**
 * Concurrency: sharing an in-flight request. The obvious fix (remember the
 * promise) also remembers a rejected one, which the check catches.
 */
export default {
  title: "Share concurrent requests in a user cache without remembering failures",
  kind: "bugfix",
  difficulty: "hard",
  timeoutMinutes: 20,
  check: {
    inspect: (tree) => testsAdded(tree, "test"),
    commands: [nodeTest(".bench-check/user-cache.test.js"), nodeTest("test/**/*.test.js")],
  },
} satisfies TaskSpec;
