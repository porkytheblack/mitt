import { nodeTest, testIntact } from "../../src/assertions.js";
import type { TaskSpec } from "../../src/tasks.js";

const TEST = "test/csv.test.js";

/**
 * A line-and-comma split that has to become a real parser. The visible test
 * shows one quoting case; the check covers line breaks inside quotes, CRLF,
 * empty quoted fields and that unquoted input parses as before.
 */
export default {
  title: "Teach a naive CSV parser RFC 4180 quoting",
  kind: "bugfix",
  difficulty: "hard",
  timeoutMinutes: 20,
  check: {
    inspect: (tree) => testIntact(tree, TEST, ["quoted fields keep their commas and quotes"]),
    restore: [TEST],
    commands: [nodeTest(TEST, ".bench-check/csv.test.js")],
  },
} satisfies TaskSpec;
