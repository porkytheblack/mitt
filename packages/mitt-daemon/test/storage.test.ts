import assert from "node:assert/strict";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, test, type TestContext } from "node:test";
import { daemonPaths, startDaemon, type Daemon, type DaemonApp } from "../src/index.js";
import { DaemonClient, DaemonError, type StoredProject, type StoredThread } from "../src/client/index.js";
import { checkpointsPlugin } from "../src/plugins/checkpoints/index.js";
import { commandsPlugin } from "../src/plugins/commands/index.js";
import { outputsPlugin } from "../src/plugins/outputs/index.js";
import { repositoriesPlugin, type OpenedRepository } from "../src/plugins/repositories/index.js";
import { uploadsPlugin } from "../src/plugins/uploads/index.js";
import { worktreesPlugin } from "../src/plugins/worktrees/index.js";
import { FolderHost } from "./fixtures/folder-host.js";
import { commit, folder, repository, run } from "./fixtures/git.js";

const cleanups: Array<() => Promise<void> | void> = [];
/** What the fixtures are made for: they go with this file's tests, not with one. */
const all = { after: (cleanUp: () => Promise<void>) => void cleanups.push(cleanUp) } as unknown as TestContext;

let home: string;
let copies: string;
let transcripts: string;
let host: FolderHost;
let daemon: Daemon;
let client: DaemonClient;

const start = async () => {
  const app: DaemonApp = {
    name: "Fixture",
    foundry: { rootDir: fileURLToPath(new URL("./fixtures/app/", import.meta.url)) },
    route: "talker",
    keeps: (threadId) => [join(transcripts, `${threadId}.json`)],
  };
  const plugins = [worktreesPlugin(), checkpointsPlugin(), commandsPlugin(), outputsPlugin(), uploadsPlugin(), repositoriesPlugin({ hosts: [host], folder: async () => copies })];
  daemon = await startDaemon({ home, app, plugins, log: () => undefined });
  client = new DaemonClient(daemon.url, daemon.token);
};

before(async () => {
  home = join(await folder(all, "storage"), "home");
  copies = join(await folder(all, "copies"), "Mitt");
  transcripts = await folder(all, "transcripts");
  host = await FolderHost.open(all);
  process.env.DAEMON_TEST_DATA = daemonPaths(home).data;
  await start();
});

after(async () => {
  await daemon?.stop();
  for (const cleanUp of cleanups.reverse()) await cleanUp();
});

const refused = (status: number, message: RegExp) => (error: unknown) => error instanceof DaemonError && error.status === status && message.test(error.message);
const isThere = (path: string) => stat(path).then(() => true, () => false);
const KB = 1024;

/** A thread in `root` whose turn said something, with a transcript, an upload and a command's output. */
async function work(where: { readonly root?: string; readonly workspace?: string }, said: string) {
  const { instance, thread } = await client.start({ ...where, message: `say ${said}` });
  assert.equal((await client.state(thread.id, { wait: 30 })).state, "done");
  await writeFile(join(transcripts, `${thread.id}.json`), "x".repeat(64 * KB));
  const sent = await fetch(`${daemon.url}/daemon/files/uploads.put?threadId=${thread.id}&name=notes.txt`, { method: "PUT", body: "y".repeat(32 * KB), headers: { authorization: `Bearer ${daemon.token}` } });
  assert.equal(sent.status, 200);
  await client.call("commands.start", { threadId: thread.id, command: `echo ${said}` });
  await client.call("commands.read", { threadId: thread.id, id: "bg1", waitMs: 10_000 });
  return { instance, thread };
}

async function stored(instanceId: string): Promise<StoredProject | undefined> {
  return (await client.storage()).projects.find(({ id }) => id === instanceId);
}

async function storedThread(instanceId: string, threadId: string): Promise<StoredThread> {
  const found = (await stored(instanceId))?.threads.find(({ id }) => id === threadId);
  assert.ok(found, "the thread is in the report");
  return found;
}

/** Every file of the daemon's home that a text is in. */
async function filesWith(text: string): Promise<string[]> {
  const names = (await readdir(home, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
  const found = await Promise.all(names.map(async (path) => ((await readFile(path)).includes(text) ? [path] : [])));
  return found.flat();
}

describe("deleting a thread", () => {
  test("takes all that is kept for it, and leaves the project and its other threads", async () => {
    const root = await repository(all);
    const gone = await work({ root }, "zanzibar");
    const stays = await work({ root }, "madagascar");
    const before = await storedThread(gone.instance.id, gone.thread.id);
    assert.ok(before.bytes >= 96 * KB, `its transcript and upload are counted: ${before.bytes}`);
    assert.equal(before.unsaved, undefined);
    assert.ok((await filesWith("zanzibar")).length > 0);

    await client.removeThread(gone.thread.id);

    assert.deepEqual((await client.threads(gone.instance.id)).map(({ id }) => id), [stays.thread.id]);
    assert.deepEqual((await stored(gone.instance.id))?.threads.map(({ id }) => id), [stays.thread.id]);
    assert.equal(await isThere(join(transcripts, `${gone.thread.id}.json`)), false);
    assert.equal(await isThere(join(transcripts, `${stays.thread.id}.json`)), true);
    assert.deepEqual((await client.call<{ commands: unknown[] }>("commands.list", { threadId: gone.thread.id })).commands, []);
    assert.deepEqual((await client.threadRuns(stays.thread.id)).length, 1);
    assert.equal(await readFile(join(root, "README.md"), "utf8"), "hello\n");
    await assert.rejects(client.removeThread(gone.thread.id), refused(404, /./));
    await assert.rejects(client.say(gone.thread.id, { message: "say more" }), refused(404, /./));
    await assert.rejects(client.thread(gone.instance.id, gone.thread.id), refused(404, /./));
  });

  test("takes its worktree, and says first when that has changes only it has", async () => {
    const root = await repository(all);
    const { instance, thread } = await work({ root, workspace: "worktree" }, "hello");
    const tree = thread.workspace.root!;
    assert.notEqual(tree, root);
    assert.equal((await storedThread(instance.id, thread.id)).unsaved, undefined);
    await writeFile(join(tree, "draft.txt"), "z".repeat(200 * KB));
    const report = await storedThread(instance.id, thread.id);
    assert.equal(report.unsaved, "changes that aren't committed");
    assert.ok(report.bytes >= 296 * KB, `the worktree is counted: ${report.bytes}`);

    await client.removeThread(thread.id);

    assert.equal(await isThere(tree), false);
    assert.equal(run(root, "worktree", "list").split("\n").length, 1);
    assert.equal(await isThere(join(root, "README.md")), true);
  });

  test("keeps a worktree's commits, on their branch", async () => {
    const root = await repository(all);
    const { thread } = await work({ root, workspace: "worktree" }, "hello");
    const tree = thread.workspace.root!;
    await writeFile(join(tree, "work.txt"), "done\n");
    const last = commit(tree, "work");
    await client.removeThread(thread.id);
    assert.equal(await isThere(tree), false);
    assert.match(run(root, "branch", "--contains", last), /\S/);
  });

  test("isn't done while it is at work", async () => {
    const root = await repository(all);
    const { thread } = await client.start({ root, message: `hold ${join(root, "go")}` });
    await assert.rejects(client.removeThread(thread.id), refused(400, /at work.*Stop it first/));
    await assert.rejects(client.removeInstance((await client.open(root)).id), refused(400, /at work there. Stop it first/));
    await client.stopThread(thread.id);
    await client.removeThread(thread.id);
    assert.deepEqual(await client.threads((await client.open(root)).id), []);
  });
});

describe("deleting a project", () => {
  test("takes the folder that the daemon made, and one of the same name starts anew", async () => {
    const { instance, thread } = await work({}, "lighthouse");
    await writeFile(join(instance.root, "large.bin"), "l".repeat(500 * KB));
    const before = await stored(instance.id);
    assert.equal(before?.ownsFolder, true);
    assert.ok(before.bytes >= 500 * KB, `its folder is counted: ${before.bytes}`);
    await client.configureInstance(instance.id, { colour: "blue" });

    await client.removeInstance(instance.id);

    assert.equal(await isThere(instance.root), false);
    assert.equal(await isThere(dirname(instance.root)), true);
    assert.equal(await stored(instance.id), undefined);
    assert.equal((await client.instances()).some(({ id }) => id === instance.id), false);
    await assert.rejects(client.instance(instance.id), refused(404, /./));
    await assert.rejects(client.say(thread.id, { message: "say more" }), refused(404, /./));

    await mkdir(instance.root);
    const again = await client.open(instance.root);
    assert.equal(again.id, instance.id);
    assert.equal(again.made, undefined, "the person made this one");
    assert.equal(again.agent.context.settings, undefined);
    assert.deepEqual(await client.threads(again.id), []);
    assert.equal((await stored(again.id))?.ownsFolder, false);
  });

  test("leaves a folder of the person's as it is", async () => {
    const root = await repository(all);
    const { instance, thread } = await work({ root }, "hello");
    const before = await stored(instance.id);
    assert.equal(before?.ownsFolder, false);
    await client.removeInstance(instance.id);
    assert.equal(await stored(instance.id), undefined);
    assert.equal(await isThere(join(transcripts, `${thread.id}.json`)), false);
    assert.equal(await readFile(join(root, "README.md"), "utf8"), "hello\n");
    assert.equal(run(root, "log", "--format=%s"), "start");
  });

  test("takes a copy of a repository, and says first what its host hasn't got", async () => {
    await host.repository("acme/shop");
    const { root } = await client.call<OpenedRepository>("repositories.open", { id: "acme/shop" });
    const { id } = await client.open(root);
    assert.deepEqual([(await stored(id))?.ownsFolder, (await stored(id))?.unsaved], [true, undefined]);
    await writeFile(join(root, "more.txt"), "more\n");
    assert.equal((await stored(id))?.unsaved, "changes that aren't committed");
    commit(root, "more");
    assert.equal((await stored(id))?.unsaved, "commits that weren't sent");

    await client.removeInstance(id);

    assert.equal(await isThere(root), false);
    assert.equal((await client.call<OpenedRepository>("repositories.open", { id: "acme/shop" })).copied, true, "it can be copied again");
  });

  test("isn't done while another project is in its folder", async () => {
    const outer = await client.openNew("nested things");
    await mkdir(join(outer.root, "inner"));
    const inner = await client.open(join(outer.root, "inner"));
    await assert.rejects(client.removeInstance(outer.id), refused(400, /project of its own in that folder/));
    await client.removeInstance(inner.id);
    assert.equal(await isThere(inner.root), true);
    await client.removeInstance(outer.id);
    assert.equal(await isThere(outer.root), false);
  });
});

test("what is deleted stays deleted in the next daemon, with nothing of what was said", async () => {
  const root = await repository(all);
  const { instance, thread } = await work({ root }, "xylophone");
  await client.removeThread(thread.id);
  await daemon.stop();
  assert.deepEqual(await filesWith("xylophone"), []);
  await start();
  assert.deepEqual(await client.threads(instance.id), []);
  assert.equal((await client.recentThreads()).some(({ id }) => id === thread.id), false);
});

test("says how much there is, and how much is left on the disk", async () => {
  const report = await client.storage();
  assert.ok(report.disk.free > 0 && report.disk.total > report.disk.free);
  const parts = report.projects.flatMap(({ bytes, threads }) => [bytes, ...threads.map((thread) => thread.bytes)]).reduce((sum, bytes) => sum + bytes, 0);
  assert.ok(report.bytes > 0 && parts > 0);
});
