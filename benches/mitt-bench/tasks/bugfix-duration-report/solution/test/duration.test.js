import test from "node:test";
import assert from "node:assert/strict";
import { parseDuration } from "../src/duration.js";

test("single units", () => {
  assert.equal(parseDuration("2h"), 7_200_000);
  assert.equal(parseDuration("15m"), 900_000);
  assert.equal(parseDuration("45s"), 45_000);
  assert.equal(parseDuration("250ms"), 250);
});

test("decimals, case and spacing", () => {
  assert.equal(parseDuration("1.5h"), 5_400_000);
  assert.equal(parseDuration(" 90 S "), 90_000);
});

test("several parts add up", () => {
  assert.equal(parseDuration("1h30m"), 5_400_000);
  assert.equal(parseDuration("2m 15s"), 135_000);
});

test("rejects what is not a duration", () => {
  assert.throws(() => parseDuration(""), SyntaxError);
  assert.throws(() => parseDuration("soon"), SyntaxError);
  assert.throws(() => parseDuration("5 parsecs"), SyntaxError);
});
