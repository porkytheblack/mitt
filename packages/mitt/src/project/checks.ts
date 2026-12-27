import { runShell, type ShellPlace } from "./shell.js";

export interface CheckResult {
  readonly name: string;
  readonly command: string;
  readonly passed: boolean;
  /** The command's output when it failed; empty when it passed. */
  readonly output: string;
}

export interface ChecksRun {
  readonly results: ReadonlyArray<CheckResult>;
  /** The person stopped the run partway: `results` has the checks that finished. */
  readonly aborted: boolean;
}

/** Runs named checks one after another in the project root, each for up to ten minutes. */
export async function runChecks(
  place: ShellPlace,
  checks: Readonly<Record<string, string>>,
  names: ReadonlyArray<string>,
  signal?: AbortSignal,
): Promise<ChecksRun> {
  const results: CheckResult[] = [];
  for (const name of names) {
    const command = checks[name]!;
    const result = await runShell(place, command, { timeoutMs: 600_000, signal, maxOutput: 12_000 });
    if (result.aborted) return { results, aborted: true };
    const passed = result.exitCode === 0;
    results.push({ name, command, passed, output: passed ? "" : result.output });
  }
  return { results, aborted: false };
}

/** "2/3 checks pass." and each check's line, with the output of those that failed. */
export function checksReport(results: ReadonlyArray<CheckResult>): { summary: string; detail: string } {
  const passed = results.filter((result) => result.passed).length;
  const detail = results
    .map((result) => `## ${result.name}: ${result.passed ? "pass" : "FAIL"} (\`${result.command}\`)${result.passed ? "" : `\n${result.output}`}`)
    .join("\n\n");
  return { summary: `${passed}/${results.length} checks pass.`, detail };
}
