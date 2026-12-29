import assert from "node:assert/strict";
import { test } from "node:test";
import { describe } from "../lib/describe";
import { lettersOf } from "../lib/partner";
import type { ServerView, SuggestionView } from "../lib/setup";
import { isNews, stageOf, suggestedBy } from "../lib/suggested-server";
import { fromTranscript, type ToolItem } from "../lib/timeline";
import type { StoredMessage } from "../lib/types";

const suggestion = { threadId: "t", id: "0a1b", name: "linear" };
const call = (result?: object) => ({ kind: "tool", key: "k", name: "suggest_server", input: { listing: "app.linear/linear" }, ...(result ? { result } : {}) }) as unknown as ToolItem;

test("a server is before the person once the call that suggests it has put it there", () => {
  assert.deepEqual(suggestedBy(call({ status: "success", data: { suggestion, note: "A card is before them." } })), suggestion);
  assert.equal(suggestedBy(call()), undefined);
  assert.equal(suggestedBy(call({ status: "success", data: { note: "linear is there already and works." } })), undefined);
  assert.equal(suggestedBy(call({ status: "error", message: "No such listing." })), undefined);
  assert.equal(suggestedBy({ ...call({ status: "success", data: { suggestion } }), name: "bash" }), undefined);
  assert.deepEqual(describe(call({ status: "error" })), { verb: "Suggested", target: "an MCP server", detail: "app.linear/linear" });
});

test("what it wants of the person follows how the server stands", () => {
  const at = (state: SuggestionView["state"], now?: Partial<ServerView>) => stageOf({ state, ...(now ? { now: now as ServerView } : {}) });
  assert.deepEqual([at("open"), at("declined")], ["open", "declined"]);
  assert.equal(at("added", { state: "sign-in", takesAccounts: true }), "sign-in");
  assert.equal(at("added", { state: "sign-in" }), "failed", "it was given a key, which it doesn't take");
  assert.equal(at("added", { state: "failed" }), "failed");
  assert.equal(at("done", { state: "connected" }), "works");
  assert.equal(at("done", { state: "sign-in", takesAccounts: true }), "sign-in", "a sign-in runs out");
  assert.equal(at("done", { state: "off" }), "resting");
  assert.equal(at("done"), "gone");
});

test("the agent is told of one that was seen to in the settings", () => {
  const view = (state: SuggestionView["state"], now: ServerView["state"]) => ({ ...suggestion, state, now: { state: now } }) as SuggestionView;
  assert.equal(isNews(view("added", "connected")), true);
  assert.equal(isNews(view("done", "connected")), false);
  assert.equal(isNews(view("added", "failed")), false);
});

test("the conversations show it, and what came of it in a few words", () => {
  const user = (text: string, more: object = {}) => ({ sender: "user", text, ...more }) as StoredMessage;
  const news = (id: string, text: string) => user(`<events count="1">\n<event id="${id}" source="mitt:server">\n${text}\n</event>\n</events>`);
  const items = fromTranscript([
    user("Add Linear"),
    { sender: "agent", text: "", tool_calls: [{ id: "1", tool_name: "suggest_server", input_args: { listing: "app.linear/linear" } }] } as unknown as StoredMessage,
    user("tool results", { tool_results: [{ call_id: "1", result: { status: "success", data: { suggestion, note: "" } } }] }),
    news("a", "The MCP server linear works now, in every project: 1 tool. You have them now, as mcp__linear__…. Go on with what needed them."),
    news("b", "The user doesn't want the MCP server notes now. Don't suggest it again unless they ask."),
  ]);
  assert.deepEqual(items.flatMap((item) => (item.kind === "user" && item.event ? [item.text] : [])), ["linear works now: 1 tool.", "You left notes out."]);
  assert.deepEqual(lettersOf(items).map(({ kind }) => kind), ["said", "server"], "what the agent was told isn't theirs to read");
});
