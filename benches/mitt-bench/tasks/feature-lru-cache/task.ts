import { nodeTest, testsAdded } from "../../src/assertions.js";
import type { TaskSpec } from "../../src/tasks.js";

/** A class implemented from its documented contract; the check tests every clause of it, edge cases included. */
export default {
  title: "Implement an LRU cache from its doc comments",
  kind: "feature",
  difficulty: "medium",
  check: {
    inspect: (tree) => testsAdded(tree, "test"),
    commands: [nodeTest(".bench-check/lru.test.js"), nodeTest("test/**/*.test.js")],
  },
} satisfies TaskSpec;
