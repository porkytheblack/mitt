import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { cuesIn } from "../lib/mitt/cues";
import { GLOVES } from "../lib/mitt/gloves";
import { AGAIN, BETWEEN, STORIES, storyFor, type Cue, type Story, type Told } from "../lib/mitt/stories";
import type { Item, ToolItem } from "../lib/timeline";

const HOUR = 3_600_000;
const said = (key: string, more = {}): Item => ({ kind: "user", key, text: "Do it", ...more });
const call = (key: string, name: string, result?: ToolItem["result"], more: Partial<ToolItem> = {}): Item => ({ kind: "tool", key, name, input: {}, ...(result ? { result } : {}), ...more });
const OK = { status: "success" } as const;
const bash = (key: string, command: string, exit: number): Item => call(key, "bash", { status: "success", data: `$ ${command}\nout\n[exit code ${exit}]` }, { input: { command } });
const AT = { goneMs: 1_000, stillMs: 0, now: 0 };
const cues = (items: Item[], at = {}) => cuesIn(items, { ...AT, ...at }).map(({ cue }) => cue);

describe("what gives rise to a story", () => {
  test("a run that has only begun gives none", () => {
    assert.deepEqual(cues([said("a"), call("1", "read_file", OK), call("2", "edit_file", OK)]), []);
  });

  test("something that failed and passes now, once for each time", () => {
    const run = [said("a"), bash("1", "npm test", 1), call("2", "edit_file", OK), bash("3", "npm test", 0), bash("4", "npm test", 0)];
    assert.deepEqual(cuesIn(run, AT), [{ cue: "fixed", mark: "fixed 3" }]);
    // Another command that passes fixes nothing, nor does what was refused.
    assert.deepEqual(cues([said("a"), bash("1", "npm test", 1), bash("2", "ls", 0)]), []);
    assert.deepEqual(cues([said("a"), call("1", "run_checks", { status: "aborted" }), call("2", "run_checks", OK)]), []);
    assert.deepEqual(cues([said("a"), call("1", "run_checks", { status: "error" }), call("2", "run_checks", OK)]), ["fixed"]);
    // What an earlier run broke is that one's story.
    assert.deepEqual(cues([said("a"), bash("1", "npm test", 1), said("b"), bash("2", "npm test", 0)]), []);
  });

  test("many files changed, or read", () => {
    const many = (name: string, count: number) => [said("a"), ...Array.from({ length: count }, (_, index) => call(`${index}`, name, OK))];
    assert.deepEqual(cues(many("edit_file", 3)), []);
    assert.deepEqual(cues(many("edit_file", 4)), ["building"]);
    assert.deepEqual(cues(many("read_file", 10)), ["digging"]);
    const marks = (count: number) => cuesIn(many("edit_file", count), AT)[0]!.mark;
    assert.equal(marks(4), marks(11));
    assert.notEqual(marks(11), marks(12), "and again after many more");
  });

  test("a call that takes its time, thinking that does, and work that does", () => {
    const slow = [said("a"), call("1", "bash", undefined, { startedAt: new Date(0).toISOString() })];
    assert.deepEqual(cues(slow, { now: 29_000 }), []);
    assert.deepEqual(cues(slow, { now: 31_000 }), ["slow"]);
    assert.deepEqual(cues([said("a")], { stillMs: 41_000 }), ["quiet"]);
    assert.deepEqual(cues([said("a"), { kind: "text", key: "t", text: "So", streaming: true }], { stillMs: 41_000 }), []);
    assert.deepEqual(cues([said("a")], { goneMs: 121_000 }), ["long"]);
    // A message sent into the work doesn't begin it again.
    assert.deepEqual(cues([said("a"), call("1", "run_checks", { status: "error" }), said("b", { joined: true }), call("2", "run_checks", OK)]), ["fixed"]);
  });
});

describe("whether it is told", () => {
  const ask = (cue: Cue, told: Told = {}, more = {}) => storyFor(cue, { glove: "mitt", told, now: 100 * HOUR, random: () => 0, ...more });

  test("never soon after another, and the same one only hours later", () => {
    assert.equal(ask("slow"), "rev");
    assert.equal(ask("slow", { yoyo: 100 * HOUR - BETWEEN + 1 }), undefined);
    assert.equal(ask("slow", { yoyo: 100 * HOUR - BETWEEN }), "rev");
    assert.equal(ask("slow", { rev: 100 * HOUR - AGAIN + 1 }), undefined);
    assert.equal(ask("slow", { rev: 100 * HOUR - AGAIN }), "rev");
    // A clock that was set back.
    assert.equal(ask("slow", { rev: 200 * HOUR }), "rev");
  });

  test("now and then not at all", () => {
    for (const cue of new Set(Object.values(STORIES).map((story) => story.cue))) assert.equal(ask(cue, {}, { random: () => 0.91 }), undefined, cue);
  });

  test("a day of long work has a couple of them every hour, and none again before its time", () => {
    let seed = 7;
    const random = () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647;
    const cues: Cue[] = ["quiet", "digging", "slow", "building", "long", "fixed"];
    for (const { id: glove } of GLOVES) {
      const told: Partial<Record<Story, number>> = {};
      let seen = 0;
      for (let minute = 0; minute < 8 * 60; minute += 2) {
        const now = 100 * HOUR + minute * 60_000;
        const story = storyFor(cues[(minute / 2) % cues.length]!, { glove, told, now, random });
        if (!story) continue;
        assert.ok(now - (told[story] ?? -Infinity) >= AGAIN, `${glove}: ${story} again`);
        told[story] = now;
        seen++;
      }
      assert.ok(seen >= 8 && seen <= 24, `${glove}: ${seen}`);
    }
  });

  test("some belong to one glove, and each has one it does more than the others", () => {
    const often = (glove: (typeof GLOVES)[number]["id"], cue: Cue) => {
      const counts: Partial<Record<Story, number>> = {};
      for (let index = 0; index < 100; index++) {
        const draws = [0, index / 100];
        const story = storyFor(cue, { glove, told: {}, now: 0, random: () => draws.shift()! });
        if (story) counts[story] = (counts[story] ?? 0) + 1;
      }
      return counts;
    };
    assert.deepEqual(often("mitt", "landed"), {});
    assert.deepEqual(often("astronaut", "landed"), { flag: 100 });
    assert.deepEqual(often("hacker", "digging"), { rain: 100 });
    assert.equal(often("mitt", "long").flight, undefined);
    assert.ok(often("pilot", "long").flight! > often("pilot", "long").drive!);
    assert.ok(often("leather", "long").drive! > often("mitt", "long").drive!);
    // What can't be done now isn't chosen.
    assert.equal(storyFor("long", { glove: "mitt", told: {}, now: 0, random: () => 0, can: (story) => story !== "climb" }), "drive");
  });
});
