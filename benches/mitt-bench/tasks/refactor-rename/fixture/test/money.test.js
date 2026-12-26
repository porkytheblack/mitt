import test from "node:test";
import assert from "node:assert/strict";
import { fmtPrice } from "../src/money.js";

test("formats dollars with thousands separators", () => {
  assert.equal(fmtPrice(123456789), "$1,234,567.89");
  assert.equal(fmtPrice(-5), "-$0.05");
  assert.equal(fmtPrice(1000, "EUR"), "EUR 10.00");
});
