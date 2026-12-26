import { runCheck, type CheckOutcome } from "./check.js";
import type { Task } from "./tasks.js";
import { createWorkspace, overlay, removeWorkspace } from "./workspace.js";

/**
 * Validates the tasks without an agent: each check must fail on the untouched
 * fixture (so it tests something) and pass on the reference solution (so it
 * can be passed). Prints a line per task, and the check's output where the
 * outcome was not the expected one. Resolves to whether every task held.
 */
export async function dryRun(tasks: readonly Task[]): Promise<boolean> {
  const width = Math.max(...tasks.map((task) => task.id.length));
  let held = 0;
  for (const task of tasks) {
    const untouched = await checkWith(task);
    const solved = await checkWith(task, task.solutionDir);
    const ok = !untouched.passed && solved.passed;
    if (ok) held++;
    const solution = solved.passed ? "passes" : "FAILS (should pass)";
    const fixture = untouched.passed ? "PASSES (should fail)" : `fails ${untouched.failures.length} way${untouched.failures.length === 1 ? "" : "s"}:`;
    process.stdout.write(`${ok ? "ok  " : "BAD "} ${task.id.padEnd(width)}  solution ${solution.padEnd(19)}  fixture ${fixture}\n`);
    for (const failure of untouched.failures) process.stdout.write(`      - ${failure}\n`);
    if (untouched.passed) process.stdout.write(indent(`check on the untouched fixture:\n${untouched.output}`));
    if (!solved.passed) process.stdout.write(indent(`check on the reference solution:\n${solved.output}`));
  }
  process.stdout.write(`\n${held}/${tasks.length} tasks: the check fails on the fixture and passes on the reference solution.\n`);
  return held === tasks.length;
}

/** The task's check on a fresh copy of its fixture, with `solutionDir` laid over it when given. */
async function checkWith(task: Task, solutionDir?: string): Promise<CheckOutcome> {
  const workspace = await createWorkspace(task);
  try {
    if (solutionDir) await overlay(workspace, solutionDir);
    return await runCheck(task, workspace.repo);
  } finally {
    await removeWorkspace(workspace);
  }
}

function indent(text: string): string {
  return `${text.trimEnd().replace(/^/gm, "      ")}\n`;
}
