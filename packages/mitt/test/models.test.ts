import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { after, before, describe, test } from "node:test";

// Every test here works in scratch folders: the person's own config and data
// are never read or written. Set before anything reads them.
const scratch = await mkdtemp(join(tmpdir(), "mitt-models-"));
const saved = { XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, MITT_HOME: process.env.MITT_HOME };
process.env.XDG_CONFIG_HOME = join(scratch, "config");
process.env.MITT_HOME = join(scratch, "home");

const { FileStore, meterConversation } = await import("../src/state/file-store.js");
const { configView, updateUserConfig } = await import("../src/project/user-config.js");
const { ConfigDocument, readProjectConfig, readUserConfig } = await import("../src/project/config.js");
const { modelCatalogue, modelInfo, modelOf } = await import("../src/models/catalogue.js");
const { contextBudget, maxOutputOf, thinkingLevels } = await import("../src/models/index.js");
const { sessionChoiceOf, sessionModel } = await import("../src/models/session.js");
const { costOf, formatCost, priceUsage } = await import("../src/models/cost.js");
const { CheckMemory, compareChecks, failureSignature, remembered, treeFingerprint } = await import("../src/project/check-memory.js");
const { agentsComputer } = await import("../src/project/computer.js");

after(async () => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(scratch, { recursive: true, force: true });
});

/** OpenRouter's list, as cached: what fills in what a provider's own list leaves out. */
const REFERENCE = [
  {
    id: "xiaomi/mimo-v2.6-pro",
    name: "Xiaomi: MiMo V2.6 Pro",
    context_length: 1_000_000,
    top_provider: { context_length: 1_000_000, max_completion_tokens: 131_072 },
    pricing: { prompt: "0.000000435", completion: "0.00000087", input_cache_read: "0.0000000435" },
    supported_parameters: ["reasoning", "tools"],
    architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] },
  },
  {
    id: "xiaomi/mimo-v2.6-flash",
    context_length: 256_000,
    pricing: { prompt: "0.0000001", completion: "0.0000003" },
    supported_parameters: ["tools"],
    architecture: { input_modalities: ["text"], output_modalities: ["text"] },
  },
  {
    id: "anthropic/claude-sonnet-5.6",
    context_length: 900_000,
    top_provider: { max_completion_tokens: 20_000 },
    pricing: { prompt: "0.000002", completion: "0.00001", input_cache_read: "0.0000001" },
  },
];

async function seedLists(): Promise<void> {
  const models = join(process.env.MITT_HOME!, "models");
  await mkdir(models, { recursive: true });
  const fetchedAt = new Date().toISOString();
  await writeFile(join(models, "openrouter-reference.json"), JSON.stringify({ version: 1, fetchedAt, models: REFERENCE }));
  // MiMo's own list names models and nothing else, speech ones included.
  await writeFile(join(models, "mimo.json"), JSON.stringify({
    version: 1,
    fetchedAt,
    models: [{ id: "mimo-v2.6-pro" }, { id: "mimo-v2.6-flash" }, { id: "mimo-v2.5-tts" }, { id: "mimo-v2.5-asr" }, { id: "mimo-v2.5-tts-voiceclone" }],
  }));
}

const mimo = { apiKey: "tp-test-key-0000-wxyz", baseURL: "https://token-plan-sgp.xiaomimimo.com/v1" };

describe("the transcript store", () => {
  test("messages go to a log, one line each; the state beside them stays small", async () => {
    const directory = await mkdtemp(join(scratch, "store-"));
    const store = await FileStore.open("conversation-log", directory);
    await store.appendMessages([{ sender: "user", text: "Fix the cart." }]);
    await store.appendMessages([{ sender: "agent", text: "Reading it." }, { sender: "agent", text: "Done." }]);
    await store.addTokens({ tokens_in: 100, tokens_out: 10 });
    const files = await import("node:fs/promises").then((fs) => fs.readdir(directory));
    const log = files.find((file) => file.endsWith(".messages.jsonl"))!;
    const state = files.find((file) => file.endsWith(".json"))!;
    assert.equal((await readFile(join(directory, log), "utf8")).trim().split("\n").length, 3);
    const kept = JSON.parse(await readFile(join(directory, state), "utf8")) as Record<string, unknown>;
    assert.equal(kept.version, 2);
    assert.ok(!("messages" in kept), "the state holds no messages");
    const again = await FileStore.open("conversation-log", directory);
    assert.deepEqual((await again.getMessages()).map((message) => message.text), ["Fix the cart.", "Reading it.", "Done."]);
    assert.equal(await again.getTokenCount(), 110);
  });

  test("a line cut off as it was written is skipped, and the next one starts on a line of its own", async () => {
    const directory = await mkdtemp(join(scratch, "store-"));
    const store = await FileStore.open("conversation-torn", directory);
    await store.appendMessages([{ sender: "user", text: "Whole." }]);
    const files = await import("node:fs/promises").then((fs) => fs.readdir(directory));
    const log = join(directory, files.find((file) => file.endsWith(".messages.jsonl"))!);
    await writeFile(log, `${await readFile(log, "utf8")}{"sender":"agent","te`);
    const torn = await FileStore.open("conversation-torn", directory);
    assert.deepEqual((await torn.getMessages()).map((message) => message.text), ["Whole."]);
    await torn.appendMessages([{ sender: "agent", text: "After." }]);
    const reopened = await FileStore.open("conversation-torn", directory);
    assert.deepEqual((await reopened.getMessages()).map((message) => message.text), ["Whole.", "After."]);
  });

  test("what each model spent is kept by model, cached tokens apart, and compaction doesn't reset it", async () => {
    const directory = await mkdtemp(join(scratch, "store-"));
    meterConversation("conversation-spend", { model: "mimo/mimo-v2.6-pro", cachedInInput: true });
    const store = await FileStore.open("conversation-spend", directory);
    // OpenAI-compatible providers count cached tokens inside tokens_in.
    await store.addTokens({ tokens_in: 1_000, tokens_out: 50, cache_read_input_tokens: 600 });
    meterConversation("conversation-spend", { model: "anthropic/claude-sonnet-5-6", cachedInInput: false });
    // Anthropic counts them apart.
    await store.addTokens({ tokens_in: 400, tokens_out: 20, cache_read_input_tokens: 600, cache_creation_input_tokens: 100 });
    await store.resetCounters();
    const ledger = (await FileStore.open("conversation-spend", directory)).getUsage();
    assert.deepEqual(ledger["mimo/mimo-v2.6-pro"], { requests: 1, input: 400, cacheRead: 600, cacheWrite: 0, output: 50 });
    assert.deepEqual(ledger["anthropic/claude-sonnet-5-6"], { requests: 1, input: 400, cacheRead: 600, cacheWrite: 100, output: 20 });
  });
});

describe("the person's config, changed from a client", () => {
  const file = () => join(process.env.XDG_CONFIG_HOME!, "mitt", "config.json");

  test("a key is written to the file, readable only by the person, and never shown back", async () => {
    await mkdir(join(process.env.XDG_CONFIG_HOME!, "mitt"), { recursive: true });
    await writeFile(file(), JSON.stringify({ model: "mimo/mimo-v2.6-pro", providers: { mimo }, auto: { confidence: 0.9 } }));
    const key = "sk-or-v1-test-0000000000000000abcd";
    const view = await updateUserConfig({ provider: { id: "openrouter", apiKey: key } });
    assert.ok(!JSON.stringify(view).includes(key), "the view holds no key");
    assert.ok(!JSON.stringify(view).includes(mimo.apiKey), "nor any other");
    const openrouter = view.providers.find((provider) => provider.id === "openrouter")!;
    assert.equal(openrouter.keySet, true);
    assert.equal((await stat(file())).mode & 0o777, 0o600);
    const written = JSON.parse(await readFile(file(), "utf8")) as Record<string, unknown>;
    assert.deepEqual(written.auto, { confidence: 0.9 }, "what the change doesn't touch stays as it was");
    assert.deepEqual(Object.keys(written), ["version", "model", "providers", "auto"], "the version it is in first, then the person's own order");
    assert.equal(written.version, ConfigDocument.latest);
    assert.equal((written.providers as Record<string, { apiKey?: string }>).openrouter?.apiKey, key);
  });

  test("the model and thinking change, null removes, and a bad value changes nothing", async () => {
    let view = await updateUserConfig({ model: "openrouter/xiaomi/mimo-v2.6-pro", thinking: "high" });
    assert.equal(view.model, "openrouter/xiaomi/mimo-v2.6-pro");
    assert.equal(view.thinking, "high");
    await assert.rejects(updateUserConfig({ thinking: "max" }));
    await assert.rejects(updateUserConfig({ provider: { id: "mimo", baseURL: "not a url" } }));
    assert.equal((await configView()).thinking, "high");
    view = await updateUserConfig({ thinking: null, provider: { id: "openrouter", apiKey: null } });
    assert.equal(view.thinking, "auto");
    assert.equal(view.providers.find((provider) => provider.id === "openrouter")?.keySet, false);
  });

  test("a config a newer Mitt wrote is neither read nor changed", async () => {
    const before = await readFile(file(), "utf8");
    await writeFile(file(), JSON.stringify({ version: 99, model: "mimo/mimo-v2.6-pro", somethingNew: true }));
    await assert.rejects(readUserConfig(), /config\.json is version 99, written by a newer version/);
    await assert.rejects(updateUserConfig({ thinking: "low" }), /version 99/);
    assert.match(await readFile(file(), "utf8"), /"version":99/, "the file is as it was");
    await writeFile(file(), before);
  });

  test("a project's mitt.json may say its version, and is read the same without one", async () => {
    const project = await mkdtemp(join(scratch, "project-"));
    await writeFile(join(project, "mitt.json"), JSON.stringify({ version: 1, checks: { test: "true" } }));
    assert.deepEqual(await readProjectConfig(project), { checks: { test: "true" } });
    await writeFile(join(project, "mitt.json"), JSON.stringify({ checks: { test: "true" } }));
    assert.deepEqual(await readProjectConfig(project), { checks: { test: "true" } });
    await writeFile(join(project, "mitt.json"), JSON.stringify({ version: ConfigDocument.latest + 1, checks: {} }));
    await assert.rejects(readProjectConfig(project), new RegExp(`mitt\\.json is version ${ConfigDocument.latest + 1}`));
  });

  test("an endpoint is set and cleared", async () => {
    let view = await updateUserConfig({ provider: { id: "mimo", baseURL: "https://example.test/v1" } });
    assert.equal(view.providers.find((provider) => provider.id === "mimo")?.baseURL, "https://example.test/v1");
    view = await updateUserConfig({ provider: { id: "mimo", baseURL: null } });
    assert.equal(view.providers.find((provider) => provider.id === "mimo")?.baseURL, undefined);
  });

  test("auto mode: a profile, a bar, a risk limit and kinds are set, each put back to the profile's with null", async () => {
    const { autoSettings } = await import("../src/project/auto-settings.js");
    // A profile on its own, then the person's changes to it.
    assert.deepEqual(autoSettings(undefined), { profile: "balanced", confidence: 0.8, maxRisk: 1, ask: { publish: autoSettings({ ask: ["publish"] }).ask.publish } });
    assert.equal(autoSettings({ profile: "relaxed" }).confidence, 0.65);
    const own = autoSettings({ profile: "cautious", maxRisk: 0.5, ask: ["install", "  Anything   in payments/.  "] });
    assert.equal(own.confidence, 0.9);
    assert.equal(own.maxRisk, 0.5);
    assert.deepEqual(Object.keys(own.ask), ["install", "Anything in payments/."]);
    assert.equal(own.ask["Anything in payments/."], "Anything in payments/", "a kind in your own words is judged by your words");
    assert.match(own.ask.install!, /installs, removes or upgrades packages/);

    let view = await updateUserConfig({ auto: { profile: "cautious", maxRisk: 0.4, ask: ["network", "database migrations"] } });
    assert.deepEqual(view.auto.set, { confidence: 0.9, profile: "cautious", maxRisk: 0.4, ask: ["network", "database migrations"] }, "with the confidence set earlier in this file");
    assert.equal(view.auto.settings.maxRisk, 0.4);
    assert.deepEqual(Object.keys(view.auto.settings.ask), ["network", "database migrations"]);
    assert.ok(view.auto.profiles.relaxed.summary && view.auto.kinds.browser, "what may be chosen comes with it");
    await assert.rejects(updateUserConfig({ auto: { confidence: 0.2 } }), />=0\.5/);
    await assert.rejects(updateUserConfig({ auto: { ask: Array.from({ length: 17 }, (_, i) => `kind ${i}`) } }), /auto\.ask/);
    view = await updateUserConfig({ auto: { profile: null, confidence: null, maxRisk: null, ask: null } });
    assert.deepEqual(view.auto.set, {});
    assert.equal(view.auto.settings.profile, "balanced");
    const written = JSON.parse(await readFile(file(), "utf8")) as Record<string, unknown>;
    assert.equal(written.auto, undefined, "nothing left, so no auto at all");
  });
});

describe("model lists", () => {
  before(seedLists);

  test("a provider's list is filled in from OpenRouter's, and the config has the last word", () => {
    const info = modelOf({}, "mimo", { id: "mimo-v2.6-pro" }, REFERENCE);
    assert.equal(info.contextWindow, 1_000_000);
    assert.equal(info.maxOutput, 131_072);
    assert.deepEqual(info.pricing, { input: 0.435, output: 0.87, cacheRead: 0.0435 });
    assert.equal(info.pricingSource, "openrouter");
    assert.equal(info.thinking, true);
    assert.equal(info.images, true);
    const set = modelOf({ models: { "mimo/mimo-v2.6-pro": { contextWindow: 500_000, pricing: { input: 1, output: 2 } } } }, "mimo", { id: "mimo-v2.6-pro" }, REFERENCE);
    assert.equal(set.contextWindow, 500_000);
    assert.equal(set.pricingSource, "config");
    assert.equal(modelOf({}, "mimo", { id: "mimo-v9" }, REFERENCE).contextWindow, undefined, "a model nobody lists has no window");
    assert.deepEqual(modelOf({}, "anthropic", { id: "claude-sonnet-5-6" }, REFERENCE).pricing, { input: 2, output: 10, cacheRead: 0.1 }, "OpenRouter writes its version with a dot");
  });

  test("the catalogue lists only models that chat, from the cached lists, with no request", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (() => Promise.reject(new Error("no network in this test"))) as typeof fetch;
    try {
      const [list] = await modelCatalogue({ model: "mimo/mimo-v2.6-pro", providers: { mimo } }, { provider: "mimo" });
      assert.equal(list!.problem, undefined);
      assert.deepEqual(list!.models.map((model) => model.model), ["mimo-v2.6-flash", "mimo-v2.6-pro"]);
      assert.equal(list!.models[1]!.contextWindow, 1_000_000);
      const info = await modelInfo({ providers: { mimo } }, "mimo", "mimo-v2.6-flash");
      assert.equal(info.contextWindow, 256_000);
      assert.equal(info.thinking, false);
    } finally {
      globalThis.fetch = original;
    }
  });

  test("compaction follows the window the list gives, and output stays within 32k unless the config says", () => {
    const info = modelOf({}, "mimo", { id: "mimo-v2.6-flash" }, REFERENCE);
    assert.deepEqual(contextBudget({ providers: { mimo } }, "mimo/mimo-v2.6-flash", info), { contextWindow: 256_000, compactAt: 217_600 });
    const pro = modelOf({}, "mimo", { id: "mimo-v2.6-pro" }, REFERENCE);
    assert.equal(maxOutputOf({}, "mimo/mimo-v2.6-pro", pro), 32_768);
    assert.equal(maxOutputOf({ models: { "mimo/mimo-v2.6-pro": { maxOutput: 65_536 } } }, "mimo/mimo-v2.6-pro", pro), 65_536);
    assert.equal(maxOutputOf({}, "mimo/mimo-v9"), undefined);
    const claude = "anthropic/claude-sonnet-5-6";
    assert.equal(maxOutputOf({}, claude, modelOf({}, "anthropic", { id: "claude-sonnet-5-6" }, REFERENCE)), 20_000);
    assert.equal(maxOutputOf({}, claude), 32_768, "no list needed for a model Mitt picks itself");
  });

  test("thinking levels follow the provider and whether the model thinks", () => {
    assert.deepEqual(thinkingLevels("mimo"), ["auto", "low", "medium", "high"]);
    assert.deepEqual(thinkingLevels("openrouter"), ["auto", "off", "low", "medium", "high"]);
    assert.deepEqual(thinkingLevels("openrouter", { thinking: false }), ["auto"]);
    assert.deepEqual(thinkingLevels("anthropic"), ["auto"], "Glove's Anthropic adapter sends no thinking");
  });

  test("a session's own model and thinking win over the config's; a level the model doesn't take falls back to auto", async () => {
    assert.deepEqual(sessionChoiceOf({ model: "mimo/mimo-v2.6-flash", thinking: "high", mode: "build" }), { model: "mimo/mimo-v2.6-flash", thinking: "high" });
    assert.deepEqual(sessionChoiceOf({ model: "no-slash", thinking: "max" }), {});
    const config = { model: "mimo/mimo-v2.6-pro", thinking: "low" as const, providers: { mimo } };
    const chosen = await sessionModel(config, { model: "mimo/mimo-v2.6-flash", thinking: "high" });
    assert.equal(chosen.id, "mimo/mimo-v2.6-flash");
    assert.equal(chosen.chosen, true);
    assert.equal(chosen.thinking, "auto", "the lists say Flash doesn't think");
    assert.deepEqual(chosen.levels, ["auto"]);
    assert.equal(chosen.budget.compactAt, 217_600);
    const high = await sessionModel(config, { thinking: "high" });
    assert.equal(high.id, "mimo/mimo-v2.6-pro");
    assert.equal(high.thinking, "high");
    assert.equal(high.budget.compactAt, 850_000);
    const fallback = await sessionModel(config, {});
    assert.equal(fallback.chosen, false);
    assert.equal(fallback.thinking, "low");
    const off = await sessionModel(config, { thinking: "off" });
    assert.equal(off.thinking, "auto", "MiMo takes no 'off'");
  });

  test("spend is priced from the list, cached tokens at their own price", async () => {
    const pricing = { input: 0.435, output: 0.87, cacheRead: 0.0435 };
    assert.equal(costOf({ requests: 1, input: 1_000_000, cacheRead: 1_000_000, cacheWrite: 0, output: 1_000_000 }, pricing), 0.435 + 0.0435 + 0.87);
    assert.equal(costOf({ requests: 1, input: 0, cacheRead: 1_000_000, cacheWrite: 0, output: 0 }, { input: 1, output: 2 }), 1, "without a cache price, cached input costs the input price");
    const usage = await priceUsage({ providers: { mimo } }, {
      "mimo/mimo-v2.6-pro": { requests: 2, input: 2_000_000, cacheRead: 0, cacheWrite: 0, output: 0 },
      "nobody/knows": { requests: 1, input: 10, cacheRead: 0, cacheWrite: 0, output: 10 },
    });
    assert.equal(usage.tokens, 2_000_020);
    assert.ok(Math.abs(usage.cost! - 0.87) < 1e-9);
    assert.deepEqual(usage.unpriced, ["nobody/knows"]);
    assert.equal(formatCost(0.004), "$0.0040");
    assert.equal(formatCost(1.5), "$1.50");
  });
});

describe("the checks before a turn", () => {
  test("a failure's signature leaves out colours and timings", () => {
    const output = [
      "\u001b[31mnot ok 3 - adds tax (12ms)\u001b[0m",
      "  ✗ rounds totals",
      "src/cart.ts(14,3): error TS2322: Type 'string' is not assignable to type 'number'.",
      "FAIL src/cart.test.ts",
      "ok 1 - passes",
    ].join("\n");
    assert.deepEqual(failureSignature(output), [
      "adds tax",
      "rounds totals",
      "src/cart.test.ts",
      "src/cart.ts TS2322: Type 'string' is not assignable to type 'number'.",
    ]);
  });

  test("a failure that was there before is the same; one that passed before is new; new failures in a failing check are a change", () => {
    const before = [
      remembered({ name: "test", command: "npm test", passed: false, output: "not ok 1 - old failure" }),
      remembered({ name: "lint", command: "npm run lint", passed: true, output: "" }),
      remembered({ name: "types", command: "tsc", passed: false, output: "a.ts(1,1): error TS1: old" }),
    ];
    const after = [
      { name: "test", command: "npm test", passed: false, output: "not ok 4 - old failure (3ms)" },
      { name: "lint", command: "npm run lint", passed: false, output: "error: new problem" },
      { name: "types", command: "tsc", passed: false, output: "a.ts(1,1): error TS1: old\nb.ts(2,2): error TS2: new" },
    ];
    const changes = compareChecks(after, before);
    assert.equal(changes.get("test"), "same");
    assert.equal(changes.get("lint"), "new");
    assert.equal(changes.get("types"), "changed");
    assert.equal(compareChecks(after, undefined).get("test"), "new", "without a baseline every failure counts as the turn's");
  });

  test("the tree's fingerprint changes with its files, and results are remembered by it", async () => {
    const run = promisify(execFile);
    const root = await mkdtemp(join(scratch, "repo-"));
    await run("git", ["init", "-q"], { cwd: root });
    await writeFile(join(root, "a.txt"), "one\n");
    const fingerprint = (root: string) => treeFingerprint({ root, computer: agentsComputer });
    const first = await fingerprint(root);
    assert.ok(first);
    assert.equal(await fingerprint(root), first, "the same tree, the same fingerprint");
    await writeFile(join(root, "a.txt"), "two\n");
    const second = await fingerprint(root);
    assert.notEqual(second, first);
    await writeFile(join(root, "a.txt"), "one\n");
    assert.equal(await fingerprint(root), first, "back as it was, back to the same fingerprint");
    assert.equal(await fingerprint(await mkdtemp(join(scratch, "plain-"))), undefined, "no fingerprint outside git");

    const memory = new CheckMemory(join(scratch, "checks", "memory.json"));
    const checks = { test: "npm test" };
    await memory.remember(first!, [{ name: "test", command: "npm test", passed: false, output: "not ok 1 - x" }]);
    assert.deepEqual((await memory.recall(first!, checks, ["test"]))?.map((check) => check.failures), [["x"]]);
    assert.equal(await memory.recall(second!, checks, ["test"]), undefined, "another tree is unknown");
    assert.equal(await memory.recall(first!, { test: "npm run test:all" }, ["test"]), undefined, "a check whose command changed is unknown");
  });
});
