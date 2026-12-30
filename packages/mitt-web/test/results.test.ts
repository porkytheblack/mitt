import assert from "node:assert/strict";
import { test } from "node:test";
import { attachmentBlock, splitAttachments, withBeside } from "../lib/attachments";
import { aboutOf, carriedOf, linkOf, lookOf, lookOfName, LOOKS, pageUrl, type Output, type Whereabouts } from "../lib/results";
import { expectationsOf, PICKS, wishFor, wishOf } from "../lib/wishes";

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

const place = (where: Whereabouts | undefined, more: Partial<Output> = {}): Output => ({ id: "ab12", name: "shop", kind: "place", mediaType: "application/json", bytes: 200, version: 2, at: "", runId: "run", ...(where ? { where } : {}), ...more });

test("something that is somewhere is shown as what is at its first place, and says all it is at", () => {
  const shop = place({ places: [{ what: "site", url: "https://lamps.example/" }, { what: "repository", url: "https://github.com/acme/lamps" }, { what: "folder", folder: "/work/lamps" }] }, { title: "The lamp shop" });
  assert.equal(lookOf(shop), "site");
  assert.equal(aboutOf(shop), "shop · Site · Repository · Folder");
  assert.equal(lookOf(place({ places: [{ what: "pull-request", url: "https://github.com/acme/lamps/pull/7" }] })), "pull");
  assert.equal(lookOf(place(undefined)), "somewhere", "an older version is read as a file");
  assert.equal(lookOf(place({ places: [{ what: "hologram" as "site", url: "https://lamps.example" }] })), "somewhere", "a newer daemon may know more of them");
  assert.deepEqual(carriedOf("s1", shop), { session: "s1", result: "ab12", version: 2, title: "The lamp shop" });
});

test("a place is a link only where a browser may go, with the host to see", () => {
  assert.deepEqual(linkOf({ url: "https://lamps.example/shop/?from=mitt" }), { href: "https://lamps.example/shop/?from=mitt", shown: "lamps.example/shop" });
  assert.deepEqual(linkOf({ url: "http://lamps.example:8080" })?.shown, "lamps.example:8080");
  for (const url of ["javascript:alert(1)", "file:///etc/hosts", "lamps.example", undefined]) assert.equal(linkOf({ ...(url === undefined ? {} : { url }) }), undefined);
});

test("what another session handed over is a chip of the message, not its words", () => {
  const block = '<handed-over result="shop" version="1" session="s1" title="Build a &quot;shop&quot;" at="2026-01-02T03:04:05.000Z">\nIt is at:\n- site: "https://lamps.example/"\n</handed-over>';
  const sent = withBeside("Add a contact form.", [block]);
  assert.deepEqual(sent, [{ type: "text", text: "Add a contact form." }, { type: "text", text: block }]);
  const { text, attachments } = splitAttachments(`Add a contact form.\n${block}`);
  assert.equal(text, "Add a contact form.");
  assert.deepEqual(attachments, [{ name: "shop", about: 'From another session: Build a "shop"', elsewhere: true }]);
  assert.equal(withBeside("Hello", []), "Hello");
});

test("a live site, a repository or a pull request can be asked for, and is shown as what was asked", () => {
  const wishes = PICKS.filter(({ what }) => what).reduce<ReturnType<typeof wishFor>[]>((all, pick) => [...all, wishFor(pick, all)], []);
  const asked = expectationsOf(wishes);
  assert.deepEqual(asked, [{ name: "site", kind: "place", what: "site" }, { name: "repository", kind: "place", what: "repository" }, { name: "pull request", kind: "place", what: "pull-request" }]);
  assert.deepEqual(expectationsOf(asked.map(wishOf)), asked);
  assert.deepEqual(expectationsOf([wishOf({ name: "it", kind: "place", required: false })]), [{ name: "it", kind: "place", required: false }]);
});
