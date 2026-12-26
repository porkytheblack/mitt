import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, test } from "node:test";
import { isAlive } from "../src/index.js";
import { DaemonClient, ensureDaemon, stopDaemon } from "../src/client/index.js";
import { daemonPaths, readInfo } from "../src/state.js";

const script = fileURLToPath(new URL("./fixtures/fake-daemon.mjs", import.meta.url));
const started: number[] = [];
let home: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "daemon-process-"));
});
afterEach(async () => {
  for (const pid of started.splice(0)) if (isAlive(pid)) process.kill(pid, "SIGKILL");
  await rm(home, { recursive: true, force: true });
});

const start = async (takesToStop: number | "never") => {
  await ensureDaemon(home, { command: process.execPath, args: [script, home, String(takesToStop)], logFile: join(home, "daemon.log"), timeoutMs: 20_000 });
  const { pid } = (await readInfo(daemonPaths(home)))!;
  if (!started.includes(pid)) started.push(pid);
  return pid;
};

test("stopping waits until the process is over, so the next start is never refused", async () => {
  for (let round = 0; round < 3; round++) {
    const pid = await start(200);
    assert.deepEqual(await stopDaemon(home), { pid, gone: true });
    assert.equal(isAlive(pid), false);
    assert.equal(await readInfo(daemonPaths(home)), undefined);
  }
  assert.equal(new Set(started).size, 3);
  assert.equal(await stopDaemon(home), undefined);
});

test("one that doesn't go is named", async () => {
  const pid = await start("never");
  assert.deepEqual(await stopDaemon(home, { timeoutMs: 200 }), { pid, gone: false });
});

test("a start while the last one is on its way out waits for it", async () => {
  const first = await start(400);
  await (await DaemonClient.connect(home))!.stop();
  const second = await start(0);
  assert.notEqual(second, first);
  assert.equal(await readFile(join(home, "daemon.log"), "utf8"), "");
});

test("starting twice at once makes one daemon", async () => {
  const pids = await Promise.all([start(0), start(0)]);
  assert.equal(pids[0], pids[1]);
});

test("one that stops while starting, or never answers, is said to have", async () => {
  const launch = { command: process.execPath, logFile: join(home, "daemon.log") };
  await assert.rejects(ensureDaemon(home, { ...launch, args: ["-e", "process.exit(1)"] }), /stopped while starting; see .*daemon\.log/);
  // A process that holds the home and says nothing: this one.
  await writeFile(daemonPaths(home).lock, String(process.pid));
  await assert.rejects(ensureDaemon(home, { ...launch, args: ["-e", ""], timeoutMs: 300 }), new RegExp(`The daemon \\(pid ${process.pid}\\) didn't answer within`));
});
