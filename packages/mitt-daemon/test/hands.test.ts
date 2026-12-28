import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { DaemonClient, DaemonError } from "../src/client/index.js";
import { handsCommand, thisComputer, type Computer, type Process } from "../src/computer/index.js";
import { daemonPaths, startDaemon, type Daemon, type DaemonApp, type DaemonPlugin, type PluginContext, type Workspace } from "../src/index.js";
import { hello } from "../src/line/line.mjs";

/*
 * Workspaces that are "elsewhere": folders of this computer that a plugin
 * hands out as if they were another's, so that only hands can reach them.
 */

let base: string;
let daemon: Daemon;
let client: DaemonClient;
let context: PluginContext;
let project: Workspace;
/** Every line there was, by the root it was for. */
const lines: Array<{ readonly root: string; readonly hands: Process }> = [];
/** Roots of the plugin's, and what is wrong with their machines, if anything. */
const machines = new Map<string, "well" | "broken" | "asleep" | "deaf">();
/** Aborted once nobody waits for a sleeping machine any more. */
let gaveUp: Promise<void> | undefined;

/** Hands that say hello, and never hear that their line is over. */
const DEAF = `process.stdout.write(${JSON.stringify(hello({ tmp: "/tmp", home: "/root", platform: "linux", release: "6" }))}); setInterval(() => undefined, 1000);`;

const elsewhere: DaemonPlugin = {
  name: "elsewhere",
  start: (given) => void (context = given),
  provision: async ({ kind, threadId }) => {
    if (kind !== "machine") return undefined;
    const root = join(base, "machines", threadId);
    await mkdir(root, { recursive: true });
    machines.set(root, "well");
    return { root };
  },
  release: async ({ root }) => void machines.delete(root),
  trustItems: async () => [
    { key: "program:1", kind: "program", title: "A program", detail: "node serve.mjs", source: "app.json", onlyHere: true },
    { key: "site:1", kind: "site", title: "A site", detail: "https://example.test", source: "app.json" },
  ],
  hands: async (root, { signal }) => {
    const state = machines.get(root);
    if (!state) return undefined;
    if (state === "asleep") {
      gaveUp = once(signal, "abort").then(() => undefined);
      await gaveUp;
      throw new Error("nobody waits any more");
    }
    const [command, ...args] = state === "broken" ? ["bash", "-c", "echo 'No such container: box' >&2; exit 1"] : state === "deaf" ? ["node", "-e", DEAF] : handsCommand();
    const hands = await thisComputer.start(command!, args, { cwd: root, input: true });
    lines.push({ root, hands });
    return hands;
  },
};

const app: DaemonApp = { name: "Fixture", foundry: { rootDir: fileURLToPath(new URL("./fixtures/app/", import.meta.url)) }, route: "waiter" };

before(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "mitt-hands-")));
  const home = join(base, "home");
  process.env.DAEMON_TEST_DATA = daemonPaths(home).data;
  await mkdir(join(base, "project"));
  daemon = await startDaemon({ home, app, plugins: [elsewhere], log: () => undefined });
  client = new DaemonClient(daemon.url, daemon.token);
  const { id, root } = await client.open(join(base, "project"));
  project = { instanceId: id, projectRoot: root, root };
});

after(async () => {
  await daemon?.stop();
  await rm(base, { recursive: true, force: true });
});

const provision = async () => (await client.createThread(project.instanceId, { workspace: "machine" })).workspace;

async function shell(computer: Computer, line: string, cwd: string): Promise<string> {
  const program = await computer.start("bash", ["-c", line], { cwd });
  program.stderr.resume();
  const [said] = await Promise.all([text(program.stdout), program.exited]);
  return said.trim();
}

test("nobody is asked about a program for a thread that works where it won't run", async () => {
  const waits = async (workspace?: string) => {
    const { id } = await client.createThread(project.instanceId, workspace ? { workspace } : {});
    return (await client.state(id)).untrusted?.map(({ title }) => title);
  };
  assert.deepEqual([await waits(), await waits("machine")], [["A program", "A site"], ["A site"]]);
});

test("a run gets a line of its own to a workspace that is elsewhere", async (t) => {
  const { root, elsewhere, plugin } = await provision();
  assert.deepEqual({ elsewhere, plugin }, { elsewhere: true, plugin: "elsewhere" });
  assert.equal((await client.createThread(project.instanceId)).workspace.elsewhere, undefined, "the project itself is here");

  const [one, two] = await Promise.all([client.computer(root), client.computer(root)]);
  t.after(() => [one, two].forEach((computer) => computer.close()));
  await one.files.writeFile(join(root, "note.txt"), "from one");
  assert.equal(await two.files.readFile(join(root, "note.txt"), "utf8"), "from one");
  assert.equal(await shell(one, "pwd", root), root);
  assert.equal(lines.filter((line) => line.root === root).length, 2);

  // More than the sockets on the way hold, both ways.
  const large = Buffer.alloc(3 * 1024 * 1024, "0123456789");
  await one.files.writeFile(join(root, "large"), large);
  assert.ok(large.equals(await readFile(join(root, "large"))));
  assert.ok(large.equals(await two.files.readFile(join(root, "large"))));
});

test("what a run started ends with its line", async () => {
  const { root } = await provision();
  const computer = await client.computer(root);
  const server = await computer.start("bash", ["-c", "echo $$; sleep 60 & wait"], { cwd: root });
  const [pid] = (await once(server.stdout, "data")) as [Buffer];
  server.stdout.on("error", () => undefined).resume();
  server.stderr.on("error", () => undefined).resume();
  computer.close();
  await lines.find((line) => line.root === root)!.hands.exited;
  assert.throws(() => process.kill(Number(pid), 0), { code: "ESRCH" });
});

test("hands that stay when a run has ended its line are made to go", async () => {
  const { root } = await provision();
  machines.set(root, "deaf");
  (await client.computer(root)).close();
  assert.equal((await lines.find((line) => line.root === root)!.hands.exited).signal, "SIGTERM");
});

test("plugins reach every workspace the same way, and share one line to each", async () => {
  assert.equal(await context.computerOf(project.root), thisComputer);
  const { root } = await provision();
  const [computer, same] = await Promise.all([context.computerOf(root), context.computerOf(root)]);
  assert.equal(computer, same);
  assert.notEqual(computer, thisComputer);
  await computer.files.writeFile(join(root, "a"), "1");
  assert.equal(await context.computerOf(root), computer);

  // Two asked at once, so there were two lines for a moment: one is left, and goes with the workspace.
  await daemon.threads.create(await daemon.instances.get(project.instanceId));
  const mine = lines.filter((line) => line.root === root).map((line) => line.hands);
  if (mine.length === 2) await Promise.race(mine.map((hands) => hands.exited));
  await elsewhereReleases(root);
  await Promise.all(mine.map((hands) => hands.exited));
  assert.equal(await context.computerOf(root), thisComputer, "it isn't anyone's any more");
});

/** What the daemon does when a thread's workspace is given back. */
async function elsewhereReleases(root: string): Promise<void> {
  // Creating a conversation fails after its workspace was made: the only way a daemon releases one today.
  const { runtime } = daemon;
  const create = runtime.createConversation.bind(runtime);
  const provisionHere = elsewhere.provision!;
  Object.assign(elsewhere, { provision: async () => ({ root }) });
  runtime.createConversation = async () => {
    throw new Error("refused for the test");
  };
  try {
    await assert.rejects(client.createThread(project.instanceId, { workspace: "machine" }), /refused for the test/);
  } finally {
    runtime.createConversation = create;
    Object.assign(elsewhere, { provision: provisionHere });
  }
}

test("a machine that can't be reached says why", async () => {
  const { root } = await provision();
  machines.set(root, "broken");
  await assert.rejects(client.computer(root), { message: "No such container: box" });
  await assert.rejects(context.computerOf(root), { message: "No such container: box" });
  machines.set(root, "well");
  assert.equal(await shell(await context.computerOf(root), "echo back", root), "back", "it is asked for again each time");
});

test("only workspaces that are elsewhere have a line, and only for whoever has the token", async () => {
  const { root } = await provision();
  const failing = (status: number, message: RegExp) => (error: unknown) => {
    assert.ok(error instanceof DaemonError, String(error));
    assert.equal(error.status, status);
    assert.match(error.message, message);
    return true;
  };
  await assert.rejects(client.computer(project.root), failing(404, /isn't a workspace on another computer/));
  await assert.rejects(new DaemonClient(daemon.url, "guess").computer(root), failing(401, /needs its token/));

  const upgrade = async (path: string, protocol: string) => {
    const asked = request(`${daemon.url}${path}`, { headers: { ...client.headers, connection: "upgrade", upgrade: protocol }, agent: false }).end();
    const [answer] = (await once(asked, "response")) as [NodeJS.ReadableStream & { statusCode: number }];
    return { status: answer.statusCode, body: JSON.parse(await text(answer)) as { error: string } };
  };
  assert.equal((await upgrade("/daemon/info", "hands")).status, 404);
  assert.equal((await upgrade("/daemon/hands", "hands")).status, 404, "it has to say which");
  assert.equal((await upgrade(`/daemon/hands?root=${encodeURIComponent(root)}`, "websocket")).status, 404);
  await assert.rejects(client.call("elsewhere.hands", { root }), failing(404, /No plugin method/));
});

test("a machine isn't waited for once whoever asked has gone", async () => {
  const { root } = await provision();
  machines.set(root, "asleep");
  const asked = new AbortController();
  const waiting = client.computer(root, asked.signal);
  while (!gaveUp) await sleep(10);
  asked.abort();
  await assert.rejects(waiting, { name: "AbortError" });
  await gaveUp;
});

test("no line outlives the daemon", async () => {
  const { root } = await provision();
  const computer = await client.computer(root);
  const { hands } = lines.find((line) => line.root === root)!;
  await daemon.stop();
  await hands.exited;
  await assert.rejects(computer.files.stat(root), /can't be reached: nothing listens there/);
});
