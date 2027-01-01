import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { Message, NotifySubscribersFunction, Tool } from "glove-core";
import { z } from "zod";
import { askThere } from "./fixtures/openai-here.mjs";
import { openAiService, type Asked, type Continues, type Step } from "./fixtures/openai-service.js";

const accounts = await import("../src/models/chatgpt/accounts.js");
const { ChatGptModel } = await import("../src/models/chatgpt/model.js");
const { ChatGptSignIns } = await import("../src/models/chatgpt/sign-in.js");
const { agentModel } = await import("../src/models/agent-model.js");
const { modelCatalogue, modelInfo } = await import("../src/models/catalogue.js");
const { needsEyes } = await import("../src/models/abilities.js");
const { priceUsage } = await import("../src/models/cost.js");
const { chooseModel, thinkingLevels } = await import("../src/models/index.js");
const { Patience } = await import("../src/models/patience.js");
const { cachedInInput } = await import("../src/models/session.js");
const { knownTiers, priceOf } = await import("../src/models/tiers.js");
const { troubleOf } = await import("../src/models/trouble.js");
const { configMethods } = await import("../src/daemon/methods/config.js");
const { readUserConfig } = await import("../src/project/config.js");
const { isSecretPath } = await import("../src/project/permissions.js");
const { secretValues } = await import("../src/project/redact.js");
const { configView, updateUserConfig } = await import("../src/project/user-config.js");

const HOST = "ext_agent_host_id";
const never = new AbortController().signal;

/** A person without anything yet, and OpenAI as a stand-in. */
async function scene(t: TestContext, { config = {}, answer }: { readonly config?: object; readonly answer?: (asked: Asked, turn: number) => Step | Promise<Step> } = {}) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "mitt-chatgpt-")));
  Object.assign(process.env, { XDG_CONFIG_HOME: join(dir, "config"), MITT_HOME: join(dir, "home") });
  const folder = join(dir, "config", "mitt");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "config.json"), JSON.stringify(config));
  // OpenRouter's list, as if it had been read today.
  await mkdir(join(dir, "home", "models"), { recursive: true });
  await writeFile(join(dir, "home", "models", "openrouter-reference.json"), JSON.stringify({
    version: 1,
    fetchedAt: new Date().toISOString(),
    models: [{ id: "openai/gpt-6.2-sol", name: "OpenAI: GPT-6.2 Sol", context_length: 400_000, pricing: { prompt: "0.000002", completion: "0.00001" }, supported_parameters: ["reasoning"] }],
  }));
  const real = globalThis.fetch;
  const openAi = await openAiService(answer);
  askThere(openAi.origin);
  const signIns = new ChatGptSignIns();
  t.after(async () => {
    globalThis.fetch = real;
    await signIns.stop();
    await openAi.close();
    await rm(dir, { recursive: true, force: true });
  });
  const file = join(folder, "chatgpt.json");
  const kept = async () => JSON.parse(await readFile(file, "utf8")) as { host: string; unfinished?: string; accounts: { clientId: string; email: string; tokens?: { access: string; refresh?: string; expiresAt: number } }[] };
  return {
    openAi,
    signIns,
    file,
    kept,
    /** Changes what is kept of the first account's tokens. */
    async age(change: (tokens: { access: string; refresh?: string; expiresAt: number }) => void) {
      const all = await kept();
      change(all.accounts[0]!.tokens!);
      await writeFile(file, JSON.stringify(all));
    },
    /** Signs somebody in, all the way, and answers how it stands. */
    async signIn(who = "ada", does: Continues = {}, account?: string) {
      const { id, url } = await signIns.start({ account });
      const page = await openAi.signIn(url, who, does);
      return { now: await signIns.state(id, 5_000, never), page };
    },
  };
}

const asked = (text: string): Message => ({ sender: "user", text });
const events: { type: string; data: unknown }[] = [];
const quiet: NotifySubscribersFunction = async (type, data) => void events.push({ type, data });
const said = async (messages: Message[], tools: Tool<never>[] = [], options = {}) => {
  events.length = 0;
  const model = new ChatGptModel({ model: "gpt-6.2-sol", ...options });
  model.setSystemPrompt("You are Mitt.");
  return model.prompt({ messages, tools: tools as unknown as Tool<unknown>[] }, quiet);
};
const lamp = { name: "lamp", description: "Switches the lamp.", input_schema: z.object({ on: z.boolean() }), run: async () => ({ status: "success", data: "ok" }) } as unknown as Tool<never>;

describe("signing in with ChatGPT", () => {
  test("the first time makes Mitt known to OpenAI, and gives somebody without a model their first", async (t) => {
    const { openAi, signIn, kept, file } = await scene(t);
    const { now, page } = await signIn();
    assert.ok(now.state === "done");
    assert.deepEqual(now, { state: "done", account: { id: "oaiapp_1", name: "ada@example.com", active: true, signedIn: true, usesPlan: true }, first: true });
    assert.match(page, /You&#39;re signed in to ChatGPT/);
    assert.equal(openAi.seen.pages[0]!.get("agent_name_hint"), "Mitt");
    assert.equal(openAi.seen.pages[0]!.get(HOST), (await kept()).host);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.equal((await readUserConfig()).model, "chatgpt/gpt-6.2-sol");

    const view = await configView();
    const chatGpt = view.providers.find(({ id }) => id === "chatgpt")!;
    assert.deepEqual([chatGpt.signIn, chatGpt.accounts?.length, view.chosen, view.problem], [{ state: "ready" }, 1, "chatgpt/gpt-6.2-sol", undefined]);
    assert.doesNotMatch(JSON.stringify(view), /access-ada|refresh-ada/);
  });

  test("a model somebody has stays theirs", async (t) => {
    const { signIn } = await scene(t, { config: { model: "openai/gpt-4.1", providers: { openai: { apiKey: "sk-of-their-own" } } } });
    await signIn();
    assert.equal((await readUserConfig()).model, "openai/gpt-4.1");
  });

  test("signing in again goes on as the same app, and isn't the first time any more", async (t) => {
    const { openAi, signIn, kept } = await scene(t);
    await signIn();
    const { now } = await signIn("ada", {}, "oaiapp_1");
    assert.ok(now.state === "done" && !now.first);
    const again = openAi.seen.pages[1]!;
    assert.deepEqual([again.get("client_id"), again.get("login_hint"), again.get("prompt")], ["oaiapp_1", "ada@example.com", null]);
    assert.equal((await kept()).accounts.length, 1);
  });

  test("somebody else than who was to sign in again isn't taken for them", async (t) => {
    const { signIn, kept } = await scene(t);
    await signIn();
    const { now } = await signIn("bea", {}, "oaiapp_1");
    assert.ok(now.state === "failed");
    assert.match(now.problem, /another ChatGPT account than ada@example\.com/);
    assert.equal((await kept()).accounts[0]!.email, "ada@example.com");
  });

  test("a second account is one beside the first, on the same computer, and either is used", async (t) => {
    const { openAi, signIn } = await scene(t);
    await signIn();
    await signIn("bea");
    assert.deepEqual((await accounts.accounts()).map(({ name, active }) => [name, active]), [["ada@example.com", false], ["bea@example.com", true]]);
    assert.equal(openAi.hosts.size, 1);
    assert.match(await accounts.accessToken(), /^access-bea/);
    await accounts.useAccount("oaiapp_1");
    assert.match(await accounts.accessToken(), /^access-ada/);
  });

  test("one who doesn't let Mitt use the plan is signed in, and asked again only when they want to be", async (t) => {
    const { openAi, signIn } = await scene(t);
    const { now } = await signIn("ada", { plan: false });
    assert.ok(now.state === "done" && !now.account.usesPlan && !now.first);
    assert.equal(await accounts.chatGptState(), "not-allowed");
    await assert.rejects(accounts.accessToken(), { message: accounts.CHATGPT_HELP["not-allowed"] });
    assert.equal((await readUserConfig()).model, undefined);

    const again = await signIn("ada", {}, "oaiapp_1");
    assert.ok(again.now.state === "done" && again.now.first);
    assert.equal(openAi.seen.pages[1]!.get("prompt"), "consent");
    assert.equal(await accounts.chatGptState(), "ready");
  });

  test("one that is refused leaves nothing behind", async (t) => {
    const { signIn, kept } = await scene(t);
    const { now, page } = await signIn("ada", { refuse: true });
    assert.deepEqual(now, { state: "failed", problem: "You didn't allow it there." });
    assert.match(page, /You aren&#39;t signed in to ChatGPT/);
    const { accounts: known, unfinished } = await kept();
    assert.deepEqual([known, unfinished], [[], undefined]);
  });

  test("one that fails halfway is gone on with as the app it made", async (t) => {
    const { openAi, signIn, kept } = await scene(t);
    openAi.have({ tokens: 503 });
    assert.equal((await signIn()).now.state, "failed");
    assert.equal((await kept()).unfinished, "oaiapp_1");
    openAi.have({});
    assert.equal((await signIn()).now.state, "done");
    assert.equal(openAi.seen.pages[1]!.get("client_id"), "oaiapp_1");
    assert.equal((await kept()).unfinished, undefined);
  });

  /** Where a page sends the browser by itself. */
  const onward = (page: string) => /http-equiv="refresh" content="0; url=([^"]+)"/.exec(page)![1]!.replace(/&#(\d+);/g, (_all, code) => String.fromCharCode(Number(code)));

  test("a code that OpenAI takes back is asked for once more in the same tab, as the same app", async (t) => {
    const { openAi, signIns, kept } = await scene(t);
    openAi.have({ codes: 1 });
    const { id, url } = await signIns.start({});
    const address = openAi.addressAfter(url, "ada");
    // Some browsers load a page twice.
    const [page, twice] = await Promise.all([address, address].map(async (one) => (await fetch(one)).text()));
    assert.equal(twice, page);
    assert.deepEqual(await signIns.state(id, 0, never), { state: "waiting" });
    assert.match(await openAi.signIn(onward(page!), "ada"), /You&#39;re signed in/);
    assert.equal((await signIns.state(id, 0, never)).state, "done");
    const [first, second] = openAi.seen.pages;
    assert.deepEqual([first!.get("client_id"), second!.get("client_id"), second!.get("redirect_uri")], ["dynamic_agent_client", "oaiapp_1", first!.get("redirect_uri")]);
    for (const fresh of ["state", "nonce", "code_challenge"]) assert.notEqual(first!.get(fresh), second!.get(fresh));
    assert.deepEqual([(await kept()).accounts.length, (await kept()).unfinished], [1, undefined]);
  });

  test("refused twice it fails, saying so, and the next one begins anew", async (t) => {
    const { openAi, signIns, signIn, kept } = await scene(t);
    openAi.have({ codes: 2 });
    const { id, url } = await signIns.start({});
    const end = await openAi.signIn(onward(await openAi.signIn(url, "ada")), "ada");
    assert.match(end, /You aren&#39;t signed in to ChatGPT/);
    assert.match(JSON.stringify(await signIns.state(id, 0, never)), /failed.*took back the sign-in it had just given \(invalid_grant\)/);
    assert.equal((await kept()).unfinished, undefined);
    assert.equal((await signIn()).now.state, "done");
    assert.equal(openAi.seen.pages[2]!.get("client_id"), "dynamic_agent_client");
  });

  test("the app of a sign-in that failed before is given up when it is refused, or never answered", async (t) => {
    const { openAi, signIns, signIn, file, kept } = await scene(t);
    const before = { version: 1, host: "urn:uuid:00000000-0000-4000-8000-000000000000", accounts: [], unfinished: "oaiapp_old" };
    await writeFile(file, JSON.stringify(before));
    openAi.have({ codes: 1 });
    const { url } = await signIns.start({});
    assert.match(await openAi.signIn(onward(await openAi.signIn(url, "ada")), "ada"), /You&#39;re signed in/);
    assert.deepEqual(openAi.seen.pages.map((page) => page.get("client_id")), ["oaiapp_old", "dynamic_agent_client"]);
    assert.equal((await kept()).host, before.host);

    await writeFile(file, JSON.stringify(before));
    await signIns.start({});
    await signIn();
    assert.equal(openAi.seen.pages[2]!.get("client_id"), "dynamic_agent_client");
  });

  test("somebody whose browser is elsewhere is told to start again", async (t) => {
    const { openAi, signIns } = await scene(t);
    openAi.have({ codes: 1 });
    const { id, url } = await signIns.start({});
    assert.match(JSON.stringify(await signIns.finish(id, openAi.addressAfter(url, "ada"))), /failed.*Start again/);
  });

  for (const [what, idToken] of Object.entries({
    "of another sign-in": { nonce: "x".repeat(43) },
    "for another app": { audience: "oaiapp_9" },
    "of another service": { issuer: "https://elsewhere.example" },
    "that another key signed": { key: "another" },
  } as const)) {
    test(`an ID token ${what} signs nobody in`, async (t) => {
      const { signIn } = await scene(t);
      assert.equal((await signIn("ada", { idToken })).now.state, "failed");
      assert.deepEqual(await accounts.accounts(), []);
    });
  }

  test("an answer that is for another app, or names none, isn't taken", async (t) => {
    const { openAi, signIns, signIn } = await scene(t);
    const { id, url } = await signIns.start({});
    const address = new URL(openAi.addressAfter(url, "ada"));
    address.searchParams.delete("client_id");
    assert.match(JSON.stringify(await signIns.finish(id, address.href)), /failed.*didn't finish/);

    await signIn();
    const again = await signIns.start({ account: "oaiapp_2" });
    const other = new URL(openAi.addressAfter(again.url, "ada"));
    other.searchParams.set("client_id", "oaiapp_7");
    assert.match(JSON.stringify(await signIns.finish(again.id, other.href)), /failed.*another app/);
  });
});

describe("the tokens of a sign-in", () => {
  test("one that is about to run out is renewed once, however many ask, in however many programs", async (t) => {
    const { openAi, signIn, age, kept } = await scene(t);
    await signIn();
    await age((tokens) => (tokens.expiresAt = Date.now() + 60_000));
    const other = async () => {
      const program = `const { askThere } = await import(${JSON.stringify(new URL("./fixtures/openai-here.mjs", import.meta.url).href)}); askThere(${JSON.stringify(openAi.origin)});
        const { accessToken } = await import(${JSON.stringify(new URL("../src/models/chatgpt/accounts.ts", import.meta.url).href)}); process.stdout.write(await accessToken());`;
      const { stdout } = await promisify(execFile)(process.execPath, ["--import", "tsx", "--input-type=module", "-e", program], { cwd: fileURLToPath(new URL("..", import.meta.url)) });
      return stdout;
    };
    const tokens = await Promise.all([other(), other(), accounts.accessToken(), accounts.accessToken()]);
    assert.equal(openAi.seen.renewals, 1);
    assert.deepEqual([...new Set(tokens)], [(await kept()).accounts[0]!.tokens!.access]);
  });

  test("one still serves while OpenAI can't be asked for the next, and trouble that passes signs nobody out", async (t) => {
    const { openAi, signIn, age } = await scene(t);
    await signIn();
    openAi.have({ tokens: 503 });
    await age((tokens) => (tokens.expiresAt = Date.now() + 60_000));
    assert.match(await accounts.accessToken(), /^access-ada/);
    await age((tokens) => (tokens.expiresAt = Date.now() - 1));
    await assert.rejects(accounts.accessToken(), (error) => troubleOf(error, true) === "busy");
    assert.equal(await accounts.chatGptState(), "ready");
    openAi.have({});
    assert.match(await accounts.accessToken(), /^access-ada/);
  });

  test("once it can't be renewed the person signs in again, as who they were", async (t) => {
    const { openAi, signIn, age } = await scene(t);
    await signIn();
    openAi.expire(true);
    await age((tokens) => (tokens.expiresAt = 0));
    await assert.rejects(accounts.accessToken(), { message: accounts.CHATGPT_HELP["signed-out"] });
    assert.deepEqual((await accounts.accounts()).map(({ name, signedIn, active }) => [name, signedIn, active]), [["ada@example.com", false, true]]);
    assert.equal((await configView()).problem, accounts.CHATGPT_HELP["signed-out"]);
    await signIn("ada", {}, "oaiapp_1");
    assert.equal((await configView()).problem, undefined);
  });

  test("one that OpenAI refuses before its time is renewed for the same request", async (t) => {
    const { openAi, signIn } = await scene(t);
    await signIn();
    openAi.expire();
    const { messages: [reply] } = await said([asked("Hi")]);
    assert.equal(reply!.text, "Hello.");
    assert.equal(openAi.seen.renewals, 1);
  });

  test("signing out ends it at OpenAI too, and says when that isn't sure", async (t) => {
    const { openAi, signIn, kept } = await scene(t);
    await signIn();
    const refresh = (await kept()).accounts[0]!.tokens!.refresh!;
    assert.deepEqual(await accounts.signOut("oaiapp_1"), { ended: true });
    assert.deepEqual(openAi.seen.revoked, [refresh]);
    assert.equal(await accounts.chatGptState(), "signed-out");
    assert.doesNotMatch(JSON.stringify(await kept()), /access-|refresh-/);

    await signIn("ada", {}, "oaiapp_1");
    openAi.have({ revoke: 503 });
    assert.deepEqual(await accounts.signOut("oaiapp_1", { forget: true }), { ended: false });
    assert.deepEqual(await accounts.accounts(), []);
  });

  test("no agent sees them: not in the file, and not in what a tool gives back", async (t) => {
    const { signIn, file, kept } = await scene(t);
    await signIn();
    assert.equal(isSecretPath(file), true);
    const { access, refresh } = (await kept()).accounts[0]!.tokens!;
    const secrets = await secretValues({}, "/nowhere", {});
    assert.ok(secrets.includes(access) && secrets.includes(refresh!));
    await writeFile(file, "{");
    assert.deepEqual(await secretValues({}, "/nowhere", {}), []);
  });
});

describe("models on the ChatGPT plan", () => {
  test("they are OpenAI's list for the account, in its order, without a price", async (t) => {
    const { openAi, signIn } = await scene(t);
    assert.deepEqual((await modelCatalogue({})).map(({ provider }) => provider).filter((id) => id === "chatgpt"), [], "nobody has had anything to do with it");
    const [none] = await modelCatalogue({}, { provider: "chatgpt" });
    assert.deepEqual([none!.models, none!.problem], [[], accounts.CHATGPT_HELP["signed-out"]]);

    await signIn();
    const [list] = await modelCatalogue({}, { provider: "chatgpt" });
    assert.deepEqual(list!.models, [
      { id: "chatgpt/gpt-6.2-sol", provider: "chatgpt", model: "gpt-6.2-sol", name: "GPT-6.2 Sol", contextWindow: 400_000, thinking: true, images: true },
      { id: "chatgpt/gpt-6.1-luna", provider: "chatgpt", model: "gpt-6.1-luna", name: "GPT-6.1 Luna", images: true },
    ]);
    openAi.offer([{ slug: "gpt-7", display_name: "GPT-7", visibility: "list" }]);
    await signIn("bea");
    assert.deepEqual((await modelCatalogue({}, { provider: "chatgpt" }))[0]!.models.map(({ id }) => id), ["chatgpt/gpt-7"], "another account has its own");
    await accounts.useAccount("oaiapp_1");
    assert.equal((await modelCatalogue({}, { provider: "chatgpt" }))[0]!.models.length, 2);
  });

  test("they are chosen without a key, and take no key or address", async (t) => {
    const { signIn } = await scene(t);
    assert.deepEqual(chooseModel({ model: "chatgpt" }), { provider: "chatgpt", model: "gpt-6.2-sol" });
    assert.throws(() => chooseModel({}), /Mitt has no model/);
    assert.deepEqual(thinkingLevels("chatgpt"), ["auto", "low", "medium", "high"]);
    assert.equal(cachedInInput("chatgpt"), true);
    await assert.rejects(updateUserConfig({ provider: { id: "chatgpt", baseURL: "https://elsewhere.example/v1" } }), /no key and no address/);
    await assert.rejects(async () => configMethods["config.set"]!({ provider: { id: "chatgpt", apiKey: "sk-123456" } }, {} as never), /no key and no address/);

    const tiers = { light: { model: "chatgpt/gpt-6.1-luna" } };
    assert.deepEqual(await knownTiers({ tiers }), []);
    await signIn();
    const [tier] = await knownTiers({ tiers });
    assert.match(priceOf(tier!), /ChatGPT plan/);
    assert.equal(needsEyes({ abilities: { vision: { model: "openai/gpt-4.1" } } }, await modelInfo({}, "chatgpt", "gpt-6.1-luna")), false);
    const { cost, unpriced } = await priceUsage({}, { "chatgpt/gpt-6.2-sol": { requests: 1, input: 10, cacheRead: 0, cacheWrite: 0, output: 5 } });
    assert.deepEqual([cost, unpriced], [undefined, []]);
  });
});

describe("a conversation on the ChatGPT plan", () => {
  test("a request is what the route takes, and the answer is heard as it comes", async (t) => {
    const { openAi, signIn } = await scene(t, { answer: () => ({ aside: "Let me look — für dich.", text: "It is on.", calls: [{ name: "lamp", input: { on: true } }] }) });
    await signIn();
    const reply = await said([{ sender: "user", text: "", content: [{ type: "text", text: "Lamp on" }, { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } }] }], [lamp], { thinking: "high", conversation: "c1" });
    const [message] = reply.messages;
    const text = "Let me look — für dich.\n\nIt is on.";
    assert.equal(message!.text, text);
    assert.equal(events.filter(({ type }) => type === "text_delta").map(({ data }) => (data as { text: string }).text).join(""), text);
    assert.deepEqual(events.filter(({ type }) => type === "tool_use").map(({ data }) => data), [{ id: "call_1_0", name: "lamp", input: { on: true } }]);
    assert.deepEqual([reply.tokens_in, reply.tokens_out, reply.cache_read_input_tokens, reply.stop_reason], [110, 7, 100, "tool_calls"]);

    const [request] = openAi.seen.asked;
    assert.deepEqual([request!.model, request!.instructions, request!.reasoning], ["gpt-6.2-sol", "You are Mitt.", { effort: "high" }]);
    assert.match(request!.prompt_cache_key!, /^[0-9a-f]{64}$/);
    assert.deepEqual(request!.tools!.map(({ name, tools }) => [name, tools.map((tool) => [tool.name, tool.strict])]), [["mitt", [["lamp", false]]]]);
    assert.deepEqual(request!.input, [{ type: "message", role: "user", content: [{ type: "input_text", text: "Lamp on" }, { type: "input_image", detail: "auto", image_url: "data:image/png;base64,AAAA" }] }]);
  });

  test("what the model thought goes back with its reply, for as long as that is as it was", async (t) => {
    const { openAi, signIn } = await scene(t, { answer: (_asked, turn) => (turn === 1 ? { text: "On it.", calls: [{ name: "lamp", input: { on: true } }] } : { text: "Done." }) });
    await signIn();
    const { messages: [reply] } = await said([asked("Lamp on")], [lamp]);
    // As the transcript keeps it.
    const kept = JSON.parse(JSON.stringify(reply)) as Message;
    const result: Message = { sender: "user", text: "", tool_results: [{ tool_name: "lamp", call_id: "call_1_0", result: { status: "success", data: "ok" } }] };
    await said([asked("Lamp on"), kept, result], [lamp]);
    assert.deepEqual(openAi.seen.asked[1]!.input.slice(1), [
      { type: "reasoning", id: "rs_1", summary: [], encrypted_content: "thought-1" },
      { type: "message", role: "assistant", content: [{ type: "output_text", text: "On it.", annotations: [] }], phase: "final_answer" },
      { type: "function_call", call_id: "call_1_0", namespace: "mitt", name: "lamp", arguments: '{"on":true}' },
      { type: "function_call_output", call_id: "call_1_0", output: "ok" },
    ]);
    await said([asked("Lamp on"), { ...kept, tool_calls: undefined } as Message, asked("Well?")], [lamp]);
    assert.deepEqual(openAi.seen.asked[2]!.input.map(({ type }) => type), ["message", "message", "message"], "a call that is gone from it takes the thought along");
  });

  test("what was thought on another account's plan stays behind, and so does what OpenAI can't read any more", async (t) => {
    const { openAi, signIn } = await scene(t);
    await signIn("ada");
    const { messages: [adas] } = await said([asked("One")]);
    await signIn("bea");
    const { messages: [beas] } = await said([asked("One"), adas!, asked("Two")]);
    await said([asked("One"), adas!, asked("Two"), beas!, asked("Three")]);
    const thoughts = () => openAi.seen.asked.map(({ input }) => input.flatMap(({ encrypted_content: thought }) => thought ?? []));
    assert.deepEqual(thoughts(), [[], [], ["thought-2"]]);
    openAi.forgetThoughts();
    await said([asked("One"), adas!, asked("Two"), beas!, asked("Three")]);
    assert.deepEqual(thoughts().at(-1), []);
    assert.deepEqual(openAi.seen.asked.at(-1)!.input.map(({ role }) => role), ["user", "assistant", "user", "assistant", "user"]);
  });

  test("a conversation that another provider's model began goes on, with one result to each call", async (t) => {
    const { openAi, signIn } = await scene(t);
    await signIn();
    const long = "x".repeat(200);
    const call = (id: string) => ({ tool_name: "lamp", input_args: { on: true }, id });
    const result = (call_id: string, data: unknown, status: "success" | "error" = "success") => ({ tool_name: "lamp", call_id, result: { status, data, ...(status === "error" ? { message: "It broke." } : {}) } });
    await said([
      asked("Hi"),
      { sender: "agent", text: "", tool_calls: [call("lamp:0"), call(long)] },
      { sender: "user", text: "", tool_results: [result("lamp:0", "one"), result(long, { is: "on" }), result("lamp:0", "twice"), result("nobody's", "?")] },
      // Some models count their calls anew in every reply.
      { sender: "agent", text: "Again.", tool_calls: [call("lamp:0")] },
      { sender: "user", text: "", tool_results: [result("lamp:0", null, "error")] },
      { sender: "agent", text: "", tool_calls: [call("cut")] },
      asked("Go on"),
    ] as Message[]);
    const { input } = openAi.seen.asked[0]!;
    assert.deepEqual(input.filter(({ type }) => type === "function_call_output").map(({ output }) => output), ["one", '{"is":"on"}', "Error: It broke.", "There is no result: the call was cut off."]);
  });

  test("thinking is left to the model, and a quick answer thinks little", async (t) => {
    const { openAi, signIn } = await scene(t);
    await signIn();
    const { mittModel } = await import("../src/models/index.js");
    for (const options of [{}, { quick: true }, { thinking: "medium" as const }]) await mittModel({ model: "chatgpt/gpt-6.2-sol" }, undefined, options).prompt({ messages: [asked("Hi")] }, quiet);
    assert.deepEqual(openAi.seen.asked.map(({ reasoning }) => reasoning?.effort), [undefined, "low", "medium"]);
  });

  test("an answer that is cut short is told from a whole one", async (t) => {
    const { signIn } = await scene(t, { answer: () => ({ text: "And so", ends: { type: "response.incomplete", response: { incomplete_details: { reason: "max_output_tokens" } } } }) });
    await signIn();
    const reply = await said([asked("Hi")]);
    assert.deepEqual([reply.messages[0]!.text, reply.stop_reason], ["And so", "max_output_tokens"]);
  });

  const LIMIT = { error: { code: "subscription_sharing_usage_limit_exceeded", message: "Limit." } };
  for (const [what, step, words, trouble] of [
    ["the plan is used up", { refuses: { status: 429, body: LIMIT } }, /Usage limit reached.*chatgpt\.com\/settings\/usage/, undefined],
    ["the plan is used up on the way", { text: "Well", ends: { type: "response.failed", response: LIMIT } }, /Usage limit reached/, undefined],
    ["the account may not", { refuses: { status: 403, body: { error: { code: "subscription_sharing_user_not_eligible", message: "No." } } } }, /doesn't let this ChatGPT account/, undefined],
    ["it is refused in words alone", { refuses: { status: 403, body: { detail: "Not in your region." } } }, /answered 403: Not in your region\. \(request req_1\)/, undefined],
    ["a field isn't taken", { refuses: { status: 400, body: { error: { code: "subscription_sharing_unsupported_capability", message: "Unsupported.", param: "tools" } } } }, /Unsupported\. \(about tools\)/, undefined],
    ["it is down", { refuses: { status: 503, body: "<html>" } }, /answered 503/, "busy"],
    ["it has trouble on the way", { text: "Well", ends: { type: "response.failed", response: { error: { code: "server_error", message: "Oops." } } } }, /broke off: Oops\./, "failing"],
    ["it says so in an event of its own", { ends: { type: "error", code: "rate_limit_exceeded", message: "Slow down." } }, /Slow down\./, "busy"],
    ["the connection ends", { text: "Well", ends: "nothing" }, /broke off before its end/, "failing"],
  ] as ReadonlyArray<readonly [string, Step, RegExp, string | undefined]>) {
    test(`when ${what}, that is said, and ${trouble ? "tried again" : "not tried again"}`, async (t) => {
      const { signIn } = await scene(t, { answer: () => step });
      await signIn();
      const { isTransientModelError } = await import("glove-core");
      await assert.rejects(said([asked("Hi")]), (error: Error) => {
        assert.match(error.message, words);
        assert.equal(troubleOf(error, true), trouble);
        assert.equal(isTransientModelError(error), trouble !== undefined, "Glove goes by the same");
        return true;
      });
    });
  }

  test("a turn waits as long as OpenAI asks, and then goes on", async (t) => {
    const { signIn } = await scene(t, { answer: (_asked, turn) => (turn === 1 ? { refuses: { status: 429, body: { error: { code: "rate_limit_exceeded", message: "Slow down." } }, headers: { "retry-after": "7" } } } : { text: "Here." }) });
    await signIn();
    const waits: (number | undefined)[] = [];
    let now = 0;
    const patience = new Patience(({ delayMs }) => void waits.push(delayMs), { now: () => now, pause: async (ms) => void (now += ms), isConnected: async () => true });
    const info = await modelInfo({}, "chatgpt", "gpt-6.2-sol");
    const model = await agentModel({}, { id: "chatgpt/gpt-6.2-sol", provider: "chatgpt", model: "gpt-6.2-sol", thinking: "auto", info }, { conversationId: "c", patience });
    assert.equal((await model.prompt({ messages: [asked("Hi")] }, quiet)).messages[0]!.text, "Here.");
    assert.deepEqual(waits, [7_000, undefined]);
  });
});
