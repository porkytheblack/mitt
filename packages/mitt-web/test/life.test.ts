import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Life, type Moment } from "../lib/mitt/life";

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
