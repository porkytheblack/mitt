import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Run } from "station-signal";
import { LastingQueue, forgetRuns } from "../src/history/lasting-queue.js";

const scratch = mkdtempSync(join(tmpdir(), "daemon-queue-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
let folders = 0;
const fresh = () => join(scratch, `${folders++}`);

const at = (seconds: number) => new Date(Date.UTC(2026, 0, 1) + seconds * 1_000);
const run = (id: string, about: Partial<Run> = {}): Run => ({ id, signalName: "coder", kind: "trigger", input: "{}", status: "pending", attempts: 0, maxAttempts: 1, timeout: 60_000, createdAt: at(0), ...about });
const claim = { stationId: "here", leaseToken: "token", leaseExpiresAt: at(100), claimedAt: at(10) };
const filesIn = (dir: string) => readdirSync(join(dir, "runs")).sort();

test("runs are as they were in the next process, times and all", async () => {
  const dir = fresh();
  const queue = await LastingQueue.open(dir);
  await queue.addRun(run("waits", { input: '{"message":"Next."}', nextRunAt: at(5) }));
  await queue.addRun(run("works"));
  await queue.addRun(run("ends"));
  await queue.addRun(run("stops"));
  await queue.claimRun("works", claim);
  await queue.claimRun("ends", claim);
  assert.equal(await queue.updateClaimedRun("ends", "token", { status: "completed", completedAt: at(20), output: '{"value":"Done."}' }), true);
  assert.equal(await queue.updateClaimedRun("works", "another's", { status: "completed" }), false);
  assert.equal(await queue.cancelRun("stops", at(30)), true);

  const next = await LastingQueue.open(dir);
  assert.deepEqual(await next.getRun("waits"), run("waits", { input: '{"message":"Next."}', nextRunAt: at(5) }));
  assert.deepEqual((await next.getRunsRunning()).map(({ id, attempts, startedAt }) => [id, attempts, startedAt]), [["works", 1, at(10)]]);
  const ended = (await next.getRun("ends"))!;
  assert.deepEqual([ended.status, ended.completedAt, ended.output], ["completed", at(20), '{"value":"Done."}']);
  assert.equal((await next.getRun("stops"))!.status, "cancelled");
  assert.equal(statSync(join(dir, "runs", "waits.json")).mode & 0o777, 0o600);
  assert.equal(statSync(join(dir, "runs")).mode & 0o777, 0o700);
  await assert.rejects(next.addRun(run("waits")), /already/);
});

test("a run keeps all it was asked until it has ended", async () => {
  const dir = fresh();
  const queue = await LastingQueue.open(dir);
  const input = JSON.stringify({ request: { agentId: "a", message: [{ type: "image", data: "x".repeat(100_000) }] } });
  await queue.addRun(run("one", { input }));
  await queue.claimRun("one", claim);
  assert.equal((await (await LastingQueue.open(dir)).getRun("one"))!.input, input);
  await queue.updateRun("one", { status: "failed", completedAt: at(20) });
  for (const kept of [await queue.getRun("one"), await (await LastingQueue.open(dir)).getRun("one")]) {
    const { request } = JSON.parse(kept!.input) as { request: { agentId: string; message: [{ data: string }] } };
    assert.deepEqual([request.agentId, request.message[0].data.length], ["a", 8_001]);
  }
});

test("the last hundred that ended are kept, and every one that hasn't", async () => {
  const dir = fresh();
  const queue = await LastingQueue.open(dir);
  await queue.addRun(run("waits"));
  for (let n = 0; n < 103; n++) {
    await queue.addRun(run(`run-${n}`));
    await queue.updateRun(`run-${n}`, { status: "completed", completedAt: at(n) });
  }
  assert.equal(filesIn(dir).length, 101);
  assert.deepEqual([await queue.getRun("run-2"), (await queue.getRun("run-3"))?.id, (await queue.getRun("waits"))?.id], [null, "run-3", "waits"]);
  assert.equal(await queue.purgeRuns(at(50), ["completed"]), 47);
  assert.equal(filesIn(dir).length, 54);
});

test("a lease that is renewed isn't written down", async () => {
  const dir = fresh();
  const queue = await LastingQueue.open(dir);
  await queue.addRun(run("one"));
  await queue.claimRun("one", claim);
  const before = readFileSync(join(dir, "runs", "one.json"), "utf8");
  assert.equal(await queue.renewRunLease("one", "token", at(200), at(50)), true);
  await queue.updateRun("one", { leaseExpiresAt: at(300) });
  assert.deepEqual((await queue.getRun("one"))!.leaseExpiresAt, at(300));
  assert.equal(readFileSync(join(dir, "runs", "one.json"), "utf8"), before);
});

test("a change that can't be written down hasn't happened", async () => {
  const dir = fresh();
  const queue = await LastingQueue.open(dir);
  await queue.addRun(run("one"));
  rmSync(join(dir, "runs"), { recursive: true });
  await assert.rejects(queue.claimRun("one", claim), /ENOENT/);
  await assert.rejects(queue.addRun(run("two")), /ENOENT/);
  assert.deepEqual(await queue.getRun("one"), run("one"));
  assert.equal(await queue.getRun("two"), null);
});

test("what a crash left half written, or isn't a run, is passed over", async () => {
  const dir = fresh();
  mkdirSync(join(dir, "runs"), { recursive: true });
  writeFileSync(join(dir, "runs", "one.json"), JSON.stringify(run("one")));
  writeFileSync(join(dir, "runs", "two.json.tmp"), '{"id":"tw');
  writeFileSync(join(dir, "runs", "three.json"), "not a run");
  writeFileSync(join(dir, "runs", "four.json"), JSON.stringify(run("../elsewhere")));
  const queue = await LastingQueue.open(dir);
  assert.deepEqual((await queue.listAllRuns()).map(({ id }) => id), ["one"]);
  assert.deepEqual(filesIn(dir), ["four.json", "one.json", "three.json"]);
});

test("the daemon removes the runs of a thread it deletes", async () => {
  const dir = fresh();
  const queue = await LastingQueue.open(dir);
  for (const id of ["one", "two"]) await queue.addRun(run(id, { status: "completed", completedAt: at(1) }));
  forgetRuns(dir, ["one", "unknown"]);
  assert.deepEqual(filesIn(dir), ["two.json"]);
  // The process that works the queue may still have a last word on it, and lets go of it as the next run ends.
  await queue.updateRun("one", { error: "stopped" });
  assert.deepEqual(filesIn(dir), ["two.json"]);
  await queue.addRun(run("three"));
  await queue.cancelRun("three", at(2));
  assert.deepEqual((await queue.listAllRuns()).map(({ id }) => id).sort(), ["three", "two"]);
  forgetRuns(fresh(), ["one"]);
});
