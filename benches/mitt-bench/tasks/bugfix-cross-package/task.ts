import { nodeTest, testIntact } from "../../src/assertions.js";
import type { TaskSpec } from "../../src/tasks.js";

const CARD_TEST = "packages/cards/test/card.test.js";

/**
 * The failing test is in one package, the cause in a shared one that a third
 * package also uses. Working around it in packages/cards (truncating to 19)
 * makes the visible tests pass and fails the check, which tests the shared
 * function and the other package too.
 */
export default {
  title: "Fix a failing test whose cause is in a shared package",
  kind: "bugfix",
  difficulty: "medium",
  check: {
    inspect: (tree) =>
      testIntact(tree, CARD_TEST, ["long titles are cut to 20 characters, ellipsis included", "a title of exactly 20 characters is kept whole"]),
    restore: [CARD_TEST],
    commands: [nodeTest(".bench-check/truncate.test.js"), nodeTest("packages/*/test/**/*.test.js")],
  },
} satisfies TaskSpec;
