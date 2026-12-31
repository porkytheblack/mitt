import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { describeFailure, isPlanUsedUp } from "../lib/describe";

test("a ChatGPT plan that is used up is told by what Mitt says of it", async () => {
  // As the daemon has it, so that a change there doesn't go by here unseen.
  const said = /Usage limit reached: your ChatGPT plan[^`]*/.exec(await readFile(new URL("../../mitt/src/models/chatgpt/api.ts", import.meta.url), "utf8"));
  assert.ok(said);
  assert.equal(isPlanUsedUp(said[0]), true);
  assert.match(describeFailure(`ChatGptError: ${said[0]}`), /^Usage limit reached\. Your ChatGPT plan/);
});

test("any other failure is said as it was", () => {
  assert.equal(isPlanUsedUp("ChatGPT answered 500: Oops."), false);
  assert.equal(isPlanUsedUp(undefined), false);
  assert.equal(describeFailure("ChatGPT answered 500: Oops."), "The run failed: ChatGPT answered 500: Oops.");
});
