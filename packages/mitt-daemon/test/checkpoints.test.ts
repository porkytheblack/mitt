import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, unlink, writeFile } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import type { DaemonEvent, DaemonPlugin, Turn, TurnEnd, TurnStatus } from "../src/plugin.js";
import { checkpointsPlugin, type Retention, type TurnRecord } from "../src/plugins/checkpoints/index.js";
import { pathKey } from "../src/names.js";
import { pluginContext } from "./fixtures/context.js";

// Neither these tests' git nor the plugin's may read the person's own git config.
process.env.GIT_CONFIG_GLOBAL = devNull;
process.env.GIT_CONFIG_NOSYSTEM = "1";

const folders: string[] = [];

afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })));
});

async function folder(name: string): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), `mitt-checkpoints-${name}-`));
  folders.push(path);
  return path;
}

function run(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd, encoding: "utf8" });
}

/** A project with three committed files, in a git repository unless `git` is false. */
async function project({ git = true }: { git?: boolean } = {}): Promise<string> {
  const root = await folder("project");
  await writeFile(join(root, "a.txt"), "one\ntwo\n");
  await writeFile(join(root, "b.txt"), "bee\n");
  await writeFile(join(root, "c.txt"), "sea\n");
  if (git) {
    run(root, "init", "--quiet");
    run(root, "add", "--all");
    run(root, "commit", "--quiet", "-m", "start");
  }
  return root;
}

interface Harness {
  readonly plugin: DaemonPlugin;
  readonly home: string;
  readonly events: DaemonEvent[];
  call(method: string, params: unknown): Promise<unknown>;
  start(turn: Turn): Promise<void>;
  end(turn: Turn, status?: TurnStatus): Promise<Readonly<Record<string, unknown>> | void>;
  list(root: string, threadId?: string): Promise<TurnRecord[]>;
}

async function harness(retention?: Partial<Retention>): Promise<Harness> {
  const plugin = checkpointsPlugin({ retention });
  const events: DaemonEvent[] = [];
  const home = await folder("home");
  await plugin.start!(pluginContext(home, { emit: (event) => events.push(event) }));
  const call = (method: string, params: unknown) => plugin.methods![method]!(params, { signal: new AbortController().signal });
  return {
    plugin,
    home,
    events,
    call,
    start: (turn) => plugin.onTurnStart!(turn),
    end: (turn, status = "completed") => plugin.onTurnEnd!({ ...turn, status } satisfies TurnEnd),
    list: async (root, threadId) => (await call("list", { root, threadId })) as TurnRecord[],
  };
}

function turn(root: string, runId: string, threadId = "conversation_1"): Turn {
  return { runId, threadId, workspace: { instanceId: "instance_1", projectRoot: root, root, threadId } };
}

/** Changes a.txt, deletes b.txt and adds d.txt and new/e.txt. */
async function changeFiles(root: string): Promise<void> {
  await writeFile(join(root, "a.txt"), "one\nTWO\nthree\n");
  await unlink(join(root, "b.txt"));
  await writeFile(join(root, "d.txt"), "dee\n");
  await mkdir(join(root, "new"));
  await writeFile(join(root, "new", "e.txt"), "e\n");
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(() => true, () => false);
}

test("records the files a turn added, changed and deleted, leaving the project's git alone", async () => {
  const root = await project();
  const head = run(root, "rev-parse", "HEAD");
  const { start, end, list, events } = await harness();
  const first = turn(root, "run-1");

  await start(first);
  await changeFiles(root);
  const result = await end(first);

  assert.deepEqual(result, { checkpoint: { files: 4, added: 4, removed: 2 } });
  const [record, ...others] = await list(root);
  assert.equal(others.length, 0);
  assert.equal(record!.runId, "run-1");
  assert.equal(record!.threadId, "conversation_1");
  assert.equal(record!.status, "completed");
  assert.notEqual(record!.before, record!.after);
  assert.deepEqual(record!.files, [
    { path: "a.txt", change: "modified", added: 2, removed: 1 },
    { path: "b.txt", change: "deleted", added: 0, removed: 1 },
    { path: "d.txt", change: "added", added: 1, removed: 0 },
    { path: "new/e.txt", change: "added", added: 1, removed: 0 },
  ]);
  assert.deepEqual(events.map((event) => [event.type, event.runId, event.data]), [
    ["checkpoints.saved", "run-1", { runId: "run-1", threadId: "conversation_1", root, files: 4, added: 4, removed: 2 }],
  ]);

  assert.equal(run(root, "rev-parse", "HEAD"), head);
  assert.equal(run(root, "for-each-ref", "refs/mitt"), "");
  assert.equal(run(root, "stash", "list"), "");
  assert.equal(run(root, "status", "--porcelain"), " M a.txt\n D b.txt\n?? d.txt\n?? new/\n");
});

test("shows a turn's diff whole or for one path", async () => {
  const root = await project();
  const { start, end, call } = await harness();
  const first = turn(root, "run-1");
  await start(first);
  await changeFiles(root);
  await end(first);

  const whole = (await call("diff", { root, runId: "run-1" })) as { diff: string; truncated: boolean };
  assert.equal(whole.truncated, false);
  for (const path of ["a.txt", "b.txt", "d.txt", "new/e.txt"]) assert.match(whole.diff, new RegExp(`diff --git a/${path} b/${path}`));
  assert.match(whole.diff, /-two\n\+TWO\n\+three\n/);

  const one = (await call("diff", { root, runId: "run-1", path: join(root, "a.txt") })) as { diff: string };
  assert.match(one.diff, /diff --git a\/a\.txt b\/a\.txt/);
  assert.doesNotMatch(one.diff, /d\.txt/);
});

test("undo puts changed and deleted files back and removes added ones", async () => {
  const root = await project();
  const { start, end, call, list, events } = await harness();
  const first = turn(root, "run-1");
  await start(first);
  await changeFiles(root);
  await end(first);

  const result = await call("undo", { root, runId: "run-1" });

  assert.deepEqual(result, { undone: true, files: ["a.txt", "b.txt", "d.txt", "new/e.txt"] });
  assert.equal(await readFile(join(root, "a.txt"), "utf8"), "one\ntwo\n");
  assert.equal(await readFile(join(root, "b.txt"), "utf8"), "bee\n");
  assert.equal(await exists(join(root, "d.txt")), false);
  assert.equal(await exists(join(root, "new")), false, "the folder the turn made goes with its file");
  assert.equal(run(root, "status", "--porcelain"), "");
  assert.ok((await list(root))[0]!.undoneAt);
  assert.equal(events.at(-1)!.type, "checkpoints.undone");

  assert.deepEqual(await call("undo", { root, runId: "run-1" }), {
    undone: false,
    reason: `This turn was already undone, at ${(await list(root))[0]!.undoneAt}.`,
  });
});

test("undo changes nothing when a file changed since the turn, unless forced", async () => {
  const root = await project();
  const { start, end, call } = await harness();
  const first = turn(root, "run-1");
  await start(first);
  await changeFiles(root);
  await end(first);
  await writeFile(join(root, "a.txt"), "edited by the person\n");
  await writeFile(join(root, "b.txt"), "back again\n");

  assert.deepEqual(await call("undo", { root, runId: "run-1" }), { undone: false, conflicts: ["a.txt", "b.txt"] });
  assert.equal(await readFile(join(root, "a.txt"), "utf8"), "edited by the person\n");
  assert.equal(await exists(join(root, "d.txt")), true);

  assert.deepEqual(await call("undo", { root, runId: "run-1", force: true }), { undone: true, files: ["a.txt", "b.txt", "d.txt", "new/e.txt"] });
  assert.equal(await readFile(join(root, "a.txt"), "utf8"), "one\ntwo\n");
  assert.equal(await readFile(join(root, "b.txt"), "utf8"), "bee\n");
  assert.equal(await exists(join(root, "d.txt")), false);
});

test("a resumed run keeps the snapshot from its first start", async () => {
  const root = await project();
  const { start, end, list } = await harness();
  const first = turn(root, "run-1");
  await start(first);
  await writeFile(join(root, "a.txt"), "changed before the run was suspended\n");
  await start(first);
  await writeFile(join(root, "c.txt"), "changed after it resumed\n");
  await end(first);

  assert.deepEqual((await list(root))[0]!.files.map((file) => file.path), ["a.txt", "c.txt"]);
});

test("works in a folder that isn't a git repository", async () => {
  const root = await project({ git: false });
  const { start, end, call } = await harness();
  const first = turn(root, "run-1");
  await start(first);
  await changeFiles(root);

  assert.deepEqual(await end(first), { checkpoint: { files: 4, added: 4, removed: 2 } });
  assert.equal(await exists(join(root, ".git")), false);
  assert.deepEqual(await call("undo", { root, runId: "run-1" }), { undone: true, files: ["a.txt", "b.txt", "d.txt", "new/e.txt"] });
  assert.equal(await readFile(join(root, "a.txt"), "utf8"), "one\ntwo\n");
});

test("two turns ending at once on one root are both recorded", async () => {
  const root = await project();
  const { start, end, list } = await harness();
  const first = turn(root, "run-1", "conversation_1");
  const second = turn(root, "run-2", "conversation_2");
  await Promise.all([start(first), start(second)]);
  await writeFile(join(root, "a.txt"), "first\n");
  await writeFile(join(root, "c.txt"), "second\n");

  const results = await Promise.all([end(first), end(second)]);

  assert.ok(results.every((result) => result && "checkpoint" in result));
  assert.deepEqual((await list(root)).map((record) => record.runId).sort(), ["run-1", "run-2"]);
  assert.deepEqual((await list(root, "conversation_2")).map((record) => record.runId), ["run-2"]);
});

test("a turn that changed nothing, or never started, isn't recorded", async () => {
  const root = await project();
  const { start, end, list, events } = await harness();
  const quiet = turn(root, "run-1");
  await start(quiet);

  assert.equal(await end(quiet), undefined);
  assert.equal(await end(turn(root, "run-unknown")), undefined);
  assert.deepEqual(await list(root), []);
  assert.deepEqual(events, []);
});

test("leaves out ignored folders, other repositories and large new files", async () => {
  const root = await project();
  await writeFile(join(root, ".gitignore"), "secret.txt\n");
  run(root, "add", ".gitignore");
  run(root, "commit", "--quiet", "-m", "ignore");
  const { start, end, list } = await harness();
  const first = turn(root, "run-1");
  await start(first);
  await mkdir(join(root, "node_modules", "left-pad"), { recursive: true });
  await writeFile(join(root, "node_modules", "left-pad", "index.js"), "module.exports = 1;\n");
  await writeFile(join(root, "secret.txt"), "ignored\n");
  await writeFile(join(root, "debug.log"), "noise\n");
  await writeFile(join(root, "big.bin"), Buffer.alloc(6 * 1024 * 1024, 1));
  await mkdir(join(root, "vendor"));
  run(join(root, "vendor"), "init", "--quiet");
  await writeFile(join(root, "vendor", "inner.txt"), "in another repository\n");
  await writeFile(join(root, "kept.txt"), "kept\n");
  await end(first);

  assert.deepEqual((await list(root))[0]!.files.map((file) => file.path), ["kept.txt"]);
});

test("a file too large at a turn's start stays out until the turn ends", async () => {
  const root = await project();
  await writeFile(join(root, "data.bin"), Buffer.alloc(6 * 1024 * 1024, 1));
  const { start, end, list } = await harness();
  const first = turn(root, "run-1");
  await start(first);
  await writeFile(join(root, "data.bin"), "small now\n");
  await writeFile(join(root, "kept.txt"), "kept\n");
  await end(first);

  assert.deepEqual((await list(root))[0]!.files.map((file) => file.path), ["kept.txt"]);
});

test("cuts a diff near 1 MB and says so", async () => {
  const root = await project();
  const { start, end, call } = await harness();
  const first = turn(root, "run-1");
  await start(first);
  await writeFile(join(root, "long.txt"), "a line of text that repeats\n".repeat(60_000));
  await end(first);

  const { diff, truncated } = (await call("diff", { root, runId: "run-1" })) as { diff: string; truncated: boolean };
  assert.equal(truncated, true);
  assert.ok(diff.length < 1_100_000);
  assert.match(diff, /The diff is cut here, at about 1 MB/);
});

test("rejects params that aren't what a method takes", async () => {
  const root = await project();
  const { call } = await harness();

  await assert.rejects(call("list", { root: "relative/path" }), /checkpoints\.list: "root" must be an absolute path/);
  await assert.rejects(call("list", null), /checkpoints\.list: takes an object/);
  await assert.rejects(call("diff", { root, runId: "" }), /"runId" must be a non-empty string/);
  await assert.rejects(call("diff", { root, runId: "run-1", path: "../outside.txt" }), /"path" must be a file inside the root/);
  await assert.rejects(call("undo", { root, runId: "run-1", force: "yes" }), /"force" must be true or false/);
  await assert.rejects(call("undo", { root, runId: "run-1" }), /No checkpoint for run run-1/);
});

/** The turns whose snapshots the root's shadow repository still holds. */
function snapshotRuns(home: string, root: string): string[] {
  const refs = execFileSync("git", [`--git-dir=${join(home, pathKey(root), "git")}`, "for-each-ref", "--format=%(refname)", "refs/mitt/turns/"], { encoding: "utf8" });
  return [...new Set(refs.split("\n").filter(Boolean).map((ref) => ref.split("/")[3]!))].sort();
}

async function changingTurn(h: Harness, root: string, runId: string): Promise<void> {
  await h.start(turn(root, runId));
  await writeFile(join(root, `${runId}.txt`), `${runId}\n`);
  await h.end(turn(root, runId));
}

test("a root keeps only its newest turns; older ones and their snapshots are forgotten", async () => {
  const root = await project();
  const h = await harness({ turns: 2 });
  for (const runId of ["run-1", "run-2", "run-3"]) await changingTurn(h, root, runId);

  assert.deepEqual((await h.list(root)).map((record) => record.runId), ["run-3", "run-2"]);
  assert.deepEqual(snapshotRuns(h.home, root), ["run-2", "run-3"]);
  await assert.rejects(h.call("diff", { root, runId: "run-1" }), /No checkpoint for run run-1/);
});

test("turns past the age limit are forgotten, and so is the snapshot of a turn a stopped daemon never ended", async () => {
  const root = await project();
  // Long enough for one turn on a busy machine, short enough to age the others out.
  const ageMs = 2_000;
  const h = await harness({ days: ageMs / 86_400_000 });
  await changingTurn(h, root, "old");
  await h.start(turn(root, "never-ended"));
  await new Promise((resolve) => setTimeout(resolve, ageMs + 200));
  await changingTurn(h, root, "new");

  assert.deepEqual((await h.list(root)).map((record) => record.runId), ["new"]);
  assert.deepEqual(snapshotRuns(h.home, root), ["new"]);
});

test("a turn still running keeps its snapshot while older turns are forgotten", async () => {
  const root = await project();
  const h = await harness({ turns: 1 });
  await h.start(turn(root, "running"));
  await changingTurn(h, root, "first");
  await changingTurn(h, root, "second");
  assert.deepEqual(snapshotRuns(h.home, root), ["running", "second"]);
});

test("retention must keep something", () => {
  assert.throws(() => checkpointsPlugin({ retention: { turns: 0 } }), /at least one turn/);
  assert.throws(() => checkpointsPlugin({ retention: { days: 0 } }), /more than zero days/);
});

test("a thread that is gone takes its turns and their snapshots out of a folder it shared", async () => {
  const { home, start, end, list, plugin } = await harness();
  const root = await project();
  const [gone, stays] = [turn(root, "run_1", "conversation_1"), turn(root, "run_2", "conversation_2")];
  await start(gone);
  await writeFile(join(root, "a.txt"), "only in the first turn\n");
  await end(gone);
  await start(stays);
  await writeFile(join(root, "a.txt"), "after the second\n");
  await end(stays);
  const git = join(home, pathKey(root), "git");
  const refs = () => execFileSync("git", ["--git-dir", git, "for-each-ref", "--format=%(refname)"], { encoding: "utf8" });
  assert.match(refs(), /run_1/);
  assert.deepEqual(await plugin.keeps!(gone.workspace), [], "it has nothing there of its own");

  await plugin.release!(gone.workspace);

  assert.deepEqual((await list(root)).map(({ runId }) => runId), ["run_2"]);
  assert.doesNotMatch(refs(), /run_1/);
  assert.match(refs(), /run_2/);
  assert.equal(await readFile(join(root, "a.txt"), "utf8"), "after the second\n");
});

test("a root of its own is known with all that is kept of it, and can be begun again", async () => {
  const { home, start, end, list, plugin } = await harness();
  const root = await project();
  const { workspace, ...rest } = turn(root, "run_1");
  const own = { ...rest, workspace: { ...workspace, projectRoot: "/elsewhere" } };
  await start(own);
  await writeFile(join(root, "a.txt"), "changed\n");
  await end(own);
  const store = join(home, pathKey(root));
  assert.deepEqual(await plugin.keeps!(own.workspace), [{ path: store }]);
  await plugin.release!(own.workspace);
  await rm(store, { recursive: true });
  assert.deepEqual(await list(root), []);
  await start({ ...own, runId: "run_2" });
  await writeFile(join(root, "a.txt"), "changed again\n");
  await end({ ...own, runId: "run_2" });
  assert.deepEqual((await list(root)).map(({ runId }) => runId), ["run_2"]);
});
