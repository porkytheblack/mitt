import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { agentsComputer } from "../src/project/computer.js";
import { runShell, startBackground } from "../src/project/shell.js";
import { BackgroundCommands, bashOutputTool, bashTool } from "../agents/coder/tools/shell.js";
import { Workspace } from "../src/project/workspace.js";

const dir = await mkdtemp(join(tmpdir(), "mitt-shell-"));
after(() => rm(dir, { recursive: true, force: true }));
const here = { root: dir, computer: agentsComputer };

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function gone(pid: number): Promise<boolean> {
  for (let i = 0; i < 40; i++) {
    if (!alive(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

describe("runShell", () => {
  test("what a command leaves running in the background stops when it ends, and the result says so", async () => {
    const pidFile = join(dir, "server.pid");
    const result = await runShell(here, `(sleep 30 > /dev/null 2>&1 & echo $! > ${pidFile}); echo started`);
    assert.equal(result.exitCode, 0);
    assert.equal(result.leftRunning, true);
    const pid = Number(await readFile(pidFile, "utf8"));
    assert.ok(await gone(pid), "the background sleep was stopped with its command");
  });

  test("a command that cleans up after itself leaves nothing to report", async () => {
    const result = await runShell(here, "sleep 30 > /dev/null 2>&1 & pid=$!; kill $pid; wait $pid 2>/dev/null; echo done");
    assert.equal(result.output.trim(), "done");
    assert.equal(result.leftRunning, false);
  });

  test("an ordinary command leaves nothing running", async () => {
    const result = await runShell(here, "echo hi | tr a-z A-Z");
    assert.equal(result.output.trim(), "HI");
    assert.equal(result.leftRunning, false);
  });

  test("one that takes too long, or that the person stops, ends with all it started", async () => {
    const slow = await runShell(here, "echo first; sleep 30", { timeoutMs: 300 });
    assert.deepEqual([slow.timedOut, slow.aborted, slow.exitCode, slow.output], [true, false, null, "first\n"]);
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 200);
    const stopped = await runShell(here, "sleep 30", { signal: stop.signal });
    assert.deepEqual([stopped.timedOut, stopped.aborted, stopped.exitCode], [false, true, null]);
    assert.equal((await runShell(here, "sleep 30", { signal: AbortSignal.abort() })).aborted, true, "also when it was stopped before it began");
  });

  test("of a long output the start and the end are kept", async () => {
    const { output, truncated } = await runShell(here, "seq 1 5000", { maxOutput: 100 });
    assert.equal(truncated, true);
    assert.match(output, /^1\n2\n3\n[\s\S]*\n\n… \d+ characters cut …\n\n[\s\S]*\n4999\n5000\n$/);
    assert.ok(output.length < 160, output);
  });

  test("a folder that isn't there is said like a command that failed", async () => {
    const result = await runShell({ ...here, root: join(dir, "gone") }, "true");
    assert.equal(result.exitCode, 127);
    assert.match(result.output, /ENOENT/);
  });
});

describe("background commands", () => {
  test("one keeps running, its output waits to be read, and stopping it stops what it started", async () => {
    const pidFile = join(dir, "child.pid");
    const job = await startBackground(here, `sleep 60 & echo $! > ${pidFile}; echo ready; while true; do echo tick; sleep 0.2; done`);
    await new Promise((resolve) => setTimeout(resolve, 700));
    const first = job.read();
    assert.equal(first.running, true);
    assert.match(first.output, /^ready\ntick/);
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.doesNotMatch(job.read().output, /ready/, "what was read isn't read again");
    const child = Number(await readFile(pidFile, "utf8"));
    await job.stop();
    assert.equal(job.running, false);
    assert.ok(await gone(child), "what it started went with it");
  });

  test("bash starts one with background: true, bash_output reads and stops it, and the run's end stops the rest", async () => {
    const ws = await Workspace.open(dir);
    const commands = new BackgroundCommands();
    const bash = bashTool(ws, { permission: { bash: { "*": "allow" } } }, undefined, commands);
    const output = bashOutputTool(commands);
    const call = <I>(tool: { do: (input: I, ...rest: never[]) => unknown }, input: I) => tool.do(input) as Promise<{ status: string; data: unknown; message?: string }>;

    const started = await call(bash, { command: "echo listening; sleep 60", background: true });
    assert.equal(started.status, "success", started.message);
    assert.match(String(started.data), /listening[\s\S]*running in the background as bg1/);
    const quick = await call(bash, { command: "echo done", background: true });
    assert.match(String(quick.data), /done\n\[exit code 0\]$/, "one that exits at once just reports");
    const failing = await call(bash, { command: "echo broken >&2; exit 3", background: true });
    assert.equal(failing.status, "error");

    const read = await call(output, { id: "bg1" });
    assert.match(String(read.data), /\(nothing new\)\n\[running\]$/);
    const stopped = await call(output, { id: "bg1", stop: true });
    assert.match(String(stopped.data), /\[stopped\]$/);
    assert.equal((await call(output, { id: "bg9" })).status, "error");

    const later = await call(bash, { command: "sleep 60", background: true });
    assert.match(String(later.data), /bg4/);
    await commands.stopAll();
    assert.equal(commands.get("bg4")?.running, false);
  });
});
