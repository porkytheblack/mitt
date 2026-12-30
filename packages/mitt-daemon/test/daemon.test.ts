import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, test } from "node:test";
import { DaemonRunningError, NewerDataError, daemonPaths, instanceIdFor, ledgerFile, settingsOf, startDaemon, type Daemon, type DaemonApp, type DaemonPlugin } from "../src/index.js";
import { DaemonClient, DaemonError, TURN_ENDED, hostingDaemon } from "../src/client/index.js";

const fixture = fileURLToPath(new URL("./fixtures/app/", import.meta.url));

let base: string;
let home: string;
let project: string;
let daemon: Daemon;
let client: DaemonClient;
const seen: string[] = [];
/** Something the app's summaries show that isn't any project's own. */
let shown: string | undefined;
/** A run that finished, to look for again once the daemon has restarted. */
let finished: { readonly thread: string; readonly run: string; readonly message: string } | undefined;

/** What the plugin below takes its time for as a turn ends. */
let slowly: Promise<void> | undefined;

/** A plugin that records what the daemon tells it and answers in kind. */
const recorder: DaemonPlugin = {
  name: "recorder",
  migrations: [{
    id: "seed",
    note: "a file of the plugin's own",
    run: async (context) => {
      seen.push(`migrate plugin in ${context.dir}`);
      await context.write(join(context.dir, "seeded.json"), "{}");
    },
  }],
  trustItems: async (workspace) => [{ key: "tool:1", kind: "tool", title: "A tool", detail: `runs in ${workspace.root}`, source: "recorder" }],
  beforeThread: async ({ project, kind, title }) => {
    seen.push(`before a thread in ${project.root}: ${kind}`);
    return title?.startsWith("Fresh") ? "from what is new" : undefined;
  },
  provision: async (request) => {
    if (request.kind !== "scratch") return undefined;
    seen.push(`provision ${request.threadId}`);
    const root = join(base, "scratch", request.threadId);
    await mkdir(root, { recursive: true });
    return { root, detail: { note: "a scratch folder" } };
  },
  release: async (workspace) => {
    seen.push(`release ${workspace.root}`);
  },
  onTurnStart: async (turn) => {
    seen.push(`start ${turn.runId} ${turn.workspace.root}`);
  },
  onFilesChanged: async (change) => [`${change.files.length} file(s) look fine`],
  onTurnEnd: async (turn) => {
    await slowly;
    seen.push(`end ${turn.runId} ${turn.status}`);
    return { ended: turn.status };
  },
  methods: {
    echo: async (params) => ({ echoed: params }),
  },
};

const app: DaemonApp = {
  name: "Fixture",
  foundry: { rootDir: fixture },
  route: "waiter",
  createInstance: async (root) => ({ name: "fixture project", context: { flavour: root.length } }),
  /** Follows from the project's settings and what it trusts, as Mitt's does. */
  describe: async (instance) => {
    const rules = settingsOf(instance.agent.context).rules;
    if (rules === "broken") throw new Error("can't describe this");
    return { root: instance.root, ...(rules === undefined ? {} : { rules }), ...(shown ? { shown } : {}) };
  },
  trustItems: async () => [{ key: "app:1", kind: "settings", title: "Wider permissions", detail: "allow: everything", source: "app.json" }],
  migrations: [
    { id: "data-files", note: "before Foundry opens its data", run: async (context) => void seen.push(`migrate app files in ${context.dir}`) },
    {
      id: "data-records",
      note: "through the runtime, before it starts",
      stage: "records",
      run: async (context) => void seen.push(`migrate app records: ${(await context.runtime!.listAgentInstances()).length} instance(s)`),
    },
  ],
  methods: {
    "settings.echo": async (params) => ({ echoed: params }),
    /** What a method reads of a thread: its settings, as the daemon keeps them. */
    "thread.settings": async (params, call) => {
      const { projectId, threadId } = params as { projectId: string; threadId: string };
      return (await call.thread(projectId, threadId)).settings;
    },
    /** Where a thread is, known by nothing but its id, and what else is there. */
    "thread.whereabouts": async (params, call) => {
      const { instance, thread } = await call.find((params as { threadId: string }).threadId);
      const [projects, threads] = await Promise.all([call.instances(), call.threads(instance.id)]);
      return { root: instance.root, id: thread.id, projects: projects.map(({ id }) => id), threads: threads.map(({ id }) => id) };
    },
    "settings.refuse": async () => {
      throw new Error("refused for the test");
    },
    /** Adds to a list in the project's settings, slowly enough for two at once to overlap. */
    "notes.add": async (params, call) => {
      const { projectId, note } = params as { projectId: string; note: string };
      return (await call.configure(projectId, (current) => ({ notes: [...((current.notes as string[] | undefined) ?? []), note] }))).agent.context.settings;
    },
    "summary.refresh": async (params, call) => call.refreshSummary((params as { projectId?: string }).projectId),
    /** One of the app's methods can use the plugins, as a client can. */
    "plugin.call": async (params, call) => call.plugin((params as { method: string }).method, params),
  },
};

before(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "mitt-daemon-")));
  home = join(base, "home");
  project = join(base, "project");
  await mkdir(project, { recursive: true });
  process.env.DAEMON_TEST_DATA = daemonPaths(home).data;
  daemon = await startDaemon({ home, app, plugins: [recorder], log: () => undefined });
  client = new DaemonClient(daemon.url, daemon.token);
});

after(async () => {
  await daemon?.stop();
  await rm(base, { recursive: true, force: true });
});

const release = async (name: string) => {
  const file = join(base, name);
  await writeFile(file, "");
  return file;
};

describe("the daemon's home", () => {
  test("writes where it listens and a token only its owner can read", async () => {
    const info = JSON.parse(await readFile(daemonPaths(home).info, "utf8"));
    assert.equal(info.url, daemon.url);
    assert.equal(info.pid, process.pid);
    assert.equal((await stat(daemonPaths(home).token)).mode & 0o777, 0o600);
  });

  test("a second daemon for the home is refused", async () => {
    await assert.rejects(startDaemon({ home, app, log: () => undefined }), DaemonRunningError);
  });

  test("clients find it from the home", async () => {
    const found = await DaemonClient.connect(home);
    assert.equal(found?.url, daemon.url);
  });

  test("migrations ran as it started: files first, then records through the runtime, then each plugin's in its folder", async () => {
    const paths = daemonPaths(home);
    const migrated = seen.filter((line) => line.startsWith("migrate"));
    assert.deepEqual(migrated, [`migrate app files in ${paths.data}`, `migrate plugin in ${join(paths.plugins, "recorder")}`, "migrate app records: 0 instance(s)"]);
    await stat(join(paths.plugins, "recorder", "seeded.json"));
    const ledger = JSON.parse(await readFile(ledgerFile(home), "utf8"));
    assert.deepEqual(Object.keys(ledger.owners).sort(), ["app", "plugin:recorder"]);
    assert.deepEqual(ledger.owners.app.applied.map((item: { id: string }) => item.id), ["data-files", "data-records"]);
  });

  test("a home a newer version migrated isn't started on", async () => {
    const newer = join(base, "newer");
    await mkdir(newer, { recursive: true });
    await writeFile(ledgerFile(newer), JSON.stringify({ version: 1, owners: { app: { applied: [{ id: "from-the-future", at: "2027-01-01T00:00:00.000Z" }] } } }));
    await assert.rejects(startDaemon({ home: newer, app, log: () => undefined }), (error: unknown) => error instanceof NewerDataError && error.migrations.includes("app/from-the-future"));
    assert.equal(await stat(daemonPaths(newer).lock).then(() => true, () => false), false, "and the lock is let go");
  });

  test("it listens beyond loopback only with a token someone chose", async () => {
    await assert.rejects(startDaemon({ home: join(base, "other"), app, host: "0.0.0.0" }), /only with a token you chose/);
  });
});

describe("requests", () => {
  test("health answers anyone; everything else needs the token", async () => {
    assert.equal((await fetch(new URL("/health", daemon.url))).status, 200);
    assert.equal((await fetch(new URL("/daemon/info", daemon.url))).status, 401);
    assert.equal((await fetch(new URL("/api/agents", daemon.url))).status, 401, "Foundry's own API is behind it too");
    assert.equal((await fetch(new URL("/daemon/info", daemon.url), { headers: { authorization: "Bearer wrong" } })).status, 401);
    assert.deepEqual((await client.info()).plugins, ["recorder"]);
  });

  test("the app's own method by name; an unknown one is a 404", async () => {
    assert.deepEqual(await client.callApp("settings.echo", { a: 1 }), { echoed: { a: 1 } });
    await assert.rejects(client.callApp("settings.missing"), (error: unknown) => error instanceof DaemonError && error.status === 404);
    await assert.rejects(client.callApp("hasOwnProperty"), (error: unknown) => error instanceof DaemonError && error.status === 404, "nothing off the object's prototype");
    await assert.rejects(client.callApp("settings.refuse"), (error: unknown) => error instanceof DaemonError && error.status >= 400);
  });

  test("a plugin's method by name; an unknown one is a 404", async () => {
    assert.deepEqual(await client.call("recorder.echo", { a: 1 }), { echoed: { a: 1 } });
    await assert.rejects(client.call("recorder.missing"), (error: unknown) => error instanceof DaemonError && error.status === 404);
    await assert.rejects(client.call("recorder.toString"), (error: unknown) => error instanceof DaemonError && error.status === 404);
  });
});

describe("projects", () => {
  test("opening a folder makes its instance once, with what the app adds and its summary", async () => {
    const opened = await client.open(join(project, "."));
    assert.equal(opened.id, instanceIdFor(project));
    assert.equal(opened.root, project);
    assert.equal(opened.agent.context.flavour, project.length);
    assert.deepEqual(opened.agent.context.summary, { root: project });
    assert.equal((await client.open(project)).id, opened.id);
    assert.equal((await client.instances()).length, 1);
  });

  test("what waits for the person comes from the app and the plugins, and only offered keys can be allowed", async () => {
    const id = instanceIdFor(project);
    const state = await client.trust(id);
    assert.deepEqual(state.map((item) => [item.key, item.allowed]), [["app:1", false], ["tool:1", false]]);
    // A key the project doesn't offer is refused, and nothing is allowed.
    await assert.rejects(client.allow(id, ["tool:1", "made-up"]), (error: unknown) => error instanceof DaemonError && error.status === 400);
    assert.equal((await client.trust(id)).some((item) => item.allowed), false);
    const allowed = await client.allow(id, ["tool:1"]);
    assert.deepEqual(allowed.map((item) => [item.key, item.allowed]), [["app:1", false], ["tool:1", true]]);
    assert.deepEqual((await client.instance(id)).agent.context.trusted, ["tool:1"]);
  });

  test("work that is given no folder gets one, called after what it is about", async () => {
    const first = await client.openNew("Build a lamp shop!");
    const second = await client.openNew("build a lamp shop");
    const unnamed = await client.openNew("\u{1F4A1}");
    const folders = await realpath(join(home, "folders"));
    assert.deepEqual([first, second, unnamed].map(({ root }) => root), ["build-a-lamp-shop", "build-a-lamp-shop-2", "work"].map((name) => join(folders, name)));
    assert.ok((await stat(first.root)).isDirectory());
    assert.equal(first.made, true);
    assert.equal((await client.open(first.root)).made, true, "it stays marked when it is opened again");
    assert.equal((await client.open(project)).made, undefined);

    const thread = await client.createThread(first.id);
    assert.equal(thread.workspace.root, first.root);
    const listed = (await client.recentThreads()).find(({ id }) => id === thread.id);
    assert.deepEqual(listed?.instance, { id: first.id, name: first.name, root: first.root, made: true });
    await assert.rejects(client.openNew(""), (error: DaemonError) => error.status === 400);
  });

  test("a relative or missing folder is refused", async () => {
    await assert.rejects(client.open("relative/path"), (error: unknown) => error instanceof DaemonError && error.status === 400);
    await assert.rejects(client.open(join(base, "missing")), (error: unknown) => error instanceof DaemonError && error.status === 400);
  });
});

describe("what an app's method can do", () => {
  const summaryOf = async (id: string) => (await client.instance(id)).agent.context.summary;

  test("change a project's settings from what they are, one change after another", async () => {
    const id = instanceIdFor(project);
    await Promise.all(["a", "b", "c", "d"].map((note) => client.callApp("notes.add", { projectId: id, note })));
    assert.deepEqual([...(settingsOf((await client.instance(id)).agent.context).notes as string[])].sort(), ["a", "b", "c", "d"]);
    // A client's own change at the same time is kept too.
    await Promise.all([client.callApp("notes.add", { projectId: id, note: "e" }), client.configureInstance(id, { other: 1 })]);
    const settings = settingsOf((await client.instance(id)).agent.context);
    assert.equal((settings.notes as string[]).length, 5);
    assert.equal(settings.other, 1);
    await client.configureInstance(id, { notes: null, other: null });
    await assert.rejects(client.callApp("notes.add", { projectId: "project-none", note: "x" }), (error: unknown) => error instanceof DaemonError && error.status === 404);
  });

  test("a project's summary follows its settings and what it trusts, and a change stands when it can't be described", async () => {
    const id = instanceIdFor(project);
    assert.deepEqual((await client.configureInstance(id, { rules: ["x"] })).agent.context.summary, { root: project, rules: ["x"] });
    const broken = await client.configureInstance(id, { rules: "broken" });
    assert.deepEqual(broken.agent.context.settings, { rules: "broken" });
    assert.deepEqual(broken.agent.context.summary, { root: project, rules: ["x"] }, "the summary it had stays");
    assert.deepEqual((await client.configureInstance(id, { rules: null })).agent.context.summary, { root: project });
  });

  test("have projects described again: one, or every one", async () => {
    const id = instanceIdFor(project);
    const other = join(base, "other-project");
    await mkdir(other, { recursive: true });
    const second = (await client.open(other)).id;
    shown = "now";
    await client.callApp("summary.refresh", { projectId: id });
    assert.deepEqual([await summaryOf(id), await summaryOf(second)], [{ root: project, shown: "now" }, { root: other }]);
    await client.callApp("summary.refresh");
    assert.deepEqual([await summaryOf(id), await summaryOf(second)], [{ root: project, shown: "now" }, { root: other, shown: "now" }]);
    shown = undefined;
    await client.callApp("summary.refresh");
    assert.deepEqual([await summaryOf(id), await summaryOf(second)], [{ root: project }, { root: other }]);
  });

  test("call a plugin's method, whose errors reach the client as they are", async () => {
    assert.deepEqual(await client.callApp("plugin.call", { method: "recorder.echo", a: 1 }), { echoed: { method: "recorder.echo", a: 1 } });
    await assert.rejects(client.callApp("plugin.call", { method: "recorder.missing" }), (error: unknown) => error instanceof DaemonError && error.status === 404);
  });
});

describe("threads", () => {
  test("a thread works in the project, or in a workspace a plugin provisions", async () => {
    const id = instanceIdFor(project);
    const plain = await client.createThread(id, { title: "Plain" });
    assert.deepEqual(plain.workspace, { kind: "project", root: project });
    const scratch = await client.createThread(id, { title: "Apart", workspace: "scratch" });
    assert.equal(scratch.workspace.kind, "scratch");
    assert.equal(scratch.workspace.plugin, "recorder");
    assert.equal(scratch.workspace.root, join(base, "scratch", scratch.id));
    const listed = await client.threads(id);
    assert.deepEqual(listed.map((thread) => thread.title).sort(), ["Apart", "Plain"]);
  });

  test("plugins see to what a thread starts from before it has its workspace, and what they say of that goes with it", async () => {
    const id = instanceIdFor(project);
    seen.length = 0;
    const scratch = await client.createThread(id, { title: "Fresh", workspace: "scratch" });
    assert.deepEqual(seen, [`before a thread in ${project}: scratch`, `provision ${scratch.id}`]);
    assert.deepEqual(scratch.workspace.detail, { note: "from what is new" });
    const plain = await client.createThread(id, { title: "Fresh too" });
    assert.deepEqual(plain.workspace, { kind: "project", root: project, detail: { note: "from what is new" } });
    assert.deepEqual((await client.createThread(id, { workspace: "scratch" })).workspace.detail, { note: "a scratch folder" });
  });

  test("a thread and its project keep settings clients set: merged, null removing a key, within a limit", async () => {
    const id = instanceIdFor(project);
    const thread = await client.createThread(id);
    assert.deepEqual(thread.settings, {});
    assert.deepEqual((await client.configureThread(id, thread.id, { mode: "auto", at: 1 })).settings, { mode: "auto", at: 1 });
    assert.deepEqual(await client.callApp("thread.settings", { projectId: id, threadId: thread.id }), { mode: "auto", at: 1 }, "the app's methods read them");
    const { projects, threads, ...found } = await client.callApp<{ projects: string[]; threads: string[] }>("thread.whereabouts", { threadId: thread.id });
    assert.deepEqual(found, { root: project, id: thread.id });
    assert.ok(projects.includes(id) && threads[0] === thread.id, "the newest first");
    await assert.rejects(client.callApp("thread.whereabouts", { threadId: "thread-none" }), (error: unknown) => error instanceof DaemonError && error.status === 404);
    assert.deepEqual((await client.configureThread(id, thread.id, { at: null, mode: "build" })).settings, { mode: "build" });
    assert.deepEqual((await client.threads(id)).find((item) => item.id === thread.id)!.settings, { mode: "build" });
    assert.deepEqual((await client.thread(id, thread.id)).settings, { mode: "build" });
    assert.equal((await client.configureThread(id, thread.id, {})).workspace.root, project, "the workspace is the daemon's, untouched");
    const configured = await client.configureInstance(id, { rules: ["python3 *"] });
    assert.deepEqual(configured.agent.context.settings, { rules: ["python3 *"] });
    assert.ok(configured.agent.context.trusted === undefined || Array.isArray(configured.agent.context.trusted), "trust is kept apart");
    await assert.rejects(client.configureThread(id, thread.id, { big: "x".repeat(20_000) }), (error: unknown) => error instanceof DaemonError && error.status === 400);
    const notObject = await fetch(`${daemon.url}/daemon/instances/${id}/threads/${thread.id}`, { method: "PATCH", headers: { authorization: `Bearer ${daemon.token}`, "content-type": "application/json" }, body: JSON.stringify({ settings: [1] }) });
    assert.equal(notObject.status, 400);
    await assert.rejects(client.configureThread(id, "no-such-thread", { mode: "auto" }), (error: unknown) => error instanceof DaemonError && error.status === 404);
  });

  test("a kind no plugin provides is refused", async () => {
    await assert.rejects(client.createThread(instanceIdFor(project), { workspace: "spaceship" }), (error: unknown) => error instanceof DaemonError && error.status === 400);
  });
});

describe("turns", () => {
  test("a run's turn: the plugins hear it start in the thread's workspace, get notes on changed files, and hear it end", async () => {
    const id = instanceIdFor(project);
    const thread = await client.createThread(id, { workspace: "scratch" });
    const done = join(base, "release-1");
    const run = await client.foundry.send(id, thread.id, done);
    await client.turnStarted(run.id);
    await client.turnStarted(run.id);
    assert.equal(seen.filter((line) => line.startsWith(`start ${run.id}`)).length, 1, "starting twice is one turn");
    assert.ok(seen.includes(`start ${run.id} ${thread.workspace.root}`));
    assert.deepEqual(await client.filesChanged(run.id, ["a.ts", "b.ts"]), ["2 file(s) look fine"]);
    assert.deepEqual(await client.turnEnded(run.id, "completed"), { plugins: { recorder: { ended: "completed" } } });
    await release("release-1");
    await run.wait({ timeoutMs: 10_000 });
    const ended = await client.foundry.getEvents({ runId: run.id });
    assert.ok(ended.some((event) => event.type === TURN_ENDED));
    for (let i = 0; i < 800 && (await client.threadRuns(thread.id))[0]?.status !== "completed"; i++) await new Promise((resolve) => setTimeout(resolve, 25));
    const [record] = await client.threadRuns(thread.id);
    assert.deepEqual([record!.id, record!.status, record!.message, record!.agentId], [run.id, "completed", done, id]);
    finished = { thread: thread.id, run: run.id, message: done };
  });

  test("a run that ends without saying so ends its turn as the run ended", async () => {
    const id = instanceIdFor(project);
    const thread = await client.createThread(id);
    const run = await client.foundry.send(id, thread.id, join(base, "release-2"));
    await client.turnStarted(run.id);
    await release("release-2");
    await run.wait({ timeoutMs: 10_000 });
    for (let i = 0; i < 800 && !seen.includes(`end ${run.id} completed`); i++) await new Promise((resolve) => setTimeout(resolve, 25));
    assert.ok(seen.includes(`end ${run.id} completed`), seen.join("\n"));
  });

  test("only a live run of the app's agents has a turn", async () => {
    await assert.rejects(client.turnStarted("no-such-run"), (error: unknown) => error instanceof DaemonError && error.status === 404);
  });
});

describe("across projects", () => {
  test("recent threads come from every project, newest first, marked while a run of them works", async () => {
    const other = join(base, "other-project");
    await mkdir(other, { recursive: true });
    const second = await client.open(other);
    const elsewhere = await client.createThread(second.id, { title: "Elsewhere" });
    const run = await client.foundry.send(second.id, elsewhere.id, join(base, "release-recent"));

    const recent = await client.recentThreads(100);
    assert.equal(recent[0]!.id, elsewhere.id, "the thread just written to comes first");
    assert.deepEqual(recent[0]!.instance, { id: second.id, name: "fixture project", root: other });
    assert.equal(recent[0]!.running, true);
    assert.ok(recent.some((thread) => thread.instanceId === instanceIdFor(project)));
    assert.equal(recent.filter((thread) => thread.running).length, 1);

    await release("release-recent");
    await run.wait({ timeoutMs: 10_000 });
    assert.equal((await client.recentThreads()).find((thread) => thread.id === elsewhere.id)!.running, false);
    assert.equal((await client.recentThreads(1)).length, 1);
    await assert.rejects(client.recentThreads(0), (error: unknown) => error instanceof DaemonError && error.status === 400);
  });

  test("folders on the daemon's machine can be browsed to find a project", async () => {
    const tree = join(base, "browse");
    await mkdir(join(tree, "repo", ".git"), { recursive: true });
    await mkdir(join(tree, "plain"), { recursive: true });
    await mkdir(join(tree, ".hidden"), { recursive: true });
    await writeFile(join(tree, "file.txt"), "");
    const listing = await client.folders(tree);
    assert.equal(listing.path, tree);
    assert.equal(listing.parent, base);
    assert.deepEqual(listing.folders.map((folder) => [folder.name, folder.project]), [["plain", false], ["repo", true]]);
    // A folder the daemon already has as a project counts as one, git or not.
    assert.equal((await client.folders(base)).folders.find((folder) => folder.name === "project")!.project, true);
    await assert.rejects(client.folders("relative"), (error: unknown) => error instanceof DaemonError && error.status === 400);
    await assert.rejects(client.folders(join(tree, "file.txt")), (error: unknown) => error instanceof DaemonError && error.status === 400);
  });
});

describe("stopping", () => {
  test("a turn that was ending already is ended by the plugins first", async () => {
    const id = instanceIdFor(project);
    const run = await client.foundry.send(id, (await client.createThread(id)).id, join(base, "release-3"));
    await client.turnStarted(run.id);
    let finish!: () => void;
    slowly = new Promise((resolve) => (finish = resolve));
    await release("release-3");
    await run.wait({ timeoutMs: 10_000 });
    let stopped = false;
    const stopping = daemon.stop().then(() => (stopped = true));
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual([stopped, seen.includes(`end ${run.id} completed`)], [false, false]);
    finish();
    await stopping;
    assert.ok(seen.includes(`end ${run.id} completed`), seen.join("\n"));
    slowly = undefined;
  });

  test("stop clears where it listened, and clients no longer find it", async () => {
    await daemon.stop();
    await assert.rejects(stat(daemonPaths(home).info));
    assert.equal(await DaemonClient.connect(home), undefined);
    // Started again on the same home, it has the same projects and threads.
    daemon = await startDaemon({ home, app, plugins: [recorder], log: () => undefined });
    client = new DaemonClient(daemon.url, daemon.token);
    const projects = await client.instances();
    assert.deepEqual(projects.filter(({ made }) => !made).map(({ root }) => root).sort(), [join(base, "other-project"), project].sort());
    assert.equal(projects.filter(({ made }) => made).length, 3, "folders it made stay marked");
    assert.ok((await client.threads(instanceIdFor(project))).length >= 4);
  });

  test("a run finds its daemon also while that is starting", async () => {
    await daemon.stop();
    assert.equal(await hostingDaemon(home), undefined, "none has the home");
    const starting = startDaemon({ home, app, plugins: [recorder], log: () => undefined });
    while (!(await stat(daemonPaths(home).lock).catch(() => undefined))) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(await DaemonClient.connect(home), undefined, "it doesn't listen yet");
    const found = await hostingDaemon(home);
    daemon = await starting;
    assert.equal(found?.url, daemon.url);
    client = new DaemonClient(daemon.url, daemon.token);
  });

  test("what ran before a restart is still there: each thread's runs, and what they reported", async () => {
    assert.ok(finished, "the turns tests ran first");
    assert.equal((await daemon.runtime.getRun(finished.run))?.status, "completed", "Foundry's queue lasts too");
    const [record] = await client.threadRuns(finished.thread);
    assert.deepEqual([record!.id, record!.status, record!.message], [finished.run, "completed", finished.message]);
    const events = await client.foundry.getEvents({ runId: finished.run });
    assert.ok(events.some((event) => event.type === "run.completed"));
    assert.ok(events.some((event) => event.type === TURN_ENDED));
    const latest = Math.max(...(await client.foundry.getEvents()).map((event) => event.sequence));
    const thread = await client.createThread(instanceIdFor(project));
    const run = await client.foundry.send(instanceIdFor(project), thread.id, await release("release-after-restart"));
    await run.wait({ timeoutMs: 10_000 });
    const after = await client.foundry.getEvents({ runId: run.id });
    assert.ok(after.every((event) => event.sequence > latest), "numbering goes on from before the restart");
  });

  test("a turn that was waiting begins after a restart; the one at work has failed", async () => {
    const id = instanceIdFor(project);
    const thread = await client.createThread(id);
    const atWork = await client.foundry.send(id, thread.id, join(base, "never"));
    await client.turnStarted(atWork.id);
    const waiting = await client.foundry.send(id, thread.id, join(base, "release-waiting"));
    assert.deepEqual((await client.threadRuns(thread.id)).map(({ status }) => status), ["running", "pending"]);
    await daemon.stop();
    await release("release-waiting");
    daemon = await startDaemon({ home, app, plugins: [recorder], log: () => undefined });
    client = new DaemonClient(daemon.url, daemon.token);
    assert.equal((await daemon.runtime.waitForRun(waiting.id, { timeoutMs: 10_000 }))?.status, "completed");
    const [cut, went] = await client.threadRuns(thread.id);
    assert.deepEqual([cut!.id, cut!.status, went!.id, went!.status], [atWork.id, "failed", waiting.id, "completed"]);
    assert.match(cut!.error!, /stopped while this/);
  });
});
