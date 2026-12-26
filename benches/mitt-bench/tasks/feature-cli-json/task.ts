import { nodeTest, testsAdded } from "../../src/assertions.js";
import type { TaskSpec } from "../../src/tasks.js";

/** A small feature in a CLI: a new flag, the old output untouched, errors as before. */
export default {
  title: "Add a --json option to a word-count CLI",
  kind: "feature",
  difficulty: "medium",
  check: {
    inspect: (tree) => testsAdded(tree, "test"),
    commands: [nodeTest(".bench-check/json.test.js"), nodeTest("test/**/*.test.js")],
  },
} satisfies TaskSpec;
