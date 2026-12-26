import assert from "node:assert/strict";
import { test } from "node:test";
import { mittEventFormatter, personMode } from "../agents/coder/events.js";
import { PERSON_SOURCE } from "../src/protocol.js";

const person = (id: string, content: string, mode?: string) => ({ id, source: PERSON_SOURCE, content, ...(mode ? { metadata: { mode } } : {}) });

test("a message sent while Mitt works reads as the person's own words", () => {
  const message = mittEventFormatter([person("a", "also update the README"), person("b", "and keep the old flag")], "loop");
  assert.equal(message.sender, "user");
  assert.equal(message.framework_context, undefined, "the reviewer and the transcript count it as the person's");
  assert.equal(message.text, "also update the README\n\nand keep the old flag");
  assert.equal(message.content, undefined);
});

test("anything else keeps Glove's wrapper; next to the person's words it follows them", () => {
  const other = { id: "w", source: "webhook:ci", content: "build failed" };
  const alone = mittEventFormatter([other], "loop");
  assert.equal(alone.framework_context, "event");
  assert.match(alone.text, /^<events note="Delivered by external systems, not typed by the user/);

  const mixed = mittEventFormatter([other, person("a", "stop after this step")], "loop");
  assert.equal(mixed.framework_context, undefined);
  assert.match(mixed.text, /^stop after this step\n\n<events note=/);
  assert.match(mixed.text, /build failed/);
});

test("an image the person sends along stays an image", () => {
  const image = { type: "image" as const, source: { type: "base64" as const, media_type: "image/png", data: "AAAA" } };
  const message = mittEventFormatter([{ id: "i", source: PERSON_SOURCE, content: [{ type: "text", text: "make it look like this" }, image] }], "wake");
  assert.equal(message.text, "make it look like this");
  assert.deepEqual(message.content, [{ type: "text", text: "make it look like this" }, image]);
});

test("a run the person's message starts works in the mode they sent it in", () => {
  assert.equal(personMode([person("a", "x", "plan")]), "plan");
  assert.equal(personMode([person("a", "x", "plan"), person("b", "y", "auto")]), "auto", "the latest one");
  assert.equal(personMode([{ id: "w", source: "webhook:ci", content: "x", metadata: { mode: "auto" } }]), undefined, "only the person's say");
  assert.equal(personMode([person("a", "x", "root")]), undefined);
  assert.equal(personMode(undefined), undefined);
});
