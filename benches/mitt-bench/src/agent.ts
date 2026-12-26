/** Driving Mitt through its CLI, as a person running `mitt run` would. */
import { git } from "./git.js";
import { MITT_BIN, REPO_ROOT } from "./paths.js";
import { runProcess, type ProcessOutcome } from "./process.js";
import type { Workspace } from "./workspace.js";

/** Which Mitt was measured: the checkout's commit, and whether it had uncommitted changes. */
export interface MittBuild {
  commit: string;
  dirty: boolean;
}

export interface MittRunOptions {
  /** Auto mode: Mitt's reviewer answers approvals. Otherwise build mode. */
  auto: boolean;
  timeoutMs: number;
  onOutput: (chunk: Buffer) => void;
}

/** `mitt daemon stop` gets this long; it is cleanup, so a hang must not stall the run. */
const DAEMON_STOP_TIMEOUT_MS = 30_000;

export async function mittBuild(): Promise<MittBuild> {
  const commit = (await git(REPO_ROOT, ["rev-parse", "--short=12", "HEAD"])).trim();
  const status = await git(REPO_ROOT, ["--no-optional-locks", "status", "--porcelain"]);
  return { commit, dirty: status.trim() !== "" };
}

/**
 * One non-interactive turn: `mitt run --yes [--auto] -- <prompt>` in the
 * task's repository. `--yes` approves what would otherwise be denied for want
 * of a terminal. The model and its keys come from the user's Mitt config,
 * which the bench never reads.
 */
export function runMitt(workspace: Workspace, prompt: string, options: MittRunOptions): Promise<ProcessOutcome> {
  const mode = options.auto ? ["--auto"] : [];
  return runProcess([process.execPath, MITT_BIN, "run", "--yes", ...mode, "--", prompt], {
    cwd: workspace.repo,
    env: mittEnv(workspace),
    timeoutMs: options.timeoutMs,
    onOutput: options.onOutput,
  });
}

/**
 * Stops the attempt's Mitt daemon, if one was started, so nothing keeps
 * working on the repository while it is checked. Its failure is ignored: an
 * attempt may never have started a daemon.
 */
export async function stopDaemon(workspace: Workspace): Promise<void> {
  await runProcess([process.execPath, MITT_BIN, "daemon", "stop"], { cwd: workspace.repo, env: mittEnv(workspace), timeoutMs: DAEMON_STOP_TIMEOUT_MS }).catch(() => undefined);
}

/** A MITT_HOME of the attempt's own, and plain text in the logs. */
function mittEnv(workspace: Workspace): Record<string, string> {
  return { MITT_HOME: workspace.home, NO_COLOR: "1" };
}
