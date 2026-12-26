import test from "node:test";
import assert from "node:assert/strict";
import { feedItem } from "../src/feed.js";

test("a short body is the whole summary", () => {
  assert.deepEqual(feedItem({ title: "Hi", body: "Short post." }), { title: "Hi", summary: "Short post." });
});
