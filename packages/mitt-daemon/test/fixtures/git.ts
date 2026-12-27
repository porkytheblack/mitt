import { execFileSync } from "node:child_process";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";

// Neither the tests' git nor the daemon's may read the person's own git config.
process.env.GIT_CONFIG_GLOBAL = devNull;
process.env.GIT_CONFIG_NOSYSTEM = "1";

/** A folder that goes with the test. */
export async function folder(t: TestContext, name: string): Promise<string> {
  const path = await realpath(await mkdtemp(join(tmpdir(), `mitt-${name}-`)));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

/** Runs git in a folder, as someone called Test. */
export function run(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trimEnd();
}

/** Commits everything in a folder's repository, and returns the commit. */
export function commit(root: string, message: string, ...more: string[]): string {
  run(root, "add", "--all");
  run(root, "commit", "--quiet", "--message", message, ...more);
  return run(root, "rev-parse", "HEAD");
}

/** A git repository on branch main with one commit, of a README that says hello. */
export async function repository(t: TestContext, ...init: string[]): Promise<string> {
  const root = await folder(t, "project");
  run(root, "init", "--quiet", "--initial-branch=main", ...init);
  await writeFile(join(root, "README.md"), "hello\n");
  commit(root, "start");
  return root;
}
