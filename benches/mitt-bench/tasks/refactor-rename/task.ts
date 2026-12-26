import { noneMatch, nodeTest } from "../../src/assertions.js";
import type { TaskSpec } from "../../src/tasks.js";

/** The module, its callers and the tests: none may still name the old function. */
const MENTIONS = ["src/money.js", "src/cart.js", "src/invoice.js", "src/index.js", "test/money.test.js", "test/invoice.test.js"];

/** Ported from lether-bench: a rename across a module, three callers and a test, with no alias left behind. */
export default {
  title: "Rename an exported function across five files",
  kind: "refactor",
  difficulty: "easy",
  timeoutMinutes: 10,
  check: {
    inspect: (tree) => noneMatch(tree, /\bfmtPrice\b/, MENTIONS),
    commands: [nodeTest(".bench-check/rename.test.js"), nodeTest("test/money.test.js", "test/invoice.test.js")],
  },
} satisfies TaskSpec;
