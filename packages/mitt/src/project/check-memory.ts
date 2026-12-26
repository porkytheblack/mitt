import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { statePath } from "../state/paths.js";
import type { CheckResult } from "./checks.js";
import { runShell } from "./shell.js";

/**
 * What Mitt remembers of a project's checks: their results on a given
 * state of the working tree. A turn starts on the tree the last turn's checks
 * ran on, unless the person changed files in between, so the checks' state
 * before a turn is usually known without running them again.
 */
export interface RememberedCheck {
  readonly name: string;
  readonly command: string;
  readonly passed: boolean;
  /** The failures its output names (see failureSignature). */
  readonly failures: ReadonlyArray<string>;
  /** The end of its output when it failed. */
  readonly output: string;
}

interface Entry {
  readonly fingerprint: string;
  readonly at: string;
  readonly results: ReadonlyArray<RememberedCheck>;
}

/** How many states of a project's tree Mitt remembers checks for. */
const KEPT = 40;
/** How much of a failing check's output is kept. */
const KEPT_OUTPUT = 2_000;

/**
 * The working tree's content as one hash: HEAD, and every changed or
 * untracked file (not ignored) by its content. Undefined outside git. Writes
 * nothing to the repository: `git hash-object` without -w only hashes.
 */
export async function treeFingerprint(root: string, signal?: AbortSignal): Promise<string | undefined> {
  const head = await runShell("git rev-parse HEAD 2>/dev/null || echo none", { cwd: root, timeoutMs: 10_000, ...(signal ? { signal } : {}) });
  if (head.exitCode !== 0) return undefined;
  const status = await runShell("git status --porcelain=v1 -z --untracked-files=all", { cwd: root, timeoutMs: 30_000, maxOutput: 4_000_000, ...(signal ? { signal } : {}) });
  if (status.exitCode !== 0) return undefined;
  const paths: string[] = [];
  const entries = status.output.split("\0");
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index]!;
    if (entry.length < 4) continue;
    const code = entry.slice(0, 2);
    paths.push(entry.slice(3));
    // A rename or copy names its source next; the source's state is in HEAD.
    if (code.includes("R") || code.includes("C")) index++;
  }
  paths.sort();
  const hash = createHash("sha256").update(head.output.trim());
  const files: string[] = [];
  for (const path of paths) {
    const found = await stat(join(root, path)).catch(() => undefined);
    if (found?.isFile()) files.push(path);
    else hash.update(`\0${path}\0${found ? "not a file" : "deleted"}`);
  }
  if (files.length) {
    const ids = await hashObjects(root, files, signal);
    if (!ids || ids.length !== files.length) return undefined;
    files.forEach((path, index) => hash.update(`\0${path}\0${ids[index]}`));
  }
  return hash.digest("hex");
}

/** Each file's git object id, from `git hash-object --stdin-paths`, which writes nothing. */
function hashObjects(root: string, files: ReadonlyArray<string>, signal?: AbortSignal): Promise<string[] | undefined> {
  return new Promise((resolve) => {
    const child = spawn("git", ["hash-object", "--no-filters", "--stdin-paths"], { cwd: root, stdio: ["pipe", "pipe", "ignore"], ...(signal ? { signal } : {}) });
    let output = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => (output += chunk));
    child.on("error", () => resolve(undefined));
    child.on("close", (code) => resolve(code === 0 ? output.trim().split("\n") : undefined));
    child.stdin.end(files.map((file) => `${file}\n`).join(""));
  });
}

const ANSI = new RegExp(String.fromCharCode(27) + "\\[[0-9;]*[A-Za-z]", "g");
const FAILURE_LINES: ReadonlyArray<RegExp> = [
  /^\s*not ok \d+\s*-?\s*(.+)$/, // TAP: node --test, tap
  /^\s*(?:✗|✕|×|✖|✘)\s+(.+)$/, // jest, vitest, mocha's marks
  /^\s*FAIL\s+(.+)$/, // jest, vitest files
  /^\s*\d+\)\s+(.+)$/, // mocha's numbered failures
  /^(.+?)[(:]\d+[,:]\d+\)?:?\s+error\b(.*)$/i, // tsc, eslint, compilers: file(line,col): error …
  /^\s*(?:error|Error)(?:\[[^\]]+\])?:\s+(.+)$/, // rustc, go, generic
  /^---\s*FAIL:\s+(.+?)(?:\s+\(.*\))?$/, // go test
  /^FAILED\s+(.+?)(?:\s+-\s+.*)?$/, // pytest
];

/**
 * The failures a check's output names, one per line, without colours,
 * timings or counts: what stays the same while the same tests fail.
 */
export function failureSignature(output: string): string[] {
  const found = new Set<string>();
  for (const raw of output.replace(ANSI, "").split("\n")) {
    for (const pattern of FAILURE_LINES) {
      const match = raw.match(pattern);
      if (!match) continue;
      const text = match.slice(1).join(" ")
        .replace(/\(\s*\d+(?:\.\d+)?\s*m?s\s*\)/g, "")
        .replace(/\b\d+(?:\.\d+)?\s*m?s\b/g, "")
        .replace(/\s+/g, " ")
        .trim();
      if (text) found.add(text);
      break;
    }
  }
  return [...found].sort();
}

/** A check's result as Mitt remembers it. */
export function remembered(result: CheckResult): RememberedCheck {
  return {
    name: result.name,
    command: result.command,
    passed: result.passed,
    failures: result.passed ? [] : failureSignature(result.output),
    output: result.passed ? "" : result.output.slice(-KEPT_OUTPUT),
  };
}

/** How a failing check compares with the same check before the turn. */
export type Change =
  /** It passed before (or wasn't run): the turn broke it. */
  | "new"
  /** It failed before, naming the same failures or more: the turn didn't cause these. */
  | "same"
  /** It failed before too, but now names failures it didn't. */
  | "changed";

/** How each failing check in `after` compares with `before`. */
export function compareChecks(after: ReadonlyArray<CheckResult>, before: ReadonlyArray<RememberedCheck> | undefined): Map<string, Change> {
  const changes = new Map<string, Change>();
  for (const result of after) {
    if (result.passed) continue;
    const then = before?.find((check) => check.name === result.name && check.command === result.command);
    if (!then || then.passed) changes.set(result.name, "new");
    else {
      const now = failureSignature(result.output);
      const known = new Set(then.failures);
      // Without failures to compare, a check that failed before and fails now is taken as the same.
      changes.set(result.name, now.every((failure) => known.has(failure)) ? "same" : "changed");
    }
  }
  return changes;
}

/**
 * The memory file's format. It is a cache: a file in another version is
 * dropped, not migrated, and the checks run again.
 */
const MEMORY_VERSION = 1;

/** A project's remembered checks, in Mitt's data directory. */
export class CheckMemory {
  constructor(private readonly file: string) {}

  static forProject(root: string): CheckMemory {
    const name = createHash("sha256").update(root).digest("hex").slice(0, 32);
    return new CheckMemory(statePath("checks", `${name}.json`));
  }

  private async entries(): Promise<Entry[]> {
    try {
      const parsed = JSON.parse(await readFile(this.file, "utf8")) as { version?: unknown; entries?: Entry[] };
      return parsed.version === MEMORY_VERSION && Array.isArray(parsed.entries) ? parsed.entries : [];
    } catch {
      return [];
    }
  }

  /** The checks' results on this state of the tree, if every check asked for was run on it with the same command. */
  async recall(fingerprint: string, checks: Readonly<Record<string, string>>, names: ReadonlyArray<string>): Promise<RememberedCheck[] | undefined> {
    const entry = (await this.entries()).find((item) => item.fingerprint === fingerprint);
    if (!entry) return undefined;
    const results = names.map((name) => entry.results.find((check) => check.name === name && check.command === checks[name]));
    return results.every((result): result is RememberedCheck => result !== undefined) ? results : undefined;
  }

  async remember(fingerprint: string, results: ReadonlyArray<CheckResult>): Promise<void> {
    const entries = (await this.entries()).filter((item) => item.fingerprint !== fingerprint);
    entries.unshift({ fingerprint, at: new Date().toISOString(), results: results.map(remembered) });
    await mkdir(dirname(this.file), { recursive: true });
    const temporary = `${this.file}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify({ version: MEMORY_VERSION, entries: entries.slice(0, KEPT) }));
    await rename(temporary, this.file);
  }
}

