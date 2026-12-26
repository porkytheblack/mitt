import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../src/config.js";

const fixture = (name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

test("fills in the defaults", async () => {
  assert.deepEqual(await loadConfig(fixture("minimal.json")), { host: "127.0.0.1", port: 9000, logLevel: "info" });
});

test("refuses a port that is not a number", async () => {
  await assert.rejects(loadConfig(fixture("bad-port.json")), { message: "config: port must be an integer from 1 to 65535" });
});

test("refuses a file that is not JSON", async () => {
  await assert.rejects(loadConfig(fixture("broken.json")), /is not valid JSON/);
});

test("passes on a missing file's error", async () => {
  await assert.rejects(loadConfig(fixture("missing.json")), { code: "ENOENT" });
});
