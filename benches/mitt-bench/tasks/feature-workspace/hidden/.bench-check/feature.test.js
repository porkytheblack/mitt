import test from "node:test";
import assert from "node:assert/strict";
import { formatBytes, formatDuration } from "../packages/units/src/index.js";
import { renderReport } from "../packages/report/src/report.js";

test("formatDuration", () => {
  assert.equal(formatDuration(3723000), "1h 2m 3s");
  assert.equal(formatDuration(60000), "1m");
  assert.equal(formatDuration(3600000), "1h");
  assert.equal(formatDuration(3601999), "1h 1s");
  assert.equal(formatDuration(59999), "59s");
  assert.equal(formatDuration(500), "0s");
  assert.equal(formatDuration(0), "0s");
});

test("formatBytes is unchanged", () => {
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(1536), "1.5 KB");
});

test("the report uses formatDuration and ends with a total", () => {
  const entries = [{ name: "build", bytes: 2048, ms: 61000 }, { name: "test", bytes: 512, ms: 2500 }];
  assert.equal(renderReport(entries), "build: 2.0 KB in 1m 1s\ntest: 512 B in 2s\ntotal: 1m 3s");
  assert.equal(renderReport([]), "total: 0s");
});
