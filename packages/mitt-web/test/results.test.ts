import assert from "node:assert/strict";
import { test } from "node:test";
import { attachmentBlock, splitAttachments } from "../lib/attachments";
import { lookOf, lookOfName, LOOKS, pageUrl } from "../lib/results";

test("a result is shown as what it is", () => {
  const file = (name: string, mediaType: string) => lookOf({ kind: "file", name, mediaType });
  assert.equal(file("lamp.glb", "model/gltf-binary"), "model");
  assert.equal(file("shot.png", "image/png"), "image");
  assert.equal(file("plan.pdf", "application/pdf"), "pdf");
  assert.equal(file("page.html", "text/html; charset=utf-8"), "page");
  assert.equal(file("notes.md", "text/markdown"), "writing");
  assert.equal(file("sales.csv", "text/csv"), "table");
  assert.equal(file("sum.js", "text/javascript"), "text");
  assert.equal(file("thing.bin", "application/octet-stream"), "file");
  assert.equal(lookOf({ kind: "json", name: "answer", mediaType: "application/json" }), "data");
  assert.equal(lookOf({ kind: "file", name: "site.zip", mediaType: "application/zip", entries: 3 }), "folder");
  assert.equal(lookOf({ kind: "file", name: "site.zip", mediaType: "application/zip", entries: 3, page: "index.html" }), "page");
  assert.equal(pageUrl("0f0e-1", { id: "ab12", version: 2 }, { protocol: "http:", port: "4151" }), "http://v2-ab12.0f0e-1.localhost:4151/");
});

test("a sent file's icon follows its name", () => {
  const icons = Object.fromEntries(["lamp.stl", "a.PNG", "clip.mov", "voice.m4a", "table.xlsx", "data.json", "odd"].map((name) => [name, LOOKS[lookOfName(name)].icon]));
  assert.deepEqual(icons, { "lamp.stl": "cube", "a.PNG": "image", "clip.mov": "film", "voice.m4a": "music", "table.xlsx": "table", "data.json": "braces", odd: "file" });
});

test("a stored message gives back its words and its files' names", () => {
  const sent = `Look at these\n${attachmentBlock('a "b" <c>.txt', "one\ntwo", "2 lines")}\n<attachment name="lamp.glb" path="/tmp/lamp.glb" type="model/gltf-binary" bytes="48213" />`;
  const { text, attachments } = splitAttachments(sent);
  assert.equal(text, "Look at these");
  assert.deepEqual(attachments.map(({ name }) => name), ['a "b" <c>.txt', "lamp.glb"]);
  assert.match(attachments[1]!.about ?? "", /^Handed in whole, 4\d/);
});
