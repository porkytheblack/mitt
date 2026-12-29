import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { callsPlugin } from "../src/plugins/calls/index.js";

const harness = (waitMs?: number) => {
  const plugin = callsPlugin({ waitMs });
  const call = <T>(method: string, callUid: unknown, signal = new AbortController().signal) => plugin.methods![method]!({ threadId: "t1", callUid }, { signal }) as Promise<T>;
  return {
    stop: (callUid: unknown) => call<{ stopping: boolean }>("stop", callUid),
    stopped: (callUid: unknown, signal?: AbortSignal) => call<{ stopped: boolean }>("stopped", callUid, signal),
  };
};

test("a run hears that one of its calls is stopped, and of no other", async () => {
  const { stop, stopped } = harness();
  const [first, second] = [stopped("a"), stopped("b")];
  assert.deepEqual(await stop("a"), { stopping: true });
  assert.deepEqual(await first, { stopped: true });
  assert.equal(await Promise.race([second, sleep(50, "waits")]), "waits");
  await stop("b");
  await second;
});

test("a run that asks again hears of a stop between its questions", async () => {
  const { stop, stopped } = harness(20);
  assert.deepEqual(await stopped("a"), { stopped: false });
  assert.deepEqual(await stop("a"), { stopping: true });
  assert.deepEqual(await stopped("a"), { stopped: true });
});

test("a call nobody asks after can't be stopped, nor one that is over", async () => {
  const { stop, stopped } = harness();
  assert.deepEqual(await stop("a"), { stopping: false });
  const over = new AbortController();
  const asked = stopped("a", over.signal);
  over.abort();
  assert.deepEqual(await asked, { stopped: false });
  await sleep(10);
  assert.deepEqual(await stop("a"), { stopping: false });
  await assert.rejects(stop(3), /"callUid" must be/);
});
