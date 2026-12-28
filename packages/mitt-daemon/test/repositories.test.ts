import assert from "node:assert/strict";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { NotFoundError } from "../src/errors.js";
import type { DaemonEvent, ThreadBranch, Workspace } from "../src/plugin.js";
import { repositoriesPlugin, type Copying, type Draft, type OpenedRepository, type RepositoryChoice, type ThreadRepository } from "../src/plugins/repositories/index.js";
import { pluginContext } from "./fixtures/context.js";
import { FolderHost } from "./fixtures/folder-host.js";
import { commit, folder, repository, run } from "./fixtures/git.js";

const THREAD = "thread-1";
const BRANCH = "mitt/fix-login-1a2b";

/** The daemon's plugin with a stand-in host. `start` starts it again on what is remembered. */
async function setUp(t: TestContext) {
  const host = await FolderHost.open(t);
  const home = await folder(t, "home");
  const copies = join(await folder(t, "copies"), "Mitt");
  const projects: string[] = [];
  /** The thread there is, as whatever gave it its workspace knows it. */
  let thread: { readonly workspace: Workspace; readonly title?: string; readonly branch?: ThreadBranch } | undefined;
  const start = async () => {
    const plugin = repositoriesPlugin({ hosts: [host], folder: async () => copies });
    const events: DaemonEvent[] = [];
    await plugin.start!(
      pluginContext(home, {
        projects: async () => projects,
        thread: async (threadId) => (threadId === THREAD && thread ? thread : Promise.reject(new NotFoundError(`No thread ${threadId}.`))),
        branchOf: async () => thread?.branch,
        emit: (event) => events.push(event),
      }),
    );
    const call = <T>(method: string, params: unknown = {}, signal = new AbortController().signal) => plugin.methods![method]!(params, { signal }) as Promise<T>;
    const begin = (projectRoot: string) => plugin.beforeThread!({ project: { instanceId: "instance-1", projectRoot, root: projectRoot }, threadId: "thread-2", kind: "worktree" });
    return { plugin, events, call, begin };
  };
  /** Gives the thread a branch of its own with these commits on it, in a folder of the project. */
  const work = async (root: string, ...messages: ReadonlyArray<string>) => {
    const [base, baseBranch] = [run(root, "rev-parse", "HEAD"), run(root, "symbolic-ref", "HEAD")];
    const own = await folder(t, "own");
    run(root, "worktree", "add", "--quiet", "-b", BRANCH, own);
    const go = async (message: string, ...more: string[]) => {
      await writeFile(join(own, "work.txt"), `${message}\n`, { flag: "a" });
      const last = commit(own, message, ...more);
      thread = { workspace: { instanceId: "instance-1", projectRoot: root, root: own, threadId: THREAD }, title: "Fix the login", branch: { branch: BRANCH, commit: last, base, baseBranch, uncommitted: false } };
      return last;
    };
    thread = { workspace: { instanceId: "instance-1", projectRoot: root, root: own, threadId: THREAD }, title: "Fix the login", branch: { branch: BRANCH, commit: base, base, baseBranch, uncommitted: false } };
    for (const message of messages) await go(message);
    /** It has work in it that isn't committed. */
    const leave = () => (thread = { ...thread!, branch: { ...thread!.branch!, uncommitted: true } });
    return { own, go, leave };
  };
  return { host, home, copies, projects, start, work, setThread: (next: typeof thread) => (thread = next) };
}

const copying = (events: ReadonlyArray<DaemonEvent>) => events.filter(({ type }) => type === "repositories.copying").map(({ data }) => data as Copying);

/** Waits until something of a repository is there. */
async function isOnItsWay(copies: string): Promise<void> {
  while (!(await readdir(join(copies, "acme")).catch(() => [])).length) await sleep(1);
}

test("a repository that isn't here is copied, once, and it is told how far that is", async (t) => {
  const { host, copies, start } = await setUp(t);
  await host.repository("acme/shop");
  const { call, events } = await start();

  const both = await Promise.all([call<OpenedRepository>("open", { id: "acme/shop" }), call<OpenedRepository>("open", { id: "Acme/Shop" })]);
  const root = join(copies, "acme/shop");
  assert.deepEqual(both.map((opened) => opened.root), [root, root]);
  assert.deepEqual(both.map(({ copied }) => copied).sort(), [false, true], "whoever is second gets what the first one made");
  assert.deepEqual(await readdir(join(copies, "acme")), ["shop"]);
  assert.equal(await readFile(join(root, "README.md"), "utf8"), "hello\n");
  assert.equal(run(root, "config", "remote.origin.url"), "https://hosted.test/acme/shop.git", "how git gets there is not kept in it");
  const { step, done, ...of } = copying(events)[0]!;
  assert.deepEqual([step, of], ["Downloading", { host: "folders", id: "acme/shop" }]);
  assert.ok(done >= 0 && done <= 1);

  const { call: later } = await start();
  assert.deepEqual(await later("open", { id: "acme/shop" }), { root, name: "shop", copied: false });
  assert.equal((await later<RepositoryChoice[]>("list"))[0]!.root, root);
});

test("one that is in a project already is used where it is", async (t) => {
  const { host, projects, copies, start } = await setUp(t);
  await host.repository("acme/shop");
  await host.repository("acme/other");
  const mine = await repository(t);
  run(mine, "remote", "add", "origin", host.address("acme/shop"));
  const beside = await folder(t, "beside");
  run(mine, "worktree", "add", "--quiet", "-b", "aside", join(beside, "tree"));
  const within = join(mine, "packages");
  await mkdir(within);
  projects.push(within, join(beside, "tree"), mine, join(beside, "gone"));
  const { call } = await start();

  assert.deepEqual(await call("open", { id: "acme/shop" }), { root: mine, name: mine.split("/").at(-1), copied: false });
  assert.deepEqual((await call<RepositoryChoice[]>("list")).map(({ id, root }) => [id, root]), [["acme/other", undefined], ["acme/shop", mine]]);
  await assert.rejects(readdir(copies), /ENOENT/);
});

test("a copy goes beside what has its name, unless that is the repository", async (t) => {
  const { host, copies, start } = await setUp(t);
  await host.repository("acme/shop");
  await host.repository("acme/farm");
  await mkdir(join(copies, "acme/shop"), { recursive: true });
  await writeFile(join(copies, "acme/shop/notes.txt"), "mine\n");
  run(copies, "clone", "--quiet", join(host.folder, "acme/farm.git"), "acme/farm");
  run(join(copies, "acme/farm"), "remote", "set-url", "origin", host.address("acme/farm"));
  const { call } = await start();
  assert.equal((await call<OpenedRepository>("open", { id: "acme/shop" })).root, join(copies, "acme/shop-2"));
  assert.deepEqual(await call("open", { id: "acme/farm" }), { root: join(copies, "acme/farm"), name: "farm", copied: false });
  assert.deepEqual((await readdir(join(copies, "acme"))).sort(), ["farm", "shop", "shop-2"]);
});

test("a copy that is given up, or fails, leaves nothing", async (t) => {
  const { host, home, copies, start } = await setUp(t);
  await host.repository("acme/shop");
  const { call, plugin } = await start();
  host.hang();
  for (const [stop, why] of [
    [() => call("giveUp", { id: "Acme/Shop" }), /no longer copied/],
    [() => plugin.stop!(), /The daemon is stopping/],
  ] as const) {
    const asked = assert.rejects(call("open", { id: "acme/shop" }), why);
    await isOnItsWay(copies);
    await stop();
    assert.deepEqual([await readdir(join(copies, "acme")), await readdir(join(home, "copies"))], [[], []]);
    await asked;
  }
  await call("giveUp", { id: "acme/shop" });

  host.goAway();
  await assert.rejects(call("open", { id: "acme/shop" }), /nowhere/);
  assert.deepEqual([await readdir(join(copies, "acme")), await readdir(join(home, "copies"))], [[], []]);
  host.comeBack();
  assert.equal((await call<OpenedRepository>("open", { id: "acme/shop" })).copied, true);
});

test("a copy goes on when whoever asked for it has gone, and is there for the next one who asks", async (t) => {
  const { host, copies, start } = await setUp(t);
  await host.repository("acme/shop");
  const { call } = await start();
  const page = new AbortController();
  const asked = call<OpenedRepository>("open", { id: "acme/shop" }, page.signal);
  await isOnItsWay(copies);
  page.abort();
  assert.deepEqual(await call("open", { id: "acme/shop" }), { root: join(copies, "acme/shop"), name: "shop", copied: false });
  assert.equal((await asked).copied, true);
});

test("what a copy left that the daemon didn't live to finish is removed as it starts again", async (t) => {
  const { home, copies, start } = await setUp(t);
  const draft = join(copies, "acme/shop.1234.part");
  await mkdir(draft, { recursive: true });
  await mkdir(join(home, "copies"));
  await writeFile(join(home, "copies/abc.json"), JSON.stringify({ root: join(copies, "acme/shop"), host: "folders", id: "acme/shop", draft, createdAt: "2026-01-01T00:00:00.000Z" }));
  await start();
  assert.deepEqual(await readdir(join(copies, "acme")), []);
});

test("only a repository's name is one, and only one that is there can be had", async (t) => {
  const { start } = await setUp(t);
  const { call } = await start();
  for (const id of ["shop", "../../etc", "acme/..", "acme/../..", "/acme/shop", "-o/x", "acme/sh op", 7]) await assert.rejects(call("open", { id }), /must be the name|isn't the name|has no/, String(id));
  await assert.rejects(call("open", { id: "acme/shop" }), (error) => error instanceof NotFoundError && /Folders has no acme\/shop/.test(error.message));
  await assert.rejects(call("list", { host: "elsewhere" }), /There is no host "elsewhere"/);
});

test("a search looks at names first, asks for a list once, and finds others by their whole name", async (t) => {
  const { host, start } = await setUp(t);
  for (const id of ["acme/shop", "acme/workshop", "shopkeeper/till", "zebra/other"]) await host.repository(id);
  const { call } = await start();
  const found = async (search?: string) => (await call<RepositoryChoice[]>("list", search === undefined ? {} : { search })).map(({ id }) => id);
  assert.deepEqual(await found(), ["acme/shop", "acme/workshop", "shopkeeper/till", "zebra/other"]);
  assert.deepEqual(await found("shop"), ["acme/shop", "acme/workshop", "shopkeeper/till"]);
  assert.deepEqual(await found("acme work"), ["acme/workshop"]);
  assert.deepEqual(host.asked, ["page 1"]);
  await host.repository("late/arrival");
  assert.deepEqual(await found("late/arrival"), ["late/arrival"]);
  assert.deepEqual(await found(host.address("late/arrival")), ["late/arrival"]);
  assert.deepEqual(await found("late/nothing"), []);
});

test("only a search looks through all there is, several pages at once", async (t) => {
  const { host, start } = await setUp(t);
  for (let n = 10; n < 33; n++) await mkdir(join(host.folder, `acme/part-${n}.git`), { recursive: true });
  host.perPage = 2;
  const { call } = await start();
  const found = async (search: string) => (await call<RepositoryChoice[]>("list", { search })).map(({ id }) => id);
  assert.deepEqual(await found(""), ["acme/part-10", "acme/part-11"]);
  assert.deepEqual(host.asked.splice(0), ["page 1"]);
  assert.deepEqual(await found("32"), ["acme/part-32"]);
  assert.deepEqual(host.asked.splice(0), Array.from({ length: 16 }, (_, index) => `page ${index + 2}`), "two times eight");
  assert.equal((await found("part")).length, 23);
  assert.deepEqual(host.asked, []);
});

test("a thread in a copy starts from what the host has now, and is told when it can't", async (t) => {
  const { host, projects, start } = await setUp(t);
  const { outside } = await host.repository("acme/shop");
  const { call, begin, plugin } = await start();
  const { root } = await call<OpenedRepository>("open", { id: "acme/shop" });
  const publish = async (text: string) => {
    await writeFile(join(outside, "README.md"), text);
    const made = commit(outside, text.trim());
    run(outside, "push", "--quiet");
    return made;
  };
  const head = () => run(root, "rev-parse", "HEAD");

  assert.equal(await begin(root), "Starts from the latest main on Folders.");
  const second = await publish("second\n");
  assert.equal(await begin(root), "Starts from the latest main on Folders.");
  assert.deepEqual([head(), await readFile(join(root, "README.md"), "utf8")], [second, "second\n"]);

  // Another session works in the folder itself.
  const turn = { runId: "run-1", threadId: "thread-3", workspace: { instanceId: "instance-1", projectRoot: root, root } };
  await plugin.onTurnStart!(turn);
  const third = await publish("third\n");
  assert.match((await begin(root)) as string, /^Starts from the last commit in .*There are newer ones on Folders, but that folder has work of its own\.$/);
  assert.equal(head(), second);
  await plugin.onTurnEnd!({ ...turn, status: "completed" });
  assert.equal(await begin(root), "Starts from the latest main on Folders.");
  assert.equal(head(), third);

  await writeFile(join(root, "README.md"), "mine\n");
  await publish("fourth\n");
  assert.match((await begin(root)) as string, /has work of its own/);
  assert.deepEqual([head(), await readFile(join(root, "README.md"), "utf8")], [third, "mine\n"]);
  run(root, "checkout", "--quiet", "README.md");

  host.goAway();
  assert.match((await begin(root)) as string, /^Starts from main as it was here last\. What is new on Folders couldn't be fetched: .*nowhere/);
  host.comeBack();

  // Commits of its own that aren't there yet are what it starts from, as anywhere.
  await begin(root);
  await writeFile(join(root, "more.txt"), "more\n");
  commit(root, "more");
  assert.equal(await begin(root), undefined);

  const mine = await repository(t);
  run(mine, "remote", "add", "origin", host.address("acme/shop"));
  projects.push(mine);
  assert.equal(await begin(mine), undefined, "the person's own folder is theirs");
});

test("a thread's branch goes to the host when it is told to, and follows what the thread does to it", async (t) => {
  const { host, start, work } = await setUp(t);
  const { there } = await host.repository("acme/shop");
  const { call, events } = await start();
  const { root } = await call<OpenedRepository>("open", { id: "acme/shop" });
  const { go, leave } = await work(root);
  const state = () => call<ThreadRepository>("state", { threadId: THREAD });
  const push = () => call<ThreadRepository>("push", { threadId: THREAD });
  const at = () => run(there, "rev-parse", BRANCH);

  await assert.rejects(push(), /no commits yet/);
  const first = await go("One");
  await go("Two");
  const standing = { threadId: THREAD, host: "folders", where: "Folders", id: "acme/shop", branch: BRANCH, uncommitted: false };
  assert.deepEqual(await state(), { ...standing, commits: 2, unpushed: 2 });
  assert.throws(at, "nothing goes there by itself");

  const { pushed, ...rest } = await push();
  assert.deepEqual([rest, pushed?.url], [{ ...standing, commits: 2, unpushed: 0 }, `https://hosted.test/acme/shop/tree/${BRANCH}`]);
  assert.deepEqual(events.at(-1), { type: "repositories.changed", data: { ...rest, pushed }, conversationId: THREAD });
  assert.deepEqual(await (await start()).call("state", { threadId: THREAD }), { ...rest, pushed });

  const third = await go("Three");
  assert.deepEqual([(await state()).commits, (await state()).unpushed], [3, 1]);
  leave();
  assert.equal((await state()).uncommitted, true);
  await push();
  assert.equal(at(), third);
  const rewritten = await go("Three, better", "--amend");
  await push();
  assert.equal(at(), rewritten, "its own commits it may rewrite");

  run(there, "update-ref", `refs/heads/${BRANCH}`, first);
  const fourth = await go("Four");
  await push();
  assert.equal(at(), fourth, "back at one that it has");
  run(there, "update-ref", "-d", `refs/heads/${BRANCH}`);
  const fifth = await go("Five");
  await push();
  assert.equal(at(), fifth, "gone, as after a merge");
});

test("commits of someone else on a thread's branch stay", async (t) => {
  const { host, start, work } = await setUp(t);
  const { there, outside } = await host.repository("acme/shop");
  const { call } = await start();
  const { root } = await call<OpenedRepository>("open", { id: "acme/shop" });
  const { go, own } = await work(root, "One");
  run(outside, "checkout", "--quiet", "-b", BRANCH);
  await writeFile(join(outside, "theirs.txt"), "theirs\n");
  const theirs = commit(outside, "Theirs");
  run(outside, "push", "--quiet", "origin", BRANCH);
  const push = () => call("push", { threadId: THREAD });
  await assert.rejects(push(), new RegExp(`${BRANCH} has commits on Folders that this session doesn't have, so nothing was pushed`));
  assert.equal(run(there, "rev-parse", BRANCH), theirs);
  assert.equal((await call<ThreadRepository>("state", { threadId: THREAD })).pushed, undefined);

  run(own, "pull", "--quiet", "--no-rebase", "--no-edit", there, BRANCH);
  const both = await go("Both");
  await push();
  assert.equal(run(there, "rev-parse", BRANCH), both);
});

test("a host that doesn't take a branch is quoted", async (t) => {
  const { host, start, work } = await setUp(t);
  const { there } = await host.repository("acme/shop");
  const { call } = await start();
  await work((await call<OpenedRepository>("open", { id: "acme/shop" })).root, "One");
  await writeFile(join(there, "hooks/pre-receive"), "#!/bin/sh\necho 'error: GH013: Rules were broken.'\necho '- Push cannot contain secrets'\nexit 1\n", { mode: 0o755 });
  await assert.rejects(call("push", { threadId: THREAD }), /^Error: It couldn't be pushed: GH013: Rules were broken\. - Push cannot contain secrets$/);
  host.goAway();
  await assert.rejects(call("push", { threadId: THREAD }), /It couldn't be pushed: .*nowhere/);
});

test("a pull request says what the commits say, and is opened once", async (t) => {
  const { host, start, work } = await setUp(t);
  const { there } = await host.repository("acme/shop");
  const { call, events } = await start();
  const { root } = await call<OpenedRepository>("open", { id: "acme/shop" });
  const { go } = await work(root, "Fix the login\n\nIt took the wrong name.\nNow it doesn't.");
  const draft = () => call<Draft>("draft", { threadId: THREAD });
  assert.deepEqual(await draft(), { base: "main", title: "Fix the login", body: "It took the wrong name.\nNow it doesn't." });
  await go("Test it");
  assert.deepEqual(await draft(), { base: "main", title: "Fix the login", body: "- Fix the login\n- Test it" });

  await assert.rejects(call("propose", { threadId: THREAD, title: " " }), /needs a title/);
  const { pull, unpushed } = await call<ThreadRepository>("propose", { threadId: THREAD, title: "Fix it ", body: "Please.", draft: true });
  assert.deepEqual([pull, unpushed], [{ number: 1, url: "https://hosted.test/acme/shop/pull/1", title: "Fix it", state: "draft" }, 0]);
  assert.deepEqual(host.proposals, [{ branch: BRANCH, base: "main", title: "Fix it", body: "Please.", draft: true }]);
  assert.ok(run(there, "rev-parse", BRANCH), "its commits went there first");
  const last = await go("One more");
  assert.equal((await call<ThreadRepository>("propose", { threadId: THREAD, title: "Again" })).pull!.number, 1, "the one that is open");
  assert.equal(run(there, "rev-parse", BRANCH), last);
  assert.equal(host.proposals.length, 1);

  // It is taken in at the host, where nobody tells this computer.
  host.pulls.set(BRANCH, { ...pull!, state: "merged" });
  events.length = 0;
  const { call: later, events: news } = await start();
  assert.equal((await later<ThreadRepository>("state", { threadId: THREAD })).pull!.state, "draft", "as it was known");
  while (!news.length) await sleep(10);
  assert.equal((news[0]!.data as ThreadRepository).pull!.state, "merged");
  assert.equal((await later<ThreadRepository>("state", { threadId: THREAD })).pull!.state, "merged");
  await go("After all");
  assert.equal((await later<ThreadRepository>("propose", { threadId: THREAD, title: "The rest" })).pull!.number, 2);
});

test("a branch that the host doesn't know is no base", async (t) => {
  const { host, projects, start, work } = await setUp(t);
  await host.repository("acme/shop");
  const mine = await folder(t, "mine");
  run(mine, "clone", "--quiet", join(host.folder, "acme/shop.git"), ".");
  run(mine, "remote", "set-url", "origin", host.address("acme/shop"));
  run(mine, "checkout", "--quiet", "-b", "only-here");
  projects.push(mine);
  const { call } = await start();
  await work(mine, "One");
  assert.equal((await call<Draft>("draft", { threadId: THREAD })).base, "main");
});

test("a thread without commits of its own, or whose project has no host, has nothing to send", async (t) => {
  const { host, start, work, setThread } = await setUp(t);
  const { call, plugin } = await start();
  const mine = await repository(t);
  const workspace: Workspace = { instanceId: "instance-1", projectRoot: mine, root: mine, threadId: THREAD };
  setThread({ workspace });
  assert.equal(await call("state", { threadId: THREAD }), null);
  await assert.rejects(call("push", { threadId: THREAD }), /works in the project's own folder/);
  await work(mine, "One");
  assert.equal(await call("state", { threadId: THREAD }), null);
  await assert.rejects(call("push", { threadId: THREAD }), /comes from no host that Mitt knows/);
  await assert.rejects(call("state", { threadId: "thread-9" }), NotFoundError);

  await host.repository("acme/shop");
  run(mine, "remote", "add", "origin", host.address("acme/shop"));
  assert.ok((await call<ThreadRepository>("push", { threadId: THREAD })).pushed);
  await plugin.release!(workspace);
  assert.equal((await call<ThreadRepository>("state", { threadId: THREAD })).pushed, undefined, "a thread that is gone is forgotten");
});
