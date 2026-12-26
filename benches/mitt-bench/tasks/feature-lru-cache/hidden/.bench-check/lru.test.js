import test from "node:test";
import assert from "node:assert/strict";
import { LRUCache } from "../src/lru.js";

test("capacity must be a whole number of at least 1", () => {
  for (const bad of [0, -1, 1.5, Number.NaN, Infinity, "3", undefined]) assert.throws(() => new LRUCache(bad), RangeError, String(bad));
  assert.equal(new LRUCache(1).size, 0);
});

test("evicts the least recently set entry when full", () => {
  const cache = new LRUCache(2);
  cache.set("a", 1).set("b", 2).set("c", 3);
  assert.deepEqual(cache.keys(), ["b", "c"]);
  assert.equal(cache.get("a"), undefined);
  assert.equal(cache.size, 2);
});

test("get marks a key used, so another is evicted", () => {
  const cache = new LRUCache(2);
  cache.set("a", 1);
  cache.set("b", 2);
  assert.equal(cache.get("a"), 1);
  cache.set("c", 3);
  assert.deepEqual(cache.keys(), ["a", "c"]);
});

test("setting a stored key replaces its value, marks it used and evicts nothing", () => {
  const cache = new LRUCache(2);
  cache.set("a", 1);
  cache.set("b", 2);
  cache.set("a", 10);
  assert.equal(cache.size, 2);
  assert.deepEqual(cache.keys(), ["b", "a"]);
  cache.set("c", 3);
  assert.deepEqual(cache.keys(), ["a", "c"]);
  assert.equal(cache.get("a"), 10);
});

test("has, peek, keys and size do not count as uses", () => {
  const cache = new LRUCache(2);
  cache.set("a", 1);
  cache.set("b", 2);
  assert.equal(cache.has("a"), true);
  assert.equal(cache.peek("a"), 1);
  cache.keys();
  void cache.size;
  cache.set("c", 3);
  assert.equal(cache.has("a"), false);
  assert.equal(cache.peek("a"), undefined);
});

test("undefined is a value like any other", () => {
  const cache = new LRUCache(2);
  cache.set("u", undefined);
  assert.equal(cache.has("u"), true);
  assert.equal(cache.size, 1);
});

test("delete removes a key and says whether it was there", () => {
  const cache = new LRUCache(3);
  cache.set("a", 1).set("b", 2);
  assert.equal(cache.delete("a"), true);
  assert.equal(cache.delete("a"), false);
  assert.deepEqual(cache.keys(), ["b"]);
  cache.set("c", 3).set("d", 4);
  assert.deepEqual(cache.keys(), ["b", "c", "d"]);
});

test("a capacity of one keeps only the latest entry", () => {
  const cache = new LRUCache(1);
  cache.set(1, "one").set(2, "two");
  assert.deepEqual(cache.keys(), [2]);
});

test("keys are compared as a Map compares them", () => {
  const cache = new LRUCache(3);
  const key = {};
  cache.set(key, "object").set("1", "string").set(1, "number");
  assert.equal(cache.get(key), "object");
  assert.equal(cache.get("1"), "string");
  assert.equal(cache.get(1), "number");
  assert.equal(cache.get({}), undefined);
});
