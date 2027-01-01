import assert from "node:assert/strict";
import { test } from "node:test";
import { answers, canBeAsked, modelNamed, modelText, runsHere } from "../lib/models";
import type { ProviderView } from "../lib/types";

test("a model goes by its provider's name for it, and by its id until the lists are read", () => {
  const lists = [{ provider: "claude-code", name: "Claude Code", models: [{ id: "claude-code/opus", provider: "claude-code", model: "opus", name: "Opus 5.6" }] }] as unknown as Parameters<typeof modelNamed>[1];
  assert.equal(modelNamed("claude-code/opus", lists), "Opus 5.6");
  assert.equal(modelNamed("claude-code/opus", undefined), "Claude Code · opus");
  assert.equal(modelNamed("codex/default", lists), "Codex · default");
  assert.equal(modelNamed("openrouter/deepseek/deepseek-chat", lists), "deepseek/deepseek-chat");
  assert.equal(modelText(undefined), undefined);
});

test("a model on a ChatGPT plan says so, for the same one can be had with a key", () => {
  assert.equal(modelText("chatgpt/gpt-6.2-sol"), "ChatGPT · gpt-6.2-sol");
  assert.equal(modelText("openai/gpt-6.2-sol"), "gpt-6.2-sol");
});

test("a provider that is signed in to can be asked once it is, and lets Mitt", () => {
  const chatGpt = (state: "ready" | "signed-out" | "not-allowed"): ProviderView => ({ id: "chatgpt", name: "ChatGPT", keyField: null, keySet: false, signIn: { state } });
  assert.deepEqual([chatGpt("ready"), chatGpt("signed-out"), chatGpt("not-allowed")].map(canBeAsked), [true, false, false]);
});

test("a program that runs models here is told from a sign-in, and answers once its list was read", () => {
  const local: ProviderView = { id: "lmstudio", name: "LM Studio", keyField: null, keySet: false };
  assert.deepEqual([runsHere(local), runsHere({ ...local, signIn: { state: "ready" } }), runsHere({ ...local, keyField: "apiKey" })], [true, false, false]);
  const list = { provider: "lmstudio", name: "LM Studio", models: [] };
  assert.deepEqual([answers("lmstudio", undefined), answers("lmstudio", []), answers("lmstudio", [{ ...list, problem: "It doesn't answer." }]), answers("lmstudio", [list])], [undefined, false, false, true]);
});
