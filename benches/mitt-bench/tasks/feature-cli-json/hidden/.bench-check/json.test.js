import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const wc = fileURLToPath(new URL("../bin/wc.js", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "wc-check-"));
writeFileSync(join(dir, "a.txt"), "alpha beta\ngamma\n");
writeFileSync(join(dir, "b.txt"), "δέλτα\n\nepsilon zeta eta\n");
const run = (...args) => spawnSync(process.execPath, [wc, ...args], { cwd: dir, encoding: "utf8" });

const A = { path: "a.txt", lines: 2, words: 3, chars: 17 };
const B = { path: "b.txt", lines: 3, words: 4, chars: 24 };

test("--json prints one array, an object per file in order, and no total", () => {
  const result = run("--json", "a.txt", "b.txt");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), [A, B]);
});

test("--json may come after the files", () => {
  const result = run("b.txt", "a.txt", "--json");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), [B, A]);
});

test("--json with one file is still an array", () => {
  const result = run("a.txt", "--json");
  assert.deepEqual(JSON.parse(result.stdout), [A]);
});

test("without --json the table is unchanged", () => {
  const result = run("a.txt", "b.txt");
  assert.equal(result.status, 0);
  assert.equal(result.stdout, " 2  3 17 a.txt\n 3  4 24 b.txt\n 5  7 41 total\n");
});

test("errors are reported as before", () => {
  const missing = run("--json", "a.txt", "missing.txt");
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /missing\.txt: no such file/);
  const unknown = run("--json", "--yaml", "a.txt");
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /unknown option --yaml/);
});
