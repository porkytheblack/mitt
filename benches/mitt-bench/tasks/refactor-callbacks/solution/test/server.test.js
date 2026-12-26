import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { describeServer } from "../src/server.js";

const fixture = (name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

test("describes the server", async () => {
  assert.deepEqual(await describeServer(fixture("debug.json")), { url: "http://0.0.0.0:3000/", verbose: true });
});

test("passes on config errors", async () => {
  await assert.rejects(describeServer(fixture("bad-port.json")), /^Error: config: port/);
});
