import test from "node:test";
import assert from "node:assert/strict";
import { renderInvoice } from "../src/invoice.js";

test("renders lines and a total", () => {
  const items = [{ name: "pen", cents: 150, qty: 2 }, { name: "pad", cents: 1999, qty: 1 }];
  assert.equal(renderInvoice(items), "2 × pen @ $1.50\n1 × pad @ $19.99\nTotal: $22.99");
});
