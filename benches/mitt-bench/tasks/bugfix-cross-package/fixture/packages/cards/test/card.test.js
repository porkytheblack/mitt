import test from "node:test";
import assert from "node:assert/strict";
import { cardTitle, renderCard } from "../src/card.js";

test("long titles are cut to 20 characters, ellipsis included", () => {
  const title = cardTitle({ title: "stainless steel water bottle, 750 ml" });
  assert.equal(title, "Stainless steel wat…");
  assert.equal(title.length, 20);
});

test("a title of exactly 20 characters is kept whole", () => {
  assert.equal(cardTitle({ title: "ceramic coffee mug 2" }), "Ceramic coffee mug 2");
});

test("a card shows the title and the price", () => {
  assert.equal(renderCard({ title: "tea", price: "$4" }), "Tea · $4");
});
