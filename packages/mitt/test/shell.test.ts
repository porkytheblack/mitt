import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { runShell, startBackground } from "../src/project/shell.js";
import { BackgroundCommands, bashOutputTool, bashTool } from "../agents/coder/tools/shell.js";
import { Workspace } from "../src/project/workspace.js";

const dir = await mkdtemp(join(tmpdir(), "mitt-shell-"));
after(() => rm(dir, { recursive: true, force: true }));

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
    const result = await runShell(`(sleep 30 > /dev/null 2>&1 & echo $! > ${pidFile}); echo started`, { cwd: dir });
    assert.equal(result.exitCode, 0);
    assert.equal(result.leftRunning, true);
    const pid = Number(await readFile(pidFile, "utf8"));
    assert.ok(await gone(pid), "the background sleep was stopped with its command");
  });

  test("a command that cleans up after itself leaves nothing to report", async () => {
    const result = await runShell("sleep 30 > /dev/null 2>&1 & pid=$!; kill $pid; wait $pid 2>/dev/null; echo done", { cwd: dir });
    assert.equal(result.output.trim(), "done");
    assert.equal(result.leftRunning, false);
  });

  test("an ordinary command leaves nothing running", async () => {
    const result = await runShell("echo hi | tr a-z A-Z", { cwd: dir });
    assert.equal(result.output.trim(), "HI");
    assert.equal(result.leftRunning, false);
  });
});

describe("background commands", () => {
  test("one keeps running, its output waits to be read, and stopping it stops what it started", async () => {
    const pidFile = join(dir, "child.pid");
    const job = startBackground(`sleep 60 & echo $! > ${pidFile}; echo ready; while true; do echo tick; sleep 0.2; done`, { cwd: dir });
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
