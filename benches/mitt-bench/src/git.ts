import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { benchEnv } from "./process.js";

const execFileAsync = promisify(execFile);

/**
 * Settings for every git command the bench runs, so the user's git config
 * (identity, commit signing, global hooks) can neither change nor break a
 * fixture's repository.
 */
const GIT_CONFIG = [
  "-c", "user.name=mitt-bench",
  "-c", "user.email=mitt-bench@localhost",
  "-c", "commit.gpgsign=false",
  "-c", "core.hooksPath=/dev/null",
  "-c", "init.defaultBranch=main",
];

/** Runs git in `cwd` and returns its stdout; rejects when git fails. */
export async function git(cwd: string, args: readonly string[], env: Record<string, string> = {}): Promise<string> {
  const { stdout } = await execFileAsync("git", [...GIT_CONFIG, ...args], { cwd, env: benchEnv(env), maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}
