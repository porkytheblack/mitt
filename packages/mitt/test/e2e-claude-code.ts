/** Mitt's two agents on Claude Code (see fixtures/thinker.ts). Run with `pnpm test`. */
import assert from "node:assert/strict";
import { claudeAgainst } from "./fixtures/claude-api.js";
import { checkTurnsIn } from "./fixtures/thinker.js";

const { findClaudeCode } = await import("../src/models/claude-code/here.js");

await checkTurnsIn({
  id: "claude-code",
  name: "Claude Code",
  found: await findClaudeCode({}),
  against: claudeAgainst,
  prefix: "mcp__glove__",
  models: { main: "sonnet", light: "haiku" },
  hearsMidTurn: true,
  // It goes on in the same session of Claude Code's, which knows what was said.
  goesOn: ({ messages }) => assert.doesNotMatch(messages, /conversation_so_far/),
});
