import { readdirSync, readFileSync } from "node:fs";
import { cp } from "node:fs/promises";
import { join } from "node:path";
import { runProcess } from "./process.js";
import type { Task } from "./tasks.js";

/**
 * How a task decides whether an attempt succeeded, after the agent has exited.
 * The agent never sees any of it: `inspect` and `commands` live in the bench,
 * and the hidden files are only laid over the result once the agent is done.
 *
 * Order: `inspect` judges the tree exactly as the agent left it; then the
 * `restore` paths are written back from the fixture and the task's hidden/
 * files laid over the result; then each command runs in the result directory.
 * The attempt passes when `inspect` found nothing and every command exited 0.
 */
export interface CheckSpec {
  /** Returns one line per failure; empty when the tree is acceptable. */
  inspect?: (tree: ResultTree) => string[];
  /** Fixture paths written back over the agent's copies: tests the prompt said to leave alone. */
  restore?: readonly string[];
  /** Run in order; each must exit 0. */
  commands?: readonly Command[];
}

/** Program and arguments, never a shell string. A program of "node" runs on the bench's own Node. */
export type Command = readonly [program: string, ...args: string[]];

export interface CheckOutcome {
  /** Whether there were no failures. */
  passed: boolean;
  /** What `inspect` found, then each command that failed, one line each. */
  failures: string[];
  /** The failures and every command's output, for the check log. */
  output: string;
}

/** A command may take this long before the check counts it as failed. */
const COMMAND_TIMEOUT_MS = 120_000;

/** Directories that are not part of what the agent wrote. */
const SKIPPED = new Set([".git", "node_modules"]);

/** A directory's files, read synchronously: fixtures are small. */
export class Tree {
  constructor(readonly root: string) {}

  /** A file's text, or undefined when there is no such file. */
  read(path: string): string | undefined {
    try {
      return readFileSync(join(this.root, path), "utf8");
    } catch {
      return undefined;
    }
  }

  /** Every file under `dir` (default: all), as sorted root-relative paths. */
  list(dir = ""): string[] {
    const found: string[] = [];
    const walk = (relative: string): void => {
      let entries;
      try {
        entries = readdirSync(join(this.root, relative), { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (SKIPPED.has(entry.name)) continue;
        const path = relative ? `${relative}/${entry.name}` : entry.name;
        if (entry.isDirectory()) walk(path);
        else if (entry.isFile()) found.push(path);
      }
    };
    walk(dir);
    return found.sort();
  }
}

/** The repository an attempt left, beside the fixture it started from. */
export class ResultTree extends Tree {
  constructor(root: string, readonly fixture: Tree) {
    super(root);
  }

  /** Paths added, removed or changed since the fixture, whether or not the agent committed them. */
  changedFiles(): string[] {
    const paths = new Set([...this.list(), ...this.fixture.list()]);
    return [...paths].filter((path) => this.read(path) !== this.fixture.read(path)).sort();
  }
}

/** Runs `task`'s check on the repository at `repo`, which it may change (restored and hidden files). */
export async function runCheck(task: Task, repo: string): Promise<CheckOutcome> {
  const failures = [...(task.check.inspect?.(new ResultTree(repo, new Tree(task.fixtureDir))) ?? [])];
  const log = failures.map((failure) => `✗ ${failure}`);
  for (const path of task.check.restore ?? []) await cp(join(task.fixtureDir, path), join(repo, path));
  if (task.hiddenDir) await cp(task.hiddenDir, repo, { recursive: true });
  for (const argv of task.check.commands ?? []) {
    const [program, ...args] = argv;
    const shown = argv.join(" ");
    const chunks: Buffer[] = [];
    const result = await runProcess([program === "node" ? process.execPath : program, ...args], {
      cwd: repo,
      timeoutMs: COMMAND_TIMEOUT_MS,
      onOutput: (chunk) => chunks.push(chunk),
    });
    const verdict = result.timedOut ? `timed out after ${COMMAND_TIMEOUT_MS / 1000} s` : `exited ${result.exitCode ?? result.signal}`;
    log.push(`$ ${shown}`, Buffer.concat(chunks).toString("utf8").trimEnd(), `(${verdict})`, "");
    if (result.exitCode !== 0) failures.push(`${shown} ${verdict}`);
  }
  return { passed: failures.length === 0, failures, output: `${log.join("\n")}\n` };
}
