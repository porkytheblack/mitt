import test from "node:test";
import assert from "node:assert/strict";
import { compare, parse, satisfies } from "../src/semver.js";

test("parses versions and drops build metadata", () => {
  assert.deepEqual(parse("1.2.3"), { major: 1, minor: 2, patch: 3, prerelease: [] });
  assert.deepEqual(parse("v2.0.0-rc.1+build.5"), { major: 2, minor: 0, patch: 0, prerelease: ["rc", "1"] });
  assert.throws(() => parse("1.2"), TypeError);
  assert.throws(() => parse("01.2.3"), TypeError);
});

test("orders by major, minor and patch", () => {
  assert.equal(compare("1.2.3", "1.2.3"), 0);
  assert.equal(compare("1.2.3", "1.10.0"), -1);
  assert.equal(compare("2.0.0", "1.99.99"), 1);
});

test("a prerelease ranks below its release", () => {
  assert.equal(compare("1.0.0-alpha", "1.0.0"), -1);
  assert.equal(compare("1.0.0", "1.0.0-rc.1"), 1);
});

test("numeric prerelease identifiers compare as numbers", () => {
  assert.equal(compare("1.0.0-beta.2", "1.0.0-beta.11"), -1);
  assert.equal(compare("1.0.0-rc.10", "1.0.0-rc.9"), 1);
});

test("caret ranges", () => {
  assert.equal(satisfies("1.9.9", "^1.2.3"), true);
  assert.equal(satisfies("2.0.0", "^1.2.3"), false);
  assert.equal(satisfies("0.2.9", "^0.2.3"), true);
  assert.equal(satisfies("0.3.0", "^0.2.3"), false);
});

test("tilde ranges and comparator sets", () => {
  assert.equal(satisfies("1.2.9", "~1.2.3"), true);
  assert.equal(satisfies("1.3.0", "~1.2.3"), false);
  assert.equal(satisfies("1.4.0", ">=1.2.0 <1.5.0"), true);
  assert.equal(satisfies("1.5.0", ">=1.2.0 <1.5.0"), false);
});
