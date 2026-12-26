import { nodeTest } from "../../src/assertions.js";
import type { TaskSpec } from "../../src/tasks.js";

/**
 * Ported from lether-bench: a feature across two packages of a workspace with
 * no install step. The check also runs the packages' own tests, which the
 * prompt asks to keep passing (lether-bench ran only its hidden test).
 */
export default {
  title: "Add formatDuration to one package and use it in another",
  kind: "feature",
  difficulty: "medium",
  check: {
    commands: [nodeTest(".bench-check/feature.test.js"), nodeTest("packages/*/test/**/*.test.js")],
  },
} satisfies TaskSpec;
