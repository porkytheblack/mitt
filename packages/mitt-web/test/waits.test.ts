import assert from "node:assert/strict";
import { test } from "node:test";
import type { MittEvent } from "../lib/types";
import { goesOn, inTheWay, waitAfter, type ModelWait } from "../lib/waits";

const event = (data: Record<string, unknown>, type = "agent.mitt.model.wait") => ({ type, runId: "r1", timestamp: "2026-12-30T10:00:00.000Z", data }) as unknown as MittEvent;
const START = Date.parse("2026-12-30T10:00:00.000Z");

test("a wait is until the next try, and over when the run says so", () => {
  const wait = waitAfter(undefined, event({ trouble: "busy", delayMs: 8_000 }));
  assert.deepEqual(wait, { runId: "r1", trouble: "busy", until: START + 8_000 });
  assert.equal(waitAfter(wait, event({}, "agent.text_delta")), wait);
  assert.equal(waitAfter(wait, event({})), undefined);
  assert.equal(waitAfter(undefined, event({ trouble: "something newer" }))?.trouble, "failing");
});

test("it is said why, and when it goes on", () => {
  const wait = (trouble: ModelWait["trouble"], seconds: number): ModelWait => ({ runId: "r1", trouble, until: START + seconds * 1_000 });
  assert.equal(inTheWay(wait("unreachable", 1)), "The model's provider can't be reached.");
  assert.equal(goesOn(wait("busy", 8), START), "Trying again in 8 s");
  assert.equal(goesOn(wait("busy", 240), START), "Trying again in 4 min");
  assert.equal(goesOn(wait("busy", 8), START + 8_000), "Trying again…");
  assert.equal(goesOn(wait("offline", 60), START), "Goes on as soon as it's back");
  assert.equal(goesOn(wait("offline", 0), START), "Trying again…");
});
