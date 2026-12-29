import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { followOn, listedFor, NEW_FOLDER } from "../lib/start";
import type { Project } from "../lib/types";

const project = (name: string, made?: true): Project => ({ id: name, name, root: `/home/ada/${name}`, ...(made ? { made } : {}), agent: { context: {} } });
const shop = project("shop");
const cafe = project("a-page-for-a-cafe", true);

describe("where the next session starts", () => {
  test("in the project of the latest one", () => {
    assert.deepEqual(followOn(shop), { id: "shop", name: "shop", root: "/home/ada/shop" });
  });

  test("in a new folder after one that had a folder of its own, and when there was none", () => {
    assert.equal(followOn(cafe), NEW_FOLDER);
    assert.equal(followOn(undefined), NEW_FOLDER);
  });
});

describe("the projects to choose from", () => {
  const names = (query: string, chosen?: string) => listedFor([shop, cafe], query, chosen).map(({ name }) => name);

  test("folders made for a session are there when looked for, or chosen", () => {
    assert.deepEqual(names(""), ["shop"]);
    assert.deepEqual(names(" Cafe page"), ["a-page-for-a-cafe"]);
    assert.deepEqual(names("", cafe.root), ["shop", "a-page-for-a-cafe"]);
  });
});
