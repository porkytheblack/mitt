import test from "node:test";
import assert from "node:assert/strict";
import { formatBytes, formatDuration } from "../src/index.js";

test("formats bytes", () => {
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(1536), "1.5 KB");
});

test("formats durations", () => {
  assert.equal(formatDuration(3723000), "1h 2m 3s");
  assert.equal(formatDuration(500), "0s");
});
