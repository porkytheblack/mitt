import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, describe, test } from "node:test";
import type { AgentEvent, ContentPart, Message } from "glove-core";
import { admit } from "../agents/coder/admit.js";
import { eventFormatter, prepareEvent, takeMessages, takeServers } from "../agents/coder/joining.js";
import type { RunContext } from "../agents/coder/run-context.js";
import { Places } from "../src/project/places.js";
import { makeRedactor } from "../src/project/redact.js";
import { Workspace } from "../src/project/workspace.js";
import { PERSON_SOURCE, PROMPT_BLOCKED_EVENT, SERVER_SOURCE, asTyped } from "../src/protocol.js";

const root = await realpath(await mkdtemp(join(tmpdir(), "mitt-joining-")));
after(() => rm(root, { recursive: true, force: true }));
await mkdir(join(root, "src"));
await writeFile(join(root, "src", "app.ts"), "export const a = 1;\n");

/** What the person's hook says of a message. */
let hook: (text: string) => { block: boolean; reason?: string; context?: string } = () => ({ block: false });
const emitted: unknown[] = [];
/** The messages the person took back. */
const takenBack = new Set<string>();
/** How often the files the person handed over were brought to where the agent works. */
let brought = 0;
const run = {
  places: new Places(await Workspace.open(root)),
  redact: makeRedactor([]),
  catalogue: { commands: [{ name: "greet", description: "", body: "Say hello to $1.", byAgent: false, byPerson: true }], skills: [], agents: [] },
  hooks: { userPromptSubmit: async (text: string) => hook(text) },
  bringUploads: async () => void brought++,
  emit: (event: unknown) => emitted.push(event),
  host: { reads: async (_thread: string, id: string) => !takenBack.has(id) },
} as unknown as RunContext;

let kept: Message[] = [];
const messages = takeMessages("run", run, { appendMessages: async (more) => void kept.push(...more) });
const arrived: string[] = [];
takeServers("run", async (server) => void arrived.push(server));
beforeEach(() => {
  hook = () => ({ block: false });
  kept = [];
  emitted.length = 0;
  brought = 0;
});

const person = (id: string, content: AgentEvent["content"]): AgentEvent => ({ id, source: PERSON_SOURCE, content });
const prepare = (event: AgentEvent, runId = "run") => prepareEvent(event, { runId, signal: new AbortController().signal } as Parameters<typeof prepareEvent>[1]);
/** What the turn gets of these events: what goes before them, and the message they make. */
async function read(...events: AgentEvent[]): Promise<{ readonly before: string[]; readonly message?: Message }> {
  const taken: AgentEvent[] = [];
  for (const event of events) {
    const prepared = await prepare(event);
    // As Foundry does: the event goes on with the text it is given.
    if ("say" in prepared) taken.push({ ...event, content: prepared.say });
  }
  return { before: kept.map(({ text }) => text), ...(taken.length ? { message: eventFormatter(taken, "loop") } : {}) };
}

describe("news of a server the person added", () => {
  const news = (id: string, metadata?: AgentEvent["metadata"]): AgentEvent => ({ id, source: SERVER_SOURCE, content: "The MCP server linear works now.", ...(metadata ? { metadata } : {}) });
  beforeEach(() => void (arrived.length = 0));

  test("brings it into the turn, and reads as something that happened", async () => {
    const { message } = await read(news("s-1", { server: "linear" }));
    assert.deepEqual(arrived, ["linear"]);
    assert.match(message!.text, /^<events [\s\S]*The MCP server linear works now\./);
    assert.equal(messages.taken, 0, "it is no message of theirs");
  });

  test("brings nothing when it was left out", async () => {
    await read(news("s-2"));
    assert.deepEqual(arrived, []);
  });
});

describe("a message that joins a turn", () => {
  test("is what it would be if it began one", async () => {
    const text = "Look at @src/app.ts, then /greet Ada";
    hook = () => ({ block: false, context: "It is late." });
    const first = await admit(text, run);
    assert.ok("input" in first);
    const { message } = await read(person("m-1", text));
    assert.deepEqual([kept, message], [first.before, { sender: "user", text: first.input }]);
  });

  test("brings the files it names and what its commands say, just before it", async () => {
    const { before, message } = await read(person("m-2", "Look at @src/app.ts, then /greet Ada"));
    assert.equal(before.length, 2);
    assert.match(before[0]!, /<file path="src\/app\.ts">\n1\| export const a = 1;/);
    assert.match(before[1]!, /The person ran \/greet Ada\. Its instructions:\n\nSay hello to Ada\./);
    assert.ok(kept.every((one) => one.is_skill_injection), "clients don't show them as the person's");
    assert.equal(asTyped(message!.text), "Look at @src/app.ts, then /greet Ada");
    assert.equal(brought, 1, "and what was handed over with it is there");
  });

  test("keeps its pictures, and several read at once stay apart from each other's files", async () => {
    const picture: ContentPart = { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } };
    const { message } = await read(person("m-3", [{ type: "text", text: "Like this, /greet Grace" }, picture]), person("m-4", "and quickly"));
    assert.deepEqual(message!.content?.map((part) => (part.type === "text" ? asTyped(part.text!) : part)), ["Like this, /greet Grace", picture, "and quickly"]);
    assert.equal(kept.length, 1);
    assert.equal((await read(person("m-5", [picture]))).message!.content?.length, 1, "a picture on its own");
  });

  test("goes no further when a hook refuses it, and the person is told which it was", async () => {
    hook = (text) => ({ block: /deploy/i.test(text), reason: "no deploys from here" });
    const before = messages.taken;
    const { message } = await read(person("m-6", "Deploy it, /greet Ada"), person("m-7", "Test it."));
    assert.equal(message!.text, "Test it.");
    assert.deepEqual(kept, []);
    assert.equal(brought, 1, "for the one that went through");
    assert.deepEqual(emitted, [{ type: PROMPT_BLOCKED_EVENT, data: { reason: "no deploys from here", messageId: "m-6" } }]);
    assert.equal(messages.taken - before, 1);
  });

  test("isn't read when the person took it back, and runs nothing", async () => {
    takenBack.add("m-8");
    const before = messages.taken;
    const { message } = await read(person("m-8", "/greet Ada"), person("m-9", "Test it."));
    assert.equal(message!.text, "Test it.");
    assert.deepEqual([kept, brought, emitted, messages.taken - before], [[], 1, [], 1]);
  });

  test("what isn't the person's runs nothing and is told as it came", async () => {
    const event: AgentEvent = { id: "w-1", source: "webhook:ci", content: [{ type: "text", text: "/greet Ada, see @src/app.ts" }] };
    const { message } = await read(event);
    assert.deepEqual(kept, []);
    assert.match(message!.text, /^<events note=[\s\S]*\/greet Ada, see @src\/app\.ts/);
  });
});
