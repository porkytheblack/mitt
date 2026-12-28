import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { computerOf, type RemoteComputer } from "../src/computer/index.js";
import type { DaemonEvent, DaemonPlugin, ProvisionedWorkspace, Turn, Workspace } from "../src/plugin.js";
import { machinesPlugin, type MachineInfo, type MachineLimits, type MachineSource } from "../src/plugins/machines/index.js";
import { pluginContext } from "./fixtures/context.js";
import { FolderMachines } from "./fixtures/folder-machines.js";
import { commit, folder, repository, run } from "./fixtures/git.js";

const threadCalled = (letter: string) => `conversation_${letter.repeat(8)}-0000-4000-8000-000000000000`;
const A = threadCalled("a");
const B = threadCalled("b");
const C = threadCalled("c");

interface Started {
  readonly plugin: DaemonPlugin;
  readonly events: MachineInfo[];
  /** The turn each of those was a part of. */
  readonly runs: Array<string | undefined>;
  readonly logs: string[];
  provision(threadId: string, title?: string): Promise<ProvisionedWorkspace>;
  /** Works in a thread's machine, as a run does over its line. */
  work<T>(threadId: string, work: (computer: RemoteComputer, root: string) => Promise<T>): Promise<T>;
  /** A turn in which that is done. Gives what clients are told of it at its end. */
  turn(threadId: string, work: (computer: RemoteComputer, root: string) => Promise<unknown>): Promise<Readonly<Record<string, unknown>>>;
  call<T>(method: string, params?: unknown): Promise<T>;
  state(threadId: string): Promise<MachineInfo["state"]>;
}

/** A project, and the daemon's plugin with machines that are folders. `start` starts it again on what is remembered. */
async function setUp(t: TestContext, limits: Partial<MachineLimits> = {}, projectRoot?: string) {
  const project = projectRoot ?? (await repository(t));
  const home = await folder(t, "home");
  const provider = new FolderMachines(join(await folder(t, "machines"), "work"));
  await mkdir(provider.folder);
  const start = async (more: Partial<MachineLimits> = {}): Promise<Started> => {
    const plugin = machinesPlugin({ providers: [provider], limits: async () => ({ atOnce: 2, idleMs: 60_000, keepMs: 60_000, ...limits, ...more }) });
    const events: MachineInfo[] = [];
    const runs: Array<string | undefined> = [];
    const logs: string[] = [];
    const emit = (event: DaemonEvent) => {
      events.push(event.data as MachineInfo);
      runs.push(event.runId);
    };
    await plugin.start!(pluginContext(home, { log: (message) => logs.push(message), emit }));
    t.after(() => plugin.stop!());
    const mine: Workspace = { instanceId: "instance_1", projectRoot: project, root: project };
    const roots = new Map<string, string>();
    const call = <T>(method: string, params: unknown = {}) => plugin.methods![method]!(params, { signal: new AbortController().signal }) as Promise<T>;
    const rootOf = async (threadId: string) => roots.get(threadId) ?? (await call<MachineInfo>("state", { threadId })).root;
    const work: Started["work"] = async (threadId, does) => {
      const root = await rootOf(threadId);
      const hands = (await plugin.hands!(root, { signal: new AbortController().signal }))!;
      const computer = await computerOf(hands);
      try {
        return await does(computer, root);
      } finally {
        computer.close();
        await hands.exited;
      }
    };
    return {
      plugin,
      events,
      runs,
      logs,
      call,
      work,
      state: async (threadId) => (await call<MachineInfo>("state", { threadId })).state,
      async provision(threadId, title) {
        const workspace = (await plugin.provision!({ project: mine, threadId, kind: "sandbox", title }))!;
        roots.set(threadId, workspace.root);
        return workspace;
      },
      async turn(threadId, does) {
        const turn: Turn = { runId: "run_1", threadId, workspace: { ...mine, root: await rootOf(threadId), threadId } };
        await plugin.onTurnStart!(turn);
        let told: Readonly<Record<string, unknown>> | void;
        await work(threadId, does).finally(async () => (told = await plugin.onTurnEnd!({ ...turn, status: "completed" })));
        return told!;
      },
    };
  };
  return { project, home, provider, start };
}

/** Waits until something is so. */
async function until(what: () => boolean | Promise<boolean>): Promise<void> {
  const end = Date.now() + 10_000;
  while (!(await what())) {
    if (Date.now() > end) throw new Error(`it never came to that: ${what}`);
    await sleep(10);
  }
}

test("a thread has its place at once, and its machine when it first works in it", async (t) => {
  const { project, provider, start } = await setUp(t);
  const { provision, turn, events, runs, state, call } = await start();
  const { root, detail } = await provision(A, "Fix the login");
  assert.equal(root, join(provider.folder, `${basename(project).toLowerCase()}-aaaa`));
  assert.deepEqual(detail, {
    branch: "mitt/fix-the-login-aaaa",
    base: run(project, "rev-parse", "HEAD"),
    where: "Folders",
    note: "Starts from the last commit: uncommitted changes in the project aren't in it.",
  });
  assert.deepEqual([provider.log, await state(A)], [[], "none"]);
  assert.deepEqual(await provision(A, "Something else"), { root, detail }, "the same thread has the same place");

  const told = await turn(A, async ({ files }) => {
    assert.equal(await files.readFile(join(root, "README.md"), "utf8"), "hello\n");
    assert.equal(run(root, "branch", "--show-current"), "mitt/fix-the-login-aaaa");
    await files.writeFile(join(root, "login.ts"), "fixed\n");
    commit(root, "Fix it");
  });
  assert.deepEqual(events.map(({ state, step }) => [state, step]), [
    ["starting", undefined],
    ["starting", "Building a folder"],
    ["starting", "Copying the code"],
    ["awake", undefined],
  ]);
  assert.deepEqual(told, { branch: "mitt/fix-the-login-aaaa", revision: "mitt/fix-the-login-aaaa", commits: 1, files: 1, added: 1, removed: 0, uncommitted: false });
  assert.equal(run(project, "show", "mitt/fix-the-login-aaaa:login.ts"), "fixed");
  assert.deepEqual(runs, ["run_1", "run_1", "run_1", "run_1"], "whoever follows the turn hears of it");
  await call("sleep", { threadId: A });
  assert.deepEqual([events.at(-1)!.state, runs.at(-1)], ["asleep", undefined], "it goes to sleep in no turn");
});

test("what a thread changed in all can be looked at, committed or not, while its machine sleeps", async (t) => {
  const { provider, start } = await setUp(t);
  const { provision, turn, call } = await start();
  await provision(A);
  assert.deepEqual(await call("changes", { threadId: A }), []);
  await turn(A, async ({ files }, root) => {
    await files.writeFile(join(root, "README.md"), "hello\nthere\n");
    commit(root, "Say more");
    await files.writeFile(join(root, "a file.ts"), "one\ntwo\n");
    await files.writeFile(join(root, "*.ts"), "a name like a pattern\n");
  });
  await call("sleep", { threadId: A });
  const before = [...provider.log];

  assert.deepEqual(await call("changes", { threadId: A }), [
    { path: "*.ts", change: "added", added: 1, removed: 0 },
    { path: "README.md", change: "modified", added: 1, removed: 0 },
    { path: "a file.ts", change: "added", added: 2, removed: 0 },
  ]);
  const all = await call<{ diff: string; truncated: boolean }>("diff", { threadId: A });
  assert.match(all.diff, /\+there\n[^]*\+one\n\+two\n/);
  assert.equal(all.truncated, false);
  const one = await call<{ diff: string }>("diff", { threadId: A, path: "*.ts" });
  assert.match(one.diff, /\+a name like a pattern/);
  assert.doesNotMatch(one.diff, /one/);
  for (const path of ["/etc/passwd", "../other", "a/../../b", "", 7]) await assert.rejects(call("diff", { threadId: A, path }), /must be a file in the repository/);
  await assert.rejects(call("changes", { threadId: B }), /doesn't work in a sandbox/);
  assert.deepEqual(provider.log, before, "none of it woke the machine");
});

test("a thread's commits can be asked for while its machine sleeps, as they last came home", async (t) => {
  const { project, provider, start } = await setUp(t);
  const { plugin, provision, turn, work, call } = await start();
  const { root } = await provision(A, "Fix it");
  const branchOf = (at: string) => plugin.branchOf!({ instanceId: "instance_1", projectRoot: project, root: at, elsewhere: true, threadId: A });
  const base = run(project, "rev-parse", "HEAD");
  const known = { branch: "mitt/fix-it-aaaa", base, baseBranch: "refs/heads/main" };
  assert.deepEqual(await branchOf(root), { ...known, commit: base, uncommitted: false });
  const add = async (name: string) => {
    await writeFile(join(root, name), "new\n");
    commit(root, name);
  };
  await turn(A, () => add("one.ts"));
  const one = run(root, "rev-parse", "HEAD");
  await work(A, () => add("two.ts"));
  assert.deepEqual(await branchOf(root), { ...known, commit: one, uncommitted: false });
  await work(A, () => writeFile(join(root, "three.ts"), "new\n"));
  await call("sleep", { threadId: A });
  const before = [...provider.log];
  const { commit: last, uncommitted } = (await branchOf(root))!;
  assert.equal(uncommitted, true);
  assert.equal(run(project, "show", `${last}:two.ts`), "new", "the project has all of them");
  assert.equal(await branchOf(project), undefined, "the project's own folder is no thread's");
  assert.deepEqual(provider.log, before);
});

test("only a project with commits can go into a machine, and only when there are any", async (t) => {
  const empty = await folder(t, "empty");
  const { provider, start } = await setUp(t, {}, empty);
  const { provision, plugin, call } = await start();
  await assert.rejects(provision(A), /isn't a git repository/);
  run(empty, "init", "--quiet", "--initial-branch=main");
  await assert.rejects(provision(A), /has no commits yet/);
  await writeFile(join(empty, "a"), "a\n");
  commit(empty, "start");
  provider.reason = "The folders are closed.";
  await assert.rejects(provision(A), { message: "The folders are closed." });
  assert.deepEqual(await call<MachineSource[]>("sources"), [{ name: "folders", title: "Folders", whyNot: "The folders are closed.", awake: 0, atOnce: 2 }]);
  assert.equal(await plugin.provision!({ project: { instanceId: "i", projectRoot: empty, root: empty }, threadId: A, kind: "worktree" }), undefined, "other kinds are others' to make");
  assert.equal(await plugin.hands!("/somewhere/else", { signal: new AbortController().signal }), undefined);
});

test("a project inside a larger repository is worked on in its own folder", async (t) => {
  const larger = await repository(t);
  const project = join(larger, "packages", "app");
  await mkdir(project, { recursive: true });
  const { provider, start } = await setUp(t, {}, project);
  const { provision, turn } = await start();
  const { root } = await provision(A);
  assert.equal(root, join(provider.folder, "app-aaaa", "packages", "app"));
  await turn(A, async ({ files }) => {
    await files.writeFile(join(root, "main.ts"), "app\n");
    commit(root, "The app");
  });
  assert.equal(run(larger, "show", "mitt/thread-aaaa:packages/app/main.ts"), "app");
});

test("a machine that nobody uses goes to sleep, and wakes with all that was in it", async (t) => {
  const { provider, start } = await setUp(t, { idleMs: 50 });
  const { provision, turn, work, state } = await start();
  const { root } = await provision(A);
  await turn(A, async ({ files }) => {
    await files.writeFile(join(root, ".git", "info", "exclude"), "node_modules\n");
    await files.mkdir(join(root, "node_modules"), { recursive: true });
    await files.writeFile(join(root, "node_modules", "installed"), "yes");
  });
  await until(async () => (await state(A)) === "asleep");
  await work(A, async ({ files }) => assert.equal(await files.readFile(join(root, "node_modules", "installed"), "utf8"), "yes"));
  assert.deepEqual(provider.log.slice(0, 3), ["make m1", "sleep m1", "wake m1"]);
});

test("a machine that is gone is made again, with what was committed and what wasn't", async (t) => {
  const { provider, start } = await setUp(t);
  const { provision, turn, work } = await start();
  const { root } = await provision(A);
  await turn(A, async ({ files }) => {
    await files.writeFile(join(root, "done.ts"), "done\n");
    commit(root, "Done");
    await files.writeFile(join(root, "begun.ts"), "begun\n");
  });
  await provider.lose("m1");
  await work(A, async ({ files }) => {
    assert.equal(await files.readFile(join(root, "begun.ts"), "utf8"), "begun\n");
    assert.equal(run(root, "log", "-1", "--format=%s"), "Done");
    assert.equal(run(root, "status", "--porcelain"), "?? begun.ts");
  });
  assert.deepEqual(provider.log, ["make m1", "make m2"]);
});

test("no more are awake than may be: the idlest makes room, and else one waits", async (t) => {
  const { provider, start } = await setUp(t);
  const { provision, turn, work, state, events } = await start();
  for (const threadId of [A, B, C]) await provision(threadId);
  await turn(A, async ({ files }, root) => files.writeFile(join(root, "a"), "a\n"));
  await turn(B, async () => undefined);
  await turn(C, async () => undefined);
  assert.deepEqual([await state(A), await state(B), await state(C)], ["asleep", "awake", "awake"]);
  assert.deepEqual(provider.log, ["make m1", "make m2", "sleep m1", "make m3"]);

  let finish = (): void => undefined;
  const finished = new Promise<void>((resolve) => (finish = resolve));
  const busy = [B, C].map((threadId) => work(threadId, () => finished));
  await sleep(100);
  events.length = 0;
  const waiting = work(A, async ({ files }, root) => files.readFile(join(root, "a"), "utf8"));
  await until(async () => (await state(A)) === "waiting");
  finish();
  assert.equal(await waiting, "a\n");
  await Promise.all(busy);
  assert.deepEqual(events.filter(({ threadId }) => threadId === A).map((event) => event.state), ["waiting", "starting", "awake"]);
});

test("the next daemon finds what the last one left, and removes what nobody knows", async (t) => {
  const { provider, home, start } = await setUp(t);
  const first = await start();
  await first.provision(A);
  await first.provision(B);
  await first.turn(A, async () => undefined);
  await first.turn(B, async () => undefined);
  await first.plugin.stop!();
  assert.deepEqual(provider.log.slice(2).sort(), ["sleep m1", "sleep m2"], "none runs on after the daemon");

  // The next one didn't get to stop, and someone removed one of its machines.
  await provider.wake("m1");
  await provider.lose("m2");
  const stray = await provider.make("stray", { signal: new AbortController().signal, step: () => undefined });
  provider.log.length = 0;
  const second = await start();
  await until(() => !provider.machines.has(stray));
  assert.deepEqual([await second.state(A), await second.state(B)], ["awake", "none"]);
  assert.equal(await second.work(B, async ({ files }, root) => files.readFile(join(root, "README.md"), "utf8")), "hello\n");
  await second.plugin.stop!();

  // One whose thread can't be told may hold work.
  await writeFile(join(home, "threads", `${B}.json`), "{");
  const third = await start();
  assert.equal(await third.work(A, async ({ files }, root) => files.readFile(join(root, "README.md"), "utf8")), "hello\n");
  assert.ok(provider.machines.size === 2, "it is left alone");
  assert.match(third.logs.join("\n"), /can't be read/);
});

test("a machine that has slept for long is removed, unless not all of it came home", async (t) => {
  const { provider, home, start } = await setUp(t);
  const first = await start();
  for (const threadId of [A, B]) {
    await first.provision(threadId);
    await first.turn(threadId, async ({ files }, root) => files.writeFile(join(root, "new.ts"), "new\n"));
  }
  await rm(join((await first.call<MachineInfo>("state", { threadId: B })).root, ".git", "HEAD"));
  await first.plugin.stop!();
  assert.match((await first.call<MachineInfo>("state", { threadId: B })).unsaved!, /can't be read/);

  const file = join(home, "threads", `${A}.json`);
  assert.equal(JSON.parse(await readFile(file, "utf8")).unsaved, undefined);
  const second = await start({ keepMs: -1 });
  await until(async () => (await second.state(A)) === "none");
  assert.deepEqual([...provider.machines.keys()], ["m2"]);
  await second.work(A, async ({ files }, root) => assert.equal(await files.readFile(join(root, "new.ts"), "utf8"), "new\n"));
});

test("one that stopped before its work came home is asked for it before it is removed", async (t) => {
  const { provider, start } = await setUp(t);
  const first = await start();
  for (const threadId of [A, B]) {
    await first.provision(threadId);
    await first.work(threadId, async ({ files }, root) => files.writeFile(join(root, "new.ts"), "new\n"));
  }
  // The computer goes off, daemon and all, and someone clears one of them away.
  await provider.fail("m1");
  await provider.lose("m2");
  provider.log.length = 0;
  const second = await start({ keepMs: -1 });
  await until(() => provider.machines.size === 0);
  assert.deepEqual(provider.log, ["wake m1", "sleep m1", "remove m1"]);
  await second.work(A, async ({ files }, root) => assert.equal(await files.readFile(join(root, "new.ts"), "utf8"), "new\n"));
});

test("a person can put a machine to sleep and remove it, but not while its thread works", async (t) => {
  const { provider, start } = await setUp(t);
  const { provision, turn, call, plugin, work } = await start();
  const { root } = await provision(A);
  await turn(A, async () => {
    await assert.rejects(call("sleep", { threadId: A }), /at work in it/);
    await assert.rejects(call("remove", { threadId: A }), /at work in it/);
  });
  // A line that is kept in case it is needed again is no reason not to.
  const kept = (await plugin.hands!(root, { signal: new AbortController().signal }))!;
  kept.stdout.resume();
  kept.stderr.resume();
  assert.equal((await call<MachineInfo>("sleep", { threadId: A })).state, "asleep");
  await kept.exited;

  // What is done outside of turns comes home as well.
  await work(A, async ({ files }) => files.writeFile(join(root, "undone.ts"), "undone\n"));
  assert.equal((await call<MachineInfo>("remove", { threadId: A })).state, "none");
  assert.equal(provider.machines.size, 0);
  await work(A, async ({ files }) => assert.equal(await files.readFile(join(root, "undone.ts"), "utf8"), "undone\n"));

  await rm(join(root, ".git", "HEAD"));
  await assert.rejects(call("remove", { threadId: A }), /would be lost: .*can't be read/);
  assert.equal(provider.machines.size, 1);
  assert.equal((await call<MachineInfo>("remove", { threadId: A, force: true })).state, "none");
  await assert.rejects(call("remove", { threadId: B }), /doesn't work in a sandbox/);
});

test("a thread that is gone takes its machine along, and leaves its branch when that holds work", async (t) => {
  const { project, provider, home, start } = await setUp(t);
  const { provision, turn, plugin, call, logs } = await start();
  const { root } = await provision(A, "Mine");
  await provision(B, "Nothing");
  await turn(A, async ({ files }) => {
    await files.writeFile(join(root, "a"), "a\n");
    commit(root, "Work");
  });
  for (const { threadId, root } of await call<MachineInfo[]>("list", { projectRoot: project })) {
    await plugin.release!({ instanceId: "instance_1", projectRoot: project, root, threadId });
  }
  assert.equal(provider.machines.size, 0);
  assert.deepEqual(await call("list"), []);
  assert.equal(run(project, "for-each-ref", "--format=%(refname:short)"), "main\nmitt/mine-aaaa");
  assert.match(logs.join("\n"), /Kept branch mitt\/mine-aaaa: it has commits that aren't in main/);
  assert.ok(!existsSync(join(home, "threads", `${A}.json`)));
  assert.equal(await plugin.hands!(root, { signal: new AbortController().signal }), undefined);
});

test("a provider that has nothing to give says why, and a machine nobody waits for isn't made", async (t) => {
  const { provider, start } = await setUp(t);
  const { provision, work, state, plugin } = await start();
  const { root } = await provision(A);
  provider.reason = "The folders are closed.";
  await assert.rejects(work(A, async () => undefined), { message: "The folders are closed." });
  assert.equal(await state(A), "none");
  provider.reason = undefined;

  const gone = new AbortController();
  provider.beforeMade = async (signal) => {
    gone.abort(new Error("never mind"));
    assert.ok(signal.aborted);
  };
  await assert.rejects(plugin.hands!(root, { signal: gone.signal })!, /never mind/);
  assert.deepEqual([provider.machines.size, await state(A)], [0, "none"]);
  provider.beforeMade = async () => undefined;
  assert.equal(await work(A, async ({ files }) => files.readFile(join(root, "README.md"), "utf8")), "hello\n");
});

test("whoever drives a thread hears of its machine", async (t) => {
  const { start } = await setUp(t);
  const { provision, turn, plugin } = await start();
  await provision(A);
  await turn(A, async ({ files }, root) => files.writeFile(join(root, "a"), "a\n"));
  const { machine } = (await plugin.threadState!(A)) as { machine: Record<string, unknown> };
  assert.deepEqual([machine.state, machine.where, machine.uncommitted], ["awake", "Folders", true]);
  assert.deepEqual(await plugin.threadState!(B), {});
});
