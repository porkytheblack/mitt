import assert from "node:assert/strict";
import { test } from "node:test";
import { lettersOf, type Letter } from "../lib/partner";
import { fromTranscript } from "../lib/timeline";
import type { StoredMessage } from "../lib/types";
import { clockOf, firstAfterCalls, lengthOf, withCalls, type PastCall } from "../lib/voice/calls";
import { NEW_TALK, type Talk } from "../lib/voice/talk";
import { endOf, statusOf } from "../lib/voice/words";

const at = (minute: number, second = 0) => new Date(Date.UTC(2026, 0, 5, 9, minute, second)).toISOString();
const call = (id: string, from: number, to?: number): PastCall => ({ id, startedAt: at(from), ...(to === undefined ? {} : { endedAt: at(to) }), lines: [] });

test("the clock of a call", () => {
  assert.equal(clockOf(-20), "0:00");
  assert.equal(clockOf(7_900), "0:07");
  assert.equal(clockOf(750_000), "12:30");
  assert.equal(clockOf(3_729_000), "1:02:09");
});

test("how long it was, in passing", () => {
  const lasted = (seconds: number) => lengthOf({ id: "a", startedAt: at(0), endedAt: new Date(Date.parse(at(0)) + seconds * 1000).toISOString(), lines: [] });
  assert.equal(lasted(0), "1 s");
  assert.equal(lasted(40), "40 s");
  assert.equal(lasted(230), "4 min");
  assert.equal(lasted(3_600), "1 h");
  assert.equal(lasted(3_900), "1 h 5 min");
});

const said = (key: string, text: string) => ({ kind: "said", key, item: { text } }) as unknown as Letter;
const wrote = (key: string) => ({ kind: "wrote", key }) as unknown as Letter;
const LETTERS = [said("1", "Good morning"), wrote("2"), said("3", "And the invoice?"), wrote("4")];
const MARKS = [
  { id: "r1", said: "Good morning", startedAt: Date.parse(at(0)) },
  { id: "r2", said: "And the invoice?", startedAt: Date.parse(at(30)) },
];
const keys = (calls: ReadonlyArray<PastCall>) => withCalls(LETTERS, MARKS, calls).map(({ key }) => key);

test("a call stands before what was written after it began", () => {
  assert.deepEqual(keys([call("a", 10, 14)]), ["1", "2", "call:a", "3", "4"]);
  assert.deepEqual(keys([call("a", 40, 44)]), ["1", "2", "3", "4", "call:a"]);
  assert.deepEqual(keys([call("a", 10, 11), call("b", 12, 14)]), ["1", "2", "call:a", "call:b", "3", "4"]);
});

// ── What the agent hears of a call ──────────────────────────────────────────

const user = (text: string) => ({ sender: "user", text }) as StoredMessage;
const sends = (id: string, text: string) => [
  { sender: "agent", text: "", tool_calls: [{ id, tool_name: "send_message", input_args: { text } }] } as unknown as StoredMessage,
  { sender: "user", text: "tool results", tool_results: [{ call_id: id, result: { status: "success", data: {} } }] } as unknown as StoredMessage,
];
/** A call that puts nothing before the person. */
const sendsNothing = (id: string) => [{ sender: "agent", text: "", tool_calls: [{ id, tool_name: "mitt_look", input_args: {} }] } as unknown as StoredMessage];
const escaped = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fromCall = (id: string, kind: "asked" | "over", text: string) => `<events count="1">\n<event id="e" source="mitt:voice">\n${escaped(`<from-call id="${id}" kind="${kind}">\n${text}\n</from-call>\nSee to it.`)}\n</event>\n</events>`;
const shown = (messages: ReadonlyArray<StoredMessage>, past: ReadonlyArray<PastCall>) => {
  const items = fromTranscript(messages);
  const letters = lettersOf(items);
  return withCalls(letters, [], past, firstAfterCalls(items, letters)).map((letter) => (letter.kind === "said" ? `said ${letter.item.text}` : letter.kind === "sent" ? `sent ${letter.text}` : letter.kind === "call" ? `call ${letter.call.id}` : letter.kind));
};

test("what was asked for on a call isn't shown as written, and what came of it stands after the call", () => {
  const messages = [user("Good morning"), ...sends("1", "Morning."), user(fromCall("a", "asked", "Order three sensors")), ...sends("2", "Ordered.")];
  assert.deepEqual(shown(messages, [call("a", 10, 14)]), ["said Good morning", "sent Morning.", "call a", "sent Ordered."]);
  assert.deepEqual(shown(messages, [call("a", 10)]), ["said Good morning", "sent Morning.", "sent Ordered."], "while it is on");
});

test("a call that came to nothing stands before a later one that something came of", () => {
  const messages = [user("Good morning"), ...sends("1", "Morning."), user(fromCall("b", "asked", "Order three sensors")), ...sends("2", "Ordered.")];
  assert.deepEqual(shown(messages, [call("a", 5, 6), call("b", 10, 14), call("c", 20, 21)]), ["said Good morning", "sent Morning.", "call a", "call b", "sent Ordered.", "call c"]);
});

test("an answer to what was asked on a call that was only written is shown as well", () => {
  const messages = [user(fromCall("a", "asked", "Order three sensors")), { sender: "agent", text: "I'll order them." } as StoredMessage, ...sendsNothing("1")];
  assert.deepEqual(shown(messages, [call("a", 10, 14)]), ["call a", "sent I'll order them."]);
});

test("how a call went, told along with the next message, isn't part of that message", () => {
  const messages = [user("Good morning"), ...sends("1", "Morning."), user(`And the invoice?\n\n${fromCall("a", "over", "The call is over.")}`), ...sends("2", "Paid.")];
  assert.deepEqual(shown(messages, []), ["said Good morning", "sent Morning.", "said And the invoice?", "sent Paid."]);
});

test("one that is still on isn't there yet", () => {
  assert.deepEqual(keys([call("a", 10)]), ["1", "2", "3", "4"]);
  assert.equal(withCalls(LETTERS, MARKS, []), LETTERS);
});

test("a call can be the first thing there is", () => {
  assert.deepEqual(withCalls([], [], [call("a", 0, 2)]).map(({ key }) => key), ["call:a"]);
});

const words = (talk: Partial<Talk>, rest: { muted?: boolean; asleep?: boolean; playing?: boolean } = {}) => statusOf({ talk: { ...NEW_TALK, stage: "on", ...talk }, muted: false, asleep: false, playing: false, ...rest });

test("what it is at, in words", () => {
  assert.equal(words({ stage: "calling" }), "Calling…");
  assert.equal(words({ state: "listening" }), "Listening");
  assert.equal(words({ state: "listening" }, { muted: true }), "You are muted");
  assert.equal(words({ state: "thinking" }), "Thinking");
  assert.equal(words({ state: "speaking" }), "Speaking");
  assert.equal(words({ state: "listening" }, { playing: true }), "Speaking", "the last of it is still to be heard");
  assert.equal(words({ state: "thinking", tools: ["web_search"] }), "Searching the web");
  assert.equal(words({ stage: "away", state: "speaking" }), "The line broke. Trying again…");
  assert.equal(words({ stage: "over" }), "The call is over");
  assert.equal(words({}, { asleep: true }), "Press anywhere to hear it");
});

test("an ending is told only where it wasn't somebody hanging up", () => {
  assert.equal(endOf({ ...call("a", 0, 1), endedBecause: "hung-up" }), undefined);
  assert.match(endOf({ ...call("a", 0, 1), endedBecause: "idle" }) ?? "", /without a word/);
  assert.match(endOf({ ...call("a", 0, 1), endedBecause: "failed" }) ?? "", /broke off/);
});
