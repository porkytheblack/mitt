import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { cut, plain, titleOf } from "../src/client/index.js";
import { doingOf } from "../src/driving/doing.js";
import { lastWords } from "../src/driving/words.js";

type Messages = Parameters<typeof lastWords>[0];
type Events = Parameters<typeof doingOf>[0];

describe("what a thread said last", () => {
  const person = (text: string) => ({ sender: "user", text });
  const agent = (text: string) => ({ sender: "agent", text });
  const last = (...messages: object[]) => lastWords(messages as unknown as Messages);

  test("is the agent's last text since somebody spoke to it", () => {
    assert.equal(last(person("a"), agent("b"), person("c"), agent("d")), "d");
    assert.equal(last(person("a"), agent("b"), person("c")), undefined, "nothing yet: b answered something else");
    assert.equal(last(person("a"), agent("b"), agent("  ")), "b");
    assert.equal(last(), undefined);
  });

  test("passes over what tools answered and what the app put in", () => {
    const notes = [{ framework_context: "host" }, { is_skill_injection: true }, { is_compaction_request: true }, { tool_results: [{}] }].map((mark) => ({ ...person("note"), ...mark }));
    assert.equal(last(person("a"), agent("b"), ...notes), "b");
  });
});

describe("what a thread is called", () => {
  test("is how its message begins, on one line", () => {
    assert.equal(titleOf("  Make\n a\u001b[31m lamp\t"), "Make a [31m lamp");
    assert.equal(titleOf("x".repeat(80)), `${"x".repeat(59)}…`);
    assert.equal(titleOf([{ text: "Look" }, {}, { text: "here" }]), "Look here");
    assert.equal(titleOf(" \n "), undefined);
  });

  test("a text is never cut through a character", () => {
    assert.equal(cut("ab🧤cd", 4), "ab…");
    assert.equal(cut("ab🧤cd", 5), "ab🧤…");
    assert.equal(cut("ab", 2), "ab");
  });
});

test("a text from elsewhere keeps its letters, lines and tabs, and loses what does something to a terminal", () => {
  assert.equal(plain("a\u001b[2Jb\u0007\r\nc\td\u009b1m é🧤\u202egpj.exe"), "a[2Jb\nc\td1m é🧤gpj.exe");
});

describe("what a turn is doing", () => {
  const event = (type: string, data: object) => ({ type: `agent.${type}`, data, timestamp: "now" });
  const doing = (...events: object[]) => doingOf(events as unknown as Events);
  const started = (uid: string, name: string, input: unknown = {}) => event("tool_use_start", { uid, name, input });
  const done = (uid: string) => event("tool_use_result", { uid });

  test("is the last tool that started and isn't done", () => {
    assert.equal(doing(started("1", "read"), started("2", "bash"))?.tool, "bash");
    assert.equal(doing(started("1", "read"), started("2", "bash"), done("2"))?.tool, "read");
    assert.equal(doing(started("1", "read"), done("1")), undefined);
    assert.equal(doing(event("tool_use", { uid: "1", name: "read" })), undefined, "asked for, and not started");
  });

  test("long texts in its input are cut, at any depth", () => {
    const { input } = doing(started("1", "write", { path: "a", parts: [{ text: "x".repeat(2_000) }] }))! as { input: { path: string; parts: [{ text: string }] } };
    assert.equal(input.path, "a");
    assert.equal(input.parts[0].text.length, 500);
  });
});
