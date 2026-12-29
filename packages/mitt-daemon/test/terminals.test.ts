import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { DaemonClient } from "../src/client/index.js";
import { daemonPaths, startDaemon, type Daemon, type DaemonApp } from "../src/index.js";

const app: DaemonApp = { name: "Fixture", foundry: { rootDir: fileURLToPath(new URL("./fixtures/app/", import.meta.url)) }, route: "talker" };

let base: string;
let daemon: Daemon;
let client: DaemonClient;

before(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "mitt-terminals-")));
  const home = join(base, "home");
  await mkdir(join(base, "project"));
  process.env.DAEMON_TEST_DATA = daemonPaths(home).data;
  daemon = await startDaemon({ home, app, log: () => undefined });
  client = new DaemonClient(daemon.url, daemon.token);
});

after(async () => {
  await daemon?.stop();
  await rm(base, { recursive: true, force: true });
});

const ask = (path: string, init: RequestInit = {}) =>
  fetch(daemon.url + path, { ...init, headers: { accept: "application/vnd.glove.terminal+json", authorization: `Bearer ${daemon.token}`, "content-type": "application/json" } });

/** Has the agent open one, and answers with the thread and where the terminal is. */
async function offer(what: string): Promise<{ threadId: string; url: string }> {
  const { thread } = await client.start({ root: join(base, "project"), message: `offer ${what}` });
  const { reply = "" } = await client.state(thread.id, { wait: 30 });
  const url = /its link is (\S+)\./.exec(reply)?.[1];
  assert.ok(url, reply);
  return { threadId: thread.id, url };
}

test("what an agent opened is read and answered at the daemon, and the agent hears of it", async () => {
  const { threadId, url } = await offer("the green lamp");
  assert.match(url, /^\/daemon\/terminals\/[\w-]+$/);
  assert.equal((await fetch(daemon.url + url)).status, 401);

  const read = await ask(url);
  assert.equal(read.status, 200);
  const terminal = (await read.json()) as { status: string; revision: number; document: { title: string }; links: { acts: string; stream: string } };
  assert.deepEqual([terminal.status, terminal.document.title, terminal.links.acts, terminal.links.stream], ["open", "the green lamp", `${url}/acts`, `${url}/stream`]);

  // Whoever follows it sees the answer as it comes.
  const over = new AbortController();
  const stream = await ask(terminal.links.stream, { signal: over.signal });
  assert.match(stream.headers.get("content-type")!, /^text\/event-stream/);
  const followed = (async () => {
    const [reader, text] = [stream.body!.getReader(), new TextDecoder()];
    for (let seen = ""; ; ) {
      const { done, value } = await reader.read();
      seen += text.decode(value, { stream: true });
      if (done || /"status":"resolved"/.test(seen)) return seen;
    }
  })();

  const taps = { key: "tap-1", revision: terminal.revision, acts: [{ act: "tap", tab: "one", button: "take" }] };
  const reply = (await (await ask(terminal.links.acts, { method: "POST", body: JSON.stringify(taps) })).json()) as { outcome: string; terminal: { status: string } };
  assert.deepEqual([reply.outcome, reply.terminal.status], ["answered", "resolved"]);
  assert.match(await followed, /"status":"resolved"/);
  over.abort();

  for (const deadline = Date.now() + 20_000; Date.now() < deadline; await new Promise((resolve) => setTimeout(resolve, 100))) {
    const { state, reply: said } = await client.state(threadId, { wait: 5 });
    if (state === "done" && /was answered by the person you work for/.test(said ?? "")) return assert.match(said!, /Take it \(take\)\. Value: taken/);
  }
  assert.fail("The agent wasn't told.");
});

test("an address that leads to none says so", async () => {
  assert.equal((await ask("/daemon/terminals/nothing-here")).status, 404);
  assert.equal((await ask("/daemon/terminals/nothing-here/acts", { method: "POST", body: "{}" })).status, 404);
});
