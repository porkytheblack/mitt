import test from "node:test";
import assert from "node:assert/strict";
import { memoize } from "../src/memo.js";

function counted(fn) {
  const wrapped = (argument) => {
    wrapped.calls++;
    return fn(argument);
  };
  wrapped.calls = 0;
  return wrapped;
}

test("calls the function once per argument", () => {
  const square = counted((n) => n * n);
  const memo = memoize(square);
  assert.equal(memo(3), 9);
  assert.equal(memo(3), 9);
  assert.equal(memo(4), 16);
  assert.equal(square.calls, 2);
});

test("forgets the least recently used argument", () => {
  const double = counted((n) => n * 2);
  const memo = memoize(double, 2);
  memo(1);
  memo(2);
  memo(1);
  memo(3);
  memo(1);
  assert.equal(double.calls, 3);
  memo(2);
  assert.equal(double.calls, 4);
});
