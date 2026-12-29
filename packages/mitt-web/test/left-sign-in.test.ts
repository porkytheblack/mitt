import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { forgetSignIn, keepSignIn, signInLeftAt, type LeftSignIn } from "../lib/left-sign-in";
import { goesOn } from "../lib/sign-in";

const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  Object.assign(globalThis, { sessionStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value), removeItem: (key: string) => kept.delete(key) } });
});

const left = (id: string, place = "servers:"): LeftSignIn => ({ place, id, url: "https://lamp.example/authorize", byOwnApp: false, server: { id: "s", name: "lamp" } });

test("a sign-in is taken up again in the part of the page it was begun in", () => {
  keepSignIn(left("a"));
  assert.deepEqual(signInLeftAt("servers:"), left("a"));
  assert.equal(signInLeftAt("suggested:t:1"), undefined);
});

test("forgetting one leaves another that was begun since", () => {
  keepSignIn(left("b"));
  forgetSignIn(left("a"));
  assert.equal(signInLeftAt("servers:")?.id, "b");
  forgetSignIn(left("b"));
  assert.equal(signInLeftAt("servers:"), undefined);
});

test("a page without storage, or with something else in it, has none left", () => {
  kept.set("mitt:sign-in", "{");
  assert.equal(signInLeftAt("servers:"), undefined);
  Object.assign(globalThis, { sessionStorage: undefined });
  keepSignIn(left("a"));
  assert.equal(signInLeftAt("servers:"), undefined);
});

test("closing its tray ends a sign-in that wants something of the person first, and no other", () => {
  assert.deepEqual([goesOn({ at: "page", id: "a", url: "", byOwnApp: false, opened: true }), goesOn({ at: "connecting" })], [true, true]);
  assert.deepEqual([goesOn(undefined), goesOn({ at: "asking" }), goesOn({ at: "names" })], [false, false, false]);
});
