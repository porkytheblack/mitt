import test from "node:test";
import assert from "node:assert/strict";
import { capitalize, truncate } from "../src/index.js";

test("capitalize upper-cases the first letter", () => {
  assert.equal(capitalize("hello world"), "Hello world");
});

test("truncate leaves short text alone", () => {
  assert.equal(truncate("short", 10), "short");
});

test("truncate marks a cut with an ellipsis", () => {
  assert.ok(truncate("a sentence that goes on", 10).endsWith("…"));
});
