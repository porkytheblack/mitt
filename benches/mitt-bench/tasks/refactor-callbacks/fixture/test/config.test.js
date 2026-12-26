import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../src/config.js";

const fixture = (name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

test("fills in the defaults", (t, done) => {
  loadConfig(fixture("minimal.json"), (error, config) => {
    assert.ifError(error);
    assert.deepEqual(config, { host: "127.0.0.1", port: 9000, logLevel: "info" });
    done();
  });
});

test("refuses a port that is not a number", (t, done) => {
  loadConfig(fixture("bad-port.json"), (error) => {
    assert.equal(error.message, "config: port must be an integer from 1 to 65535");
    done();
  });
});

test("refuses a file that is not JSON", (t, done) => {
  loadConfig(fixture("broken.json"), (error) => {
    assert.match(error.message, /is not valid JSON/);
    done();
  });
});

test("passes on a missing file's error", (t, done) => {
  loadConfig(fixture("missing.json"), (error) => {
    assert.equal(error.code, "ENOENT");
    done();
  });
});
