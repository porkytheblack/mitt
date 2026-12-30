import assert from "node:assert/strict";
import { test } from "node:test";
import type { Letter } from "../lib/partner";
import { clockOf, lengthOf, withCalls, type PastCall } from "../lib/voice/calls";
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

test("one that is still on isn't there yet", () => {
  assert.deepEqual(keys([call("a", 10)]), ["1", "2", "3", "4"]);
  assert.equal(withCalls(LETTERS, MARKS, []), LETTERS);
});

test("a call can be the first thing there is", () => {
  assert.deepEqual(withCalls([], [], [call("a", 0, 2)]).map(({ key }) => key), ["call:a"]);
});

const words = (talk: Partial<Talk>, rest: { muted?: boolean; asleep?: boolean } = {}) => statusOf({ talk: { ...NEW_TALK, stage: "on", ...talk }, muted: false, asleep: false, ...rest });

test("what it is at, in words", () => {
  assert.equal(words({ stage: "calling" }), "Calling…");
  assert.equal(words({ state: "listening" }), "Listening");
  assert.equal(words({ state: "listening" }, { muted: true }), "You are muted");
  assert.equal(words({ state: "thinking" }), "Thinking");
  assert.equal(words({ state: "speaking" }), "Speaking");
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
