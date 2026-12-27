import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { DaemonEvent, DaemonPlugin, Workspace } from "../src/plugin.js";
import { browserPlugin, findChrome, type BrowserInfo, type BrowserPluginOptions, type BrowserPluginSettings, type BrowserSession } from "../src/plugins/browser/index.js";
import { pluginContext } from "./fixtures/context.js";

const scratch = await mkdtemp(join(tmpdir(), "mitt-browser-"));
after(() => rm(scratch, { recursive: true, force: true }));
const chrome = await findChrome();
const skip = chrome ? false : "no Chrome-like browser installed";

let homes = 0;
async function harness(options: BrowserPluginSettings = {}) {
  const plugin: DaemonPlugin = browserPlugin(options);
  const events: DaemonEvent[] = [];
  const home = join(scratch, `home-${++homes}`);
  await plugin.start!(pluginContext(home, { emit: (event) => events.push(event) }));
  const call = <T>(method: string, params: unknown) => plugin.methods![method]!(params, { signal: new AbortController().signal }) as Promise<T>;
  const workspace: Workspace = { instanceId: "project_1", projectRoot: scratch, root: scratch };
  const turn = (threadId: string) => ({ runId: `run_${threadId}`, threadId, workspace });
  return { plugin, events, home, call, turn };
}

const alive = async (session: BrowserSession) => {
  const port = new URL(session.websocketUrl).port;
  return fetch(`http://127.0.0.1:${port}/json/version`).then((response) => response.ok, () => false);
};

test("a thread gets one browser, kept between calls, with a profile of its own that goes when it closes", { skip }, async () => {
  const { plugin, events, home, call } = await harness();
  try {
    const first = await call<BrowserSession>("open", { instanceId: "project_1", threadId: "thread_a" });
    assert.match(first.websocketUrl, /^ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\//);
    assert.ok(await alive(first), "Chrome answers on its DevTools port");
    // Asking again, even twice at once, is the same browser.
    const [again, twice] = await Promise.all([
      call<BrowserSession>("open", { instanceId: "project_1", threadId: "thread_a" }),
      call<BrowserSession>("open", { instanceId: "project_1", threadId: "thread_a" }),
    ]);
    assert.equal(again.id, first.id);
    assert.equal(twice.id, first.id);
    assert.deepEqual(await call("get", { id: first.id }), first);
    const listed = await call<BrowserInfo[]>("list", { threadId: "thread_a" });
    assert.deepEqual(listed.map((browser) => [browser.id, browser.instanceId, browser.headless]), [[first.id, "project_1", true]]);
    assert.deepEqual(await readdir(join(home, "profiles")), [first.id]);

    await call("release", { id: first.id });
    assert.equal(await alive(first), false, "Chrome stopped");
    assert.deepEqual(await readdir(join(home, "profiles")), []);
    assert.deepEqual(await call("get", { id: first.id }), { id: first.id, websocketUrl: "", ended: "its agent closed it" });
    assert.deepEqual(events.map((event) => [event.type, event.conversationId]), [["browser.opened", "thread_a"], ["browser.closed", "thread_a"]]);
  } finally {
    await plugin.stop!();
  }
});

test("a browser closes once its thread has been idle, never while a turn runs, and every one closes with the daemon", { skip }, async () => {
  const { plugin, call, turn } = await harness({ idleMs: 300, maxBrowsers: 2 });
  try {
    await plugin.onTurnStart!(turn("thread_busy"));
    const busy = await call<BrowserSession>("open", { instanceId: "project_1", threadId: "thread_busy" });
    const idle = await call<BrowserSession>("open", { instanceId: "project_1", threadId: "thread_idle" });
    await assert.rejects(call("open", { instanceId: "project_1", threadId: "thread_third" }), /2 browsers are open already/);
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    assert.equal((await call<BrowserSession>("get", { id: idle.id })).ended, "its session was idle");
    assert.equal((await call<BrowserSession>("get", { id: busy.id })).ended, undefined, "a thread at work keeps its browser");

    await plugin.onTurnEnd!({ ...turn("thread_busy"), status: "completed" });
    await plugin.stop!();
    assert.equal(await alive(busy), false);
  } finally {
    await plugin.stop!();
  }
});

test("ids from outside are checked before anything runs", async () => {
  const { plugin, call } = await harness({ executable: "/nonexistent/chrome" });
  try {
    await assert.rejects(call("open", { instanceId: "../x", threadId: "t" }), /instanceId must be an id/);
    await assert.rejects(call("get", { id: "a b" }), /id must be an id/);
    await assert.rejects(call("open", { instanceId: "p", threadId: "t" }), /Chrome didn't start|ENOENT/);
  } finally {
    await plugin.stop!();
  }
});

test("options given as a function are read when a browser opens, so a change needs no restart", async () => {
  let options: BrowserPluginOptions = { executable: "/nonexistent/chrome" };
  const { plugin, call } = await harness(async () => options);
  try {
    await assert.rejects(call("open", { instanceId: "p", threadId: "t" }), /Chrome didn't start|ENOENT/);
    options = { maxBrowsers: 0 };
    await assert.rejects(call("open", { instanceId: "p", threadId: "t" }), /0 browsers are open already/);
  } finally {
    await plugin.stop!();
  }
});
