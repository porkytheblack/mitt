import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test, type TestContext } from "node:test";
import type { SubscriberAdapter, SubscriberEvent } from "glove-core";
import { z } from "zod";
import { claudeAgainst, type Step } from "./fixtures/claude-api.js";

// Every test here works in scratch folders, and Claude Code in one of its own:
// the person's config, their sign-in and Anthropic are never reached.
const scratch = await realpath(await mkdtemp(join(tmpdir(), "mitt-claude-code-")));
const saved = { XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, MITT_HOME: process.env.MITT_HOME };
process.env.XDG_CONFIG_HOME = join(scratch, "config");
process.env.MITT_HOME = join(scratch, "home");

// OpenRouter's list, as if it had been read today.
await mkdir(join(process.env.MITT_HOME, "models"), { recursive: true });
await writeFile(join(process.env.MITT_HOME, "models", "openrouter-reference.json"), JSON.stringify({
  version: 1,
  fetchedAt: new Date().toISOString(),
  models: [{ id: "anthropic/claude-sonnet-5.6", name: "Anthropic: Claude Sonnet 5.6", context_length: 1_000_000, pricing: { prompt: "0.000002", completion: "0.00001" } }],
}));

const { Glove } = await import("glove-core");
const { defineSubagent } = await import("glove-foundry");
const { needsEyes } = await import("../src/models/abilities.js");
const { agentModel } = await import("../src/models/agent-model.js");
const { modelCatalogue, modelOf } = await import("../src/models/catalogue.js");
const { CLAUDE_CODE_HELP, claudeCodeEnv, claudeCodeState, findClaudeCode } = await import("../src/models/claude-code/here.js");
const { inItsOwnClaudeCode, understood, useClaudeCode } = await import("../src/models/claude-code/model.js");
const { chooseModel, mittModel, thinkingLevels } = await import("../src/models/index.js");
const { looking } = await import("../src/models/media/sight.js");
const { Patience } = await import("../src/models/patience.js");
const { priceUsage } = await import("../src/models/cost.js");
const { cachedInInput, sessionModel } = await import("../src/models/session.js");
const { knownTiers } = await import("../src/models/tiers.js");
const { troubleOf } = await import("../src/models/trouble.js");
const { FileStore, transcriptFiles } = await import("../src/state/file-store.js");

after(async () => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(scratch, { recursive: true, force: true });
});

const configFor = (executable: string) => ({ model: "claude-code/sonnet", providers: { "claude-code": { executable } } });

/** A program that answers `claude auth status` like this, and does nothing else. */
async function pretend(name: string, status: string, exit = 0): Promise<string> {
  const program = join(scratch, name);
  await writeFile(program, `#!/bin/sh\necho '${status}'\nexit ${exit}\n`);
  await chmod(program, 0o755);
  return program;
}

describe("Claude Code as it is on this computer", () => {
  test("whether somebody is signed in is Claude Code's to say, and what to do is said when nobody is", async () => {
    assert.equal(await claudeCodeState(configFor(await pretend("in", '{"loggedIn":true,"email":"someone@example.com"}'))), "ready");
    assert.equal(await claudeCodeState(configFor(await pretend("out", '{"loggedIn":false}', 1))), "signed-out");
    assert.equal(await claudeCodeState(configFor(join(scratch, "nowhere"))), "missing");
    assert.match(CLAUDE_CODE_HELP["signed-out"], /terminal/);
    const [group] = await modelCatalogue(configFor(await pretend("out", '{"loggedIn":false}', 1)), { provider: "claude-code" });
    assert.deepEqual({ models: group?.models, problem: group?.problem }, { models: [], problem: CLAUDE_CODE_HELP["signed-out"] });
  });

  test("it is started without any key or setting for Anthropic's models from the environment", (t) => {
    const names = ["ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CONFIG_DIR"];
    const before = names.map((name) => [name, process.env[name]] as const);
    t.after(() => before.forEach(([name, value]) => (value === undefined ? delete process.env[name] : (process.env[name] = value))));
    for (const name of names) process.env[name] = "set";
    const env = claudeCodeEnv();
    assert.deepEqual(names.filter((name) => name in env), ["CLAUDE_CONFIG_DIR"]);
    assert.equal(env.PATH, process.env.PATH);
  });

  test("a model of it is chosen without a key, and never unasked", () => {
    assert.deepEqual(chooseModel({ model: "claude-code/opus" }), { provider: "claude-code", model: "opus" });
    assert.throws(() => chooseModel({ providers: { "claude-code": { executable: "/somewhere/claude" } } }), /Mitt has no model/);
    assert.deepEqual(thinkingLevels("claude-code"), ["auto", "low", "medium", "high"]);
    assert.equal(cachedInInput("claude-code"), false);
  });

  test("a model's window is that of the model behind its name, and what it uses has no price", async () => {
    const reference = JSON.parse(await readFile(join(process.env.MITT_HOME!, "models", "openrouter-reference.json"), "utf8")).models;
    assert.deepEqual(modelOf({}, "claude-code", { id: "sonnet", name: "Sonnet 5.6", resolved: "claude-sonnet-5-6" }, reference), {
      id: "claude-code/sonnet", provider: "claude-code", model: "sonnet", name: "Sonnet 5.6", contextWindow: 1_000_000,
    });
    const usage = { requests: 1, input: 10, cacheRead: 100, cacheWrite: 0, output: 5 };
    const { cost, tokens, unpriced } = await priceUsage(configFor(join(scratch, "nowhere")), { "claude-code/sonnet": usage });
    assert.deepEqual({ cost, tokens, unpriced }, { cost: undefined, tokens: 115, unpriced: [] });
  });

  test("what it says went wrong tells whether waiting helps", () => {
    const met = (message: string) => troubleOf(understood(new Error(message)), true);
    assert.equal(met("API Error: 529 Overloaded. This is a server-side issue."), "busy");
    assert.equal(met("API Error: Request rejected (429) · slow down"), "busy");
    assert.equal(met("API Error: 500 Internal server error"), "failing");
    assert.equal(met("API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)"), "unreachable");
    assert.equal(met("API Error: Connection refused (ECONNREFUSED)"), "failing");
    assert.equal(met("API Error: Request timed out"), "failing");
    assert.equal(met("API Error: 400 prompt is too long"), undefined);
    assert.equal(met("You've hit your session limit · resets 3pm"), undefined);
    assert.equal((understood(new Error("Not logged in · Please run /login")) as Error).message, CLAUDE_CODE_HELP["signed-out"]);
  });
});

const claude = await findClaudeCode({});

describe("turns in Claude Code", { skip: claude ? false : "Claude Code isn't installed here" }, () => {
  let made = 0;

  /** An agent of Mitt's whose model runs in Claude Code, with one tool. */
  async function scene(t: TestContext, answer: Parameters<typeof claudeAgainst>[2], { conversationId = `conversation-${++made}`, subagent = false } = {}) {
    const folder = await mkdtemp(join(scratch, "turns-"));
    const standIn = await claudeAgainst(claude!, folder, answer);
    t.after(() => standIn.close());
    const config = configFor(standIn.program);
    const waits: unknown[] = [];
    const patience = new Patience((wait) => waits.push(wait), {
      now: Date.now,
      pause: async (_ms, signal) => signal.throwIfAborted(),
      isConnected: async () => true,
    });
    const events: SubscriberEvent[] = [];
    const listener: SubscriberAdapter = { record: async (type, data) => void events.push({ type, ...(data as object) } as SubscriberEvent) };
    const looked: string[] = [];
    async function open({ compactAt }: { compactAt?: number } = {}) {
      const store = await FileStore.open(conversationId);
      const model = await agentModel(config, await sessionModel(config, { thinking: "high" }), { conversationId, patience, folder });
      const glove = new Glove({ model, store, systemPrompt: "You are Mitt.", serverMode: true, compaction_config: { compaction_instructions: "Sum up.", ...(compactAt ? { compaction_context_limit: compactAt } : {}) } })
        .addSubscriber(listener)
        .fold({
          name: "look",
          description: "Looks at something",
          inputSchema: z.object({ at: z.string() }),
          async do({ at }) {
            looked.push(at);
            return { status: "success", data: `${at} is blue` };
          },
        });
      if (subagent) {
        const helper = inItsOwnClaudeCode(defineSubagent({ name: "helper", description: "Helps", systemPrompt: "You are the helper." }));
        glove.defineSubAgent(helper);
      }
      const agent = glove.build();
      useClaudeCode(agent);
      return { agent, store };
    }
    return { ...standIn, config, folder, waits, events, looked, open, conversationId };
  }

  const LOOK = "mcp__glove__look";
  const last = (reply: unknown) => (reply as { messages: { text: string }[] }).messages.at(-1)!.text;

  test("a turn runs Mitt's tools, and the next one goes on in the same session of Claude Code's", async (t) => {
    const answers: Step[] = [{ text: "Let me look.", calls: [{ name: LOOK, input: { at: "the sky" } }] }, { text: "It is blue." }, { text: "Still blue." }];
    const { open, asked, looked, conversationId } = await scene(t, (_asked, turn) => answers[turn - 1] ?? { text: "?" });
    const first = await open();
    assert.equal(last(await first.agent.processRequest("What colour is the sky?")), "It is blue.");
    assert.deepEqual(looked, ["the sky"]);
    assert.match(asked[0]!.system, /You are Mitt\./);
    assert.deepEqual(asked[0]!.tools.filter((name) => !name.startsWith("mcp__glove__")), []);
    assert.equal(asked[0]!.effort, "high");
    // Each run is a process of its own: what the next one knows is in files.
    const [, , session] = transcriptFiles(conversationId);
    assert.ok((await stat(session!)).isFile());
    assert.deepEqual(Object.keys(JSON.parse(await readFile(session!, "utf8"))).sort(), ["fingerprint", "id", "messages"]);
    const second = await open();
    assert.equal(last(await second.agent.processRequest("And now?")), "Still blue.");
    assert.doesNotMatch(asked.at(-1)!.messages, /conversation_so_far/);
    assert.match(asked.at(-1)!.messages, /the sky is blue/);
  });

  test("a turn that is cut off goes on where it was, without doing a step twice", async (t) => {
    const answers: Step[] = [{ calls: [{ name: LOOK, input: { at: "the sea" } }] }, { text: "The sea", cut: true }, { status: 529 }, { text: "The sea is blue." }];
    const { open, asked, looked, waits, events } = await scene(t, (_asked, turn) => answers[Math.min(turn, answers.length) - 1]!);
    const { agent, store } = await open();
    assert.equal(last(await agent.processRequest("What colour is the sea?")), "The sea is blue.");
    assert.deepEqual(looked, ["the sea"]);
    assert.ok(waits.length >= 2);
    assert.match(asked.at(-1)!.messages, /the sea is blue/);
    // What was half said is taken back, for it comes again.
    const taken = events.flatMap((event) => (event.type === "model_request_retry" ? [event.discarded_text] : []));
    assert.deepEqual([...new Set(taken)], ["The sea"]);
    assert.equal((await store.getMessages()).filter((message) => message.tool_results?.length).length, 1);
  });

  /** A conversation that read three long files, and that no session of Claude Code's has: its last turn was cut off. */
  async function longStory(store: Awaited<ReturnType<typeof FileStore.open>>) {
    await store.appendMessages([{ sender: "user", text: "Read the three books." }]);
    for (const name of ["one", "two", "three"]) {
      const result = { status: "success" as const, data: `${name} begins ${"and on it goes ".repeat(2_000)} ${name} ends` };
      await store.appendMessages([
        { sender: "agent", text: "", tool_calls: [{ id: name, tool_name: "look", input_args: { at: name } }] },
        { sender: "user", text: "tool results", tool_results: [{ tool_name: "look", call_id: name, result }] },
      ]);
    }
    await store.setContextTokens(1_000);
  }
  const TOO_LONG: Step = { status: 400, says: "prompt is too long: 1127861 tokens > 1000000 maximum" };

  test("a conversation that is too long to be read again is sent with its long texts cut", async (t) => {
    const { open, asked, conversationId } = await scene(t, ({ messages }) => (messages.length > 40_000 ? TOO_LONG : { text: "I have them." }));
    const { agent, store } = await open();
    await longStory(store);
    assert.equal(last(await agent.processRequest("Go on.")), "I have them.");
    const { messages } = asked.at(-1)!;
    for (const said of ["Read the three books.", "one begins", "three ends", "characters left out here", "Go on."]) assert.ok(messages.includes(said), said);
    assert.ok((await store.getMessages()).some(({ tool_results }) => String(tool_results?.[0]?.result.data).length > 28_000), "the transcript keeps all of it");
    // The session has less than there is, so the next turn doesn't go on in it.
    await assert.rejects(stat(transcriptFiles(conversationId)[2]!));
  });

  test("with no session to go on in, a long conversation is summarised before the turn, whatever the last session held", async (t) => {
    const { open, asked, events } = await scene(t, ({ messages }) =>
      messages.length > 40_000 ? TOO_LONG : { text: messages.includes("Sum up.") ? "Three books were read." : "On to the fourth." });
    const { agent, store } = await open({ compactAt: 50_000 });
    await longStory(store);
    assert.equal(last(await agent.processRequest("Go on.")), "On to the fourth.");
    assert.deepEqual(events.map(({ type }) => type).filter((type) => /^compaction_/.test(type)), ["compaction_start", "compaction_end"]);
    assert.match(asked.at(-1)!.messages, /Three books were read\./);
    assert.doesNotMatch(asked.at(-1)!.messages, /one begins/);
    // Then there is a session, whose word on how full it is counts.
    assert.equal(last(await (await open({ compactAt: 50_000 })).agent.processRequest("And now?")), "On to the fourth.");
    assert.equal(events.filter(({ type }) => type === "compaction_start").length, 1);
  });

  test("what is too long however short its texts are is said to be so", async (t) => {
    const { open } = await scene(t, () => TOO_LONG);
    const { agent } = await open();
    await assert.rejects(async () => await agent.processRequest("Hello?"), /too long/i);
  });

  test("a subagent works in a Claude Code of its own while its parent's turn waits", async (t) => {
    const { open, asked } = await scene(t, ({ system, messages }) => {
      if (system.includes("You are the helper.")) return { text: "The helper's word." };
      return messages.includes("The helper's word.") ? { text: "Done." } : { calls: [{ name: "mcp__glove__glove_invoke_subagent", input: { name: "helper", prompt: "Help." } }] };
    }, { subagent: true });
    const { agent } = await open();
    assert.equal(last(await agent.processRequest("Have it helped.")), "Done.");
    assert.ok(asked.some(({ system }) => system.includes("You are the helper.")));
  });

  test("its models are listed as Claude Code names them, without asking any", async (t) => {
    const { config, asked } = await scene(t, () => ({ text: "?" }));
    const [group] = await modelCatalogue(config, { provider: "claude-code", refresh: true });
    assert.equal(group?.problem, undefined);
    assert.ok(group!.models.some(({ id }) => id === "claude-code/sonnet"));
    assert.equal(asked.length, 0);
  });

  test("it looks at a picture for a main model that can't, and no other model of its own needs that", async (t) => {
    const { config, asked, waits, conversationId } = await scene(t, (_asked, turn) => (turn === 1 ? { status: 529 } : { text: "A red square." }));
    const person = { ...config, abilities: { vision: { model: "claude-code/sonnet" } } };
    assert.equal(needsEyes(person, { id: "mimo/mimo-v2.6-pro", images: false }), true);
    assert.equal(needsEyes(person, { id: "claude-code/opus" }), false);
    const patience = new Patience((wait) => waits.push(wait), { now: Date.now, pause: async () => undefined, isConnected: async () => true });
    const look = looking(person, conversationId, patience);
    assert.equal(await look("Describe it.", "What is in this picture?", { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==" } }), "A red square.");
    assert.match(asked.at(-1)!.messages, /"type":"image"/);
    assert.ok(waits.length >= 1, "it is waited for as any model is");
  });

  test("a tier can be one of its models, for as long as the person is signed in", async () => {
    const tiers = { light: { model: "claude-code/haiku" }, strong: { model: "claude-code/opus" } };
    const configOf = async (name: string, loggedIn: boolean) => ({ ...configFor(await pretend(name, JSON.stringify({ loggedIn }), loggedIn ? 0 : 1)), tiers });
    assert.deepEqual((await knownTiers(await configOf("tiers-in", true))).map(({ name, model }) => [name, model]), [["light", "claude-code/haiku"], ["strong", "claude-code/opus"]]);
    assert.deepEqual(await knownTiers(await configOf("tiers-out", false)), []);
  });

  test("one question needs no agent, has no tools and thinks little when it should be quick", async (t) => {
    const { config, asked } = await scene(t, () => ({ text: "Yes." }));
    const model = mittModel(config, undefined, { quick: true });
    model.setSystemPrompt("Answer yes or no.");
    const reply = await model.prompt({ messages: [{ sender: "user", text: "Is it safe?" }] }, async () => undefined);
    assert.equal(reply.messages.at(-1)!.text, "Yes.");
    assert.match(asked.at(-1)!.system, /Answer yes or no\./);
    assert.deepEqual({ tools: asked.at(-1)!.tools, effort: asked.at(-1)!.effort }, { tools: [], effort: "low" });
  });
});
