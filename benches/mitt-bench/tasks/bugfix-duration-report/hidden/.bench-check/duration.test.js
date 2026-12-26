import test from "node:test";
import assert from "node:assert/strict";
import { parseDuration } from "../src/duration.js";
import { totalHours } from "../src/timesheet.js";

test("parts add up", () => {
  assert.equal(parseDuration("1h30m"), 5_400_000);
  assert.equal(parseDuration("2m 15s"), 135_000);
  assert.equal(parseDuration("1h 1m 1s 1ms"), 3_661_001);
  assert.equal(parseDuration("1.5h30m"), 7_200_000);
  assert.equal(parseDuration("1M30S"), 90_000);
});

test("single units still parse", () => {
  assert.equal(parseDuration("2h"), 7_200_000);
  assert.equal(parseDuration("250ms"), 250);
  assert.equal(parseDuration("0.5s"), 500);
});

test("what is not a duration is still refused", () => {
  assert.throws(() => parseDuration(""), SyntaxError);
  assert.throws(() => parseDuration("1h30"), SyntaxError);
  assert.throws(() => parseDuration("h"), SyntaxError);
});

test("the timesheet adds compound durations", () => {
  assert.equal(totalHours([{ task: "a", spent: "1h30m" }, { task: "b", spent: "45m" }]), 2.25);
});
