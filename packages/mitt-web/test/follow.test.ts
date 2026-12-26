import assert from "node:assert/strict";
import { test } from "node:test";
import { staysAtEnd } from "../lib/follow";

const at = (scrollTop: number, scrollHeight: number) => ({ scrollTop, scrollHeight, clientHeight: 600 });

test("the end is followed until the person goes up", () => {
  assert.equal(staysAtEnd(true, 1_000, at(1_400, 2_000)), true, "followed to the end");
  assert.equal(staysAtEnd(true, 1_000, at(1_400, 2_400)), true, "a card arrived before the scroll was told");
  assert.equal(staysAtEnd(true, 1_400, at(1_200, 2_000)), false, "they went up");
  assert.equal(staysAtEnd(true, 1_400, at(1_350, 2_000)), true, "only a little");
});

test("who went up is left there until they come back to the end", () => {
  assert.equal(staysAtEnd(false, 1_000, at(1_100, 2_000)), false, "part of the way back");
  assert.equal(staysAtEnd(false, 1_100, at(1_350, 2_000)), true);
});
