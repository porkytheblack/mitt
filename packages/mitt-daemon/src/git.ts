import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";

/**
 * Running git for the daemon's plugins. Git runs here with nobody at a
 * terminal, so nothing it starts may wait for a person, and with the daemon's
 * environment cleaned of anything that would point it at another repository.
 */

export interface GitOptions {
  /** Where git runs; relative paths in its arguments are relative to it. */
  readonly cwd?: string;
  /** Variables set on top of the cleaned environment. */
  readonly env?: Readonly<Record<string, string>>;
  /** Written to git's standard input. */
  readonly input?: string;
  /** Most bytes of standard output kept. Past it git is stopped and the result is `truncated`. */
  readonly maxBytes?: number;
  readonly signal?: AbortSignal;
}

export interface GitResult {
  /** Null when git was stopped before it exited. */
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly truncated: boolean;
}

export class GitError extends Error {
  constructor(readonly args: ReadonlyArray<string>, readonly result: GitResult) {
    const detail = result.stderr.trim() || `exit code ${result.exitCode}`;
    super(`git ${subcommand(args)} failed: ${detail}`);
    this.name = "GitError";
  }
}

/** Most of git's error output kept for a GitError: enough for its message, never a flood. */
const STDERR_LIMIT = 16_384;

/** Runs git and reports how it went, whatever its exit code. */
export function runGit(args: ReadonlyArray<string>, options: GitOptions = {}): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    const child = spawn("git", args, {
      cwd: options.cwd,
      env: gitEnv(options.env),
      signal: options.signal,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const maxBytes = options.maxBytes ?? Number.POSITIVE_INFINITY;
    const chunks: Buffer[] = [];
    let size = 0;
    let truncated = false;
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      if (truncated) return;
      const room = maxBytes - size;
      if (chunk.length <= room) {
        chunks.push(chunk);
        size += chunk.length;
        return;
      }
      chunks.push(chunk.subarray(0, room));
      truncated = true;
      child.kill();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < STDERR_LIMIT) stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => reject(spawnError(error, options.cwd)));
    child.on("close", (exitCode) => {
      resolve({ exitCode, stdout: Buffer.concat(chunks).toString("utf8"), stderr, truncated });
    });
    // Git may exit before it reads its input; its exit code says why, so the broken pipe adds nothing.
    child.stdin.on("error", () => {});
    child.stdin.end(options.input);
  });
}

/** Runs git and returns its standard output, or throws a GitError when git fails. */
export async function git(args: ReadonlyArray<string>, options: GitOptions = {}): Promise<string> {
  const result = await runGit(args, options);
  if (result.exitCode !== 0 && !result.truncated) throw new GitError(args, result);
  return result.stdout;
}

/**
 * Put before a command that only reads a repository, so that reading changes
 * nothing and runs nothing of the repository's: no index refresh written
 * behind an agent's back, no fsmonitor hook.
 */
export const READ_ONLY: ReadonlyArray<string> = ["--no-optional-locks", "-c", "core.fsmonitor=false"];

/** The fields of git's `-z` output, which ends each one with a NUL. */
export function nulFields(output: string): string[] {
  const fields = output.split("\0");
  if (fields.at(-1) === "") fields.pop();
  return fields;
}

/** A short, stable name for a path, under which a plugin keeps that project's or work tree's data in its home. */
export function pathKey(path: string): string {
  return createHash("sha256").update(path).digest("hex").slice(0, 16);
}

/**
 * Variables that tie git to one repository, as `git rev-parse --local-env-vars`
 * lists them. Inherited (say the daemon was started from a git hook), they
 * would send every command to that repository instead of the one it names.
 */
const REPOSITORY_VARIABLES = new Set([
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_CONFIG",
  "GIT_CONFIG_PARAMETERS",
  "GIT_CONFIG_COUNT",
  "GIT_OBJECT_DIRECTORY",
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_IMPLICIT_WORK_TREE",
  "GIT_GRAFT_FILE",
  "GIT_INDEX_FILE",
  "GIT_NO_REPLACE_OBJECTS",
  "GIT_REPLACE_REF_BASE",
  "GIT_PREFIX",
  "GIT_SHALLOW_FILE",
  "GIT_COMMON_DIR",
]);

/** The daemon's environment without repository variables, and with every prompt, editor and pager switched off. */
function gitEnv(extra: Readonly<Record<string, string>> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value === undefined || REPOSITORY_VARIABLES.has(name) || name === "SSH_ASKPASS") continue;
    env[name] = value;
  }
  return {
    ...env,
    GIT_TERMINAL_PROMPT: "0",
    GIT_ASKPASS: "",
    GIT_EDITOR: ":",
    GIT_SEQUENCE_EDITOR: ":",
    GIT_PAGER: "cat",
    PAGER: "cat",
    ...extra,
  };
}

/** Node reports a missing working folder just as it reports a missing git, so this tells them apart. */
function spawnError(error: NodeJS.ErrnoException, cwd: string | undefined): Error {
  if (error.code !== "ENOENT") return error;
  if (cwd !== undefined && !existsSync(cwd)) return new Error(`${cwd} doesn't exist.`);
  return new Error("git isn't installed, or isn't on the daemon's PATH.");
}

/** The git command an argument list runs (`worktree`, `add`), for error messages without the paths around it. */
function subcommand(args: ReadonlyArray<string>): string {
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!;
    if (arg === "-C" || arg === "-c") index++;
    else if (!arg.startsWith("-")) return arg;
  }
  return args.join(" ");
}
