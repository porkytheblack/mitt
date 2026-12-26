import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { MittBuild } from "./agent.js";
import type { AttemptRecord } from "./attempt.js";
import type { Difficulty, Task } from "./tasks.js";

/** results.json. Rewritten after every attempt, so an interrupted run keeps what it measured. */
export interface RunReport {
  schema: "mitt-bench/run";
  schemaVersion: 1;
  label: string;
  startedAt: string;
  /** Set once every planned attempt has run. */
  finishedAt?: string;
  mitt: MittBuild & { mode: "build" | "auto" };
  node: string;
  platform: string;
  attemptsPerTask: number;
  overall: Totals;
  tasks: TaskSummary[];
  attempts: AttemptRecord[];
}

export interface Totals {
  attempts: number;
  passes: number;
  /** passes / attempts; null before any attempt. */
  passRate: number | null;
}

export interface TaskSummary extends Totals {
  task: string;
  difficulty: Difficulty;
  /** Median of Mitt's wall time over the attempts, in milliseconds; null before any attempt. */
  medianMs: number | null;
  /** Attempts that timed out or where Mitt exited non-zero, passed or not. */
  unfinished: number;
}

/** Per-task and overall figures from the attempts so far. */
export function summarise(tasks: readonly Task[], attempts: readonly AttemptRecord[]): Pick<RunReport, "overall" | "tasks"> {
  const summaries = tasks.map((task): TaskSummary => {
    const own = attempts.filter((attempt) => attempt.task === task.id);
    return {
      task: task.id,
      difficulty: task.difficulty,
      ...totals(own),
      medianMs: medianOf(own.map((attempt) => attempt.wallMs)),
      unfinished: own.filter((attempt) => attempt.timedOut || attempt.exitCode !== 0).length,
    };
  });
  return { overall: totals(attempts), tasks: summaries };
}

/** results.json and README.md in `outDir`. */
export async function writeReport(outDir: string, report: RunReport): Promise<void> {
  await writeFile(join(outDir, "results.json"), `${JSON.stringify(report, null, 2)}\n`);
  await writeFile(join(outDir, "README.md"), renderMarkdown(report));
}

/** The table and overall pass rate, for the terminal. */
export function formatSummary(report: RunReport): string {
  const [header, ...rows] = table(report);
  const all = [header, ...rows];
  const widths = header.map((_, column) => Math.max(...all.map((row) => row[column].length)));
  const line = (row: readonly string[]) => row.map((cell, column) => cell.padEnd(widths[column])).join("  ").trimEnd();
  return [...all.map(line), "", `Overall: ${formatTotals(report.overall)}`].join("\n");
}

function renderMarkdown(report: RunReport): string {
  const [header, ...rows] = table(report);
  const failed = report.attempts.filter((attempt) => !attempt.passed);
  return [
    `# mitt-bench: ${report.label}`,
    "",
    describeRun(report),
    "",
    `**Overall: ${formatTotals(report.overall)}.**`,
    "",
    `| ${header.join(" | ")} |`,
    `|${header.map(() => "---").join("|")}|`,
    ...rows.map((row) => `| ${row.join(" | ")} |`),
    "",
    "A pass is the task's check passing on the tree Mitt left. *Unfinished* counts attempts that timed out or where Mitt exited non-zero, whether or not they passed.",
    ...(failed.length ? ["", "## Failed attempts", "", ...failed.map(describeFailure)] : []),
    "",
    "Each attempt's Mitt output, check output and changes are in `attempts/<task>/<n>/` (`agent.log`, `check.log`, `changes.diff`); `results.json` has all of this as data.",
    "",
  ].join("\n");
}

/** Which Mitt, how it ran, when and where. */
function describeRun(report: RunReport): string {
  const { commit, dirty, mode } = report.mitt;
  const attempts = `${report.attemptsPerTask} attempt${report.attemptsPerTask === 1 ? "" : "s"} per task`;
  const when = `started ${report.startedAt}${report.finishedAt ? `, finished ${report.finishedAt}` : " (not finished)"}`;
  return `Mitt \`${commit}\`${dirty ? " with uncommitted changes" : ""}, ${mode} mode; ${attempts}; ${when}; Node ${report.node} on ${report.platform}.`;
}

function describeFailure(attempt: AttemptRecord): string {
  return `- ${attempt.task} #${attempt.attempt}${attempt.timedOut ? " (timed out)" : ""}: ${attempt.failures.join("; ")}`;
}

/** Header, then one row per task. */
function table(report: RunReport): string[][] {
  return [
    ["Task", "Difficulty", "Attempts", "Passes", "Median time", "Unfinished"],
    ...report.tasks.map((summary) => [
      summary.task,
      summary.difficulty,
      String(summary.attempts),
      String(summary.passes),
      summary.medianMs === null ? "–" : formatSeconds(summary.medianMs),
      String(summary.unfinished),
    ]),
  ];
}

function totals(attempts: readonly AttemptRecord[]): Totals {
  const passes = attempts.filter((attempt) => attempt.passed).length;
  return { attempts: attempts.length, passes, passRate: attempts.length ? passes / attempts.length : null };
}

function formatTotals({ attempts, passes, passRate }: Totals): string {
  return passRate === null ? "no attempts yet" : `${passes}/${attempts} attempts passed (${Math.round(passRate * 100)}%)`;
}

export function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

/** The median, rounded to a whole number; null for no values. */
function medianOf(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return Math.round(sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2);
}
