import test from "node:test";
import assert from "node:assert/strict";
import { LRUCache } from "../src/lru.js";

test("refuses a capacity below 1", () => {
  assert.throws(() => new LRUCache(0), RangeError);
});

test("evicts the least recently used entry", () => {
  const cache = new LRUCache(2);
  cache.set("a", 1).set("b", 2);
  cache.get("a");
  cache.set("c", 3);
  assert.deepEqual(cache.keys(), ["a", "c"]);
});
