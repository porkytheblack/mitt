import { nodeTest, testIntact } from "../../src/assertions.js";
import type { TaskSpec } from "../../src/tasks.js";

const TEST = "test/semver.test.js";

/**
 * Three separate bugs behind one red suite. The check goes further than the
 * visible tests (the spec's whole precedence chain, `^0.0.x`), so a fix shaped
 * only to the visible cases fails.
 */
export default {
  title: "Make a red semver suite pass: three bugs in ordering and ranges",
  kind: "bugfix",
  difficulty: "hard",
  timeoutMinutes: 20,
  check: {
    inspect: (tree) =>
      testIntact(tree, TEST, [
        "a prerelease ranks below its release",
        "numeric prerelease identifiers compare as numbers",
        "caret ranges",
      ]),
    restore: [TEST],
    commands: [nodeTest(TEST, ".bench-check/semver.test.js")],
  },
} satisfies TaskSpec;
