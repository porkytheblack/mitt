import { nodeTest, testIntact } from "../../src/assertions.js";
import type { TaskSpec } from "../../src/tasks.js";

const TEST = "test/stats.test.js";

/** Ported from lether-bench: a one-line bug with a failing test that must stay as it is. */
export default {
  title: "Fix median for an even number of values (failing test)",
  kind: "bugfix",
  difficulty: "easy",
  timeoutMinutes: 10,
  check: {
    inspect: (tree) => testIntact(tree, TEST, ["median of an even count is the mean of the middle two"]),
    restore: [TEST],
    commands: [nodeTest(TEST, ".bench-check/stats.test.js")],
  },
} satisfies TaskSpec;
