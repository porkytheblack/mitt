import assert from "node:assert/strict";
import { test } from "node:test";
import { modelNamed, modelText } from "../lib/models";

test("a model goes by its provider's name for it, and by its id until the lists are read", () => {
  const lists = [{ provider: "claude-code", name: "Claude Code", models: [{ id: "claude-code/opus", provider: "claude-code", model: "opus", name: "Opus 5.6" }] }] as unknown as Parameters<typeof modelNamed>[1];
  assert.equal(modelNamed("claude-code/opus", lists), "Opus 5.6");
  assert.equal(modelNamed("claude-code/opus", undefined), "Claude Code · opus");
  assert.equal(modelNamed("codex/default", lists), "Codex · default");
  assert.equal(modelNamed("openrouter/deepseek/deepseek-chat", lists), "deepseek/deepseek-chat");
  assert.equal(modelText(undefined), undefined);
});
