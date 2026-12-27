import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { after, before, test } from "node:test";
import { Baseline } from "../agents/coder/baseline.js";
import { TurnChanges } from "../agents/coder/changes.js";
import { CheckMemory } from "../src/project/check-memory.js";
import { agentsComputer as computer } from "../src/project/computer.js";
import { verifyPlan, verifyTurn } from "../agents/coder/verify.js";
import type { MittConfig } from "../src/project/config.js";
import type { ChecksEvent } from "../src/protocol.js";

let root: string;
before(async () => {
  root = await mkdtemp(join(tmpdir(), "mitt-verify-"));
});
after(() => rm(root, { recursive: true, force: true }));

const config = (extra: Partial<MittConfig>) => ({ checks: { ok: "true", flag: "test -f fixed" }, ...extra }) as MittConfig;

test("which checks run after a turn: all by default, the ones `verify` names, none when it's off", () => {
  assert.deepEqual(verifyPlan(config({}))?.names, ["ok", "flag"]);
  assert.equal(verifyPlan(config({}))?.rounds, 2);
  assert.deepEqual(verifyPlan(config({ verify: { checks: ["flag", "missing"], rounds: 1 } })), { checks: config({}).checks, names: ["flag"], rounds: 1, baseline: true });
  assert.equal(verifyPlan(config({ verify: { baseline: false } }))?.baseline, false);
  assert.equal(verifyPlan(config({ verify: false })), undefined);
  assert.equal(verifyPlan({} as MittConfig), undefined);
});

function turnWith(again: (message: string, changes: TurnChanges) => Promise<unknown>) {
  const events: ChecksEvent[] = [];
  const messages: string[] = [];
  const changes = new TurnChanges();
  return {
    events,
    messages,
    turn: {
      place: { root, computer },
      plan: verifyPlan(config({}))!,
      changes,
      signal: new AbortController().signal,
      emit: ({ data }: { type: string; data: unknown }) => events.push(data as ChecksEvent),
      again: (message: string) => {
        messages.push(message);
        return again(message, changes);
      },
    },
  };
}

test("failing checks send the agent back with their output, and it finishes once they pass", async () => {
  const { events, messages, turn } = turnWith(async (_message, changes) => {
    await writeFile(join(root, "fixed"), "");
    changes.file(join(root, "fixed"));
    return "fixed it";
  });
  assert.equal(await verifyTurn("first", turn), "fixed it");
  assert.deepEqual(events.map((event) => [event.outcome, event.round, event.failing]), [["retry", 1, ["flag"]], ["pass", 2, []]]);
  assert.match(messages[0]!, /^<mitt-note kind="checks">/);
  assert.match(messages[0]!, /1\/2 checks pass/);
  await rm(join(root, "fixed"));
});

test("an agent that changes nothing in reply has judged the failure isn't its to fix: Mitt stops there", async () => {
  const { events, messages, turn } = turnWith(async () => "it was failing before");
  assert.equal(await verifyTurn("first", turn), "it was failing before");
  assert.equal(messages.length, 1);
  assert.deepEqual(events.map((event) => event.outcome), ["retry", "gave-up"]);
});

test("the rounds are bounded", async () => {
  const { events, messages, turn } = turnWith(async (_message, changes) => {
    changes.command();
    return "tried";
  });
  await verifyTurn("first", turn);
  assert.equal(messages.length, 2);
  assert.deepEqual(events.map((event) => event.outcome), ["retry", "retry", "gave-up"]);
});

/** A git repository with a check that passes when `fixed` exists, and counts its runs outside the tree. */
async function repository() {
  const repo = await mkdtemp(join(tmpdir(), "mitt-baseline-"));
  const outside = await mkdtemp(join(tmpdir(), "mitt-baseline-outside-"));
  const count = join(outside, "runs");
  await promisify(execFile)("git", ["init", "-q"], { cwd: repo });
  await writeFile(join(repo, "app.txt"), "v1\n");
  const plan = verifyPlan({ checks: { flag: `echo run >> '${count}'; test -f fixed || { echo 'not ok 1 - needs fixed'; exit 1; }` } } as MittConfig)!;
  const memory = new CheckMemory(join(outside, "memory.json"));
  const runs = async () => (await readFile(count, "utf8").catch(() => "")).trim().split("\n").filter(Boolean).length;
  const cleanup = async () => {
    await rm(repo, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  };
  return { repo, plan, memory, runs, cleanup };
}

function baselineTurn(repo: string, plan: ReturnType<typeof verifyPlan> & object, baseline: Baseline, again: (changes: TurnChanges) => Promise<unknown>) {
  const events: ChecksEvent[] = [];
  const messages: string[] = [];
  const changes = new TurnChanges();
  changes.file(join(repo, "app.txt"));
  return {
    events,
    messages,
    turn: {
      place: { root: repo, computer },
      plan,
      changes,
      baseline,
      signal: new AbortController().signal,
      emit: ({ data }: { type: string; data: unknown }) => events.push(data as ChecksEvent),
      again: (message: string) => {
        messages.push(message);
        return again(changes);
      },
    },
  };
}

test("failures that were there before the turn don't send the agent back", async () => {
  const { repo, plan, memory, cleanup } = await repository();
  try {
    const baseline = new Baseline({ root: repo, computer }, memory);
    baseline.start(plan, new AbortController().signal);
    await baseline.settled();
    await writeFile(join(repo, "app.txt"), "v2\n");
    const { events, messages, turn } = baselineTurn(repo, plan, baseline, async () => "should not be asked");
    assert.equal(await verifyTurn("done", turn), "done");
    assert.equal(messages.length, 0);
    assert.deepEqual(events.map((event) => [event.outcome, event.failing, event.preexisting]), [["unchanged", ["flag"], ["flag"]]]);
  } finally {
    await cleanup();
  }
});

test("a check the turn broke still sends it back, saying it passed before", async () => {
  const { repo, plan, memory, cleanup } = await repository();
  try {
    await writeFile(join(repo, "fixed"), "");
    const baseline = new Baseline({ root: repo, computer }, memory);
    baseline.start(plan, new AbortController().signal);
    await baseline.settled();
    await rm(join(repo, "fixed"));
    const { events, messages, turn } = baselineTurn(repo, plan, baseline, async (changes) => {
      await writeFile(join(repo, "fixed"), "");
      changes.file(join(repo, "fixed"));
      return "put it back";
    });
    assert.equal(await verifyTurn("done", turn), "put it back");
    assert.match(messages[0]!, /flag: it passed before this turn, so your changes broke it/);
    assert.deepEqual(events.map((event) => event.outcome), ["retry", "pass"]);
  } finally {
    await cleanup();
  }
});

test("the next turn starts from the last turn's checks, without running them again", async () => {
  const { repo, plan, memory, runs, cleanup } = await repository();
  try {
    const first = new Baseline({ root: repo, computer }, memory);
    first.start(plan, new AbortController().signal);
    await first.settled();
    assert.equal(await runs(), 1);
    await writeFile(join(repo, "app.txt"), "v2\n");
    const { turn } = baselineTurn(repo, plan, first, async () => "unused");
    await verifyTurn("done", turn);
    assert.equal(await runs(), 2, "the checks ran once after the turn");
    const next = new Baseline({ root: repo, computer }, memory);
    next.start(plan, new AbortController().signal);
    assert.equal((await next.before())?.[0]?.passed, false);
    assert.equal(await runs(), 2, "the tree hadn't changed: Mitt knew how the checks stood");
    const off = new Baseline({ root: repo, computer }, memory);
    off.start({ ...plan, baseline: false }, new AbortController().signal);
    assert.equal(await off.before(), undefined, "verify.baseline: false runs nothing first");
  } finally {
    await cleanup();
  }
});
