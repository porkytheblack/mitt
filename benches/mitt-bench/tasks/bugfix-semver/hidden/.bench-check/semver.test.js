import test from "node:test";
import assert from "node:assert/strict";
import { compare, satisfies } from "../src/semver.js";

test("the precedence chain from the semver spec, section 11", () => {
  const chain = ["1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.beta", "1.0.0-beta", "1.0.0-beta.2", "1.0.0-beta.11", "1.0.0-rc.1", "1.0.0"];
  for (let i = 0; i < chain.length; i++) {
    for (let j = 0; j < chain.length; j++) {
      assert.equal(compare(chain[i], chain[j]), Math.sign(i - j), `${chain[i]} against ${chain[j]}`);
    }
  }
});

test("numeric identifiers rank below alphanumeric ones, whatever their characters", () => {
  assert.equal(compare("1.0.0-1", "1.0.0--x"), -1);
  assert.equal(compare("1.0.0-999", "1.0.0-a"), -1);
  assert.equal(compare("1.0.0-x.7.z", "1.0.0-x.7"), 1);
});

test("build metadata does not affect precedence", () => {
  assert.equal(compare("1.0.0+build.1", "1.0.0+build.2"), 0);
  assert.equal(compare("1.0.0-rc.1+a", "1.0.0"), -1);
});

test("caret ranges below 1.0.0", () => {
  assert.equal(satisfies("0.2.3", "^0.2.3"), true);
  assert.equal(satisfies("0.2.10", "^0.2.3"), true);
  assert.equal(satisfies("0.3.0", "^0.2.3"), false);
  assert.equal(satisfies("0.0.3", "^0.0.3"), true);
  assert.equal(satisfies("0.0.4", "^0.0.3"), false);
  assert.equal(satisfies("1.0.0", "^0.9.0"), false);
});

test("caret ranges from 1.0.0", () => {
  assert.equal(satisfies("1.2.3", "^1.2.3"), true);
  assert.equal(satisfies("1.2.2", "^1.2.3"), false);
  assert.equal(satisfies("1.99.0", "^1.2.3"), true);
  assert.equal(satisfies("2.0.0", "^1.2.3"), false);
});

test("tilde, exact and comparator sets are unchanged", () => {
  assert.equal(satisfies("1.2.3", "1.2.3"), true);
  assert.equal(satisfies("1.2.4", "=1.2.3"), false);
  assert.equal(satisfies("0.2.5", "~0.2.3"), true);
  assert.equal(satisfies("0.3.0", "~0.2.3"), false);
  assert.equal(satisfies("1.2.3", ">1.2.3"), false);
  assert.equal(satisfies("1.2.3", "<=1.2.3"), true);
  assert.equal(satisfies("2.1.0", ">=2.0.0 <3.0.0"), true);
});
