import { CheckMemory, remembered, treeFingerprint, type RememberedCheck } from "../../src/project/check-memory.js";
import { runChecks, type CheckResult } from "../../src/project/checks.js";
import type { ShellPlace } from "../../src/project/shell.js";
import type { VerifyPlan } from "./verify.js";

/**
 * The project's checks as they stood before the turn changed anything, so
 * that after it Mitt can tell the failures the turn caused from those that
 * were there already. Remembered by the state of the tree: usually the last
 * turn's checks ran on it. Otherwise the checks run as the turn starts, while
 * the agent reads, and the first call that could change files waits for them.
 */
export class Baseline {
  private finding: Promise<ReadonlyArray<RememberedCheck> | undefined> | undefined;

  constructor(
    private readonly place: ShellPlace,
    private readonly memory: CheckMemory,
  ) {}

  static forWorkspace(ws: ShellPlace): Baseline {
    return new Baseline(ws, CheckMemory.forProject(ws.root));
  }

  /** Starts finding the checks' state, unless there are no checks to run or the plan says not to. */
  start(plan: VerifyPlan | undefined, signal: AbortSignal): void {
    if (!plan?.baseline || this.finding) return;
    this.finding = this.find(plan, signal).catch(() => undefined);
  }

  private async find(plan: VerifyPlan, signal: AbortSignal): Promise<ReadonlyArray<RememberedCheck> | undefined> {
    const fingerprint = await treeFingerprint(this.place, signal);
    if (!fingerprint) return undefined;
    const known = await this.memory.recall(fingerprint, plan.checks, plan.names);
    if (known) return known;
    const run = await runChecks(this.place, plan.checks, plan.names, signal);
    if (run.aborted) return undefined;
    await this.memory.remember(fingerprint, run.results);
    return run.results.map(remembered);
  }

  /** Done finding (or never started): what may change files can go ahead. */
  async settled(): Promise<void> {
    await this.finding;
  }

  /** The checks before the turn, if Mitt knows them. */
  before(): Promise<ReadonlyArray<RememberedCheck> | undefined> {
    return this.finding ?? Promise.resolve(undefined);
  }

  /** Remembers checks run on the tree as it is now: the next turn starts on it. */
  async after(results: ReadonlyArray<CheckResult>, signal?: AbortSignal): Promise<void> {
    const fingerprint = await treeFingerprint(this.place, signal);
    if (fingerprint) await this.memory.remember(fingerprint, results);
  }
}
