import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import type { MittConfig } from "../src/project/config.js";

const scratch = await mkdtemp(join(tmpdir(), "mitt-roles-"));
const saved = ["XDG_CONFIG_HOME", "MITT_HOME"].map((key) => [key, process.env[key]] as const);
process.env.XDG_CONFIG_HOME = join(scratch, "config");
process.env.MITT_HOME = join(scratch, "home");

const { changedAbilities, changedTiers, serves, tierNames } = await import("../src/project/model-roles.js");
const { configView, updateUserConfig } = await import("../src/project/user-config.js");
const { globalConfigPath } = await import("../src/project/config.js");
const { abilityModel, needsEyes } = await import("../src/models/abilities.js");
const { knownTiers, priceOf } = await import("../src/models/tiers.js");
const { modelCatalogue } = await import("../src/models/catalogue.js");
const { abilityCommand, tierCommand } = await import("../src/cli/model-roles.js");

// Nothing here asks a provider for anything, its list of models included.
const realFetch = globalThis.fetch;
globalThis.fetch = () => Promise.reject(new Error("offline"));

after(async () => {
  globalThis.fetch = realFetch;
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(scratch, { recursive: true, force: true });
});

const local = { providers: { ollama: { baseURL: "http://127.0.0.1:9" } } } as const;
const kept = async () => JSON.parse(await readFile(globalConfigPath(), "utf8")) as MittConfig;

describe("tiers", () => {
  test("are listed from the cheapest usual one on, then the person's own", () => {
    const model = "ollama/m";
    assert.deepEqual(tierNames({ night: { model }, strong: { model }, light: { model } }), ["light", "strong", "night"]);
    assert.deepEqual(tierNames(), []);
  });

  test("a change says only what is new, and takes back what is null", () => {
    const tiers = changedTiers(undefined, { light: { model: "ollama/small", thinking: "low", about: "names" } });
    assert.deepEqual(changedTiers(tiers, { light: { thinking: null } }), { light: { model: "ollama/small", about: "names" } });
    assert.equal(changedTiers(tiers, { light: null }), undefined);
    assert.throws(() => changedTiers(undefined, { light: { thinking: "low" } }), /which model is the tier light/);
    assert.throws(() => changedTiers(undefined, Object.fromEntries("abcdefghi".split("").map((name) => [name, { model: "ollama/m" }]))), /There can be 8 tiers/);
  });

  test("the agent knows those it can call, each with its price", async () => {
    const config: MittConfig = {
      ...local,
      tiers: { strong: { model: "openai/large" }, light: { model: "ollama/small", thinking: "off", about: "names" }, standard: { model: "ollama/free" } },
      models: { "ollama/small": { pricing: { input: 0.1, output: 0.4 }, contextWindow: 32_000 }, "ollama/free": { pricing: { input: 0, output: 0 } } },
    };
    const tiers = await knownTiers(config);
    assert.deepEqual(tiers.map(({ name, model, thinking, about }) => [name, model, thinking, about]), [["light", "ollama/small", "off", "names"], ["standard", "ollama/free", undefined, "everyday work: a feature, a fix, a document"]], "one without a key is left out");
    assert.deepEqual(tiers.map(priceOf), ["$0.10 in and $0.40 out per million tokens", "free"]);
    assert.equal(priceOf({ model: "ollama/other" }), "price not known");
    assert.match(priceOf({ model: "claude-code/opus" }), /Claude plan/);
  });

  test("their models are listed though the provider's list leaves them out", async () => {
    const [list] = await modelCatalogue({ ...local, model: "ollama/main", tiers: { light: { model: "ollama/small" }, strong: { model: "ollama/main" } } }, { provider: "ollama" });
    assert.deepEqual(list!.models.map(({ model }) => model).filter((model) => ["main", "small"].includes(model)).sort(), ["main", "small"]);
  });
});

describe("abilities", () => {
  test("a model is taken only from a provider that Mitt can ask for it", () => {
    assert.deepEqual([serves("images", "fal"), serves("video", "openai"), serves("vision", "anthropic"), serves("vision", "fal"), serves("speech", "elevenlabs")], [true, false, true, false, true]);
    assert.throws(() => changedAbilities(undefined, { video: { model: "openai/sora" } }), /Video can't be done by "openai\/sora": Mitt asks openrouter, fal/);
  });

  test("a voice goes with the model it is of", () => {
    const abilities = changedAbilities(undefined, { speech: { model: "elevenlabs/v3", voice: "Rachel" } });
    assert.deepEqual(changedAbilities(abilities, { speech: { model: "openai/tts-1" } }), { speech: { model: "openai/tts-1" } });
    assert.deepEqual(changedAbilities(abilities, { speech: { ask: true } }), { speech: { model: "elevenlabs/v3", voice: "Rachel", ask: true } });
  });

  test("the person is asked before a video unless they say otherwise, and before others only if they do", () => {
    const providers = { fal: { apiKey: "k" } };
    const asks = (abilities: MittConfig["abilities"], id: "images" | "video") => abilityModel({ providers, abilities }, id)?.asks;
    assert.equal(asks({ video: { model: "fal/v" } }, "video"), true);
    assert.equal(asks({ video: { model: "fal/v", ask: false } }, "video"), false);
    assert.equal(asks({ images: { model: "fal/p" } }, "images"), false);
    assert.equal(asks({ images: { model: "fal/p", ask: true } }, "images"), true);
    assert.equal(asks({}, "images"), undefined);
    assert.throws(() => abilityModel({ abilities: { images: { model: "fal/p" } } }, "images"), /No apiKey for fal/);
  });

  test("a model sees for the main one only where that can't", () => {
    const config: MittConfig = { abilities: { vision: { model: "openai/sees" } } };
    assert.deepEqual([{ id: "x/blind", images: false }, { id: "x/unknown" }, { id: "x/sees", images: true }, { id: "openai/sees" }].map((info) => needsEyes(config, info)), [true, true, false, false]);
    assert.equal(needsEyes({}, { id: "x/blind", images: false }), false);
  });
});

test("both are set from the settings and from the command line, in the one config, and say what they lack", async () => {
  await updateUserConfig({ tiers: { light: { model: "ollama/small" } }, abilities: { images: { model: "fal/flux/dev" } } });
  const quiet = process.stdout.write;
  let said = "";
  process.stdout.write = ((text: string) => ((said += text), true)) as typeof quiet;
  try {
    await tierCommand(["strong", "openai/large", "thinking", "high", "about", "what", "is", "hard"]);
    await tierCommand(["light", "none"]);
    await abilityCommand(["speech", "elevenlabs/v3", "voice", "Rachel", "ask", "yes"]);
    await assert.rejects(tierCommand(["strong"]), /mitt config tier/);
    await assert.rejects(tierCommand(["strong", "openai/large", "price", "1"]), /Unknown setting "price"/);
    await assert.rejects(abilityCommand(["smell", "x/y"]), /Name an ability/);
    await assert.rejects(abilityCommand(["transcription", "openai/w", "voice", "Rachel"]), /Unknown setting "voice"/);
    await assert.rejects(abilityCommand(["images", "fal/x", "ask", "maybe"]), /yes\|no/);
  } finally {
    process.stdout.write = quiet;
  }
  assert.match(said, /strong +openai\/large/);
  const { tiers, abilities } = await kept();
  assert.deepEqual(tiers, { strong: { model: "openai/large", thinking: "high", about: "what is hard" } });
  assert.deepEqual(abilities, { images: { model: "fal/flux/dev" }, speech: { model: "elevenlabs/v3", voice: "Rachel", ask: true } });

  const view = await configView();
  assert.match(view.tiers[0]!.problem!, /openai/i);
  assert.match(view.abilities.find(({ id }) => id === "images")!.problem!, /fal/);
  assert.equal(view.abilities.find(({ id }) => id === "video")!.model, undefined);
  assert.deepEqual(view.providers.filter(({ media }) => media).map(({ id }) => id), ["fal", "elevenlabs"]);

  await updateUserConfig({ provider: { id: "fal", apiKey: "fal-secret-key" } });
  const after = await configView();
  assert.equal(after.abilities.find(({ id }) => id === "images")!.problem, undefined);
  assert.ok(!JSON.stringify(after).includes("fal-secret-key"), "a key never leaves the config");
  await writeFile(globalConfigPath(), "{}");
});
