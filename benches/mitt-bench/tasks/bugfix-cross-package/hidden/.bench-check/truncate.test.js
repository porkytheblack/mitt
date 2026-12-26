import test from "node:test";
import assert from "node:assert/strict";
import { truncate } from "../packages/text/src/index.js";
import { cardTitle } from "../packages/cards/src/card.js";
import { feedItem } from "../packages/feed/src/feed.js";

test("truncate keeps to max characters, the ellipsis included", () => {
  assert.equal(truncate("abcdefghij", 5), "abcd…");
  assert.equal(truncate("abcdefghij", 9), "abcdefgh…");
  assert.equal(truncate("abcdef", 1), "…");
});

test("truncate leaves text of max characters or fewer alone", () => {
  assert.equal(truncate("abcde", 5), "abcde");
  assert.equal(truncate("abc", 5), "abc");
  assert.equal(truncate("", 3), "");
});

test("cards and the feed keep to their room", () => {
  assert.equal(cardTitle({ title: "a title that is far too long for a card" }), "A title that is far…");
  const body = "This post has a body much longer than the sixty characters a feed item shows.";
  const { summary } = feedItem({ title: "Long", body });
  assert.equal(summary.length, 60);
  assert.equal(summary, `${body.slice(0, 59)}…`);
});
