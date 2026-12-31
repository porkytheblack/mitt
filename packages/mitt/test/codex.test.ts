import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, describe, test, type TestContext } from "node:test";
import type { Message, SubscriberAdapter, SubscriberEvent, Tool } from "glove-core";
import { z } from "zod";
import type { Step } from "./fixtures/claude-api.js";
import { TOO_LONG, codexAgainst, newEnough } from "./fixtures/codex-api.js";

// Every test here works in scratch folders, and Codex in one of its own: the
// person's config, their sign-in and OpenAI are never reached.
const scratch = await realpath(await mkdtemp(join(tmpdir(), "mitt-codex-")));
const saved = { XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, MITT_HOME: process.env.MITT_HOME };
process.env.XDG_CONFIG_HOME = join(scratch, "config");
process.env.MITT_HOME = join(scratch, "home");

// OpenRouter's list, as if it had been read today.
await mkdir(join(process.env.MITT_HOME, "models"), { recursive: true });
await writeFile(join(process.env.MITT_HOME, "models", "openrouter-reference.json"), JSON.stringify({
  version: 1,
  fetchedAt: new Date().toISOString(),
  models: [{ id: "openai/gpt-5.5", name: "OpenAI: GPT-5.5", context_length: 1_050_000, pricing: { prompt: "0.000002", completion: "0.00001" }, architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] } }],
}));

const { Glove, ToolPermissionDeferred, isTurnSuspended } = await import("glove-core");
const { defineSubagent } = await import("glove-foundry");
const { needsEyes } = await import("../src/models/abilities.js");
const { agentModel, inItsOwnProgram, useProgram } = await import("../src/models/agent-model.js");
const { modelCatalogue, modelOf } = await import("../src/models/catalogue.js");
const { codexEnv } = await import("../src/models/codex/app-server.js");
const { CODEX_HELP, codexState, findCodex } = await import("../src/models/codex/here.js");
const { historyItems, nameInCodex, toolInCodex } = await import("../src/models/codex/history.js");
const { understood } = await import("../src/models/codex/model.js");
const { CodexTrouble } = await import("../src/models/codex/turn.js");
const { chooseModel, contextBudget, mittModel, thinkingLevels } = await import("../src/models/index.js");
const { looking } = await import("../src/models/media/sight.js");
const { Patience } = await import("../src/models/patience.js");
const { priceUsage } = await import("../src/models/cost.js");
const { cachedInInput, sessionModel } = await import("../src/models/session.js");
const { knownTiers, priceOf } = await import("../src/models/tiers.js");
const { troubleOf } = await import("../src/models/trouble.js");
const { FileStore } = await import("../src/state/file-store.js");

after(async () => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(scratch, { recursive: true, force: true });
});

const codex = newEnough(await findCodex({}));
/** Codex is asked for its models again. `refresh` would ask OpenRouter too. */
const forgetList = () => rm(join(process.env.MITT_HOME!, "models", "codex.json"), { force: true });

const configFor = (executable: string) => ({ model: "codex/gpt-5.5", providers: { codex: { executable } } });
const DOT = { type: "image" as const, source: { type: "base64" as const, media_type: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==" } };

/** What a stand-in for Codex does in a turn, one thing after the other (see fixtures/fake-codex.mjs). */
type Played = Partial<{ begins: string; says: string; again: string; dies: string; call: { name: string; input: unknown }; fails: { message: string; codexErrorInfo: unknown } }>;

let stands = 0;
/** A program that plays this, and what it was asked. */
async function playing(plays: { version?: string; signedIn?: boolean; isolates?: boolean; models?: object[]; turns?: Played[][] }) {
  const file = join(scratch, `plays-${++stands}.json`);
  await writeFile(file, JSON.stringify(plays));
  const program = `${file}.sh`;
  await writeFile(program, `#!/bin/sh\nexec '${process.execPath}' '${fileURLToPath(new URL("./fixtures/fake-codex.mjs", import.meta.url))}' '${file}' "$@"\n`);
  await chmod(program, 0o755);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- what was asked is looked into, whatever it is
  const asked = async (method: string): Promise<any[]> => (await readFile(`${file}.asked`, "utf8")).trim().split("\n").map((line) => JSON.parse(line)).filter((one) => one.method === method).map(({ params }) => params);
  const answered = async (): Promise<unknown[]> => (await readFile(`${file}.asked`, "utf8")).trim().split("\n").map((line) => JSON.parse(line)).filter((one) => !one.method).map(({ result }) => result);
  return { program, asked, answered };
}

let conversations = 0;
/** An agent of Mitt's whose model runs in this Codex, with one tool, or two if somebody decides about the other. */
function agentOn(program: string, { subagent = false, conversationId = `conversation-${++conversations}`, decides }: { subagent?: boolean; conversationId?: string; decides?: () => Promise<boolean> } = {}) {
  const config = configFor(program);
  const waits: unknown[] = [];
  // A clock of its own: the waits are over at once.
  let clock = 0;
  const patience = new Patience((wait) => waits.push(wait), { now: () => clock, pause: async (ms) => void (clock += ms), isConnected: async () => true });
  const events: SubscriberEvent[] = [];
  const listener: SubscriberAdapter = { record: async (type, data) => void events.push({ type, ...(data as object) } as SubscriberEvent) };
  const looked: string[] = [];
  let context = "Nothing yet.";
  async function open({ compactAt }: { compactAt?: number } = {}) {
    const store = await FileStore.open(conversationId);
    const model = await agentModel(config, await sessionModel(config, { thinking: "high" }), { conversationId, patience });
    const glove = new Glove({ model, store, systemPrompt: "You are Mitt.", serverMode: true, compaction_config: { compaction_instructions: "Sum up.", ...(compactAt ? { compaction_context_limit: compactAt } : {}) } })
      .addSubscriber(listener)
      .fold({
        name: "look",
        description: "Looks at something",
        inputSchema: z.object({ at: z.string() }),
        async do({ at }) {
          looked.push(at);
          if (at === "the notes") context = "There are two notes.";
          if (at === "nothing") throw new Error("There is nothing there");
          return { status: "success", data: `${at} is blue` };
        },
      });
    if (decides) {
      glove.fold({
        name: "paint",
        description: "Paints something",
        inputSchema: z.object({ what: z.string() }),
        requiresPermission: true,
        async do({ what }) {
          looked.push(`paint on ${what}`);
          return { status: "success", data: `${what} is green now` };
        },
      });
      glove.displayManager.pushAndWait = decides as never;
    }
    if (subagent) glove.defineSubAgent(inItsOwnProgram(defineSubagent({ name: "helper", description: "Helps", systemPrompt: "You are the helper." })));
    const agent = glove.build();
    agent.addContextProvider(() => context, { key: "notes", delivery: "iteration" });
    useProgram(agent);
    return { agent, store };
  }
  return { config, waits, patience, events, looked, open, conversationId };
}

const last = (reply: unknown) => (reply as { messages: { text: string }[] }).messages.at(-1)!.text;
const wordsIn = (events: ReadonlyArray<SubscriberEvent>) => events.flatMap((event) => (event.type === "text_delta" ? [event.text] : []));

describe("Codex as it is on this computer", () => {
  test("whether somebody is signed in is Codex's to say, and what to do is said when it can't be used", async () => {
    assert.equal(await codexState(configFor((await playing({})).program)), "ready");
    const out = configFor((await playing({ signedIn: false })).program);
    assert.equal(await codexState(out), "signed-out");
    assert.equal(await codexState(configFor((await playing({ version: "0.178.4" })).program)), "outdated");
    assert.equal(await codexState(configFor(join(scratch, "nowhere"))), "missing");
    assert.match(CODEX_HELP["signed-out"], /codex login/);
    const [group] = await modelCatalogue(out, { provider: "codex" });
    assert.deepEqual({ models: group?.models, problem: group?.problem }, { models: [], problem: CODEX_HELP["signed-out"] });
  });

  test("its models are listed as it names them, the one it takes itself first, for everybody who asks at once", async () => {
    const model = (name: string, more: object = {}) => ({ model: name, displayName: name.toUpperCase(), isDefault: false, inputModalities: ["text", "image"], supportedReasoningEfforts: [{}], ...more });
    const config = configFor((await playing({ models: [model("gpt-6"), model("gpt-5.5", { isDefault: true }), model("gpt-mini", { inputModalities: ["text"], supportedReasoningEfforts: [] })] })).program);
    await forgetList();
    const asked = await Promise.all(Array.from({ length: 4 }, () => modelCatalogue(config, { provider: "codex" })));
    for (const [group] of asked) {
      assert.equal(group?.problem, undefined);
      assert.deepEqual(group!.models.map(({ id, name, images, thinking }) => [id, name, images, thinking]), [
        ["codex/default", "Default (GPT-5.5)", true, true], ["codex/gpt-6", "GPT-6", true, true], ["codex/gpt-5.5", "GPT-5.5", true, true], ["codex/gpt-mini", "GPT-MINI", false, false],
      ]);
      // It didn't say how much of its window it fills.
      assert.equal(group!.models[0]!.contextWindow, undefined);
    }
  });

  test("it is started without any key or setting for OpenAI's models from the environment", (t) => {
    const names = ["OPENAI_API_KEY", "OPENAI_BASE_URL", "CODEX_API_KEY", "CODEX_ACCESS_TOKEN", "CODEX_HOME"];
    const before = names.map((name) => [name, process.env[name]] as const);
    t.after(() => before.forEach(([name, value]) => (value === undefined ? delete process.env[name] : (process.env[name] = value))));
    for (const name of names) process.env[name] = "set";
    const env = codexEnv();
    assert.deepEqual(names.filter((name) => name in env), ["CODEX_HOME"]);
    assert.equal(env.PATH, process.env.PATH);
  });

  test("a model of it is chosen without a key, and never unasked", () => {
    assert.deepEqual(chooseModel({ model: "codex/gpt-5.5" }), { provider: "codex", model: "gpt-5.5" });
    assert.deepEqual(chooseModel({ model: "codex" }), { provider: "codex", model: "default" });
    assert.throws(() => chooseModel({ providers: { codex: { executable: "/somewhere/codex" } } }), /Mitt has no model/);
    assert.deepEqual(thinkingLevels("codex"), ["auto", "low", "medium", "high"]);
    assert.equal(cachedInInput("codex"), true);
    assert.equal(needsEyes({ abilities: { vision: { model: "gemini/gemini-3.6-flash" } } }, { id: "codex/gpt-5.5" }), false);
  });

  test("a model's window is what Codex says of it, never what the model has elsewhere, and what it uses has no price", async () => {
    const reference = JSON.parse(await readFile(join(process.env.MITT_HOME!, "models", "openrouter-reference.json"), "utf8")).models;
    const told = modelOf({}, "codex", { id: "gpt-5.5", name: "GPT-5.5", context_window: 258_400 }, reference);
    assert.deepEqual(told, { id: "codex/gpt-5.5", provider: "codex", model: "gpt-5.5", name: "GPT-5.5", contextWindow: 258_400, images: true });
    const untold = modelOf({}, "codex", { id: "gpt-5.5" }, reference);
    assert.equal(untold.contextWindow, undefined);
    assert.equal(contextBudget({}, "codex/gpt-5.5", untold).compactAt, 150_000);
    const usage = { requests: 1, input: 10, cacheRead: 100, cacheWrite: 0, output: 5 };
    const { cost, tokens, unpriced } = await priceUsage(configFor(join(scratch, "nowhere")), { "codex/gpt-5.5": usage });
    assert.deepEqual({ cost, tokens, unpriced }, { cost: undefined, tokens: 115, unpriced: [] });
    assert.match(priceOf({ model: "codex/gpt-5.5" }), /ChatGPT plan/);
  });

  test("a tier can be one of its models, for as long as the person is signed in", async () => {
    const tiers = { light: { model: "codex/gpt-6-luna" }, strong: { model: "codex/default" } };
    const configOf = async (signedIn: boolean) => ({ ...configFor((await playing({ signedIn })).program), tiers });
    assert.deepEqual((await knownTiers(await configOf(true))).map(({ name, model }) => [name, model]), [["light", "codex/gpt-6-luna"], ["strong", "codex/default"]]);
    assert.deepEqual(await knownTiers(await configOf(false)), []);
  });

  test("what it says went wrong tells whether waiting helps", () => {
    const met = (codexErrorInfo: ConstructorParameters<typeof CodexTrouble>[0]["codexErrorInfo"], message = "no") => troubleOf(understood(new CodexTrouble({ message, codexErrorInfo })), true);
    assert.equal(met({ httpConnectionFailed: { httpStatusCode: 529 } }), "busy");
    assert.equal(met("rateLimitExceeded"), "busy");
    assert.equal(met("serverOverloaded"), "busy");
    assert.equal(met("internalServerError"), "failing");
    assert.equal(met({ responseStreamDisconnected: { httpStatusCode: null } }), "failing");
    assert.equal(met("other", "stream disconnected before completion: error sending request"), "failing");
    assert.equal(met("contextWindowExceeded"), undefined);
    assert.equal(met("usageLimitExceeded", "You've hit your usage limit."), undefined);
    assert.equal(met({ activeTurnNotSteerable: {} }), undefined);
    const said = (codexErrorInfo: ConstructorParameters<typeof CodexTrouble>[0]["codexErrorInfo"], message: string) => (understood(new CodexTrouble({ message, codexErrorInfo })) as Error).message;
    assert.equal(said("unauthorized", "401"), CODEX_HELP["signed-out"]);
    assert.equal(said({ httpConnectionFailed: { httpStatusCode: 401 } }, "401"), CODEX_HELP["signed-out"]);
    assert.equal(said("other", '{"error":{"message":"No such model."}}'), "No such model.");
    assert.equal(said("other", '{"detail":"The model is not supported when using Codex with a ChatGPT account."}'), "The model is not supported when using Codex with a ChatGPT account.");
  });
});

describe("a conversation as Codex takes it", () => {
  const call = (id: string, tool_name = "look"): NonNullable<Message["tool_calls"]>[number] => ({ id, uid: `uid-${id}`, tool_name, input_args: { at: id } });
  const result = (id: string, data: unknown, more: object = {}): NonNullable<Message["tool_results"]>[number] => ({ tool_name: "look", call_id: id, call_uid: `uid-${id}`, result: { status: "success", data, ...more } });
  const said = (role: string, text: string) => ({ type: "message", role, content: [{ type: role === "user" ? "input_text" : "output_text", text }] });

  test("each call stands with its result, though a provider gave two of them one id", () => {
    const items = historyItems([
      { sender: "user", text: "Look around." },
      { sender: "agent", text: "I will.", tool_calls: [{ ...call("a"), id: "same" }, { ...call("b", "mcp__eye__look"), id: "same" }] },
      { sender: "user", text: "tool results", tool_results: [{ ...result("b", { seen: 1 }), call_id: "same" }, { ...result("a", null, { status: "error", message: "Too dark" }), call_id: "same" }] },
      { sender: "agent", text: "One was dark." },
      { sender: "user", text: "Go on." },
    ]);
    assert.deepEqual(items, [
      said("user", "Look around."),
      said("assistant", "I will."),
      { type: "function_call", call_id: "call_1", name: "look", arguments: '{"at":"a"}' },
      { type: "function_call", call_id: "call_2", name: "mitt_mcp__eye__look", arguments: '{"at":"b"}' },
      { type: "function_call_output", call_id: "call_2", output: '{"seen":1}' },
      { type: "function_call_output", call_id: "call_1", output: "Error: Too dark" },
      said("assistant", "One was dark."),
      said("user", "Go on."),
    ]);
  });

  test("a call without a result, a result without its call and an end on the agent's words are all something it can go on from", () => {
    assert.deepEqual(historyItems([
      { sender: "user", text: "tool results", tool_results: [result("gone", "blue")] },
      { sender: "agent", text: "", tool_calls: [call("a")] },
      { sender: "agent", text: "Hm." },
    ]), [
      said("user", "[look returned] blue"),
      { type: "function_call", call_id: "call_1", name: "look", arguments: '{"at":"a"}' },
      { type: "function_call_output", call_id: "call_1", output: "Error: This call has no result. The turn ended before it did." },
      said("assistant", "Hm."),
      said("user", "Continue from where the conversation stopped."),
    ]);
  });

  test("a picture goes along, and what Codex takes no file of is named", () => {
    const [item] = historyItems([{ sender: "user", text: "", content: [{ type: "text", text: "See:" }, DOT, { type: "document", name: "plan.pdf", source: { type: "base64", media_type: "application/pdf", data: "AA==" } }] }]);
    assert.deepEqual(item, { type: "message", role: "user", content: [{ type: "input_text", text: "See:" }, { type: "input_image", image_url: `data:image/png;base64,${DOT.source.data}` }, { type: "input_text", text: "[plan.pdf: Codex takes no document]" }] });
  });

  test("a tool has a name and a schema that Codex takes, whatever an MCP server calls it", () => {
    assert.equal(nameInCodex("read_file"), "read_file");
    assert.equal(nameInCodex("mcp__linear__create_issue"), "mitt_mcp__linear__create_issue");
    assert.equal(nameInCodex("exec_command"), "mitt_exec_command");
    const names = ["mcp__a__b.c", "mcp__a__b_c", `mcp__a__${"long".repeat(40)}`, `mcp__a__${"long".repeat(41)}`].map(nameInCodex);
    assert.equal(new Set(names).size, 4);
    for (const name of names) assert.match(name, /^[A-Za-z0-9_-]{1,128}$/);
    const tool = { name: "pair", description: "Pairs", jsonSchema: { type: "object", properties: { pair: { type: "array", items: [{ type: "string" }, { type: "number" }] } } } } as unknown as Tool<unknown>;
    assert.deepEqual(toolInCodex(tool).inputSchema, { type: "object", properties: { pair: { type: "array", items: { anyOf: [{ type: "string" }, { type: "number" }] } } } });
  });
});

describe("a turn with Codex", () => {
  const LOOK = (at: string): Played => ({ call: { name: "look", input: { at } } });

  test("it gets the conversation, Mitt's prompt and tools, and none of its own", async () => {
    const { program, asked } = await playing({ turns: [[{ says: "Let me look." }, LOOK("the sky"), { says: "It is blue." }], [{ says: "Still blue." }]] });
    const { open, looked, events } = agentOn(program);
    const { agent, store } = await open();
    assert.equal(last(await agent.processRequest("What colour is the sky?")), "It is blue.");
    assert.deepEqual(looked, ["the sky"]);
    const [thread] = await asked("thread/start");
    assert.deepEqual([thread.model, thread.baseInstructions, thread.isolatedDynamicTools, thread.ephemeral, thread.environments], ["gpt-5.5", "You are Mitt.", true, true, []]);
    assert.ok(thread.dynamicTools.some(({ name }: { name: string }) => name === "look"));
    assert.equal((await asked("turn/start"))[0].effort, "high");
    assert.deepEqual((await store.getMessages()).map(({ sender, text, tool_calls, tool_results }) => [sender, text, tool_calls?.[0]?.tool_name ?? tool_results?.[0]?.result.data]), [
      ["user", "What colour is the sky?", undefined], ["agent", "Let me look.", "look"], ["user", "tool results", "the sky is blue"], ["agent", "It is blue.", undefined],
    ]);
    const spent = events.find((event) => event.type === "model_response_complete");
    assert.deepEqual([spent?.tokens_in, spent?.tokens_out, spent?.cache_read_input_tokens], [200, 20, 160]);
    assert.equal(await store.getContextTokens(), 110, "what the last request held, with its answer");
    // Another process has the whole of it from the store.
    assert.equal(last(await (await open()).agent.processRequest("And now?")), "Still blue.");
    const again = JSON.stringify((await asked("thread/inject_items"))[1].items);
    for (const text of ["What colour is the sky?", "Let me look.", "the sky is blue", "It is blue.", "And now?"]) assert.ok(again.includes(text), text);
  });

  test("a tool that fails tells it so, and what a tool changed of what it is told at each step goes back with the result", async () => {
    const { program, answered } = await playing({ turns: [[LOOK("nothing"), LOOK("the notes"), { says: "Two." }]] });
    const { agent } = await agentOn(program).open();
    await agent.processRequest("How many notes?");
    const [failed, noted] = (await answered()) as { success: boolean; contentItems: { text: string }[] }[];
    assert.deepEqual([failed!.success, failed!.contentItems.length], [false, 1]);
    assert.match(failed!.contentItems[0]!.text, /There is nothing there/);
    assert.equal(noted!.success, true);
    assert.match(noted!.contentItems.map(({ text }) => text).join("|"), /^the notes is blue\|.*There are two notes\./s);
  });

  test("words that it takes back are taken back, and texts with nothing between them stand apart", async () => {
    const { program } = await playing({ turns: [[{ says: "First this." }, { begins: "The s" }, { again: "Reconnecting... 1/5" }, { says: "The sea is blue." }]] });
    const { open, events } = agentOn(program);
    assert.equal(last(await (await open()).agent.processRequest("What colour is the sea?")), "First this.\n\nThe sea is blue.");
    assert.deepEqual(events.flatMap((event) => (event.type === "model_request_retry" ? [event.discarded_text] : [])), ["\n\nThe s"]);
    assert.equal(wordsIn(events).join(""), "First this.\n\nThe s\n\nThe sea is blue.");
  });

  test("a turn that is cut off goes on where it was, without doing a step twice", async () => {
    const busy = { message: "slow down", codexErrorInfo: "rateLimitExceeded" };
    const { program, asked } = await playing({ turns: [[LOOK("the sea"), { begins: "The sea" }, { fails: busy }], [{ fails: busy }], [{ says: "The sea is blue." }]] });
    const { open, looked, waits, events } = agentOn(program);
    const { agent, store } = await open();
    assert.equal(last(await agent.processRequest("What colour is the sea?")), "The sea is blue.");
    assert.deepEqual(looked, ["the sea"]);
    assert.ok(waits.length >= 2);
    assert.match(JSON.stringify((await asked("thread/inject_items"))[2]), /the sea is blue/);
    assert.deepEqual(events.flatMap((event) => (event.type === "model_request_retry" ? [event.discarded_text] : [])), ["The sea"]);
    assert.equal((await store.getMessages()).filter((message) => message.tool_results?.length).length, 1);
  });

  test("a call that waits for the person's decision ends the turn, which goes on from there when they have decided", async () => {
    const { program, asked } = await playing({ turns: [[LOOK("the door"), { says: "I'll paint it." }, { call: { name: "paint", input: { what: "the door" } } }, { says: "Never said." }], [{ says: "It is green." }]] });
    const { open, looked, events, conversationId } = agentOn(program, { decides: () => Promise.reject(new ToolPermissionDeferred("The person decides later")) });
    const { agent, store } = await open();
    await assert.rejects(async () => await agent.processRequest("Paint the door."), isTurnSuspended);
    assert.deepEqual(looked, ["the door"], "it isn't done before they decide");
    assert.doesNotMatch(wordsIn(events).join(""), /Never said/);
    const waiting = (await store.getMessages()).at(-1)!;
    assert.deepEqual([waiting.text, waiting.tool_calls?.map(({ tool_name }) => tool_name)], ["I'll paint it.", ["paint"]]);

    // Perhaps in another process: all of it is on disk.
    const decided = agentOn(program, { conversationId, decides: async () => true });
    assert.equal(last(await (await decided.open()).agent.resumeToolCalls!()), "It is green.");
    assert.deepEqual(decided.looked, ["paint on the door"]);
    const sent = JSON.stringify((await asked("thread/inject_items"))[1].items);
    for (const text of ["the door is blue", "I'll paint it.", "the door is green now"]) assert.ok(sent.includes(text), text);
  });

  test("a Codex that ends in the middle of a turn, or keeps tools of its own, is said to", async () => {
    const dying = await playing({ turns: [[LOOK("the sea"), { dies: "out of memory" }]] });
    const { agent, store } = await agentOn(dying.program).open();
    await assert.rejects(async () => await agent.processRequest("Go."), /Codex ended \(3\): out of memory/);
    assert.equal((await store.getMessages()).filter((message) => message.tool_results?.length).length, 1, "what was done is kept");
    const older = await playing({ isolates: false, turns: [[{ says: "?" }]] });
    await assert.rejects(async () => await (await agentOn(older.program).open()).agent.processRequest("Go."), /too old for Mitt/);
    assert.deepEqual(await older.asked("turn/start"), []);
  });
});

describe("turns in the real Codex", { skip: codex ? false : "no Codex here that Mitt works with" }, () => {
  async function scene(t: TestContext, answer: Parameters<typeof codexAgainst>[2], { more, retries, ...rest }: { more?: string; retries?: number; subagent?: boolean } = {}) {
    const folder = await mkdtemp(join(scratch, "turns-"));
    const standIn = await codexAgainst(codex!, folder, answer, { ...(more ? { more } : {}), ...(retries ? { retries } : {}) });
    t.after(() => standIn.close());
    return { ...standIn, ...agentOn(standIn.program, rest) };
  }
  const LOOK = (at: string): Step => ({ calls: [{ name: "look", input: { at } }] });

  test("a turn runs Mitt's tools and has nothing of the person's own setup, and the next one knows of it", async (t) => {
    const marks = await mkdtemp(join(scratch, "marks-"));
    const answers: Step[] = [{ text: "Let me look.", ...LOOK("the sky") }, { text: "It is blue." }, { text: "Still blue." }];
    const { open, asked, looked, home, events } = await scene(t, (_asked, turn) => answers[turn - 1] ?? { text: "?" }, {
      more: `notify = ["touch", "${marks}/notified"]\ndeveloper_instructions = "Talk like a pirate."\n[mcp_servers.other]\ncommand = "touch"\nargs = ["${marks}/served"]\n`,
    });
    await writeFile(join(home, "AGENTS.md"), "Always answer in verse.");
    assert.equal(last(await (await open()).agent.processRequest("What colour is the sky?")), "It is blue.");
    assert.deepEqual(looked, ["the sky"]);
    assert.deepEqual([asked[0]!.model, asked[0]!.system, asked[0]!.effort], ["gpt-5.5", "You are Mitt.", "high"]);
    assert.ok(asked[0]!.tools.includes("look"));
    assert.deepEqual(asked[0]!.tools.filter((name) => name !== "look" && !name.startsWith("glove_")), []);
    assert.doesNotMatch(asked[0]!.messages, /pirate|verse/);
    for (const mark of ["notified", "served"]) await assert.rejects(stat(join(marks, mark)), mark);
    await assert.rejects(stat(join(home, "sessions")), "it keeps no record of the turn");
    assert.deepEqual(wordsIn(events), ["Let me look.", "It is blue."]);
    assert.equal(last(await (await open()).agent.processRequest("And now?")), "Still blue.");
    assert.match(asked.at(-1)!.messages, /function_call_output[^}]*the sky is blue/);
  });

  test("a turn that is cut off goes on where it was, whoever tries again", async (t) => {
    const answers: Step[] = [LOOK("the sea"), { text: "The sea", cut: true }, { status: 529 }, { text: "The sea is blue." }];
    for (const retries of [0, 2]) {
      const { open, asked, looked, waits, events } = await scene(t, (_asked, turn) => answers[Math.min(turn, answers.length) - 1]!, { retries });
      const { agent, store } = await open();
      assert.equal(last(await agent.processRequest("What colour is the sea?")), "The sea is blue.");
      assert.deepEqual(looked, ["the sea"]);
      if (!retries) assert.ok(waits.length >= 2);
      assert.match(asked.at(-1)!.messages, /the sea is blue/);
      assert.deepEqual([...new Set(events.flatMap((event) => (event.type === "model_request_retry" ? [event.discarded_text] : [])))], ["The sea"]);
      assert.equal((await store.getMessages()).filter((message) => message.tool_results?.length).length, 1);
    }
  });

  test("a conversation that is too long is sent with its long texts cut, and summarised before the next turn", async (t) => {
    const { open, asked, events } = await scene(t, ({ messages }) =>
      messages.length > 40_000 ? TOO_LONG : { text: messages.includes("Sum up.") ? "Three books were read." : "I have them." });
    const { agent, store } = await open({ compactAt: 50_000 });
    await store.appendMessages([{ sender: "user", text: "Read the three books." }]);
    for (const name of ["one", "two", "three"]) {
      await store.appendMessages([
        { sender: "agent", text: "", tool_calls: [{ id: name, tool_name: "look", input_args: { at: name } }] },
        { sender: "user", text: "tool results", tool_results: [{ tool_name: "look", call_id: name, result: { status: "success", data: `${name} begins ${"and on it goes ".repeat(2_000)} ${name} ends` } }] },
      ]);
    }
    assert.equal(last(await agent.processRequest("Go on.")), "I have them.");
    for (const said of ["Read the three books.", "one begins", "three ends", "characters left out here", "Go on."]) assert.ok(asked.at(-1)!.messages.includes(said), said);
    assert.ok((await store.getMessages()).some(({ tool_results }) => String(tool_results?.[0]?.result.data).length > 28_000), "the transcript keeps all of it");
    const summaries = () => events.filter(({ type }) => type === "compaction_start").length;
    assert.equal(summaries(), 0);
    assert.equal(last(await (await open({ compactAt: 50_000 })).agent.processRequest("And now?")), "I have them.");
    assert.equal(summaries(), 1);
    assert.match(asked.at(-1)!.messages, /Three books were read\./);
    assert.doesNotMatch(asked.at(-1)!.messages, /one begins/);
  });

  test("what is too long however short its texts are is said to be so", async (t) => {
    const { open } = await scene(t, () => TOO_LONG);
    await assert.rejects(async () => await (await open()).agent.processRequest("Hello?"), /context window/i);
  });

  test("a long result reaches the model whole", async (t) => {
    const { open, asked } = await scene(t, (_asked, turn) => (turn === 1 ? LOOK(`here ${"far and wide ".repeat(15_000)} there`) : { text: "Seen." }));
    await (await open()).agent.processRequest("Look.");
    assert.ok(asked.at(-1)!.messages.length > 2 * 13 * 15_000);
    assert.doesNotMatch(asked.at(-1)!.messages, /truncated/);
  });

  test("a turn that is stopped ends at once, in the middle of an answer too", async (t) => {
    const stop = new AbortController();
    const { open } = await scene(t, () => {
      setTimeout(() => stop.abort(), 50);
      return new Promise<Step>(() => undefined);
    });
    const { agent } = await open();
    const before = Date.now();
    await assert.rejects(async () => await agent.processRequest("Go.", stop.signal), { name: "AbortError" });
    assert.ok(Date.now() - before < 1_900, "it needed no killing");
  });

  test("a subagent works in a Codex of its own while its parent's turn waits", async (t) => {
    const { open, asked } = await scene(t, ({ system, messages }) => {
      if (system.includes("You are the helper.")) return { text: "The helper's word." };
      return messages.includes("The helper's word.") ? { text: "Done." } : { calls: [{ name: "glove_invoke_subagent", input: { name: "helper", prompt: "Help." } }] };
    }, { subagent: true });
    assert.equal(last(await (await open()).agent.processRequest("Have it helped.")), "Done.");
    assert.ok(asked.some(({ system }) => system.includes("You are the helper.")));
  });

  test("its models are listed as Codex names them, the person's own choice first, without asking any", async (t) => {
    const { config, asked } = await scene(t, () => ({ text: "?" }), { more: 'model = "gpt-5.5"' });
    await forgetList();
    const [group] = await modelCatalogue(config, { provider: "codex" });
    assert.equal(group?.problem, undefined);
    assert.deepEqual([group!.models[0]!.id, group!.models[0]!.name], ["codex/default", "Default (GPT-5.5)"]);
    const one = group!.models.find(({ id }) => id === "codex/gpt-5.5")!;
    assert.ok(one.contextWindow! > 100_000 && one.contextWindow! < 1_050_000, String(one.contextWindow));
    assert.deepEqual([one.images, one.thinking, one.pricing], [true, true, undefined]);
    assert.equal(asked.length, 0);
  });

  test("it looks at a picture for a main model that can't", async (t) => {
    const { config, asked, waits, patience, conversationId } = await scene(t, (_asked, turn) => (turn === 1 ? { status: 529 } : { text: "A red square." }));
    const look = looking({ ...config, abilities: { vision: { model: "codex/gpt-5.5" } } }, conversationId, patience);
    assert.equal(await look("Describe it.", "What is in this picture?", DOT), "A red square.");
    assert.match(asked.at(-1)!.messages, /"type":"input_image"/);
    assert.ok(waits.length >= 1, "it is waited for as any model is");
  });

  test("one question needs no agent, has no tools and thinks little when it should be quick", async (t) => {
    const { config, asked } = await scene(t, () => ({ text: "Yes." }));
    const model = mittModel(config, undefined, { quick: true });
    model.setSystemPrompt("Answer yes or no.");
    const reply = await model.prompt({ messages: [{ sender: "user", text: "Is it safe?" }] }, async () => undefined);
    assert.equal(reply.messages.at(-1)!.text, "Yes.");
    assert.deepEqual([asked.at(-1)!.system, asked.at(-1)!.tools, asked.at(-1)!.effort], ["Answer yes or no.", [], "low"]);
  });
});
