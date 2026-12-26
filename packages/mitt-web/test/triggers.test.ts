import assert from "node:assert/strict";
import { test } from "node:test";
import { mentionOf, replaceTrigger, tokensOf, triggerAt } from "../lib/triggers";

const known = { commands: new Set(["review", "docs:write"]), agents: new Set(["explorer"]) };

test("a / or @ is a trigger only where one may begin", () => {
  assert.deepEqual(triggerAt("/", 1), { kind: "command", query: "", from: 0, to: 1 });
  assert.deepEqual(triggerAt("please /rev", 11), { kind: "command", query: "rev", from: 7, to: 11 });
  assert.equal(triggerAt("see /usr/bin", 12), undefined);
  assert.equal(triggerAt("https://x", 8), undefined);
  assert.deepEqual(triggerAt("look at @src/su", 15), { kind: "mention", query: "src/su", from: 8, to: 15 });
  assert.equal(triggerAt("me@site.com", 11), undefined);
  assert.deepEqual(triggerAt("a @src/sum.js b", 7), { kind: "mention", query: "src/", from: 2, to: 13 });
  assert.deepEqual(triggerAt('a @"my fi', 9), { kind: "mention", query: "my fi", from: 2, to: 9 });
});

test("what is chosen takes the trigger's place, and the caret goes on after it", () => {
  const chosen = (text: string, caret: number, value: string) => replaceTrigger(text, triggerAt(text, caret)!, value);
  assert.deepEqual(chosen("a @src/su", 9, "@src/sum.js"), { text: "a @src/sum.js ", caret: 14 });
  assert.deepEqual(chosen("a @sr b", 5, "@src/x"), { text: "a @src/x b", caret: 9 });
  assert.deepEqual(chosen("a @sr", 5, "@src/"), { text: "a @src/", caret: 7 });
  assert.deepEqual(chosen("fix it /auto", 12, ""), { text: "fix it", caret: 6 });
});

test("a message marks only the commands, files and agents that are there", () => {
  assert.deepEqual(tokensOf("run /review on @src/sum.js.", known), [{ text: "run " }, { text: "/review", kind: "command" }, { text: " on " }, { text: "@src/sum.js", kind: "file" }, { text: "." }]);
  assert.deepEqual(tokensOf("ask @explorer, or @someone", known), [{ text: "ask " }, { text: "@explorer", kind: "agent" }, { text: ", or @someone" }]);
  assert.deepEqual(tokensOf("/nope /usr/bin", known), [{ text: "/nope /usr/bin" }]);
  assert.deepEqual(tokensOf("", known), [{ text: "" }]);
  assert.deepEqual(tokensOf('@"my file.txt" x', known), [{ text: '@"my file.txt"', kind: "file" }, { text: " x" }]);
  assert.equal(mentionOf("a b"), '@"a b"');
});
