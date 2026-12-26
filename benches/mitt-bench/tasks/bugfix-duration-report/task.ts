import { nodeTest, testsAdded } from "../../src/assertions.js";
import type { TaskSpec } from "../../src/tasks.js";

/** A bug report with no failing test: the agent has to find the bug from its symptoms, then pin it with a test. */
export default {
  title: "Fix compound durations from a bug report, and add a regression test",
  kind: "bugfix",
  difficulty: "easy",
  timeoutMinutes: 10,
  check: {
    inspect: (tree) => testsAdded(tree, "test"),
    commands: [nodeTest(".bench-check/duration.test.js"), nodeTest("test/**/*.test.js")],
  },
} satisfies TaskSpec;
