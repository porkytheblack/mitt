import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { Allowances } from "../lib/allowances";
import { Reports } from "../lib/reports";
import type { Item, NoticeItem, ToolItem } from "../lib/timeline";
import type { Approval, MittEvent, Run } from "../lib/types";

let sequence = 0;
const event = (type: string, data: Record<string, unknown> = {}) =>
  ({ id: String(++sequence), sequence, runId: "run", type: `agent.${type}`, timestamp: "2026-12-25T10:00:00.000Z", data }) as MittEvent;
const run = (status: Run["status"], more: Partial<Run> = {}): Run => ({ id: "run", status, ...more });
const approval = (toolName: string, toolInput: Record<string, unknown>, status: Approval["status"] = "pending") => ({ id: "a", runId: "run", toolName, toolInput, status }) as unknown as Approval;
const call = (uid: string, more: Partial<ToolItem> = {}): ToolItem => ({ kind: "tool", key: uid, uid, name: "bash", input: {}, ...more }) as ToolItem;
const kinds = (notices: ReadonlyArray<NoticeItem>) => notices.map(({ notice }) => notice.kind);

describe("what a session's runs reported", () => {
  test("a call has its review, and what was offered with its question", () => {
    const reports = new Reports();
    assert.equal(reports.hear(event("mitt.review", { uid: "1", verdict: "continue" })), true);
    assert.equal(reports.hear(event("mitt.ask", { uid: "2", allow: ["pnpm test *", 7] })), true);
    assert.equal(reports.hear(event("tool_use", { uid: "1" })), false);
    const [first, second, third] = reports.over([call("1"), call("2"), call("3")]) as ToolItem[];
    assert.equal(first?.review?.verdict, "continue");
    assert.deepEqual(second?.allow, ["pnpm test *"]);
    assert.deepEqual(third, call("3"));
  });

  test("a notice stays with a run that is over, unless it only mattered while it happened", () => {
    const reports = new Reports();
    const events = [event("model_request_retry", { attempt: 1 }), event("mitt.hook.halted", { reason: "enough" }), event("text_delta", { text: "hi" })];
    assert.equal(reports.read(run("completed"), events), true);
    assert.deepEqual(kinds(reports.notices), ["hook-halted"]);
    assert.equal(reports.read(run("completed"), events), false, "read again, it is no news");
  });

  test("a run still going reports its notices live, but its reviews are read", () => {
    const reports = new Reports();
    assert.equal(reports.read(run("running"), [event("mitt.hook.halted", { reason: "enough" })]), false);
    assert.equal(reports.read(run("running"), [event("mitt.review", { uid: "1", verdict: "escalate" })]), true);
    assert.deepEqual(reports.notices, []);
  });

  test("a message that was blocked has no turn for what its run reported", () => {
    const reports = new Reports();
    assert.equal(reports.read(run("completed"), [event("mitt.hook.halted", { reason: "x" }), event("mitt.prompt.blocked", { reason: "no" })]), false);
    assert.deepEqual(reports.notices, []);
  });

  test("a run in line is marked, and its start is news once", () => {
    const reports = new Reports();
    reports.mark(run("pending", { message: "go  on" }));
    assert.deepEqual(reports.marks, [{ id: "run", said: "go on", startedAt: Infinity }]);
    assert.equal(reports.begun("run", "2026-12-25T10:00:00.000Z"), true);
    assert.equal(reports.begun("run", "2026-12-25T11:00:00.000Z"), false);
    assert.equal(reports.begun("another", "2026-12-25T11:00:00.000Z"), false);
    assert.equal(reports.marks[0]?.startedAt, Date.parse("2026-12-25T10:00:00.000Z"));
  });
});

describe("what the person always allows", () => {
  const { fetch } = globalThis;
  afterEach(() => {
    globalThis.fetch = fetch;
  });
  /** Stands in for the daemon, and keeps what it was asked. */
  const answering = (body: unknown) => {
    const asked: Array<{ readonly path: string; readonly body: unknown }> = [];
    globalThis.fetch = (async (path: string, init?: RequestInit) => {
      asked.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return new Response(JSON.stringify(body));
    }) as typeof globalThis.fetch;
    return asked;
  };
  const waiting = (toolName: string, input: Record<string, unknown>, status?: Approval["status"]): Item => call("1", { name: toolName, input, approval: approval(toolName, input, status) });

  test("patterns go on the project, beside those it has", async () => {
    const asked = answering({ agent: { context: { settings: { allowedCommands: ["ls *"] } } } });
    await new Allowances().add(call("1", { allow: ["pnpm test *", "ls *"] }), approval("bash", { command: "pnpm test" }), "p", "s");
    assert.deepEqual(asked.map(({ body }) => body), [undefined, { settings: { allowedCommands: ["ls *", "pnpm test *"] } }]);
  });

  test("an MCP tool is allowed in the project by its name", async () => {
    const asked = answering({ result: {} });
    await new Allowances().add(call("1", { allow: ["mcp__fake__echo"] }), approval("mcp__fake__echo", {}), "p", "s");
    assert.deepEqual(asked.map(({ body }) => body), [{ params: { projectId: "p", server: "fake", tool: "echo", decision: "allow" } }]);
  });

  test("what no pattern covers is kept as that call, and the next one like it needs no answer", async () => {
    const asked = answering({});
    const allowances = new Allowances();
    allowances.read({ allowedCalls: ["read\u0000notes.md"] });
    await allowances.add(call("1", { name: "edit_file" }), approval("edit_file", { path: "a.ts" }), "p", "s");
    assert.deepEqual(asked.map(({ body }) => body), [{ settings: { allowedCalls: ["read\u0000notes.md", "change\u0000a.ts"] } }]);

    const items = [waiting("edit_file", { path: "a.ts" }), waiting("write_file", { path: "a.ts" }), waiting("edit_file", { path: "b.ts" }), waiting("edit_file", { path: "a.ts" }, "denied"), call("5")];
    assert.deepEqual(allowances.among(items), items.slice(0, 2));
    assert.deepEqual(new Allowances().among(items), []);
  });
});
