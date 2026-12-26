import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import { promisify } from "node:util";

/** The project a directory belongs to: its git work tree, or the directory itself. */
export async function findProjectRoot(dir: string): Promise<string> {
  return (await repositoryRoot(dir)) ?? realpath(dir);
}

/** The top of the git repository `dir` is in, if it is in one. */
export async function repositoryRoot(dir: string): Promise<string | undefined> {
  const top = await promisify(execFile)("git", ["rev-parse", "--show-toplevel"], { cwd: dir, timeout: 5_000 }).then(({ stdout }) => stdout.replace(/\n$/, ""), () => "");
  return top ? realpath(top) : undefined;
}
