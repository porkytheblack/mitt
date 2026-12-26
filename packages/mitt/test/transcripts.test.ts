import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { NewerVersionError, RetiredVersionError } from "mitt-daemon";
import { FileStore } from "../src/state/file-store.js";

let dir: string;
/** FileStore names a transcript by a hash of its conversation id. */
const fileOf = (conversationId: string) => join(dir, `${createHash("sha256").update(conversationId).digest("hex").slice(0, 32)}.json`);

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "mitt-transcripts-"));
});
after(() => rm(dir, { recursive: true, force: true }));

test("a transcript is read back as it was kept, its state saying which version it is in", async () => {
  const store = await FileStore.open("conversation-a", dir);
  await store.appendMessages([{ sender: "user", text: "hello" }, { sender: "agent", text: "hi" }]);
  await store.incrementTurn();
  assert.equal(JSON.parse(await readFile(fileOf("conversation-a"), "utf8")).version, 2);

  const again = await FileStore.open("conversation-a", dir);
  assert.deepEqual((await again.getMessages()).map((message) => message.text), ["hello", "hi"]);
  assert.equal(await again.getTurnCount(), 1);
});

test("one in a version it doesn't read is refused, rather than its messages lost", async () => {
  await writeFile(fileOf("conversation-old"), JSON.stringify({ turns: 1, tokens: {}, tasks: [], inbox: [], messages: [{ sender: "user", text: "from before" }] }));
  await assert.rejects(FileStore.open("conversation-old", dir), RetiredVersionError);
  await writeFile(fileOf("conversation-new"), JSON.stringify({ version: 3, turns: 0 }));
  await assert.rejects(FileStore.open("conversation-new", dir), NewerVersionError);
});
