import { execFile, execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify, stripVTControlCharacters } from "node:util";

/** This package's command line, as another program starts it. */
export const MITT = fileURLToPath(new URL("../../bin/mitt.mjs", import.meta.url));

/** What a run of end-to-end checks plays on. */
export interface Stage {
  /** All of the run is in here. */
  readonly scratch: string;
  /** A small project in git with a bug: sum subtracts. */
  readonly project: string;
  git(...args: string[]): string;
  /** Runs `mitt …` in the project, as a person would type it, and answers what it prints. */
  cli(args: string[], env?: NodeJS.ProcessEnv): Promise<string>;
  /** Runs one check and says that it passed. One that fails ends the run. */
  check(name: string, body: () => Promise<void>): Promise<void>;
  clear(): Promise<void>;
  /** How many checks passed, for the end. */
  readonly passed: number;
}

/**
 * Sets one up. The person's home, config and daemon are replaced for this
 * process and those it starts, so load what reads them after this.
 */
export async function stage(name: string): Promise<Stage> {
  // Real path: on macOS the temp dir is a symlink (/var -> /private/var), and Mitt resolves the project root.
  const scratch = await realpath(await mkdtemp(join(tmpdir(), `mitt-${name}-`)));
  Object.assign(process.env, { HOME: join(scratch, "person"), MITT_HOME: join(scratch, "home"), XDG_CONFIG_HOME: join(scratch, "config"), MITT_DEMO: "1" });
  await mkdir(join(scratch, "person"));
  const project = join(scratch, "project");
  await makeProject(project);

  let passed = 0;
  return {
    scratch,
    project,
    git: (...args) => execFileSync("git", args, { cwd: project, encoding: "utf8" }),
    async cli(args, env = {}) {
      const { stdout } = await promisify(execFile)(process.execPath, [MITT, ...args], { cwd: project, env: { ...process.env, ...env } });
      return stripVTControlCharacters(stdout);
    },
    async check(what, body) {
      const started = Date.now();
      await body();
      passed++;
      console.log(`ok - ${what} (${Date.now() - started} ms)`);
    },
    clear: () => rm(scratch, { recursive: true, force: true }),
    get passed() {
      return passed;
    },
  };
}

async function makeProject(project: string): Promise<void> {
  const files: Record<string, string> = {
    "package.json": JSON.stringify({ name: "fixture", type: "module" }, null, 2),
    "src/sum.js": "export function sum(a, b) {\n  return a - b;\n}\n",
    "test/sum.test.js": [
      'import { test } from "node:test";',
      'import assert from "node:assert/strict";',
      'import { sum } from "../src/sum.js";',
      'test("adds", () => assert.equal(sum(2, 3), 5));',
      "",
    ].join("\n"),
    "mitt.json": JSON.stringify({ permission: { bash: { "rm -rf *": "deny" } } }, null, 2),
    "AGENTS.md": "Tests use node:test. Run them with `node --test`.\n",
    ".gitignore": "test-output.txt\n",
  };
  for (const folder of ["src", "test"]) await mkdir(join(project, folder), { recursive: true });
  for (const [path, text] of Object.entries(files)) await writeFile(join(project, path), text);
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: project });
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "init");
}
