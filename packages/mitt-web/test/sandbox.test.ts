import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { changedBy } from "../lib/changes";
import { noteLine } from "../lib/notices";
import { hasWork, SandboxWatch, sizeOf, waitOf, type Sandbox, type SandboxWork, type SessionSandbox } from "../lib/sandbox";
import type { FileChange, Session, TrustState, TurnRecord } from "../lib/types";
import { waitingIn } from "../lib/project";
import { settle, StandInDaemon } from "./fixtures/daemon";

const file = (path: string): FileChange => ({ path, change: "modified", added: 1, removed: 1 });

/** The daemon with one session's sandbox. */
class Daemon extends StandInDaemon {
  sandbox: Sandbox = { threadId: "s1", projectRoot: "/work/sum", where: "Docker", state: "asleep", usedAt: "2026-12-28T10:00:00.000Z" };
  work: SandboxWork = { branch: "mitt/fix-the-sum", revision: "mitt/fix-the-sum", commits: 0, files: 0, added: 0, removed: 0, uncommitted: false };
  files: FileChange[] = [];

  constructor() {
    super({
      "machines.state": () => ({ ...this.sandbox, ...this.work }),
      "machines.changes": () => this.files,
      "machines.diff": () => ({ diff: "", truncated: false }),
    });
  }
}

const { fetch } = globalThis;
let daemon: Daemon;
let seen: SessionSandbox[];
let watch: SandboxWatch;

const last = () => seen.at(-1)!;
async function look(): Promise<void> {
  watch = new SandboxWatch("s1", daemon.hub, (known) => seen.push(known));
  await settle();
}

beforeEach(() => {
  daemon = new Daemon();
  seen = [];
  Object.assign(globalThis, { fetch: daemon.fetch });
});

afterEach(() => {
  watch?.stop();
  Object.assign(globalThis, { fetch });
});

describe("the sandbox of the session on screen", () => {
  test("is read from what is kept at home, and nothing that would wake it is asked", async () => {
    daemon.work = { ...daemon.work, commits: 1, files: 1 };
    daemon.files = [file("src/sum.js")];
    await look();
    assert.deepEqual(daemon.asked.sort(), ["machines.changes", "machines.state"]);
    assert.equal(last().sandbox.state, "asleep");
    assert.equal(last().work.commits, 1);
    assert.deepEqual(last().changed.map((changed) => changed.file.path), ["src/sum.js"]);
  });

  test("follows what it is at while it starts, without asking again", async () => {
    await look();
    daemon.asked.length = 0;
    for (const news of [{ state: "waiting" }, { state: "starting", step: "Copying the code" }, { state: "awake" }]) daemon.tell("machines.changed", { ...daemon.sandbox, ...news });
    await settle();
    assert.deepEqual(seen.slice(1).map(({ sandbox }) => waitOf(sandbox)), ["Waiting for a free sandbox", "Copying the code", undefined]);
    assert.deepEqual(daemon.asked, []);
  });

  test("is read again once a turn has ended, and each file's diff with it", async () => {
    daemon.files = [file("src/sum.js")];
    await look();
    const { key } = last().changed[0]!;
    daemon.work = { ...daemon.work, commits: 2, files: 1 };
    daemon.tell("daemon.turn.ended", { threadId: "s1" });
    await settle();
    assert.equal(last().work.commits, 2);
    assert.notEqual(last().changed[0]!.key, key);
  });

  test("an answer that is older than what was heard meanwhile doesn't undo it", async () => {
    let letGo = () => undefined as void;
    daemon.hold = new Promise((resolve) => (letGo = resolve));
    await look();
    daemon.tell("machines.changed", { ...daemon.sandbox, state: "awake" });
    letGo();
    await settle();
    assert.equal(last().sandbox.state, "awake");
  });

  test("another session's news is not about it", async () => {
    await look();
    const before = [seen.length, daemon.asked.length];
    daemon.tell("machines.changed", { ...daemon.sandbox, threadId: "s2", state: "awake" });
    daemon.tell("daemon.turn.ended", { threadId: "s2" });
    await settle();
    assert.deepEqual([seen.length, daemon.asked.length], before);
  });

  test("is read again when the daemon is back, and left alone once the session is", async () => {
    await look();
    daemon.sandbox = { ...daemon.sandbox, state: "none" };
    daemon.comesBack();
    await settle();
    assert.equal(last().sandbox.state, "none");
    const count = seen.length;
    daemon.comesBack();
    watch.stop();
    await settle();
    assert.equal(seen.length, count);
    assert.equal(daemon.isFollowed, false);
  });
});

test("what it has done in a few words", () => {
  assert.equal(hasWork({ commits: 0, uncommitted: false }), false);
  assert.equal(hasWork({ commits: 0, uncommitted: true }), true);
  assert.equal(sizeOf({ commits: 0, files: 1 }), "1 file");
  assert.equal(sizeOf({ commits: 2, files: 3 }), "2 commits, 3 files");
  assert.equal(hasWork({ commits: 2, uncommitted: false }), true);
});

test("files of turns: each once, as the latest turn that wasn't undone left it", async () => {
  const session = { id: "s1", workspace: { kind: "project", root: "/work/sum" } } as Session;
  const turn = (runId: string, paths: string[], undoneAt?: string) => ({ runId, files: paths.map(file), ...(undoneAt ? { undoneAt } : {}) }) as unknown as TurnRecord;
  const changed = changedBy(session, [turn("r3", ["b.js"], "now"), turn("r2", ["b.js"]), turn("r1", ["b.js", "a.js"])]);
  assert.deepEqual(changed.map(({ key }) => key.split("\n").slice(1)), [["r1", "a.js"], ["r2", "b.js"]]);
});

test("a sandbox isn't asked about what only this computer would run", () => {
  const item = (key: string, more: Partial<TrustState> = {}): TrustState => ({ key, kind: "mcp", title: key, detail: "", source: ".mcp.json", allowed: false, ...more });
  const trust = [item("site"), item("program", { onlyHere: true }), item("known", { allowed: true })];
  const keys = (place: Parameters<typeof waitingIn>[0]) => waitingIn(place, trust).map(({ key }) => key);
  assert.deepEqual([keys("project"), keys("worktree"), keys("sandbox")], [["site", "program"], ["site", "program"], ["site"]]);
  assert.deepEqual(waitingIn("project", undefined), []);
});

test("Mitt sent back to commit reads as that, with how many files wait", () => {
  const text = ["You said you were done, but these changes aren't committed, so the user won't get them:", "", " M src/sum.js", "?? test/sum.test.js", "", "Commit what belongs to the work. Leave the rest."].join("\n");
  const line = noteLine({ kind: "commits", text });
  assert.deepEqual([line.verb, line.target, line.word], ["Not committed yet", "2 files", "sent back to commit it"]);
});

test("Mitt sent back for its list reads as that, with how many items are open", () => {
  const text = ["You said you were done, and the list your user sees still has these open:", "- [in_progress] Write the note", "- [pending] Hand it over", "", "Set it right with glove_update_tasks."].join("\n");
  const line = noteLine({ kind: "tasks", text });
  assert.deepEqual([line.verb, line.target, line.word], ["List not done yet", "2 open items", "sent back to see to it"]);
});
