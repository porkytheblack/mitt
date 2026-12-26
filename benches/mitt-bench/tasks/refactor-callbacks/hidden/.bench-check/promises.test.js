import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../src/config.js";
import { describeServer } from "../src/server.js";

const dir = mkdtempSync(join(tmpdir(), "config-check-"));
const file = (name, text) => {
  writeFileSync(join(dir, name), text);
  return join(dir, name);
};
const defaults = file("defaults.json", "{}");
const custom = file("custom.json", '{ "host": "example.test", "port": 443, "logLevel": "debug" }');
const badLevel = file("bad-level.json", '{ "logLevel": "loud" }');
const badPort = file("bad-port.json", '{ "port": 70000 }');
const notJson = file("not-json.json", "port = 80");
const missing = join(dir, "missing.json");

test("both take only a path and return a promise", () => {
  assert.equal(loadConfig.length, 1);
  assert.equal(describeServer.length, 1);
  const loading = loadConfig(defaults);
  assert.ok(loading instanceof Promise);
  return loading;
});

test("loadConfig resolves with the defaults filled in", async () => {
  assert.deepEqual(await loadConfig(defaults), { host: "127.0.0.1", port: 8080, logLevel: "info" });
  assert.deepEqual(await loadConfig(custom), { host: "example.test", port: 443, logLevel: "debug" });
});

test("loadConfig rejects with the same errors as before", async () => {
  await assert.rejects(loadConfig(badPort), { message: "config: port must be an integer from 1 to 65535" });
  await assert.rejects(loadConfig(badLevel), { message: "config: logLevel must be one of debug, info, warn, error" });
  await assert.rejects(loadConfig(notJson), { message: `config: ${notJson} is not valid JSON` });
  await assert.rejects(loadConfig(missing), { code: "ENOENT" });
});

test("describeServer resolves with the description and rejects with config errors", async () => {
  assert.deepEqual(await describeServer(custom), { url: "http://example.test:443/", verbose: true });
  assert.deepEqual(await describeServer(defaults), { url: "http://127.0.0.1:8080/", verbose: false });
  await assert.rejects(describeServer(badPort), { message: "config: port must be an integer from 1 to 65535" });
});

test("the describe command still works", () => {
  const bin = fileURLToPath(new URL("../bin/describe.js", import.meta.url));
  const ok = spawnSync(process.execPath, [bin, custom], { encoding: "utf8" });
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout, "http://example.test:443/ (verbose)\n");
  const bad = spawnSync(process.execPath, [bin, badLevel], { encoding: "utf8" });
  assert.equal(bad.status, 1);
  assert.equal(bad.stderr, "config: logLevel must be one of debug, info, warn, error\n");
});
