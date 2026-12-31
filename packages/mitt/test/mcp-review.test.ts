import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { WaitingApproval } from "mitt-daemon/client";
import type { Mitt } from "../src/client/mitt.js";
import type { Folders } from "../src/mcp/folders.js";
import { previewOf } from "../src/mcp/review.js";
import { toolsFor, type Visit } from "../src/mcp/tools.js";

const waiting = (input: unknown): WaitingApproval => ({ id: "a1", runId: "run", tool: "bash", input, since: "" });

/** The tools of a driver that may answer, for a session in which these calls wait. */
function driving(approvals: WaitingApproval[]) {
  const answered: string[] = [];
  const session = {
    state: async () => ({ approvals }),
    answer: async (id: string, decision: string, message?: string) => (answered.push([decision, id, ...(message ? [message] : [])].join(" ")), { status: `${decision}d`, already: false }),
  };
  const visit = { mitt: { session: () => session } as unknown as Mitt, approve: true, signal: new AbortController().signal } as unknown as Visit;
  const tools = toolsFor({ approve: true, where: "this computer", folders: {} as Folders, isTold: true });
  const use = async (name: string, given: object) => String(await tools.find((tool) => tool.name === name)!.run({ session: "s1", ...given } as never, visit));
  return { answered, use };
}

describe("a call that waits", () => {
  test("is told whole when it is short", () => {
    for (const input of [{ command: "make lamp" }, "make lamp", ["a"], null, undefined]) assert.deepEqual(previewOf(waiting(input)), { input, files: [] });
  });

  test("has a file for each long text of it, as it is written", () => {
    const content = "one\n".repeat(400);
    const { input, files } = previewOf(waiting({ path: "a.txt", content, edits: [{ to: content }] }));
    assert.deepEqual(files.map(({ path }) => path), ["waiting/a1/content", "waiting/a1/edits.json"]);
    assert.equal(files[0]!.text, content);
    assert.deepEqual(JSON.parse(files[1]!.text), [{ to: content }]);
    assert.match(JSON.stringify(input), /^\{"path":"a\.txt","content":"one.+…","edits":".+…"\}$/);
  });

  test("is one file when it has many texts", () => {
    const input = Object.fromEntries(Array.from({ length: 30 }, (_, index) => [`field${index}`, "x".repeat(900)]));
    const { files } = previewOf(waiting(input));
    assert.deepEqual(files.map(({ path }) => path), ["waiting/a1/input.json"]);
    assert.deepEqual(JSON.parse(files[0]!.text), input);
  });

  test("is read part by part, and allowed only once all of it was", async () => {
    const command = `${"echo hello\n".repeat(2_500)}rm -rf build`;
    const { answered, use } = driving([waiting({ command })]);
    const file = "waiting/a1/command";
    const allow = () => use("mitt_answer", { approval: "a1", decision: "approve" });
    await assert.rejects(allow(), /Read all of it first, with mitt_read: "waiting\/a1\/command"\./);
    // The end alone isn't all of it.
    assert.match(await use("mitt_read", { file, from: 27_000 }), /rm -rf build$/);
    await assert.rejects(allow(), /Read all of it first/);
    assert.match(await use("mitt_read", { file }), /^"waiting\/a1\/command", characters 1 to 20000 of 27512\. mitt_read with from 20001 goes on\. All that follows/);
    assert.match(await use("mitt_read", { file, from: 20_001 }), /characters 20001 to 27512 of 27512\. All that follows[^]+rm -rf build$/);
    await allow();
    assert.deepEqual(answered, ["approve a1"]);
  });

  test("can be denied unread, and has no file once it was answered", async () => {
    const { answered, use } = driving([waiting({ command: "x".repeat(2_000) })]);
    await use("mitt_answer", { approval: "a1", decision: "deny", message: "Not that." });
    assert.deepEqual(answered, ["deny a1 Not that."]);
    await assert.rejects(use("mitt_read", { file: "waiting/a2/command" }), /There is no file "waiting\/a2\/command"\. There is "waiting\/a1\/command"\./);
    await assert.rejects(driving([]).use("mitt_read", { file: "waiting/a1/command" }), /Nothing with one waits in this session any more\./);
  });
});
