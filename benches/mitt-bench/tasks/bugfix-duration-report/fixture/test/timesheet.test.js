import test from "node:test";
import assert from "node:assert/strict";
import { totalHours } from "../src/timesheet.js";

test("adds up the time spent", () => {
  assert.equal(totalHours([{ task: "review", spent: "2h" }, { task: "deploy", spent: "30m" }]), 2.5);
});
