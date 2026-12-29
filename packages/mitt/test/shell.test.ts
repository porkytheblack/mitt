import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { agentsComputer } from "../src/project/computer.js";
import { runShell } from "../src/project/shell.js";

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
