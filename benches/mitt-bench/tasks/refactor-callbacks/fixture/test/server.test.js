import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { describeServer } from "../src/server.js";

const fixture = (name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

test("describes the server", (t, done) => {
  describeServer(fixture("debug.json"), (error, server) => {
    assert.ifError(error);
    assert.deepEqual(server, { url: "http://0.0.0.0:3000/", verbose: true });
    done();
  });
});

test("passes on config errors", (t, done) => {
  describeServer(fixture("bad-port.json"), (error) => {
    assert.match(error.message, /^config: port/);
    done();
  });
});
