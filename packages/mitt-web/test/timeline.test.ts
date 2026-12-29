import assert from "node:assert/strict";
import { test } from "node:test";
import { noticeLine } from "../lib/notices";
import { activeTasks } from "../lib/activity";
import { applyEvents, askedElsewhere, callOf, type Item } from "../lib/timeline";
import type { Approval, MittEvent } from "../lib/types";

let sequence = 0;
const event = (type: string, data: Record<string, unknown> = {}) =>
  ({ id: String(++sequence), sequence, runId: "run", type: `agent.${type}`, timestamp: "2026-12-25T10:00:00.000Z", data }) as unknown as MittEvent;
const texts = (items: ReadonlyArray<Item>) => items.flatMap((item) => (item.kind === "text" ? [item.text] : []));
const lines = (items: ReadonlyArray<Item>) => items.flatMap((item) => (item.kind === "notice" ? [noticeLine(item.notice).verb] : []));

test("streamed text is one item per request, over any number of batches", () => {
  let items = applyEvents([], [event("text_delta", { text: "One ", request_id: "a" })]);
  items = applyEvents(items, [event("text_delta", { text: "reply.", request_id: "a" }), event("model_response_complete", { request_id: "a" })]);
  items = applyEvents(items, [event("model_request", { request_id: "b" }), event("text_delta", { text: "Another.", request_id: "b" })]);
  assert.deepEqual(texts(items), ["One reply.", "Another."]);
});

test("a request that is sent again leaves nothing of its failed attempt", () => {
  const items = applyEvents([], [
    event("text_delta", { text: "Before.", request_id: "a" }),
    event("model_response_complete", { request_id: "a" }),
    event("text_delta", { text: "Half a", request_id: "b" }),
    event("model_request_retry", { request_id: "b", attempt: 1, error: "reset" }),
    event("text_delta", { text: "Whole.", request_id: "b" }),
  ]);
  assert.deepEqual(texts(items), ["Before.", "Whole."]);
  assert.deepEqual(lines(items), ["Retrying"]);
});

test("a declined reply goes, and the thread says so", () => {
  const items = applyEvents([], [
    event("text_delta", { text: "Before.", request_id: "a" }),
    event("model_response_complete", { request_id: "a" }),
    event("text_delta", { text: "I was going to", request_id: "b" }),
    event("tool_use", { id: "1", name: "bash", input: {}, request_id: "b" }),
    // The response is complete before Glove judges it.
    event("model_response_complete", { request_id: "b" }),
    event("model_response_incomplete", { request_id: "b", reason: "declined", continued: false, stop_reason: "refusal" }),
    event("tool_use_result", { id: "1", result: { status: "error", data: null, message: "did not run" } }),
  ]);
  assert.deepEqual(texts(items), ["Before."]);
  assert.deepEqual(lines(items), ["Declined"]);
  assert.equal(items.find((item) => item.kind === "tool")?.running, false);
});

test("a guardrail's own message stays, being the reply", () => {
  const items = applyEvents([], [
    event("text_delta", { text: "I can't help with that.", request_id: "a" }),
    event("model_response_incomplete", { request_id: "a", reason: "declined", continued: false, stop_reason: "guardrail_intervened" }),
  ]);
  assert.deepEqual(texts(items), ["I can't help with that."]);
});

test("a cut-off reply is mentioned only when the turn ends with it", () => {
  const cut = (continued: boolean) => applyEvents([], [event("text_delta", { text: "A long", request_id: "a" }), event("model_response_incomplete", { request_id: "a", reason: "output_limit", continued })]);
  assert.deepEqual(lines(cut(true)), []);
  assert.deepEqual(lines(cut(false)), ["Cut short"]);
  assert.deepEqual(texts(cut(false)), ["A long"]);
});

test("a call the transcript has already is going on once the run's events say that it began", () => {
  const stored: Item[] = [
    { kind: "tool", key: "1", id: "call-1", name: "bash", input: { command: "npm test" }, result: { status: "success", data: "ok" } as never },
    { kind: "tool", key: "2", id: "call-2", name: "bash", input: { command: "sleep 90", description: "Watch the tide" } },
  ];
  const items = applyEvents(stored, [event("tool_use", { id: "call-1", uid: "u1", name: "bash" }), event("tool_use", { id: "call-2", uid: "u2", name: "bash" })]);
  assert.equal(items.length, 2);
  assert.deepEqual(activeTasks(items).map(({ label, command, callUid }) => [label, command, callUid]), [["Watch the tide", "sleep 90", "u2"]]);
});

test("what another session waits for is told from this one's, answered or not", () => {
  const ask = (id: string, conversationId: string, status: Approval["status"] = "pending"): Approval => ({ id, runId: "r", agentId: "a", conversationId, toolName: "bash", toolInput: {}, status });
  const waiting = [ask("1", "here"), ask("2", "there"), ask("3", "helper")];
  const ids = (items: ReadonlyArray<Item>) => askedElsewhere(waiting, items, "here").map(({ key }) => key);
  assert.deepEqual(ids([]), ["2", "3"]);
  // One of a helper's that the thread shows, answered a moment ago.
  assert.deepEqual(ids([callOf(ask("3", "helper", "approved"))]), ["2"]);
});
