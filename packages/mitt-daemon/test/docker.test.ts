import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { after, test, type TestContext } from "node:test";
import { computerOf, handsCommand, outputOf, type Computer, type RemoteComputer } from "../src/computer/index.js";
import type { Turn, Workspace } from "../src/plugin.js";
import { dockerMachines, MachineGoneError, machinesPlugin, type MachineInfo } from "../src/plugins/machines/index.js";
import { pluginContext } from "./fixtures/context.js";
import { commit, folder, repository, run } from "./fixtures/git.js";

/*
 * Against the Docker of this computer, so only when asked for: DOCKER_TESTS=1.
 * The first run builds the image, which downloads it and its packages.
 */
const skip = process.env.DOCKER_TESTS ? false : "asked for with DOCKER_TESTS=1";

/** Not the home of any daemon, so its containers are nobody's but these tests'. */
const HOME = `/tests/of/mitt-daemon/${process.pid}`;
/** Has Node, and is what the real one is made from: enough for everything but code. */
const PLAIN = "node:22-bookworm-slim";

const { signal } = new AbortController();
const step = () => undefined;
/** What containers may reach, for a test to change. */
let network: ReadonlyArray<string> = ["*"];
const plain = dockerMachines({ home: HOME, settings: async () => ({ image: PLAIN, cpus: 1, memoryGb: 0.5, network }) });

after(async () => {
  if (!skip) for (const { id } of await plain.list()) await plain.remove(id);
});

async function connect(id: string): Promise<RemoteComputer> {
  return computerOf(await plain.run(id, handsCommand()));
}

async function say(computer: Computer, line: string, cwd = "/work"): Promise<string> {
  const { stdout, stderr, exitCode } = await outputOf(await computer.start("sh", ["-c", line], { cwd }));
  assert.equal(exitCode, 0, stderr);
  return stdout.trim();
}

test("a container is a machine: it sleeps with its files, wakes, and is gone for good", { skip }, async () => {
  assert.equal(await plain.whyNot(), undefined);
  const id = await plain.make("a-1234", { signal, step });
  assert.deepEqual(await plain.list(), [{ id, awake: true }]);

  const computer = await connect(id);
  assert.deepEqual([computer.platform, computer.home, computer.tmp], ["linux", "/root", "/tmp"]);
  await computer.files.writeFile("/work/note", "still here\n");
  assert.equal(await say(computer, "cat note; hostname; pwd"), "still here\na-1234\n/work");
  await plain.sleep(id);
  await computer.lost;
  assert.deepEqual(await plain.list(), [{ id, awake: false }]);
  await assert.rejects(connect(id), /is not running/);

  await plain.wake(id);
  await plain.wake(id);
  const again = await connect(id);
  assert.equal(await again.files.readFile("/work/note", "utf8"), "still here\n");
  again.close();

  await plain.remove(id);
  await plain.remove(id);
  await plain.sleep(id);
  assert.deepEqual(await plain.list(), []);
  await assert.rejects(plain.wake(id), (error) => error instanceof MachineGoneError);
});

test("a container has its limits, and nothing of this computer's", { skip }, async () => {
  const id = await plain.make("b-1234", { signal, step });
  const { HostConfig: host, Mounts: mounts } = JSON.parse(execFileSync("docker", ["inspect", "--format", "{{json .}}", id], { encoding: "utf8" })) as {
    HostConfig: Record<string, unknown>;
    Mounts: unknown[];
  };
  assert.deepEqual([host.NanoCpus, host.Memory, host.PidsLimit, host.Privileged, host.CapDrop, host.SecurityOpt], [1e9, 0.5 * 1024 ** 3, 4096, false, ["ALL"], ["no-new-privileges"]]);
  assert.deepEqual(mounts, []);
  const computer = await connect(id);
  // What a package manager does: files for others, and work as someone else.
  await say(computer, "touch f && chown node f && chmod 4755 f && setpriv --reuid=node --regid=node --clear-groups id -un");
  assert.match(await say(computer, "env"), /^PATH=/m);
  assert.doesNotMatch(await say(computer, "env"), new RegExp(`${process.env.USER}|${process.env.HOME}`));
  computer.close();
  await plain.remove(id);
});

test("a container reaches what its gateway lets through, and nothing of this computer's", { skip }, async (t) => {
  let asked = 0;
  const server = createServer((_asked, response) => {
    asked++;
    response.end("of this computer");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    network = ["*"];
    server.close();
    server.closeAllConnections();
  });
  const { port } = server.address() as AddressInfo;
  // Written so that programs don't take it for the computer they are on.
  const home = "[::ffff:127.0.0.1]";

  const id = await plain.make("n-1234", { signal, step });
  let computer = await connect(id);
  const node = (program: string) => say(computer, `NODE_USE_ENV_PROXY=1 node -e '${program}'`);
  const fetched = () => node(`const why = (e) => (e.cause ? why(e.cause) : String(e)); fetch("http://${home}:${port}/").then((r) => r.text(), why).then(console.log)`);
  const dialled = (host: string) => node(`require("net").connect(${port}, "${host}").on("connect", () => console.log("connected")).on("error", (e) => console.log(e.code))`);

  assert.equal(await say(computer, "getent hosts n-1234 | cut -d' ' -f1"), "127.0.0.1");
  for (const [host, why] of [["host.docker.internal", "EAI_AGAIN"], ["192.168.65.254", "ENETUNREACH"], ["1.1.1.1", "ENETUNREACH"]] as const) assert.equal(await dialled(host), why, host);
  assert.match(await fetched(), /403/);
  assert.equal(asked, 0);
  network = ["::ffff:127.0.0.1"];
  assert.equal(await fetched(), "of this computer");

  // It has one again after it slept, and when someone in there ended it.
  await plain.sleep(id);
  await computer.lost;
  await plain.wake(id);
  computer = await connect(id);
  assert.equal(await fetched(), "of this computer");
  assert.equal(await say(computer, 'for it in /proc/[0-9]*; do [ "$(cat $it/comm 2>/dev/null)" = gateway ] && kill ${it#/proc/} && echo ended; done; true'), "ended");
  await new Promise((resolve) => setTimeout(resolve, 500));
  await plain.wake(id);
  assert.equal(await fetched(), "of this computer");
  assert.equal(asked, 3);
  computer.close();
  await plain.remove(id);
});

test("a container left from an attempt that was cut off makes room, and others' are never touched", { skip }, async () => {
  const other = dockerMachines({ home: `${HOME}/other`, settings: async () => ({ image: PLAIN }) });
  const theirs = await other.make("theirs-1234", { signal, step });
  try {
    await plain.make("c-1234", { signal, step });
    const second = await plain.make("c-1234", { signal, step });
    assert.deepEqual(await plain.list(), [{ id: second, awake: true }]);
    await plain.remove(second);
    await assert.rejects(plain.make("theirs-1234", { signal, step }), /is already in use/);
    assert.deepEqual(await other.list(), [{ id: theirs, awake: true }]);
    await assert.rejects(plain.make("d-1234", { signal: AbortSignal.abort(new Error("never mind")), step }), /never mind/);
  } finally {
    await other.remove(theirs);
  }
});

test("an image that can't be had says why", { skip }, async () => {
  const wrong = dockerMachines({ home: HOME, settings: async () => ({ image: "Nobody/Has/This" }) });
  await assert.rejects(wrong.make("e-1234", { signal, step }), /must be lowercase/);
  assert.deepEqual(await plain.list(), []);
});

test("package managers reach the web from the image that is built here, each in its own way", { skip }, async () => {
  const own = dockerMachines({ home: HOME, settings: async () => ({ cpus: 2, memoryGb: 1 }) });
  const id = await own.make("p-1234", { signal, step });
  const computer = await connect(id);
  // Projects often turn Corepack on themselves, which must not undo what the image did.
  await say(computer, "corepack enable");
  const project = async (name: string, manifest: object, line: string) => {
    await computer.files.mkdir(`/work/${name}`, { recursive: true });
    await computer.files.writeFile(`/work/${name}/package.json`, JSON.stringify(manifest));
    return say(computer, `${line} >&2 && node -p 'require("is-number")(5)'`, `/work/${name}`);
  };
  assert.equal(await project("npm", {}, "npm install is-number"), "true");
  assert.equal(await project("pnpm", {}, "pnpm add is-number"), "true");
  assert.equal(await project("yarn", {}, "yarn add is-number"), "true");
  assert.equal(await project("yarn-4", { packageManager: "yarn@4.9.1" }, "touch yarn.lock && echo 'nodeLinker: node-modules' > .yarnrc.yml && yarn add is-number"), "true");
  assert.equal(await say(computer, "node -e 1 2>&1"), "");
  computer.close();
  await own.remove(id);
});

test("a thread works in a container, and its branch comes home", { skip }, async (t: TestContext) => {
  const project = await repository(t);
  await writeFile(join(project, "sum.mjs"), "export const sum = (a, b) => a - b;\n");
  commit(project, "A sum");
  const home = await folder(t, "home");
  const events: MachineInfo[] = [];
  const plugin = machinesPlugin({ providers: [dockerMachines({ home: HOME, settings: async () => ({ cpus: 2, memoryGb: 1 }) })], limits: async () => ({ atOnce: 1, idleMs: 60_000, keepMs: 60_000 }) });
  await plugin.start!(pluginContext(home, { emit: (event) => events.push(event.data as MachineInfo) }));
  const threadId = "conversation_dddddddd-0000-4000-8000-000000000000";
  const mine: Workspace = { instanceId: "instance_1", projectRoot: project, root: project };
  try {
    const { root } = (await plugin.provision!({ project: mine, threadId, kind: "sandbox", title: "Fix the sum" }))!;
    const turn: Turn = { runId: "run_1", threadId, workspace: { ...mine, root, threadId } };
    await plugin.onTurnStart!(turn);
    const computer = await computerOf((await plugin.hands!(root, { signal }))!);
    assert.equal(events.at(-1)!.state, "awake");
    for (const program of ["git", "rg", "curl", "python3", "less", "ps", "pnpm"]) await say(computer, `command -v ${program}`);
    await computer.files.writeFile(`${root}/sum.mjs`, "export const sum = (a, b) => a + b;\n");
    assert.equal(await say(computer, `node -e 'import("./sum.mjs").then(({ sum }) => console.log(sum(2, 3)))'`, root), "5");
    await say(computer, 'git -c user.name=Mitt -c user.email=mitt@localhost commit --quiet --all --message "Fix the sum"', root);
    computer.close();
    const told = await plugin.onTurnEnd!({ ...turn, status: "completed" });
    assert.deepEqual(told, { branch: "mitt/fix-the-sum-dddd", revision: "mitt/fix-the-sum-dddd", commits: 1, files: 1, added: 1, removed: 1, uncommitted: false });
    assert.equal(run(project, "show", "mitt/fix-the-sum-dddd:sum.mjs"), "export const sum = (a, b) => a + b;");
  } finally {
    await plugin.stop!();
  }
});
