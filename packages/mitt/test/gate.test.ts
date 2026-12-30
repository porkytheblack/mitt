import assert from "node:assert/strict";
import { resolve } from "node:path";
import { describe, test } from "node:test";
import { z } from "zod";
import type { AutoAssembly } from "../agents/coder/auto.js";
import { WaitingCalls, gatedTools, type WaitingCall } from "../agents/coder/gate.js";
import { LiveSettings, liveOf, type PersonSettings } from "../agents/coder/live.js";
import type { RunContext } from "../agents/coder/run-context.js";
import { bashDecision } from "../src/project/permissions.js";
import { folderRules } from "../src/project/rules.js";

const root = "/nowhere/project";

describe("live settings", () => {
  test("the session's mode, as last chosen in any client, holds; without one, the run's own", () => {
    const start = { mode: "build" as const, config: {} };
    assert.equal(liveOf(start, { thread: { mode: "auto" }, project: {} }).mode, "auto");
    assert.equal(liveOf(start, { thread: {}, project: {} }).mode, "build");
    assert.equal(liveOf(start, { thread: { mode: "turbo" }, project: {} }).mode, "build");
  });

  test("commands always allowed in the project join the config's rules", () => {
    const live = liveOf({ mode: "build", config: {} }, { thread: {}, project: { allowedCommands: ["python3 *", 7] } });
    assert.equal(bashDecision(live.config, "python3 - <<'EOF'\nprint(1)\nEOF", root), "allow");
    assert.equal(bashDecision(live.config, "node x.js", root), "ask");
  });

  test("reads at most once a second unless asked for a fresh reading, and keeps the last one when the daemon fails", async () => {
    let reads = 0;
    let fail = false;
    const live = new LiveSettings({ mode: "build", config: {} }, async () => {
      reads++;
      if (fail) throw new Error("gone");
      return { thread: { mode: "auto" }, project: {} };
    });
    assert.equal(live.current.mode, "build", "before any reading, the run's own mode");
    assert.equal((await live.get()).mode, "auto");
    await live.get();
    assert.equal(reads, 1);
    fail = true;
    assert.equal((await live.get(true)).mode, "auto");
    assert.equal(reads, 2);
  });

  test("a fresh reading isn't one that was already under way", async () => {
    let mode = "auto";
    const live = new LiveSettings({ mode: "build", config: {} }, async () => {
      const settings = { thread: { mode }, project: {} };
      await new Promise((resolve) => setTimeout(resolve, 5));
      return settings;
    });
    const before = live.get();
    mode = "build";
    const [now, too] = [live.get(true), live.get(true)];
    assert.equal((await before).mode, "auto");
    assert.equal((await now).mode, "build");
    assert.equal((await too).mode, "build");
  });
});

describe("who answers a call that asks", () => {
  /** Such a tool as a session has it whose mode is each of these in turn, with the demo's reviewer: it lets through all but what publishes. */
  function gated(given: object, ...modes: string[]) {
    process.env.MITT_DEMO = "1";
    const events: string[] = [];
    const run = {
      ws: { root, rules: folderRules(root) }, config: {}, uploads: "/nowhere/uploads", redact: (text: string) => text, kit: { kit: {} }, catalogue: {},
      live: new LiveSettings({ mode: "build", config: {} }, async () => ({ thread: { mode: modes.length > 1 ? modes.shift() : modes[0] }, project: {} })),
      waiting: { add: () => events.push("waits") },
      emit: ({ type }: { type: string }) => events.push(type),
    } as unknown as RunContext;
    const assembly = { store: null, controls: { signal: new AbortController().signal, emit: ({ type }: { type: string }) => events.push(type) }, request: { context: { demo: "auto" } } } as AutoAssembly;
    const [tool] = gatedTools([{ do: async () => ({ status: "success" as const, data: "" }), ...given } as never], run, assembly);
    const asks = (input: unknown) => (tool as unknown as { requiresPermission(input: unknown, call: unknown): Promise<boolean> }).requiresPermission(input, { uid: "u1" });
    return { asks, events };
  }

  async function asked(command: string, ...modes: string[]) {
    const { asks, events } = gated({ name: "bash", requiresPermission: true }, ...modes);
    return { toPerson: await asks({ command }), events };
  }

  test("the person in build mode, the reviewer in auto", async () => {
    assert.deepEqual(await asked("touch notes.txt", "build"), { toPerson: true, events: ["waits", "mitt.ask"] });
    assert.deepEqual(await asked("touch notes.txt", "auto"), { toPerson: false, events: ["mitt.review"] });
    assert.deepEqual(await asked("git push origin main", "auto"), { toPerson: true, events: ["mitt.review", "waits", "mitt.ask"] });
  });

  test("nobody, when the input isn't what the tool takes: Glove tells the model so", async () => {
    const requiresPermission = ({ path }: { path: string }) => resolve(root, path) !== root;
    const { asks, events } = gated({ name: "write_file", inputSchema: z.object({ path: z.string() }), requiresPermission }, "build");
    assert.deepEqual([await asks({ content: "x" }), events], [false, []]);
    assert.deepEqual([await asks({ path: "a.txt" }), events], [true, ["waits", "mitt.ask"]]);
  });

  test("the person again when the session leaves auto while the reviewer looks", async () => {
    assert.deepEqual(await asked("touch notes.txt", "auto", "build"), { toPerson: true, events: ["mitt.review", "waits", "mitt.ask"] });
  });
});

/** A host whose approvals and settings the test sets. */
function setup(settings: PersonSettings) {
  const state = { settings, approvals: [] as Array<{ id: string; toolCallUid?: string }>, approved: [] as string[] };
  const live = new LiveSettings({ mode: "build", config: {} }, async () => state.settings);
  const host = {
    waitingApprovals: async () => state.approvals,
    approve: async (id: string) => {
      state.approved.push(id);
      state.approvals = state.approvals.filter((approval) => approval.id !== id);
    },
  };
  // A long interval: the tests call check() themselves.
  return { state, live, waiting: new WaitingCalls(live, host, 60_000) };
}

function call(uid: string, line: string, live: LiveSettings, reviews: { count: number; verdict: "continue" | "escalate" }): WaitingCall {
  return {
    uid,
    reviewed: false,
    asks: async () => bashDecision((await live.get()).config, line, root) === "ask",
    review: async () => {
      reviews.count++;
      return reviews.verdict === "escalate";
    },
  };
}

describe("calls waiting on the person", () => {
  test("a command always allowed after the call asked runs, and no other", async () => {
    const { state, live, waiting } = setup({ thread: {}, project: {} });
    const reviews = { count: 0, verdict: "escalate" as const };
    waiting.add(call("u1", "python3 x.py", live, reviews));
    waiting.add(call("u2", "node x.js", live, reviews));
    state.approvals = [{ id: "a1", toolCallUid: "u1" }, { id: "a2", toolCallUid: "u2" }];
    await waiting.check();
    assert.deepEqual(state.approved, [], "nothing changed yet");
    state.settings = { thread: {}, project: { allowedCommands: ["python3 *"] } };
    await waiting.check();
    assert.deepEqual(state.approved, ["a1"]);
    assert.equal(reviews.count, 0, "build mode never asks the reviewer");
    assert.equal(waiting.size, 1);
    waiting.stop();
  });

  test("switching the session to Auto hands each waiting call to the reviewer once", async () => {
    const { state, live, waiting } = setup({ thread: {}, project: {} });
    const proceed = { count: 0, verdict: "continue" as "continue" | "escalate" };
    const unsure = { count: 0, verdict: "escalate" as "continue" | "escalate" };
    waiting.add(call("u1", "curl -s https://example.com", live, proceed));
    waiting.add(call("u2", "rm -rf build", live, unsure));
    state.approvals = [{ id: "a1", toolCallUid: "u1" }, { id: "a2", toolCallUid: "u2" }];
    state.settings = { thread: { mode: "auto" }, project: {} };
    await waiting.check();
    assert.deepEqual(state.approved, ["a1"], "the reviewer ran the one it was sure of");
    await waiting.check();
    assert.equal(unsure.count, 1, "the one it left with the person isn't reviewed again in the same stretch of Auto");
    state.settings = { thread: { mode: "build" }, project: {} };
    await waiting.check();
    state.settings = { thread: { mode: "auto" }, project: {} };
    await waiting.check();
    assert.equal(unsure.count, 2, "going back into Auto looks again");
    waiting.stop();
  });

  test("a call drops out once anyone answers it, or if no approval ever came", async () => {
    const { state, live, waiting } = setup({ thread: {}, project: {} });
    const reviews = { count: 0, verdict: "escalate" as const };
    waiting.add(call("u1", "node x.js", live, reviews));
    state.approvals = [{ id: "a1", toolCallUid: "u1" }];
    await waiting.check();
    assert.equal(waiting.size, 1);
    state.approvals = [];
    await waiting.check();
    assert.equal(waiting.size, 0, "the person answered it in the web");
    waiting.add(call("u2", "node y.js", live, reviews));
    await waiting.check();
    assert.equal(waiting.size, 1, "an approval may not be stored yet");
    waiting.stop();
    waiting.add(call("u3", "node z.js", live, reviews));
    assert.equal(waiting.size, 0, "nothing is watched after the run ends");
  });
});
