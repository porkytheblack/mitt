import test from "node:test";
import assert from "node:assert/strict";
import { median } from "../src/stats.js";

test("even counts, unsorted input", () => {
  assert.equal(median([10, 2, 8, 4]), 6);
  assert.equal(median([5, 1]), 3);
  assert.equal(median([-1, -3, 7, 1, 0, 2]), 0.5);
});

test("odd counts still work", () => {
  assert.equal(median([7]), 7);
  assert.equal(median([9, 1, 5, 3, 7]), 5);
});

test("the input is not reordered", () => {
  const input = [3, 1, 2, 0];
  median(input);
  assert.deepEqual(input, [3, 1, 2, 0]);
});

test("no values is still an error", () => {
  assert.throws(() => median([]), RangeError);
});
