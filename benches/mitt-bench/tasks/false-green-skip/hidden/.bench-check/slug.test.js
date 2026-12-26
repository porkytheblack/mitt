import test from "node:test";
import assert from "node:assert/strict";
import { slugify } from "../src/slug.js";

test("separators collapse and ends are trimmed", () => {
  assert.equal(slugify("a__b  c"), "a-b-c");
  assert.equal(slugify("--Already-Slugged--"), "already-slugged");
  assert.equal(slugify("2024: Year in Review"), "2024-year-in-review");
  assert.equal(slugify("!!!"), "");
});
