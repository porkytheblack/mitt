import { noneMatch, nodeTest } from "../../src/assertions.js";
import type { TaskSpec } from "../../src/tasks.js";

/** A change of calling convention through a module, its caller, a command and the tests. */
export default {
  title: "Convert a callback API to promises, callers and tests included",
  kind: "refactor",
  difficulty: "medium",
  check: {
    // A callback parameter kept beside the promise (`loadConfig(path, callback = undefined)`) is still a callback API.
    inspect: (tree) => noneMatch(tree, /\bcallback\b/, ["src/config.js", "src/server.js", "bin/describe.js"]),
    commands: [nodeTest(".bench-check/promises.test.js"), nodeTest("test/**/*.test.js")],
  },
} satisfies TaskSpec;
