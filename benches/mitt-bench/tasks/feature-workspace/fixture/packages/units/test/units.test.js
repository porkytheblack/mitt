import test from "node:test";
import assert from "node:assert/strict";
import { formatBytes } from "../src/index.js";

test("formats bytes", () => {
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(1536), "1.5 KB");
});
