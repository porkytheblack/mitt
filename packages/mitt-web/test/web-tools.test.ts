import assert from "node:assert/strict";
import { test } from "node:test";
import { describe as lineOf } from "../lib/describe";
import type { ToolItem } from "../lib/timeline";
import { tileOf } from "../lib/work";

const said = (name: string, input: Record<string, unknown>, settled = true) => {
  const { verb, target, detail } = lineOf({ name, input } as ToolItem, settled);
  return [verb, target, detail].filter(Boolean).join(" ");
};

test("a call to the web reads as what it asked for, and has the web's tile", () => {
  assert.equal(said("web_search", { query: "node streams" }), "Searched the web for “node streams”");
  assert.equal(said("web_search", { query: "node streams", service: "exa" }, false), "Searching the web for “node streams” exa");
  assert.equal(said("web_fetch", { url: "https://a.example/" }), "Read https://a.example/");
  assert.equal(said("research_start", { question: "Which databases keep history?" }), "Started research Which databases keep history?");
  assert.equal(said("research_result", { id: "trun_1" }, false), "Waiting for the research trun_1");
  assert.equal(said("x_search", { query: "vite" }), "Searched X for “vite”");
  assert.equal(said("x_read", { person: "@ada" }), "Read @ada on X");
  assert.equal(said("x_read", { post: "https://x.com/ada/status/1", replies: true }), "Read https://x.com/ada/status/1");
  for (const name of ["web_search", "research_start", "research_result", "x_search", "x_read"]) assert.equal(tileOf(name).kind, "web", name);
});
