import test from "node:test";
import assert from "node:assert/strict";
import { createUserCache } from "../src/user-cache.js";
import { renderProfile } from "../src/profile.js";

/** A user service whose requests stay open until the test settles them. */
function controlledService() {
  const requests = [];
  const fetchUser = (id) =>
    new Promise((resolve, reject) => {
      requests.push({ id, resolve, reject });
    });
  return { fetchUser, requests };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test("concurrent gets for one user share one request", async () => {
  const { fetchUser, requests } = controlledService();
  const cache = createUserCache(fetchUser);
  const pending = [cache.get(42), cache.get(42), cache.get(42)];
  await tick();
  assert.equal(requests.length, 1);
  const user = { id: 42 };
  requests[0].resolve(user);
  const users = await Promise.all(pending);
  assert.ok(users.every((each) => each === user));
  assert.equal(await cache.get(42), user);
  assert.equal(requests.length, 1);
});

test("different users get their own requests", async () => {
  const { fetchUser, requests } = controlledService();
  const cache = createUserCache(fetchUser);
  const pending = [cache.get(1), cache.get(2), cache.get(1)];
  await tick();
  assert.deepEqual(requests.map((request) => request.id), [1, 2]);
  for (const request of requests) request.resolve({ id: request.id });
  assert.deepEqual((await Promise.all(pending)).map((user) => user.id), [1, 2, 1]);
});

test("a failed request is shared by the gets waiting on it, and not remembered", async () => {
  const { fetchUser, requests } = controlledService();
  const cache = createUserCache(fetchUser);
  const pending = [cache.get(7), cache.get(7)];
  await tick();
  assert.equal(requests.length, 1);
  const failure = new Error("user service unavailable");
  requests[0].reject(failure);
  for (const get of pending) await assert.rejects(get, (error) => error === failure);
  const retry = cache.get(7);
  await tick();
  assert.equal(requests.length, 2, "the get after a failure asks the service again");
  requests[1].resolve({ id: 7 });
  assert.deepEqual(await retry, { id: 7 });
});

test("a stale user is fetched again, once, however many ask", async () => {
  let clock = 0;
  const { fetchUser, requests } = controlledService();
  const cache = createUserCache(fetchUser, { ttlMs: 1000, now: () => clock });
  const first = cache.get(5);
  await tick();
  requests[0].resolve({ id: 5, version: 1 });
  await first;
  clock = 500;
  assert.deepEqual(await cache.get(5), { id: 5, version: 1 });
  clock = 2000;
  const again = [cache.get(5), cache.get(5)];
  await tick();
  assert.equal(requests.length, 2);
  requests[1].resolve({ id: 5, version: 2 });
  for (const get of again) assert.deepEqual(await get, { id: 5, version: 2 });
});

test("invalidate still forgets a user", async () => {
  const { fetchUser, requests } = controlledService();
  const cache = createUserCache(fetchUser);
  const first = cache.get(3);
  await tick();
  requests[0].resolve({ id: 3 });
  await first;
  cache.invalidate(3);
  const second = cache.get(3);
  await tick();
  assert.equal(requests.length, 2);
  requests[1].resolve({ id: 3 });
  await second;
});

test("a profile page makes one request", async () => {
  const { fetchUser, requests } = controlledService();
  const page = renderProfile(createUserCache(fetchUser), 9);
  await tick();
  assert.equal(requests.length, 1);
  requests[0].resolve({ name: "Ada", email: "ada@example.test" });
  assert.equal(await page, "<h1>Ada</h1>\n<aside>ada@example.test</aside>");
});
