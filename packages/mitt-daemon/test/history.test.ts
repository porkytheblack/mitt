import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { MemoryObservabilityAdapter, type FoundryRun, type FoundryRuntime } from "glove-foundry";
import { FileEventLog } from "../src/history/event-log.js";
import { RunHistory } from "../src/history/run-history.js";

const scratch = mkdtempSync(join(tmpdir(), "daemon-history-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
let files = 0;
const fileIn = (name: string) => join(scratch, `${files++}-${name}`);

const tool = (n: number) => ({ type: `tool.${n}`, category: "tool" as const, agent: "a", runId: "r", data: { n } });
const delta = (text: string) => ({ type: "agent.text_delta", category: "model" as const, agent: "a", runId: "r", data: { text } });

test("the event log keeps what happened across a restart, but not the model's stream", () => {
  const file = fileIn("events.jsonl");
  const log = FileEventLog.open({ file });
  log.append(tool(1));
  log.append(delta("hel"));
  log.append(tool(2));
  log.append(delta("lo"));
  assert.deepEqual(log.list().map((event) => event.sequence), [1, 2, 3, 4], "live, it lists both, in order");
  log.close();

  const again = FileEventLog.open({ file });
  assert.deepEqual(again.list().map((event) => [event.sequence, event.type]), [[1, "tool.1"], [3, "tool.2"]]);
  const next = again.append(tool(3));
  assert.equal(next.sequence, 5, "numbering goes on past the events it didn't keep");
  assert.deepEqual(again.list({ after: 3 }).map((event) => event.sequence), [5]);
  again.close();
  assert.equal(statSync(file).mode & 0o777, 0o600);
});

test("a crash mid-write loses that line only, and numbering still goes on", async () => {
  const file = fileIn("events.jsonl");
  const log = FileEventLog.open({ file });
  log.append(tool(1));
  log.append(delta("streamed"));
  // The highest number given out is saved within a second, closed or not.
  await new Promise((resolve) => setTimeout(resolve, 1_200));
  appendFileSync(file, '{"id":"torn","seque');

  const again = FileEventLog.open({ file });
  assert.deepEqual(again.list().map((event) => event.sequence), [1]);
  assert.equal(again.append(tool(2)).sequence, 3);
  again.close();
  const reopened = FileEventLog.open({ file });
  assert.deepEqual(reopened.list().map((event) => event.sequence), [1, 3], "what came after the torn line reads back");
  reopened.close();
});

test("the event log keeps the newest events within its limits, in count and in size", () => {
  const file = fileIn("events.jsonl");
  const log = FileEventLog.open({ file, maxEvents: 5 });
  for (let n = 1; n <= 23; n++) log.append(tool(n));
  assert.deepEqual(log.list().map((event) => event.sequence), [19, 20, 21, 22, 23]);
  assert.ok(readFileSync(file, "utf8").trim().split("\n").length <= 11, "the file holds at most twice what is kept, and a mark");
  log.close();
  assert.deepEqual(FileEventLog.open({ file, maxEvents: 5 }).list().map((event) => event.sequence), [19, 20, 21, 22, 23]);

  const sized = fileIn("events.jsonl");
  const big = FileEventLog.open({ file: sized, maxBytes: 64 * 1024 });
  for (let n = 1; n <= 200; n++) big.append({ ...tool(n), data: { text: "x".repeat(2_000) } });
  big.close();
  assert.ok(statSync(sized).size <= 64 * 1024, `the file stays within its size (${statSync(sized).size} bytes)`);
  const kept = FileEventLog.open({ file: sized, maxBytes: 64 * 1024 }).list({ limit: 5_000 });
  assert.equal(kept.at(-1)!.sequence, 200, "the newest are the ones kept");
});

test("listings filter and limit as Foundry's own log does", () => {
  const log = FileEventLog.open({ file: fileIn("events.jsonl") });
  for (let n = 1; n <= 4; n++) log.append({ ...tool(n), runId: n % 2 ? "odd" : "even" });
  log.append({ type: "run.started", category: "run", agent: "b", runId: "odd", data: {} });
  assert.deepEqual(log.list({ runId: "odd" }).map((event) => event.sequence), [1, 3, 5]);
  assert.deepEqual(log.list({ category: "run" }).map((event) => event.type), ["run.started"]);
  assert.deepEqual(log.list({ agent: "b" }).length, 1);
  assert.deepEqual(log.list({ limit: 2 }).map((event) => event.sequence), [4, 5]);
  const seen: number[] = [];
  const stop = log.subscribe((event) => seen.push(event.sequence));
  log.append(delta("x"));
  stop();
  log.append(delta("y"));
  assert.deepEqual(seen, [6]);
  log.clear();
  assert.deepEqual(log.list(), []);
  assert.equal(log.append(tool(9)).sequence, 8, "clearing keeps the numbering");
  log.close();
});

/** A runtime with an event log and the runs it is told about. */
function fakeRuntime(runs: FoundryRun[] = []) {
  const observability = new MemoryObservabilityAdapter();
  const runtime = {
    observability,
    getRun: async (id: string) => runs.find((run) => run.id === id) ?? null,
    listRuns: async () => runs,
  } as unknown as FoundryRuntime;
  const emit = (type: string, runId: string, data: Record<string, unknown> = {}) =>
    observability.append({ type, category: "run", agent: "coder", runId, data: { agentId: "agent-1", conversationId: "thread-1", ...data } });
  return { runtime, runs, emit };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

function foundryRun(id: string, message: unknown, status: FoundryRun["status"] = "running"): FoundryRun {
  return {
    id, agent: "coder", kind: "trigger", status, input: { message, conversationId: "thread-1" }, agentId: "agent-1", conversationId: "thread-1",
    attempts: 1, maxAttempts: 1, createdAt: "2026-12-24T10:00:00.000Z", startedAt: "2026-12-24T10:00:01.000Z",
  } as FoundryRun;
}

test("the run history records each run from its events, and keeps it across a restart", async () => {
  const file = fileIn("runs.jsonl");
  const history = RunHistory.open({ file });
  const live = [foundryRun("run-1", "Fix the sum."), foundryRun("run-2", [{ type: "text", text: "Look at this" }, { type: "image", data: "…" }])];
  const { runtime, emit } = fakeRuntime(live);
  const stop = history.watch(runtime);
  emit("run.dispatched", "run-1");
  emit("run.started", "run-1");
  emit("run.completed", "run-1");
  emit("run.dispatched", "run-2");
  emit("run.started", "run-2");
  emit("run.failed", "run-2", { error: "the model went away" });
  emit("run.started", "run-2");
  await settle();
  stop();
  history.close();

  const again = RunHistory.open({ file });
  const runs = await again.ofConversation("thread-1", fakeRuntime().runtime);
  assert.deepEqual(
    runs.map((run) => [run.id, run.status, run.message, run.error ?? null]),
    [
      ["run-1", "completed", "Fix the sum.", null],
      ["run-2", "failed", "Look at this", "the model went away"],
    ],
    "a late event doesn't reopen a run that ended",
  );
  assert.equal(runs[0]!.agentId, "agent-1");
  assert.equal(runs[0]!.createdAt, "2026-12-24T10:00:00.000Z", "when it was made comes from the runtime");
  assert.ok(runs[0]!.completedAt);
  assert.deepEqual(await again.ofConversation("thread-2", fakeRuntime().runtime), []);
  again.close();
});

test("a run the daemon was in the middle of is recorded as cut off; one the runtime still has is as it says", async () => {
  const file = fileIn("runs.jsonl");
  const history = RunHistory.open({ file });
  const { runtime, emit } = fakeRuntime([foundryRun("run-1", "x".repeat(9_000))]);
  history.watch(runtime);
  emit("run.dispatched", "run-1");
  emit("run.started", "run-1");
  await settle();
  const [record] = await history.ofConversation("thread-1", runtime);
  assert.equal(record!.message!.length, 8_000);
  assert.equal(record!.messageCut, true, "a long message keeps how it began, and says so");
  history.close();

  const again = RunHistory.open({ file });
  await again.settle(fakeRuntime().runtime);
  const [cut] = await again.ofConversation("thread-1", fakeRuntime().runtime);
  assert.equal(cut!.status, "failed");
  assert.equal(cut!.error, "The daemon stopped while this ran.");

  const waiting = foundryRun("run-3", "Next.", "pending");
  const [, pending] = await again.ofConversation("thread-1", fakeRuntime([waiting]).runtime);
  assert.deepEqual([pending!.id, pending!.status, pending!.message], ["run-3", "pending", "Next."], "a run not yet started is listed from the runtime");
  again.close();
});

test("after a restart, a run stands as the runtime has it, and one that ended stays as it was recorded", async () => {
  const file = fileIn("runs.jsonl");
  const history = RunHistory.open({ file });
  const { runtime, emit } = fakeRuntime([foundryRun("run-1", "x".repeat(9_000)), foundryRun("run-2", "Next."), foundryRun("run-3", "Then.")]);
  history.watch(runtime);
  for (const id of ["run-1", "run-2", "run-3"]) emit("run.started", id);
  emit("run.completed", "run-1");
  await settle();
  history.close();

  const again = RunHistory.open({ file });
  const failed = { ...foundryRun("run-3", "Then.", "failed"), error: "Foundry stopped while this run was at work." };
  // A queue that lasts keeps less of what an ended run was asked.
  const { runtime: next } = fakeRuntime([foundryRun("run-1", "x", "completed"), foundryRun("run-2", "Next.", "pending"), failed]);
  await again.settle(next);
  const runs = await again.ofConversation("thread-1", next);
  assert.deepEqual(runs.map(({ id, status, message, error }) => [id, status, message!.length, error]), [
    ["run-1", "completed", 8_000, undefined],
    ["run-2", "pending", 5, undefined],
    ["run-3", "failed", 5, "Foundry stopped while this run was at work."],
  ]);
  assert.equal(runs[0]!.messageCut, true);
  again.close();
});

test("a run that times out is recorded with why it ended", async () => {
  const file = fileIn("runs.jsonl");
  const history = RunHistory.open({ file });
  const { runtime, emit } = fakeRuntime([foundryRun("run-1", "Clone the page.")]);
  history.watch(runtime);
  emit("run.started", "run-1");
  // Foundry says it timed out, then that it failed: the first ends the record, and has no reason of its own.
  emit("run.timeout", "run-1");
  emit("run.failed", "run-1", { error: "Timed out after 3600000ms" });
  await settle();
  const [record] = await history.ofConversation("thread-1", fakeRuntime().runtime);
  assert.deepEqual([record!.status, record!.error], ["failed", "It ran past its time limit and was stopped."]);
  history.close();
});

test("the run history keeps the newest runs", async () => {
  const file = fileIn("runs.jsonl");
  const history = RunHistory.open({ file, maxRuns: 3 });
  const { runtime, emit } = fakeRuntime();
  history.watch(runtime);
  for (let n = 1; n <= 20; n++) {
    emit("run.dispatched", `run-${n}`);
    emit("run.completed", `run-${n}`);
  }
  await settle();
  assert.deepEqual((await history.ofConversation("thread-1", runtime)).map((run) => run.id), ["run-18", "run-19", "run-20"]);
  assert.ok(readFileSync(file, "utf8").trim().split("\n").length <= 12);
  history.close();
  assert.deepEqual((await RunHistory.open({ file, maxRuns: 3 }).ofConversation("thread-1", runtime)).map((run) => run.id), ["run-18", "run-19", "run-20"]);
});
