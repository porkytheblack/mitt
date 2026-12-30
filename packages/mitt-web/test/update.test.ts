import assert from "node:assert/strict";
import { test } from "node:test";
import { mayReload } from "../lib/update";

const AWAY = { hidden: true, open: false, files: 0, path: "/mitt" };

test("a page from before an update loads itself again only while nobody looks at it", () => {
  assert.equal(mayReload(AWAY), true);
  assert.equal(mayReload({ ...AWAY, hidden: false }), false);
});

test("and not while that would take something from the person", () => {
  assert.equal(mayReload({ ...AWAY, open: true }), false, "a tray is open");
  assert.equal(mayReload({ ...AWAY, files: 1 }), false, "files wait to be sent");
  assert.equal(mayReload({ ...AWAY, path: "/settings/servers" }), false, "something may be half filled in");
  assert.equal(mayReload({ ...AWAY, path: "/p/work/settings/servers" }), false, "in any profile");
  assert.equal(mayReload({ ...AWAY, path: "/p/work/mitt" }), true);
});
