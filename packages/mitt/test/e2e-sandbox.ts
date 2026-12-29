/**
 * Sessions with a sandbox of their own, end to end and offline. The daemon,
 * the runs and the tools are real, and the models scripted. Folders of this
 * computer stand in for containers: as with those, only hands reach them.
 * Run with `pnpm test`.
 */
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { CommandInfo } from "mitt-daemon/plugins/commands";
import type { MachineInfo, ThreadProgress } from "mitt-daemon/plugins/machines";
import { FolderMachines } from "../../mitt-daemon/test/fixtures/folder-machines.js";
import { stage } from "./fixtures/stage.js";

const on = await stage("sandbox");
const { scratch, project, git, cli, check } = on;

const { DaemonClient } = await import("mitt-daemon/client");
const { runDaemon } = await import("../src/daemon/launch.js");
const { Project } = await import("../src/client/project.js");
const { runTurn } = await import("../src/client/turn.js");
const { updateUserConfig } = await import("../src/project/user-config.js");
const { driver } = await import("./fixtures/driver.js");
type Handlers = Parameters<typeof runTurn>[3];

await mkdir(join(scratch, "machines"));
const machines = new FolderMachines(join(scratch, "machines"), "docker");
let daemon = await runDaemon({ machines: [machines] });
let mitt = await Project.open(new DaemonClient(daemon.url, daemon.token), project);
type Session = Awaited<ReturnType<typeof mitt.newSession>>;

const branchOf = ({ workspace }: Session) => String(workspace.detail?.branch);
const states = async () => Object.fromEntries((await mitt.sandboxes()).map(({ threadId, state }) => [threadId, state]));

/** One turn, and what whoever follows it hears of the sandbox. Nothing there needs a permission. */
async function turn(session: Session, text: string, demo: string, { signal, ...handlers }: Partial<Handlers> & { signal?: AbortSignal } = {}) {
  const heard: string[] = [];
  let said = "";
  let progress: ThreadProgress | undefined;
  const result = await runTurn(mitt, session, text, {
    onApproval: async ({ tool }) => assert.fail(`${tool} asked`),
    onText: (part) => void (said += part),
    onSandbox: ({ state, step }: MachineInfo) => void heard.push(step ?? state),
    onProgress: (now) => void (progress = now),
    ...handlers,
  }, { mode: "build", signal, context: { demo } });
  return { ...result, said, heard, progress };
}

/** What `mitt run …` prints when its session runs a script. For the daemon as well, which is in this process and says whether there is a model. */
async function mittRun(demo: string, ...args: string[]): Promise<string> {
  process.env.MITT_DEMO_SCRIPT = demo;
  return cli(["run", ...args]).finally(() => delete process.env.MITT_DEMO_SCRIPT);
}

try {
  const session = await mitt.newSession({ title: "Fix sum", workspace: "sandbox" });
  const branch = branchOf(session);

  await check("a session with a sandbox works in it, asks for nothing, and what it commits comes to a branch of its own", async () => {
    assert.deepEqual([session.workspace.kind, machines.log], ["sandbox", []], "there is no machine before it is needed");
    const { status, error, said, heard, progress } = await turn(session, "The sum test fails. Fix it.", "commits");
    assert.equal(status, "completed", error);
    assert.match(said, /its test passes\.[^]*Committed\./);
    assert.deepEqual(heard, ["starting", "Building a folder", "Copying the code", "awake"]);
    assert.deepEqual(progress, { branch, revision: branch, commits: 1, files: 1, added: 1, removed: 1, uncommitted: false });
    assert.match(git("show", `${branch}:src/sum.js`), /return a \+ b;/);
    assert.equal(git("log", "-1", "--format=%an: %s", branch), "Mitt: Make sum add\n");
    assert.match(await readFile(join(project, "src", "sum.js"), "utf8"), /return a - b;/);
    assert.equal(git("status", "--porcelain"), "", "the project's own folder is as it was");
  });

  await check("what it changed can be looked at while its machine sleeps", async () => {
    await mitt.daemon.call("machines.sleep", { threadId: session.id });
    const before = [...machines.log];
    assert.match((await mitt.sandboxDiff(session)).diff, /-  return a - b;\n\+  return a \+ b;/);
    assert.deepEqual(await states(), { [session.id]: "asleep" });
    assert.match(await cli(["sessions"]), new RegExp(`sandbox +.*Fix sum|Fix sum.*sandbox`));
    assert.deepEqual(machines.log, before);
  });

  await check("the next turn goes on there: after a restart of the daemon, and when the machine is gone", async () => {
    await daemon.stop();
    daemon = await runDaemon({ machines: [machines] });
    mitt = await Project.open(new DaemonClient(daemon.url, daemon.token), project);
    assert.match((await turn(session, "touch build.log && git log --format=%s", "shell")).said, /Make sum add\\ninit[^]*That is on purpose\./);
    assert.equal(machines.log.at(-1), "wake m1");
    await mitt.daemon.call("machines.remove", { threadId: session.id });
    const { said, progress } = await turn(session, "git log --format=%s; git status --short; cat src/sum.js", "shell");
    assert.match(said, /Make sum add\\ninit\\n\?\? build\.log\\nexport function sum[^]*return a \+ b;/, "also what wasn't committed");
    assert.equal(progress?.uncommitted, true);
    assert.deepEqual(machines.log.slice(-2), ["remove m1", "make m2"]);
  });

  await check("a turn that is stopped stops what it runs there, and what it did so far still comes home", async () => {
    const stop = new AbortController();
    const started = Date.now();
    const { status } = await turn(session, "echo more > more.txt; sleep 60", "shell", { signal: stop.signal, onToolStart: () => void setTimeout(() => stop.abort(), 1_000) });
    assert.equal(status, "cancelled");
    // The daemon sees to the end of such a turn itself, which may take it a moment longer.
    while (!(await mitt.sandboxDiff(session)).diff.includes("+more")) {
      assert.ok(Date.now() - started < 30_000, "it never came home");
      await sleep(200);
    }
  });

  await check("a file it hands over is fetched out of it", async () => {
    const { status, error } = await turn(session, "Count the lines.", "deliver");
    assert.equal(status, "completed", error);
    const { outputs } = await mitt.daemon.call<{ outputs: ReadonlyArray<{ id: string; name: string }> }>("outputs.list", { threadId: session.id });
    const note = outputs.find(({ name }) => name === "lines.md")!;
    await mitt.daemon.call("machines.sleep", { threadId: session.id });
    const file = await mitt.daemon.file("outputs.file", { threadId: session.id, id: note.id });
    assert.match(await file.text(), /Most of it is in `src`/);
  });

  await check("what it leaves running there goes on after the turn, and keeps its machine awake until it is stopped", async () => {
    const { status, error } = await turn(session, "Make a gallery of tide pools.", "gallery");
    assert.equal(status, "completed", error);
    const { commands } = await mitt.daemon.call<{ commands: CommandInfo[] }>("commands.list", { threadId: session.id });
    const [server] = commands;
    assert.deepEqual([server!.description, server!.elsewhere, server!.ports, server!.ended], ["Serve the gallery", true, [], undefined]);
    const { output } = await mitt.daemon.call<{ output: string }>("commands.tail", { threadId: session.id, id: server!.id });
    const address = /http:\S+/.exec(output)![0];
    assert.equal(await (await fetch(address)).text(), "the gallery");
    await mitt.daemon.call("commands.stop", { threadId: session.id, id: server!.id });
    await assert.rejects(fetch(address));
  });

  await check("when as many are awake as may be, a session waits until one of them has nothing to do", async () => {
    await updateUserConfig({ sandboxes: { docker: { atOnce: 1 } } });
    const [busy, next] = await Promise.all(["Busy", "Next"].map((title) => mitt.newSession({ title, workspace: "sandbox" })));
    let second: ReturnType<typeof turn> | undefined;
    const first = await turn(busy!, "sleep 3; echo first", "shell", { onToolStart: () => void (second ??= turn(next!, "echo second", "shell")) });
    assert.match(first.said, /first/);
    const { said, heard } = await second!;
    assert.match(said, /second/);
    assert.deepEqual([heard[0], heard.at(-1)], ["waiting", "awake"]);
    assert.deepEqual(await states(), { [session.id]: "asleep", [busy!.id]: "asleep", [next!.id]: "awake" });
    await updateUserConfig({ sandboxes: { docker: { atOnce: null } } });
  });

  await check("mitt run -x: the terminal says what it waits for, and how to get what was made", async () => {
    const said = await mittRun("commits", "-x", "The sum test fails. Fix it.");
    assert.match(said, /\(sandbox: copying the code\)/);
    assert.match(said, /⎇ (mitt\/the-sum-test-fails-\S+) 1 commit, 1 file, \+1 -1\n {2}git merge \1 takes them into the branch you are on\n/);
    await assert.rejects(mittRun("reply", "-w", "-x", "Fix it."), /in a worktree or in a sandbox, not in both/);
  });

  await check("another agent can give work to one, and is told where the commits are", async () => {
    const agent = await driver({ demo: "commits", cwd: project });
    try {
      const id = await agent.start("The sum test fails. Fix it.", { workspace: "sandbox" });
      const told = await agent.use("mitt_wait", { session: id });
      assert.match(told, /, in a sandbox of ".*project": its turn is done\./);
      assert.match(told, /What it changed so far: 1 commit, 1 file, 1 line added and 1 removed\.\nIts commits are on the branch "mitt\/the-sum-test-fails-\S+" of the project\./);
    } finally {
      await agent.close();
    }
  });

  await check("where there is no Docker, asking for one says so and makes no session", async () => {
    machines.reason = "Docker isn't running.";
    const before = (await mitt.sessions()).length;
    await assert.rejects(mitt.newSession({ workspace: "sandbox" }), /Docker isn't running\./);
    await assert.rejects(mittRun("reply", "-x", "Fix it."), /Docker isn't running\./);
    assert.equal((await mitt.sessions()).length, before);
    machines.reason = undefined;
  });

  await check("a project that isn't in git can't have one, and says why", async () => {
    const plain = join(scratch, "plain");
    await mkdir(plain);
    await writeFile(join(plain, "notes.md"), "hello\n");
    const other = await Project.open(mitt.daemon, plain);
    await assert.rejects(other.newSession({ workspace: "sandbox" }), /git/);
  });
} finally {
  await daemon.stop();
  await on.clear();
}
console.log(`\n${on.passed} passed`);
