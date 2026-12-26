import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Effect } from "effect";
import { MemoryFoundryDataAdapter, type FoundryApproval, type FoundryDataAdapter, type FoundryEventRecord } from "glove-foundry";
import { voidUnread } from "../src/driving/unread.js";

const EARLIER = "2026-01-01T10:00:00.000Z";
const STOP = "2026-01-01T10:00:01.000Z";
const LATER = "2026-01-01T10:00:02.000Z";

const sent = (id: string, of: Partial<FoundryEventRecord> = {}): FoundryEventRecord => ({
  id,
  target: { agentId: "project", conversationId: "thread" },
  definitionId: "talker",
  workspaceId: "default",
  event: { id, source: "test", content: id },
  policy: { whenIdle: "wake" },
  delivery: { kind: "agent-message", pendingId: id, message: id },
  status: "pending",
  createdAt: EARLIER,
  ...of,
});

const asked = (id: string, of: Partial<FoundryApproval> = {}): FoundryApproval => ({
  id,
  runId: "run-1",
  definitionId: "talker",
  agentId: "project",
  conversationId: "thread",
  workspaceId: "default",
  toolName: "change",
  toolInput: {},
  status: "approved",
  requestedAt: EARLIER,
  expiresAt: LATER,
  ...of,
});

/** What brings the answer to a call to its thread. */
const answerTo = (approval: string): FoundryEventRecord["event"] => ({ id: `approval:${approval}`, source: "foundry:approval", content: "The person approved it.", metadata: { approval: { id: approval } } });

/** A data adapter with these records in it, and how each stands. */
async function holding(events: ReadonlyArray<FoundryEventRecord>, approvals: ReadonlyArray<FoundryApproval> = []) {
  const data = new MemoryFoundryDataAdapter();
  for (const record of events) await Effect.runPromise(data.putEvent(record));
  for (const approval of approvals) await Effect.runPromise(data.putApproval(approval));
  return {
    data,
    events: async () => Object.fromEntries((await Effect.runPromise(data.listEvents())).map(({ id, status }) => [id, status])),
    settled: async () => (await Effect.runPromise(data.listApprovals())).filter(({ settledInRun }) => settledInRun).map(({ id }) => id),
  };
}

describe("what a stopped thread hasn't read", () => {
  test("is void, with the turns it had been handed to", async () => {
    const { data, events } = await holding([sent("handed over", { runId: "run-1" }), sent("held"), sent("just now", { createdAt: STOP })]);
    assert.deepEqual(await voidUnread(data, "thread", STOP), ["run-1", undefined, undefined]);
    assert.deepEqual(await events(), { "handed over": "expired", held: "expired", "just now": "expired" });
    assert.deepEqual(await voidUnread(data, "thread", STOP), [], "and nothing is void twice");
  });

  test("is only what it had been sent by then, and what would start a turn", async () => {
    const others = [
      sent("sent since", { createdAt: LATER }),
      sent("another thread's", { target: { agentId: "project", conversationId: "other" } }),
      sent("for a later turn", { policy: { whenIdle: "defer" } }),
      sent("read", { status: "acknowledged" }),
    ];
    const { data, events } = await holding(others);
    const before = await events();
    assert.deepEqual(await voidUnread(data, "thread", STOP), []);
    assert.deepEqual(await events(), before);
  });

  test("is an answer, too, to what it had asked by then, whenever that is given", async () => {
    const { data, events, settled } = await holding(
      [sent("given since", { createdAt: LATER, event: answerTo("resumed") }), sent("to a later call", { createdAt: LATER, event: answerTo("asked since") })],
      [
        asked("allowed"),
        asked("denied", { status: "denied" }),
        asked("resumed", { resumedAt: LATER }),
        asked("read", { settledInRun: true }),
        asked("open", { status: "pending" }),
        asked("asked since", { requestedAt: LATER }),
        asked("another thread's", { conversationId: "other" }),
      ],
    );
    assert.deepEqual(await voidUnread(data, "thread", STOP), [undefined, undefined, undefined]);
    assert.deepEqual(await settled(), ["allowed", "denied", "read"]);
    assert.deepEqual(await events(), { "given since": "expired", "to a later call": "pending" });
  });

  test("is nothing for an app whose data keeps neither", async () => {
    assert.deepEqual(await voidUnread({ identifier: "bare" } as FoundryDataAdapter, "thread", STOP), []);
  });
});
