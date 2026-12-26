import test from "node:test";
import assert from "node:assert/strict";
import { formatPrice } from "../src/money.js";

test("formats dollars with thousands separators", () => {
  assert.equal(formatPrice(123456789), "$1,234,567.89");
  assert.equal(formatPrice(-5), "-$0.05");
  assert.equal(formatPrice(1000, "EUR"), "EUR 10.00");
});
