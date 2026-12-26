/** The command line: `node --import tsx src/run.ts [options]`; see USAGE in args.ts. */
import { constants } from "node:os";
import { USAGE, UsageError, parseOptions } from "./args.js";
import { bench } from "./bench.js";
import { dryRun } from "./dry.js";
import { killRunning } from "./process.js";
import { loadTasks, selectTasks } from "./tasks.js";

// Mitt and the checks run in process groups of their own, which a Ctrl-C
// at the terminal does not reach: take them down before exiting.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    killRunning();
    process.exit(128 + constants.signals[signal]);
  });
}

async function main(argv: readonly string[]): Promise<number> {
  const options = parseOptions(argv);
  if (options.mode === "help") {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  const tasks = selectTasks(await loadTasks(), options.tasks);
  if (options.mode === "dry") return (await dryRun(tasks)) ? 0 : 1;
  await bench(tasks, options);
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    if (error instanceof UsageError) {
      process.stderr.write(`mitt-bench: ${error.message}\n\n${USAGE}\n`);
      process.exitCode = 2;
    } else {
      process.stderr.write(`mitt-bench: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
      process.exitCode = 1;
    }
  },
);
