import test from "node:test";
import assert from "node:assert/strict";
import * as money from "../src/money.js";
import * as api from "../src/index.js";
import { renderInvoice } from "../src/invoice.js";
import { cartLine } from "../src/cart.js";

test("formatPrice is exported and fmtPrice is gone", () => {
  assert.equal(typeof money.formatPrice, "function");
  assert.equal("fmtPrice" in money, false);
  assert.equal(typeof api.formatPrice, "function");
  assert.equal("fmtPrice" in api, false);
});

test("behaviour is unchanged", () => {
  assert.equal(money.formatPrice(100000), "$1,000.00");
  assert.equal(money.formatPrice(7, "GBP"), "GBP 0.07");
  assert.equal(cartLine({ name: "cup", cents: 250, qty: 3 }), "3 × cup @ $2.50");
  assert.equal(renderInvoice([{ name: "cup", cents: 250, qty: 3 }], "EUR"), "3 × cup @ $2.50\nTotal: EUR 7.50");
});
