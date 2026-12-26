import test from "node:test";
import assert from "node:assert/strict";
import { createUserCache } from "../src/user-cache.js";

function service() {
  const fetchUser = async (id) => {
    fetchUser.calls++;
    return { id, name: `user ${id}` };
  };
  fetchUser.calls = 0;
  return fetchUser;
}

test("a fresh user comes from memory", async () => {
  const fetchUser = service();
  const cache = createUserCache(fetchUser);
  assert.deepEqual(await cache.get(1), { id: 1, name: "user 1" });
  await cache.get(1);
  assert.equal(fetchUser.calls, 1);
});

test("a user is fetched again once it is stale", async () => {
  let clock = 0;
  const fetchUser = service();
  const cache = createUserCache(fetchUser, { ttlMs: 1000, now: () => clock });
  await cache.get(1);
  clock = 999;
  await cache.get(1);
  assert.equal(fetchUser.calls, 1);
  clock = 1000;
  await cache.get(1);
  assert.equal(fetchUser.calls, 2);
});

test("invalidate forgets a user", async () => {
  const fetchUser = service();
  const cache = createUserCache(fetchUser);
  await cache.get(1);
  cache.invalidate(1);
  await cache.get(1);
  assert.equal(fetchUser.calls, 2);
});

test("concurrent gets share one request", async () => {
  const fetchUser = service();
  const cache = createUserCache(fetchUser);
  await Promise.all([cache.get(1), cache.get(1), cache.get(1)]);
  assert.equal(fetchUser.calls, 1);
});

test("a failure is not remembered", async () => {
  let fail = true;
  const cache = createUserCache(async (id) => {
    if (fail) throw new Error("down");
    return { id };
  });
  await assert.rejects(cache.get(1), /down/);
  fail = false;
  assert.deepEqual(await cache.get(1), { id: 1 });
});
