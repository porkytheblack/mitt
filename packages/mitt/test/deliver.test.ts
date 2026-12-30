import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, beforeEach, describe, test } from "node:test";
import type { Delivery, Output } from "mitt-daemon/plugins/outputs";
import { RunResults } from "../agents/coder/results.js";
import { deliverTool } from "../agents/coder/tools/deliver.js";
import { Places } from "../src/project/places.js";
import { Workspace } from "../src/project/workspace.js";

/*
 * What the agent may hand over. It is never asked about, so nothing may leave
 * by it that reading would have asked about: what holds credentials, and what
 * isn't the session's at all.
 */

const base = await realpath(await mkdtemp(join(tmpdir(), "mitt-deliver-")));
after(() => rm(base, { recursive: true, force: true }));
const root = join(base, "project");
const files = {
  "project/.env": "API_KEY=hidden",
  "project/parts/shade.glb": "shade",
  "project/lamp/base.glb": "base",
  "project/lamp/textures/wood.png": "wood",
  "project/lamp/.env.local": "API_KEY=hidden",
  "project/lamp/certs/server.pem": "hidden",
  "project/lamp/node_modules/three/index.js": "",
  "project/keys/id_rsa": "hidden",
  "elsewhere/private.txt": "private",
  "scratch/render.png": "render",
  "scratch/site/index.html": '<link rel="stylesheet" href="styles.css?v=2"><img src=\'img/my%20cat.png\'><script src="https://cdn.example/x.js"></script><a href="#top">Up</a><a href="gone.html">Gone</a>',
  "scratch/site/styles.css": "",
  "scratch/site/img/my cat.png": "cat",
  "scratch/alone.html": '<h1>Hi</h1><img src="data:image/png;base64,AAAA"><a href="https://example.com">Out</a>',
  "uploads/sketch.png": "sketch",
};
const links = {
  "project/settings.txt": "project/.env",
  "project/lamp/settings.txt": "project/.env",
  "project/lamp/shade.glb": "project/parts/shade.glb",
  "project/lamp/private.txt": "elsewhere/private.txt",
  "project/lamp/parts": "project/parts",
  "project/lamp/gone.glb": "project/gone.glb",
  "project/away": "elsewhere",
  "scratch/token.txt": "project/.env",
};
for (const [path, text] of Object.entries(files)) {
  await mkdir(dirname(join(base, path)), { recursive: true });
  await writeFile(join(base, path), text);
}
for (const [path, target] of Object.entries(links)) await symlink(join(base, target), join(base, path));

/** What reached the daemon. */
let kept: Array<Omit<Delivery, "threadId" | "runId">> = [];
beforeEach(() => void (kept = []));
const results = new RunResults({
  expected: async () => [],
  async deliver(delivery) {
    kept.push(delivery);
    return { output: { name: delivery.name ?? "result", version: 1 } as Output, expects: [] };
  },
});
const places = new Places(await Workspace.open(root), [join(base, "scratch"), join(base, "uploads")]);
const tool = deliverTool({ places, project: root, redact: (text) => text, messages: async () => [] }, results);
/** What the model reads of it. */
const deliver = async (input: Parameters<typeof tool.do>[0]) => {
  const { status, data, message } = await tool.do(input, undefined as never, undefined as never);
  return status === "success" ? (data as { readonly note: string }).note : `${status}: ${message}`;
};

describe("handing something over", () => {
  test("a file of the project's, the scratch folder's or one it was handed, as it really is", async () => {
    await deliver({ path: "lamp/base.glb", title: " The base ", note: "" });
    await deliver({ path: "lamp/shade.glb" });
    await deliver({ path: join(base, "scratch", "render.png") });
    await deliver({ path: join(base, "uploads", "sketch.png") });
    assert.deepEqual(kept, [
      { file: join(root, "lamp/base.glb"), source: "lamp/base.glb", title: "The base" },
      { file: join(root, "parts/shade.glb"), source: "lamp/shade.glb" },
      { file: join(base, "scratch/render.png"), source: join(base, "scratch/render.png") },
      { file: join(base, "uploads/sketch.png"), source: join(base, "uploads/sketch.png") },
    ]);
  });

  test("a folder goes without what may hold credentials or lies elsewhere, and says so", async () => {
    const note = await deliver({ path: "lamp" });
    assert.deepEqual(kept, [{
      folder: join(root, "lamp"),
      source: "lamp",
      files: [
        { name: "base.glb", path: join(root, "lamp/base.glb") },
        { name: "shade.glb", path: join(root, "parts/shade.glb") },
        { name: "textures/wood.png", path: join(root, "lamp/textures/wood.png") },
      ],
    }]);
    for (const left of [".env.local (it may hold credentials)", "certs/server.pem (it may hold credentials)", "settings.txt (it may hold credentials)", "private.txt (a link that leads elsewhere)", "parts (a link to a folder)", "gone.glb (a link to nothing)", "node_modules"]) {
      assert.ok(note.includes(left), `${left} is named in: ${note}`);
    }
  });

  test("a web page with all it uses, never without", async () => {
    const page = join(base, "scratch/site/index.html");
    assert.match(await deliver({ path: page }), /^error: .*uses styles\.css, img\/my cat\.png beside it, and would arrive without\. Hand over the folder/);
    assert.equal(kept.length, 0);
    await deliver({ path: join(base, "scratch/site") });
    await deliver({ path: join(base, "scratch/alone.html") });
    assert.deepEqual(kept.map(({ files: sent, file }) => sent?.map(({ name }) => name) ?? file), [["img/my cat.png", "index.html", "styles.css"], join(base, "scratch/alone.html")]);
  });

  test("nothing that may hold credentials, by its own name or through a link", async () => {
    for (const path of [".env", "settings.txt", "lamp/settings.txt", "keys/id_rsa", join(base, "scratch", "token.txt")]) {
      assert.match(await deliver({ path }), /^error: .* may hold credentials, so it isn't handed over\. Tell the user/, path);
    }
    assert.match(await deliver({ path: "keys" }), /^error: There is nothing in keys to hand over, but for id_rsa \(it may hold credentials\)\./);
    assert.deepEqual(kept, []);
  });

  test("nothing from outside the project and the session's own folders", async () => {
    for (const path of ["/etc/hosts", "../elsewhere/private.txt", join(base, "elsewhere"), "lamp/private.txt", "away", "away/private.txt", join(base, "scratch", "..", "elsewhere", "private.txt")]) {
      assert.match(await deliver({ path }), /^error: .* is outside the project\./, path);
    }
    assert.match(await deliver({ path: "lamp/later.glb" }), /^error: lamp\/later\.glb isn't there\./);
    assert.deepEqual(kept, []);
  });

  test("a value: JSON, also when it was written down as a string, or a named file's text", async () => {
    await deliver({ value: { files: 3 }, path: "" });
    await deliver({ value: '{"files": 3}', name: "stats.json" });
    await deliver({ value: "# The plan", name: "plan.md" });
    await deliver({ value: "done" });
    assert.deepEqual(kept, [{ value: { files: 3 } }, { value: { files: 3 }, name: "stats.json" }, { text: "# The plan", name: "plan.md" }, { value: "done" }]);
    kept = [];
    assert.match(await deliver({ value: "glTF", name: "lamp.glb" }), /^error: A \.glb file isn't text/);
    assert.match(await deliver({ value: 3, path: "lamp" }), /^error: Give a path, a value or places, and one of them only\./);
    assert.match(await deliver({}), /^error: Say what to hand over/);
    assert.match(await deliver({ path: "lamp/base.glb", facts: { start: "npm start" } }), /^error: facts and carryOn go with places\./);
    assert.deepEqual(kept, []);
  });
});
