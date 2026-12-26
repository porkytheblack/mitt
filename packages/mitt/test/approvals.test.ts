import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, test } from "node:test";
import type { WaitingApproval } from "mitt-daemon/client";
import { askAtTerminal } from "../src/cli/approvals.js";
import { LineReader } from "../src/cli/line-reader.js";
import type { ServerView } from "../src/setup/types.js";

const approval = (tool: string, input: unknown, about: Partial<WaitingApproval> = {}): WaitingApproval => ({ id: "a1", runId: "r1", tool, input, since: new Date(0).toISOString(), ...about });

/** A person at the terminal who gives these answers, one to each question they see, and the project they are in. */
function terminal(answers: string[], keep: () => Promise<ServerView> = async () => ({}) as ServerView) {
  const typed = new PassThrough();
  const shown = new PassThrough();
  let questions = 0;
  shown.on("data", () => {
    questions++;
    // After the question, never as it appears: only a line typed since then answers it.
    setImmediate(() => typed.write(`${answers.shift()}\n`));
  });
  const permitted: unknown[][] = [];
  const project = { permitTool: (...given: unknown[]) => (permitted.push(given), keep()) };
  const decide = askAtTerminal(new LineReader(typed, shown), project as Parameters<typeof askAtTerminal>[1]);
  return { decide, permitted, questions: () => questions };
}

describe("approvals at the terminal", () => {
  let printed = "";
  const { write } = process.stdout;
  beforeEach(() => {
    printed = "";
    // Still written: the test runner reports on the same stream.
    process.stdout.write = ((...given: Parameters<typeof write>) => {
      if (typeof given[0] === "string") printed += given[0];
      return write.apply(process.stdout, given);
    }) as typeof write;
  });
  afterEach(() => void (process.stdout.write = write));

  test("always, for an MCP server's tool, is kept for the project by the daemon", async () => {
    const { decide, permitted } = terminal(["a"]);
    assert.equal(await decide(approval("mcp__linear__create_issue", { title: "Crash" })), "approve");
    assert.deepEqual(permitted, [[{ server: "linear", tool: "create_issue" }, "allow"]]);
    assert.match(printed, /mcp__linear__create_issue[\s\S]*Crash/, "with what the tool would be given");
  });

  test("when the daemon can't keep it, it holds for the session, and says so", async () => {
    const { decide, questions } = terminal(["always", "n"], async () => { throw new Error("no server called linear"); });
    assert.equal(await decide(approval("mcp__linear__create_issue", {})), "approve");
    assert.match(printed, /this session only: no server called linear/);
    assert.equal(await decide(approval("mcp__linear__create_issue", { title: "Another" })), "approve");
    assert.equal(questions(), 1);
    assert.equal(await decide(approval("mcp__linear__delete_issue", {})), "deny", "another tool still asks");
  });

  test("for one of Mitt's own tools, always is that one command, for the session", async () => {
    const { decide, permitted, questions } = terminal(["a", "n"]);
    assert.equal(await decide(approval("bash", { command: "make" })), "approve");
    assert.equal(await decide(approval("bash", { command: "make" })), "approve");
    assert.equal(questions(), 1);
    assert.equal(await decide(approval("bash", { command: "make install" })), "deny");
    assert.deepEqual(permitted, []);
  });
});
