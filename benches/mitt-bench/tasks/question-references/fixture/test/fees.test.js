import test from "node:test";
import assert from "node:assert/strict";
import { computeLateFee } from "../src/billing/fees.js";

test("no fee inside the grace period", () => {
  assert.equal(computeLateFee(10_000, 5), 0);
});
