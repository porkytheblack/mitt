import assert from "node:assert/strict";
import { test } from "node:test";
import { matching, whereFrom } from "../lib/additions";

test("where something came from is said with its folder and the short commit", () => {
  const source = { title: "acme/tools", repository: "https://github.com/acme/tools.git", path: "skills/pdf", commit: "0123456789abcdef0123456789abcdef01234567" };
  assert.equal(whereFrom(source), "acme/tools, skills/pdf, at 0123456");
  assert.equal(whereFrom({ ...source, path: "" }), "acme/tools, at 0123456");
});

test("a list is narrowed by every word, wherever it is said", () => {
  const items = [
    { name: "sales", description: "Prepare for calls", category: "work" },
    { name: "support", title: "Help desk", description: "Answer tickets", category: "work" },
  ];
  const names = (query: string) => matching(items, query).map(({ name }) => name);
  assert.deepEqual([names(""), names("work calls"), names("DESK"), names("calls tickets")], [["sales", "support"], ["sales"], ["support"], []]);
});
