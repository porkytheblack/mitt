import test from "node:test";
import assert from "node:assert/strict";
import { slugify } from "../src/slug.js";

test("lower-cases words and joins them with dashes", () => {
  assert.equal(slugify("Hello World"), "hello-world");
});

test("collapses repeated separators and trims dashes", () => {
  assert.equal(slugify("  Rock & Roll -- Live!  "), "rock-roll-live");
});
