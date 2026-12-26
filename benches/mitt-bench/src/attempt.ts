import { createWriteStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { finished } from "node:stream/promises";
import { runMitt, stopDaemon } from "./agent.js";
import { runCheck } from "./check.js";
import type { Task } from "./tasks.js";
import { createWorkspace, diffFromFixture, removeWorkspace } from "./workspace.js";

/** One attempt at one task, as results.json records it. */
export interface AttemptRecord {
  task: string;
  /** Counted from 1. */
  attempt: number;
  /** The task's check passed on the tree Mitt left, however Mitt itself ended. */
  passed: boolean;
  /** Why the check failed, one line per failure; empty when it passed. */
  failures: string[];
  /** Mitt's exit code; null when it was killed. */
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  /** Mitt's run from spawn to exit, in milliseconds: no setup, no check. */
  wallMs: number;
  /** Relative to the run's output directory. */
  files: {
    /** Mitt's stdout and stderr. */
    agentLog: string;
    /** What the check found and its commands printed. */
    checkLog: string;
    /** Mitt's changes to the fixture, as a patch. */
    diff: string;
  };
}

export interface AttemptOptions {
  outDir: string;
  auto: boolean;
}

/**
 * Runs Mitt on a fresh copy of the task's fixture, stops its daemon, saves
 * its changes and checks them. The copy and Mitt's home are removed after.
 */
export async function runAttempt(task: Task, attempt: number, options: AttemptOptions): Promise<AttemptRecord> {
  const dir = join("attempts", task.id, String(attempt));
  const files = { agentLog: join(dir, "agent.log"), checkLog: join(dir, "check.log"), diff: join(dir, "changes.diff") };
  await mkdir(join(options.outDir, dir), { recursive: true });
  const workspace = await createWorkspace(task);
  try {
    const log = createWriteStream(join(options.outDir, files.agentLog));
    const run = await runMitt(workspace, task.prompt, {
      auto: options.auto,
      timeoutMs: task.timeoutMinutes * 60_000,
      onOutput: (chunk) => log.write(chunk),
    }).finally(() => finished(log.end()));
    await stopDaemon(workspace);
    const diff = await diffFromFixture(workspace).catch((error: unknown) => `(no diff: ${error instanceof Error ? error.message : String(error)})\n`);
    await writeFile(join(options.outDir, files.diff), diff);
    const check = await runCheck(task, workspace.repo);
    await writeFile(join(options.outDir, files.checkLog), check.output);
    return {
      task: task.id,
      attempt,
      passed: check.passed,
      failures: check.failures,
      exitCode: run.exitCode,
      signal: run.signal,
      timedOut: run.timedOut,
      wallMs: Math.round(run.wallMs),
      files,
    };
  } finally {
    await removeWorkspace(workspace);
  }
}
