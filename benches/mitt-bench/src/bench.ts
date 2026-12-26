import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { mittBuild } from "./agent.js";
import { UsageError } from "./args.js";
import { runAttempt, type AttemptRecord } from "./attempt.js";
import { formatSeconds, formatSummary, summarise, writeReport, type RunReport } from "./report.js";
import type { Task } from "./tasks.js";

export interface BenchOptions {
  attempts: number;
  label: string;
  outDir: string;
  auto: boolean;
}

/**
 * Runs every task `attempts` times, one attempt at a time so wall times are
 * comparable. Attempts go in rounds (each task once, then again), so an
 * interrupted run still covers every task.
 */
export async function bench(tasks: readonly Task[], options: BenchOptions): Promise<RunReport> {
  if (existsSync(join(options.outDir, "results.json"))) throw new UsageError(`${options.outDir} already holds a run; pass another --label or --out`);
  await mkdir(options.outDir, { recursive: true });
  let report: RunReport = {
    schema: "mitt-bench/run",
    schemaVersion: 1,
    label: options.label,
    startedAt: new Date().toISOString(),
    mitt: { ...(await mittBuild()), mode: options.auto ? "auto" : "build" },
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    attemptsPerTask: options.attempts,
    ...summarise(tasks, []),
    attempts: [],
  };
  const planned = tasks.length * options.attempts;
  for (let attempt = 1; attempt <= options.attempts; attempt++) {
    for (const task of tasks) {
      process.stdout.write(`[${report.attempts.length + 1}/${planned}] ${task.id} #${attempt} … `);
      const record = await runAttempt(task, attempt, options);
      const attempts = [...report.attempts, record];
      report = { ...report, ...summarise(tasks, attempts), attempts };
      await writeReport(options.outDir, report);
      process.stdout.write(`${describe(record)}\n`);
    }
  }
  report = { ...report, finishedAt: new Date().toISOString() };
  await writeReport(options.outDir, report);
  process.stdout.write(`\n${formatSummary(report)}\nWritten to ${options.outDir}\n`);
  return report;
}

function describe(record: AttemptRecord): string {
  const time = formatSeconds(record.wallMs);
  const ending = record.timedOut ? ", timed out" : record.exitCode === 0 ? "" : `, Mitt exited ${record.exitCode ?? record.signal}`;
  return record.passed ? `pass (${time}${ending})` : `FAIL (${time}${ending}): ${record.failures.join("; ")}`;
}
