import test from "node:test";
import assert from "node:assert/strict";
import { renderReport } from "../src/report.js";

test("one line per entry and a total", () => {
  assert.equal(renderReport([{ name: "bundle", bytes: 2048, ms: 1500 }]), "bundle: 2.0 KB in 1s\ntotal: 1s");
});
