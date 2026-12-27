import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { Pool } from "../src/plugins/machines/pool.js";

const never = new AbortController().signal;

/** A pool that writes down what happens to the ones in it. */
function watched({ atOnce, idleMs = 60_000 }: { atOnce: number; idleMs?: number }) {
  const log: string[] = [];
  const awake = new Set<string>();
  let most = 0;
  const pool = new Pool({
    sleep: async (key) => {
      await sleep(5);
      log.push(`${key} sleeps`);
      awake.delete(key);
    },
    waits: (key) => log.push(`${key} waits`),
  });
  pool.limits = { atOnce, idleMs };
  const use = (key: string, signal = never) =>
    pool.use(
      key,
      async () => {
        if (awake.has(key)) return;
        // It counts from here on: one that is on its way takes up as much.
        awake.add(key);
        most = Math.max(most, awake.size);
        await sleep(5);
        log.push(`${key} wakes`);
      },
      signal,
    );
  return { pool, log, use, most: () => most };
}

test("one that is awake is used by several, and woken once", async () => {
  const { pool, log, use } = watched({ atOnce: 1 });
  const [one, two] = await Promise.all([use("a"), use("a")]);
  assert.deepEqual(log, ["a wakes"]);
  one();
  one();
  assert.ok(pool.isUsed("a"), "giving back twice counts once");
  two();
  assert.deepEqual([pool.isAwake("a"), pool.isUsed("a")], [true, false]);
});

test("the one that has been idle the longest makes room", async () => {
  const { log, use } = watched({ atOnce: 2 });
  const [a, b] = [await use("a"), await use("b")];
  b();
  await sleep(5);
  a();
  await use("c");
  assert.deepEqual(log, ["a wakes", "b wakes", "c waits", "b sleeps", "c wakes"]);
});

test("while all are used the next ones wait their turn, and never are more awake than may be", async () => {
  const { log, use, most } = watched({ atOnce: 2 });
  const [a, b] = [await use("a"), await use("b")];
  const waiting = ["c", "d", "e"].map((key) => use(key).then((done) => (log.push(`${key} has it`), done)));
  await sleep(20);
  assert.deepEqual(log.splice(0), ["a wakes", "b wakes", "c waits", "d waits", "e waits"]);
  a();
  const c = await waiting[0]!;
  assert.deepEqual(log.splice(0), ["a sleeps", "c wakes", "c has it"]);
  b();
  c();
  (await waiting[1]!)();
  (await waiting[2]!)();
  assert.deepEqual(log.filter((line) => line.endsWith("has it")), ["d has it", "e has it"]);
  assert.equal(most(), 2);
});

test("one that nobody waits for any more takes no place", async () => {
  const { pool, log, use } = watched({ atOnce: 1 });
  const a = await use("a");
  const gone = new AbortController();
  const first = use("b", gone.signal);
  const second = use("c");
  await sleep(5);
  gone.abort(new Error("changed my mind"));
  await assert.rejects(first, /changed my mind/);
  a();
  (await second)();
  assert.equal(pool.isAwake("b"), false);
  assert.ok(!log.includes("b wakes"));
  await assert.rejects(use("d", AbortSignal.abort(new Error("too late"))), /too late/);
});

test("one that can't be woken gives its place back, and one that is used by others keeps it", async () => {
  const { pool, use } = watched({ atOnce: 1 });
  const fails = () => Promise.reject(new Error("won't wake"));
  await assert.rejects(pool.use("a", fails, never), /won't wake/);
  assert.equal(pool.isAwake("a"), false);
  const b = await use("b");
  await assert.rejects(pool.use("b", fails, never), /won't wake/);
  assert.deepEqual([pool.isAwake("b"), pool.isUsed("b")], [true, true]);
  b();
  assert.equal(pool.isUsed("b"), false);
});

test("one that nobody uses goes to sleep after a while, one that is used doesn't", async () => {
  const { pool, log, use } = watched({ atOnce: 2, idleMs: 30 });
  const a = await use("a");
  (await use("b"))();
  await sleep(80);
  assert.deepEqual(log, ["a wakes", "b wakes", "b sleeps"]);
  assert.ok(pool.isAwake("a"));
  assert.equal(await pool.rest("a"), false, "it is used");
  a();
  assert.equal(await pool.rest("a"), true);
  assert.equal(await pool.rest("a"), true, "it sleeps already");
  assert.deepEqual(log.slice(3), ["a sleeps"]);
});

test("one that was found awake counts, and rests like any other", async () => {
  const { pool, log, use } = watched({ atOnce: 1 });
  pool.found("left behind");
  assert.ok(pool.isAwake("left behind"));
  await use("a");
  assert.deepEqual(log, ["a waits", "left behind sleeps", "a wakes"]);
});

test("stopping puts all to sleep", async () => {
  const { pool, log, use } = watched({ atOnce: 3 });
  await use("a");
  (await use("b"))();
  await pool.stop();
  assert.deepEqual(log.slice(2).sort(), ["a sleeps", "b sleeps"]);
});
