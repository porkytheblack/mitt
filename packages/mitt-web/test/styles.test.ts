import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";

test("endless animations are left paused, for the page to move on (useEndlessMotion)", async () => {
  const styles = new URL("../app/styles/", import.meta.url);
  let endless = 0;
  for (const name of await readdir(styles)) {
    const css = await readFile(new URL(name, styles), "utf8");
    for (const [animation] of css.matchAll(/animation:[^;]*\binfinite\b[^;]*;/g)) {
      assert.match(animation, /\bpaused;$/, `${name}: ${animation}`);
      endless++;
    }
  }
  assert.ok(endless > 0);
});
