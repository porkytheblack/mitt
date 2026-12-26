import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const wc = fileURLToPath(new URL("../bin/wc.js", import.meta.url));
const fixtures = fileURLToPath(new URL("./fixtures/", import.meta.url));
const run = (...args) => spawnSync(process.execPath, [wc, ...args], { cwd: fixtures, encoding: "utf8" });

test("one file: one row", () => {
  const result = run("poem.txt");
  assert.equal(result.status, 0);
  assert.equal(result.stdout, " 4 14 71 poem.txt\n");
});

test("several files end with a total", () => {
  const result = run("poem.txt", "notes.txt");
  assert.equal(result.status, 0);
  assert.equal(result.stdout, " 4 14 71 poem.txt\n 2  3 14 notes.txt\n 6 17 85 total\n");
});

test("a missing file is an error", () => {
  const result = run("poem.txt", "missing.txt");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /missing\.txt: no such file/);
});

test("unknown options are refused", () => {
  const result = run("--yaml", "poem.txt");
  assert.equal(result.status, 2);
  assert.match(result.stderr, /unknown option --yaml/);
});

test("--json prints an object per file", () => {
  const result = run("notes.txt", "--json");
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), [{ path: "notes.txt", lines: 2, words: 3, chars: 14 }]);
});
