import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { IGloveRunnable } from "glove-core";
import type { ThreadState } from "mitt-daemon/client";
import type { Delivery, Output } from "mitt-daemon/plugins/outputs";
import { deadAddresses } from "../agents/partner/addresses.js";
import type { PartnerContext } from "../agents/partner/run-context.js";
import { sendMessageTool } from "../agents/partner/tools/send-message.js";
import { Word } from "../agents/partner/word.js";
import { OPEN_TERMINAL_TOOL, type SentMessage } from "../src/protocol.js";

/* What the person's agent sends them: the thing itself, and no link that leads nowhere. */

const root = await realpath(await mkdtemp(join(tmpdir(), "mitt-messages-")));
after(() => rm(root, { recursive: true, force: true }));
await mkdir(join(root, "site"));
await writeFile(join(root, "site/index.html"), '<link rel="stylesheet" href="styles.css">');
await writeFile(join(root, "site/styles.css"), "body {}");
await writeFile(join(root, "site/.env"), "KEY=1");
await writeFile(join(root, "plain.html"), "<h1>Hi</h1>");
await mkdir(join(root, "empty"));

/** The tool, over a session in that folder; and what the daemon was handed. */
function sending(untrusted?: ThreadState["untrusted"]) {
  const handed: Array<Partial<Delivery>> = [];
  const daemon = {
    state: async (threadId: string) => ({ instanceId: "p", threadId, root, state: "done", approvals: [], untrusted }),
    call: async (method: string, params: Partial<Delivery>) => {
      if (method === "outputs.list") return { outputs: [], expects: [] };
      handed.push(params);
      return { output: { id: "r1", name: params.source ?? "session", version: 1 } as Output };
    },
  };
  const run = { daemon, word: new Word() } as unknown as PartnerContext;
  const tool = sendMessageTool(run, "run-1", "c1");
  const send = async (text: string, files: string[] = []) => {
    const { status, message, data } = await tool.do({ text, session: "s1", files }, undefined as never, undefined as never);
    return { status, message, data: data as SentMessage | null };
  };
  return { send, handed, run };
}

/** A port where something answers, and one where nothing does any more. */
async function ports(): Promise<{ open: number; shut: number }> {
  const [one, other] = [createServer(), createServer()].map((server) => server.listen(0, "127.0.0.1"));
  await Promise.all([one, other].map((server) => once(server!, "listening")));
  const [open, shut] = [one, other].map((server) => (server!.address() as AddressInfo).port);
  other!.close();
  await once(other!, "close");
  after(() => one!.close());
  return { open: open!, shut: shut! };
}

test("a link to this computer goes only when something answers there", async () => {
  const { open, shut } = await ports();
  const { send, run } = sending();
  const refused = await send(`It runs at http://localhost:${shut}.`);
  assert.equal(refused.status, "error");
  assert.ok(refused.message!.startsWith(`It wasn't sent: nothing answers at http://localhost:${shut}, `), refused.message);
  assert.ok(run.word.untold, "they still wait to hear");
  assert.equal((await send(`It runs at http://localhost:${open}/shop, see [here](http://127.0.0.1:${open}).`)).status, "success");
  assert.deepEqual(
    await deadAddresses(`http://127.0.0.1:${shut}/a http://127.0.0.1:${shut}/b http://localhost:99999 https://localhost.example.com http://localhost-shop.example http://example.com:${shut}`),
    [`http://127.0.0.1:${shut}`, "http://localhost:99999"],
  );
});

test("a folder goes whole, without what may hold credentials, and a page never without its files", async () => {
  const { send, handed } = sending();
  assert.equal((await send("Here it is.", ["site"])).status, "success");
  assert.deepEqual(handed.map(({ files, folder, source }) => [files?.map(({ name }) => name), folder, source]), [[["index.html", "styles.css"], join(root, "site"), "site"]]);
  assert.match((await send("Here it is.", ["site/index.html"])).message!, /uses "styles\.css" beside it\. Name its folder instead, "site"/);
  assert.match((await send("Here it is.", ["empty"])).message!, /nothing in "empty" to send/);
  assert.equal((await send("Here it is.", ["plain.html"])).status, "success");
  assert.deepEqual([handed.length, handed[1]!.file], [2, join(root, "plain.html")]);
});

test("a message brings along what the session went without, unless its agent may see to that and nothing needs it", async () => {
  const item = { kind: "lsp", title: "a server", detail: "serve", source: "installed on this computer" };
  const { send } = sending([{ key: "spare", ...item }, { key: "wanted", ...item, wanted: true }, { key: "hooks", ...item, reserved: true }]);
  const { data } = await send("It's done.");
  assert.deepEqual(data?.untrusted, [{ key: "wanted", ...item }, { key: "hooks", ...item }]);
  assert.equal((await sending().send("It's done.")).data?.untrusted, undefined);
});

test("the person waits from what they say until there is something they will see", async () => {
  const word = new Word();
  const hears: Array<(type: string, data: unknown) => Promise<void>> = [];
  word.follow({ addSubscriber: ({ record }: { record: (typeof hears)[number] }) => void hears.push(record) } as unknown as IGloveRunnable);
  const write = async (text: string, calls: ReadonlyArray<object> = []) => hears[0]!("model_response_complete", { text, tool_calls: calls });

  word.hear(false);
  assert.deepEqual([word.untold, word.owed], [true, false], "news needs no answer");
  word.hear(true);
  for (const text of ["(nothing)", "Nothing.", " ", ""]) await write(text);
  await write("I'll have a look.", [{ tool_name: "mitt_projects" }]);
  await hears[0]!("compaction_start", {});
  await write("They said hello, and wait.");
  await hears[0]!("compaction_end", {});
  await hears[0]!("tool_use_result", { tool_name: OPEN_TERMINAL_TOOL, result: { status: "error" } });
  word.hear(false);
  assert.ok(word.owed, "none of these is an answer");
  await write("On it.");
  assert.deepEqual([word.untold, word.owed], [true, false]);
  word.hear(true);
  await hears[0]!("tool_use_result", { tool_name: OPEN_TERMINAL_TOOL, result: { status: "success" } });
  assert.deepEqual([word.untold, word.owed], [false, false]);
});

test("what is to be looked at doesn't go as a message", async () => {
  const { send } = sending();
  for (const [text, what] of [
    ["| City | Rent |\n| --- | --- |\n| Porto | 900 |", "a table"],
    ["So:\n```chart\na,b\n1,2\n```", "a chart"],
    ["Look: ![Porto](https://a.example/porto.jpg)", "a picture"],
  ] as const) {
    const { status, message } = await send(text);
    assert.equal(status, "error");
    assert.match(message!, new RegExp(`^It wasn't sent: ${what} belongs on a terminal.*glove_terminal_open`));
  }
  for (const text of ["It is a | b.\n\n---\n\nThen c.", "Write `![x](https://a.example/b.png)` there.", "```md\n| a | b |\n|---|---|\n```"]) assert.equal((await send(text)).status, "success", text);
});
