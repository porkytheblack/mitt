import { compareChecks, failureSignature, type Change, type RememberedCheck } from "../../src/project/check-memory.js";
import { checksReport, runChecks, type CheckResult } from "../../src/project/checks.js";
import type { MittConfig } from "../../src/project/config.js";
import type { ShellPlace } from "../../src/project/shell.js";
import { CHECKS_EVENT, mittNote, type ChecksEvent } from "../../src/protocol.js";
import type { Baseline } from "./baseline.js";
import type { TurnChanges } from "./changes.js";

export interface VerifyPlan {
  readonly checks: Readonly<Record<string, string>>;
  readonly names: ReadonlyArray<string>;
  /** How many times Mitt sends the agent back at most. */
  readonly rounds: number;
  /** Find how the checks stand before a turn, to tell the failures it causes from those already there. */
  readonly baseline: boolean;
}

/** Which checks run after a turn that changed files: `verify` in mitt.json, else every check. */
export function verifyPlan(config: MittConfig): VerifyPlan | undefined {
  if (config.verify === false) return undefined;
  const checks = config.checks ?? {};
  const names = (config.verify?.checks ?? Object.keys(checks)).filter((name) => name in checks);
  return names.length ? { checks, names, rounds: config.verify?.rounds ?? 2, baseline: config.verify?.baseline ?? true } : undefined;
}

export interface VerifyTurn {
  readonly place: ShellPlace;
  readonly plan: VerifyPlan;
  readonly changes: TurnChanges;
  readonly signal: AbortSignal;
  readonly emit: (event: { type: string; data: unknown }) => void;
  /** Runs the agent again in this turn with a message from Mitt. */
  readonly again: (message: string) => Promise<unknown>;
  /** How the checks stood before the turn, and where the results after it are kept. */
  readonly baseline?: Baseline;
}

/** Most failures named in a line of the note. */
const NAMED = 10;

/** What Mitt knows of each failing check from before the turn, for the note. */
function comparisonLines(failing: ReadonlyArray<CheckResult>, changes: Map<string, Change>, before: ReadonlyArray<RememberedCheck> | undefined): string[] {
  if (!before) return [];
  return failing.map((check) => {
    const change = changes.get(check.name);
    if (change === "same") return `- ${check.name}: failing before this turn, the same way. Not yours: leave it.`;
    if (change === "new") return `- ${check.name}: it passed before this turn, so your changes broke it.`;
    const then = new Set(before.find((item) => item.name === check.name)?.failures ?? []);
    const added = failureSignature(check.output).filter((failure) => !then.has(failure));
    const named = added.slice(0, NAMED).join("; ") + (added.length > NAMED ? `; and ${added.length - NAMED} more` : "");
    return `- ${check.name}: failing before this turn too, but these failures are new: ${named}.`;
  });
}

/**
 * The agent said it was done after changing files: Mitt runs the checks
 * itself, so "the tests pass" is something it measured rather than the
 * model's word. Failures go back to the agent, a bounded number of times. If
 * the agent changes nothing in reply, it has judged the failures aren't its to
 * fix, and Mitt stops there. Returns the turn's last result.
 */
export async function verifyTurn(first: unknown, turn: VerifyTurn): Promise<unknown> {
  let result = first;
  const before = await turn.baseline?.before();
  for (let round = 1; ; round++) {
    const run = await runChecks(turn.place, turn.plan.checks, turn.plan.names, turn.signal);
    if (run.aborted) return result;
    // The next turn starts on this tree: it needn't run the checks to know how they stand.
    await turn.baseline?.after(run.results, turn.signal).catch(() => undefined);
    const failing = run.results.filter((check) => !check.passed);
    const changes = compareChecks(run.results, before);
    const preexisting = failing.filter((check) => changes.get(check.name) === "same").map((check) => check.name);
    const caused = failing.length - preexisting.length;
    const outcome: ChecksEvent["outcome"] =
      failing.length === 0 ? "pass" : caused === 0 && before ? "unchanged" : round > turn.plan.rounds ? "gave-up" : "retry";
    const report = (stage: ChecksEvent["outcome"]) => {
      const data: ChecksEvent = {
        round,
        rounds: turn.plan.rounds,
        passed: run.results.length - failing.length,
        total: run.results.length,
        failing: failing.map((check) => check.name),
        ...(before ? { preexisting } : {}),
        outcome: stage,
      };
      turn.emit({ type: CHECKS_EVENT, data });
    };
    report(outcome);
    if (outcome !== "retry") return result;

    turn.changes.reset();
    const { summary, detail } = checksReport(run.results);
    const compared = comparisonLines(failing, changes, before);
    result = await turn.again(
      mittNote(
        "checks",
        [
          `Mitt ran the project's checks after your changes: ${summary}`,
          "",
          detail,
          "",
          ...(compared.length ? ["How they compare with the checks before this turn:", ...compared, ""] : []),
          "Fix the failures your changes caused, then finish. A failure in code you didn't change, or one that was there before you started, isn't yours to fix unless the person asked: don't change that code or work around it, name the failure in your reply and finish.",
          `(Round ${round} of ${turn.plan.rounds}.)`,
        ].join("\n"),
      ),
    );
    if (!turn.changes.any) {
      report("gave-up");
      return result;
    }
  }
}
