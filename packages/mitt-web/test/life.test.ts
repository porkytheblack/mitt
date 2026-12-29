import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { gloveOf, GLOVES } from "../lib/mitt/gloves";
import { Life, type Moment } from "../lib/mitt/life";
import { STORIES, type Story } from "../lib/mitt/stories";

/** Lives through `ms`, looking whenever it says there is something new. */
function live(life: Life, from: number, ms: number): Array<Moment & { readonly now: number }> {
  const seen = [];
  for (let now = from; now < from + ms; ) {
    const moment = life.at(now);
    assert.ok(moment.next > 0, "time goes on");
    seen.push({ ...moment, now });
    now += moment.next;
  }
  return seen;
}

const onLedge = (life: Life, width = 200) => {
  life.setBounds(0, width);
  life.place(100);
  return life;
};

describe("the glove's own life", () => {
  test("it strolls a pixel at a time, stays on its ledge, and is looked at no more often than it changes", () => {
    const life = onLedge(new Life({ random: () => 0.3 }));
    const seen = live(life, 0, 60_000);
    const steps = seen.slice(1).map(({ x }, index) => Math.abs(x - seen[index]!.x));
    assert.ok(steps.some((step) => step > 0), "it goes for a walk");
    assert.ok(Math.max(...steps) <= 1, `one pixel at a time, not ${Math.max(...steps)}`);
    assert.ok(seen.every(({ x, y }) => x >= 0 && x <= 200 && y === 0));
    assert.ok(seen.length < 60 * 20, `${seen.length} looks in a minute`);
  });

  test("left alone it naps, which takes next to nothing, and it wakes when somebody is there", () => {
    const life = onLedge(new Life({ random: () => 0.95 }));
    const asleep = live(life, 0, 180_000).filter(({ now }) => now > 120_000);
    assert.equal(life.doing, "sleep");
    assert.ok(asleep.length < 60 * 5, `${asleep.length} looks in a minute of sleep`);
    life.stir(180_000);
    assert.equal(life.doing, "stretch");
  });

  test("it runs to where a file comes down, and falls to the ledge when it is let go", () => {
    const life = onLedge(new Life({ random: () => 0.5 }));
    life.chase(160, 1_000);
    assert.equal(live(life, 1_000, 2_000).at(-1)!.x, 160);
    life.carry(60, 40, 4_000);
    assert.deepEqual([life.at(4_010).x, life.at(4_010).y, life.doing], [60, 40, "held"]);
    life.drop(4_020);
    const fall = live(life, 4_020, 2_000);
    assert.ok(fall.every(({ y }, index) => index === 0 || y <= fall[index - 1]!.y), "only down");
    assert.equal(fall.at(-1)!.y, 0);
  });

  test("without motion it holds one pose where it stands", () => {
    const life = onLedge(new Life({ still: true }));
    const seen = live(life, 0, 60_000);
    assert.equal(new Set(seen.map(({ x, y, pose }) => JSON.stringify([x, y, pose]))).size, 1);
    assert.ok(seen.length <= 61);
  });
});

describe("the glove in a story", () => {
  const TOLD = Object.keys(STORIES) as Story[];

  test("each glove sees each story through, on its ledge, and goes back to what is true", () => {
    for (const glove of GLOVES) {
      for (const story of TOLD) {
        const life = onLedge(new Life({ random: () => 0.5, glove }));
        life.setBase("read", 0);
        assert.ok(life.tell(story, 0, { x: 60, stand: 72, height: 90 }), `${glove.id}: ${story}`);
        // The work goes on meanwhile, and doesn't cut it short.
        life.setBase("run", 500);
        assert.ok(life.telling, `${glove.id}: ${story}`);
        const seen = live(life, 0, 40_000);
        assert.ok(seen.every(({ x, y }) => x >= 0 && x <= 200 && y >= 0), `${glove.id}: ${story} leaves its ledge`);
        assert.deepEqual([life.telling, life.doing, seen.at(-1)!.y, seen.at(-1)!.rope], [false, "run", 0, 0], `${glove.id}: ${story}`);
      }
    }
  });

  test("a question ends a story at once, on the ground or off it", () => {
    for (const story of TOLD) {
      const life = onLedge(new Life({ random: () => 0.5 }));
      life.setBase("run", 0);
      life.tell(story, 0, { x: 60, stand: 72, height: 90 });
      live(life, 0, 5_000);
      life.setBase("ask", 5_000);
      assert.equal(life.telling, false, story);
      live(life, 5_000, 2_000);
      assert.equal(life.doing, "ask", story);
    }
  });

  test("it climbs to the edge of a message, goes where that goes, and falls when it is gone", () => {
    const life = onLedge(new Life({ random: () => 0.5 }));
    life.tell("climb", 0, { x: 60, stand: 72, height: 90 });
    const up = live(life, 0, 7_000);
    assert.deepEqual([life.doing, up.at(-1)!.x, up.at(-1)!.y], ["perch", 72, 90]);
    assert.ok(up.some(({ rope }) => rope === 90), "by a line");
    life.hold({ x: 60, stand: 72, height: 120 }, 7_000);
    assert.equal(life.at(7_010).y, 120);
    life.hold(undefined, 7_020);
    assert.equal(life.doing, "fall");
    assert.equal(live(life, 7_020, 3_000).at(-1)!.y, 0);
  });

  test("it isn't told one while it is held, or in the middle of another", () => {
    const life = onLedge(new Life());
    assert.ok(life.tell("yoyo", 0));
    assert.ok(!life.tell("hammer", 100));
    life.carry(50, 20, 200);
    assert.ok(!life.telling);
    assert.ok(!life.tell("hammer", 300));
    assert.ok(!onLedge(new Life()).tell("climb", 0), "nothing to climb");
  });

  test("the pilot comes down by parachute, and the astronaut in no hurry", () => {
    const falls = (id: string) => {
      const life = onLedge(new Life({ glove: gloveOf(id) }));
      life.carry(60, 100, 0);
      life.drop(10);
      return live(life, 10, 9_000).find(({ y }) => y === 0)!.now;
    };
    assert.ok(falls("pilot") > falls("mitt") * 1.8);
    assert.ok(falls("astronaut") > falls("mitt") * 1.8);
    assert.ok(falls("biker") < falls("mitt"));
  });
});
