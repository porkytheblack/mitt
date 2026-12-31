import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { preferencesOf } from "../src/partner/preferences.js";
import { LANGUAGES, knownLanguage, languageOf, languagesHere, nameOfLanguage } from "../src/project/language.js";
import { mergeConfigs } from "../src/project/config.js";
import { Workspace } from "../src/project/workspace.js";
import { voiceView } from "../src/voice/service.js";
import { partnerPrompt } from "../agents/partner/prompt.js";
import { mittPrompt } from "../agents/coder/prompt.js";
import { voicePrompt } from "../agents/voice/prompt.js";

const scratch = await mkdtemp(join(tmpdir(), "mitt-language-"));
after(() => rm(scratch, { recursive: true, force: true }));

const here = (...tags: string[]) => async () => tags;

describe("the language Mitt speaks", () => {
  it("is found by whatever a computer calls it", () => {
    for (const [tag, known] of [["it-IT", "it"], ["it_IT.UTF-8", "it"], ["de-AT@euro", "de"], ["pt-BR", "pt-BR"], ["pt-AO", "pt"], ["en-GB", "en-GB"], ["en-IE", "en"], ["zh-CN", "zh-Hans"], ["zh-Hant-HK", "zh-Hant"], ["zh", "zh"], ["nb-NO", "no"], ["iw", "he"]] as const)
      assert.equal(knownLanguage(tag), known, tag);
    for (const tag of ["", "C", "klingon language", "tlh", "../x"]) assert.equal(knownLanguage(tag), undefined, tag);
    for (const tag of LANGUAGES) assert.equal(knownLanguage(tag), tag, tag);
  });

  it("has a name for each", () => {
    assert.equal(nameOfLanguage("it"), "Italian");
    assert.equal(nameOfLanguage("pt-BR"), "Brazilian Portuguese");
    for (const tag of LANGUAGES) assert.notEqual(nameOfLanguage(tag), tag);
  });

  it("is this computer's until the person sets one", async () => {
    assert.deepEqual(await languageOf({}, here("fr", "it")), { tag: "fr", name: "French", others: ["it"] });
    assert.deepEqual(await languageOf({ language: "it-IT" }, here("fr", "it", "en-US")), { tag: "it", name: "Italian", others: ["fr", "en-US"] });
    // A kind of the same is no other language.
    assert.deepEqual((await languageOf({ language: "en-GB" }, here("en-US"))).others, []);
    assert.ok((await languagesHere()).every((tag) => LANGUAGES.includes(tag)));
  });

  it("is the person's to set, and not a project's", () => {
    assert.equal(mergeConfigs({ user: { language: "it" }, project: { language: "fr" } } as never).language, "it");
  });

  it("is told to each agent, with leave to follow the person into another", async () => {
    const { ws } = { ws: await Workspace.open(scratch) };
    const preferences = preferencesOf({ name: "Mitt", settings: {} });
    const prompts = [
      await mittPrompt(ws, {}, "build", { language: "Italian" }),
      partnerPrompt(preferences, { language: "Italian" }),
      voicePrompt({ preferences, language: { tag: "it", name: "Italian", others: [] }, memory: [], before: [], sessions: [] }, { canSearch: false }),
    ];
    for (const prompt of prompts) assert.match(prompt, /(Write to (the user|them) in|Speak) Italian[^\n]*another language/);
  });

  it("is said to be missing where the voices of a call don't have it", async () => {
    const providers = { elevenlabs: { apiKey: "test-key" }, gemini: { apiKey: "test-key" } };
    const problem = async (language: string, voice = {}) => voiceView({ providers, voice } as never, await languageOf({ language }, here("en"))).languageProblem;
    assert.match((await problem("cy"))!, /don't speak Welsh/);
    assert.equal(await problem("it"), undefined);
    assert.equal(await problem("cy", { use: "gemini" }), undefined);
    assert.equal(await problem("cy", { speech: { elevenlabs: "another_model" } }), undefined);
  });
});
