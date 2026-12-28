import { outputOf, thisComputer, type Computer, type Output, type Process } from "../computer/index.js";

/**
 * Running git for the daemon's plugins. Git runs here with nobody at a
 * terminal, so nothing it starts may wait for a person, and with the daemon's
 * environment cleaned of anything that would point it at another repository.
 */

export interface GitOptions {
  /** Whose git it is. Default: this computer's. */
  readonly computer?: Computer;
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

export class GitError extends Error {
  constructor(readonly args: ReadonlyArray<string>, readonly result: Output) {
    const detail = result.stderr.trim() || `exit code ${result.exitCode}`;
    super(`git ${subcommand(args)} failed: ${detail}`);
    this.name = "GitError";
  }
}

/** Runs git and reports how it went, whatever its exit code. */
export async function runGit(args: ReadonlyArray<string>, options: GitOptions = {}): Promise<Output> {
  options.signal?.throwIfAborted();
  return outputOf(await startGit(args, options), options);
}

/** Runs git and returns its standard output, or throws a GitError when git fails. */
export async function git(args: ReadonlyArray<string>, options: GitOptions = {}): Promise<string> {
  const result = await runGit(args, options);
  if (result.exitCode !== 0 && !result.truncated) throw new GitError(args, result);
  return result.stdout;
}

/** A repository, on whichever computer it is. */
export interface Repository {
  readonly computer: Computer;
  /** A folder in it: git runs there. */
  readonly root: string;
  /** What git is told there before any command, such as `-c core.hooksPath=…`. */
  readonly settings?: ReadonlyArray<string>;
}

/** Runs git in a repository and returns its standard output, or throws a GitError when git fails. */
export function gitIn({ computer, root, settings = [] }: Repository, args: ReadonlyArray<string>, options: Omit<GitOptions, "computer" | "cwd"> = {}): Promise<string> {
  return git(["-C", root, ...settings, ...args], { ...options, computer });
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

/**
 * Variables that tie git to one repository, as `git rev-parse --local-env-vars`
 * lists them. Inherited (say the daemon was started from a git hook), they
 * would send every command to that repository instead of the one it names.
 */
const REPOSITORY_VARIABLES = [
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
];

/** No repository variables, every prompt, editor and pager switched off, and one language: what git says is read here. */
const ALONE: Readonly<Record<string, string | undefined>> = {
  ...Object.fromEntries([...REPOSITORY_VARIABLES, "SSH_ASKPASS"].map((name) => [name, undefined])),
  GIT_TERMINAL_PROMPT: "0",
  GIT_ASKPASS: "",
  GIT_EDITOR: ":",
  GIT_SEQUENCE_EDITOR: ":",
  GIT_PAGER: "cat",
  PAGER: "cat",
  LANGUAGE: "en",
};

/** Starts git, for whoever streams what it reads or writes; `input`, `maxBytes` and `signal` are theirs to see to. */
export async function startGit(args: ReadonlyArray<string>, { computer = thisComputer, cwd, env }: GitOptions = {}): Promise<Process> {
  try {
    return await computer.start("git", args, { cwd, env: { ...ALONE, ...env }, input: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    // A missing working folder is reported just as a missing git is.
    const there = cwd === undefined || (await computer.files.access(cwd).then(() => true, () => false));
    throw new Error(there ? "git isn't installed, or isn't on the PATH." : `${cwd} doesn't exist.`);
  }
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
