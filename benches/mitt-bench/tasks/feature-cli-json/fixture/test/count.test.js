import test from "node:test";
import assert from "node:assert/strict";
import { count } from "../src/count.js";

test("counts lines, words and characters", () => {
  assert.deepEqual(count("one two\nthree\n"), { lines: 2, words: 3, chars: 14 });
});

test("a last line without a newline is not counted as a line", () => {
  assert.deepEqual(count("a b"), { lines: 0, words: 2, chars: 3 });
});

test("characters, not bytes", () => {
  assert.equal(count("héllo wörld\n").chars, 12);
});
