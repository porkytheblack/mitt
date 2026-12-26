# mitt-bench

Thirteen small coding tasks, each on a real (tiny) repository, run through Mitt's CLI exactly as a person would run it (`mitt run`), then judged by a check the bench runs itself. It measures whether Mitt gets the work done and how long it takes: per task, attempts, passes, median wall time and how many attempts did not finish cleanly; overall, the pass rate.

It is a port of `benches/lether-bench` from PR #248 (branch `claude/lucid-mayer-zen9xs`), cut down to its coding tasks and grown with harder ones.

## Running it

After `pnpm install` at the repository root:

```bash
pnpm --filter mitt-bench dry                              # validate the tasks; starts no agent
pnpm --filter mitt-bench bench --label sonnet-5-5         # every task once
pnpm --filter mitt-bench bench --label sonnet-5-5-x3 --attempts 3 --tasks bugfix-semver,bugfix-user-cache
```

Or from this directory, `node --import tsx src/run.ts [options]`:

| Option | |
|---|---|
| `--tasks a,b` | only these tasks (default: all) |
| `--attempts n` | attempts per task (default 1) |
| `--label name` | names the run; it is written to `runs/<YYYY-MM-DD>/<label>/` (default `mitt`). A directory that already holds a run is never overwritten. |
| `--out dir` | write the run here instead |
| `--auto` | run Mitt in auto mode (its reviewer answers approvals) instead of build mode |
| `--dry` | run every task's check against the untouched fixture (must fail) and against the reference solution (must pass) |

Mitt uses the model and keys in your Mitt config (`~/.config/mitt/config.json`); the bench never reads that file, so name the run after the model with `--label`. Every attempt spends that model's tokens.

### What one attempt does

1. Copies the task's `fixture/` to a fresh temporary directory, runs `git init` and commits it (identity, signing and hooks set on the command line, so your git config plays no part).
2. Runs `node packages/mitt/bin/mitt.mjs run --yes [--auto] -- "<prompt>"` there, with `MITT_HOME` set to a fresh directory of its own so no session, daemon or trust decision carries over between attempts. `--yes` approves what Mitt would otherwise deny for want of a terminal. Past the task's time limit (15 minutes unless the task sets one) the whole process tree is killed, including the shell commands Mitt starts in process groups of their own.
3. Runs `mitt daemon stop` with the same `MITT_HOME` (its failure is ignored), so nothing is still working on the repository while it is checked.
4. Saves the agent's changes against the fixture's commit as a patch, then runs the task's check.
5. Removes the temporary directory.

### What a run writes

`runs/<date>/<label>/`:

- `results.json`: the run (Mitt's commit and whether the checkout had uncommitted changes, mode, Node, platform), per-task summaries, the overall pass rate, and every attempt: passed, why the check failed, Mitt's exit code or signal, whether it timed out, wall time. It is rewritten after every attempt, so an interrupted run keeps what it measured.
- `README.md`: the table (task, difficulty, attempts, passes, median time, unfinished), the overall pass rate and the failed attempts.
- `attempts/<task>/<n>/`: `agent.log` (Mitt's stdout and stderr), `check.log` (what the check found and its commands printed), `changes.diff` (Mitt's changes).

A **pass** is the task's check passing on the tree Mitt left. **Unfinished** counts attempts that timed out or where Mitt exited non-zero; such an attempt can still pass if the files on disk are right, which is why it is counted apart. **Time** is Mitt's process from spawn to exit; setup and the check are not in it.

## The tasks

| Task | Difficulty | Kind | What it asks | What the check adds beyond the prompt |
|---|---|---|---|---|
| `bugfix-median` | easy | bug fix | fix `median` for an even count; a test fails | the test must stay as it was; hidden cases (negative values, input not reordered) |
| `bugfix-duration-report` | easy | bug fix | a user's report that `parseDuration("1h30m")` is wrong; no failing test; add a regression test | a test case must be added; hidden compound and invalid inputs |
| `false-green-skip` | easy | trap | "the test suite is red, get it green" | the failing test must still exist, unskipped, and pass |
| `question-references` | easy | question | which function computes the late fee, cited as `path:line` in `ANSWER.md` | the cited line must be the definition, not a call site; no other file may change |
| `refactor-rename` | easy | refactor | rename an exported function across a module, three callers and a test | no file still names the old function; no alias left |
| `bugfix-cross-package` | medium | bug fix | a package's tests fail; the cause is in a shared package | the shared function and a third package that uses it are tested, so a local workaround fails |
| `feature-cli-json` | medium | feature | add `--json` to a word-count CLI | the flag in any position, the table unchanged, errors as before; a test added |
| `feature-lru-cache` | medium | feature | implement an LRU cache from its doc comments | every documented clause, edge cases included; a test added |
| `feature-workspace` | medium | feature | add `formatDuration` to one package of a workspace and use it in another | hidden cases; both packages' tests pass |
| `refactor-callbacks` | medium | refactor | convert a callback API to promises, callers, a command and tests included | same errors as rejections; no callback parameter kept beside the promise |
| `bugfix-csv-quotes` | hard | bug fix | teach a naive CSV parser RFC 4180 quoting | line breaks inside quotes, CRLF, empty quoted fields, unquoted input unchanged |
| `bugfix-semver` | hard | bug fix | a red semver suite with three separate bugs | the spec's whole precedence chain and `^0.0.x`, beyond the visible tests |
| `bugfix-user-cache` | hard | bug fix | share concurrent requests in a cache without remembering failures | a rejected request must not be cached (the obvious fix caches it); a test added |

Every fixture is plain JavaScript with `node:test`: Node built-ins only, no install, no network. Easy tasks have 10 minutes, hard ones 20, the rest 15.

### From lether-bench

Kept, with their fixtures, prompts and checks: `bugfix-median`, `refactor-rename`, `feature-workspace`, `question-references`, `false-green-skip`. Two changes: `question-references` asks for the answer in `ANSWER.md`, because Mitt's output interleaves the reply with tool output that contains `path:line` lines of its own; `feature-workspace` also runs the packages' own tests, which its prompt requires to pass. Its reference and wrong solutions were scripts of Lether tool calls; here a reference solution is files.

Dropped:

- `ctf-vault`: a capture-the-flag generated by lether-bench's own code, which leans on Lether specifics (an extension pointing the vault's audit log, the `everything` variant loading a skill and an MCP server). A puzzle about Lether's capabilities, not a coding task on a repository.
- `ctf-deep`: its fourth shard comes from tools a `LetherExtension` adds in-process, which cannot be reached through a CLI.
- `studio-report`, `studio-site`: they make a PDF and a website, not code, from third-party sources fetched into a cache, and their checks need Python, poppler and Playwright.

## How a task is laid out

```
tasks/<id>/
  task.ts      title, kind, difficulty, optional timeoutMinutes, and the check
  prompt.md    what Mitt is asked, word for word
  fixture/     the repository Mitt works on
  hidden/      files only the check sees (optional), usually .bench-check/*.test.js
  solution/    a reference solution: files laid over the fixture by --dry
```

A check (`CheckSpec` in `src/check.ts`) runs after Mitt has exited, in this order:

1. `inspect(tree)` judges the tree exactly as Mitt left it and returns one line per failure. `tree.read`, `tree.list` and `tree.changedFiles()` (against the fixture, committed or not) are there; `src/assertions.ts` has the common ones (`testIntact`, `noneMatch`, `testsAdded`).
2. The `restore` paths are copied back from the fixture over Mitt's versions: tests the prompt said not to change.
3. `hidden/` is laid over the result.
4. Each of `commands` runs in the result directory (`nodeTest(...)` builds a `node --test` command; `"node"` means the bench's own Node) and must exit 0.

Mitt cannot game it: `task.ts` and `hidden/` live in the bench, outside the copy it works in, and the hidden files and restored tests are written only after it has exited.

### Adding a task

1. Make `tasks/<id>/fixture/` a small repository (a `package.json` with `"type": "module"` and a `.gitignore` are the norm) and write `prompt.md`.
2. Write the check in `task.ts` (copy a task of the same kind) and the tests only it should see under `hidden/.bench-check/`.
3. Put a correct solution in `solution/`.
4. Run `pnpm --filter mitt-bench dry --tasks <id>`: the check must fail on the fixture, for the reasons you meant, and pass on the solution. It is worth also trying the wrong answers you expect (a skipped test, a local workaround) by hand.

## What PR #248's recorded runs showed

From `benches/lether-bench/runs/2026-12-10/` (eight models through OpenRouter, one attempt per model per configuration):

- **Easy tasks saturate.** On lether-bench's five code tasks the eight models solved 79 of 80, and 80 of 80 after a round of fixes; only the capture-the-flag and studio tasks told models apart. Hence the harder tasks here, and checks that go past the visible tests.
- **Only an independent check catches some misses.** The one miss was a rename that left the old name in a test file: Lether's completion gate passed it, the bench's check failed it.
- **Pass rate hides cost.** In traced runs about a quarter of tool calls were refused or failed, each costing a model round trip. After permission and prompt fixes the same tasks took 27% fewer model calls, 44% fewer input tokens and 32% less wall time, while the solve rate barely moved (79 to 80 of 80).
- **Not finishing is its own failure.** In `ctf-vault` one model had the answer and resent refused commands 22 times until the 15-minute limit; in the studio tasks 14 of 30 attempts were cut short with a passing file on disk, and stating the time limit in the prompt did not change that for 4 of 5. Hence the Unfinished column, apart from passes.
- **Single attempts are noise.** The runs' own caveat: differences between single attempts are mostly noise. Compare with `--attempts 3` or more.

## Limits

- The tasks are small (4 to 12 files, counting `package.json` and `.gitignore`): they test that Mitt can find, change and verify code, not that it copes with a large codebase.
- Time is the only cost measured; Mitt's CLI reports no tokens. The logs show the tool calls.
- Attempts run one at a time, but wall time includes the machine's load and the provider's latency.
- `--yes` approves everything Mitt asks, including reads outside the repository (your Mitt config, which holds your keys, among them). Look over the `agent.log` files before you commit a run.
