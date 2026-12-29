import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { GLOVES, MITT } from "../lib/mitt/gloves";
import { Actor } from "../lib/savers/actor";
import { Field } from "../lib/savers/field";
import { RHYTHM, type Noise } from "../lib/savers/noises";
import { dotFor, Reel, SAVERS, saverOf, workOf } from "../lib/savers/savers";
import type { Moment, Show, Size } from "../lib/savers/scene";
import { MANNERS } from "../lib/sound/sound";
import type { Item, ToolItem } from "../lib/timeline";

const DESK: Size = { width: 480, height: 270 };
const PHONE: Size = { width: 195, height: 422 };

/** Plays a scene, a step at a time, with work that goes on in it. */
function play(show: Show, seconds: number, { dt = 0.25, from = 0, pace = 1.2, say = () => undefined as void, each = () => undefined as void }: { dt?: number; from?: number; pace?: number; say?: Moment["say"]; each?: (t: number) => void } = {}): void {
  for (let count = 1; count <= seconds / dt; count++) {
    const t = from + count * dt;
    show.go({ t, dt, beat: t * pace, pace, say, work: { seconds: t, steps: Math.floor(t / 9), edits: Math.floor(t / 40) } });
    each(t);
  }
}
const clear = (field: Field): number => field.cells.reduce((count, cell) => count + (cell >>> 24 === 255 ? 0 : 1), 0);

for (const saver of SAVERS) {
  describe(saver.name, () => {
    test("goes on for an hour, and leaves no hole in the picture", () => {
      const show = saver.begin(DESK, MITT, 3);
      const field = new Field(DESK.width, DESK.height);
      let next = 0;
      play(show, 3_600, {
        each: (t) => {
          const { x, y } = show.glove;
          assert.ok(Number.isFinite(x) && Number.isFinite(y), `at ${t}`);
          if (t < next) return;
          next = t + 240;
          show.paint(field, false);
          assert.equal(clear(field), 0, `at ${t}`);
        },
      });
    });

    test("fits a phone, and any glove", () => {
      const field = new Field(PHONE.width, PHONE.height);
      for (const [index, glove] of GLOVES.entries()) {
        const show = saver.begin(PHONE, glove, index);
        play(show, 20);
        show.paint(field, index % 2 === 0);
        assert.equal(clear(field), 0, glove.id);
      }
    });

    test("is the same again for the same seed, and another for another", () => {
      const pictures = [5, 5, 6].map((seed) => {
        const show = saver.begin(DESK, MITT, seed);
        const field = new Field(DESK.width, DESK.height);
        play(show, 40);
        show.paint(field, false);
        return field.cells;
      });
      assert.deepEqual(pictures[0], pictures[1]);
      assert.notDeepEqual(pictures[0], pictures[2]);
    });

    test("moves, sounds, and answers a press", () => {
      const heard = new Set<Noise>();
      const show = saver.begin(DESK, MITT, 1);
      const [one, two] = [new Field(DESK.width, DESK.height), new Field(DESK.width, DESK.height)];
      play(show, 240, { say: (noise, how) => (heard.add(noise), assert.ok(Math.abs(how?.side ?? 0) <= 1.5, noise)) });
      show.paint(one, false);
      show.poke();
      play(show, 2, { from: 240 });
      show.paint(two, false);
      assert.notDeepEqual(one.cells, two.cells);
      assert.ok(heard.size >= 4, [...heard].join(" "));
    });

    test("the glove leaves the picture to ask something", () => {
      const show = saver.begin(DESK, MITT, 1);
      const [here, away] = [new Field(DESK.width, DESK.height), new Field(DESK.width, DESK.height)];
      // It may be in a tunnel, or on its way.
      let seen = 0;
      play(show, 60, {
        dt: 0.1,
        each: (t) => {
          if (t % 5 > 0.05) return;
          show.paint(here, false);
          show.paint(away, true);
          seen = Math.max(seen, here.cells.filter((cell, index) => cell !== away.cells[index]).length);
        },
      });
      assert.ok(seen > 200, `${seen} cells`);
    });
  });
}

describe("which one is on", () => {
  const moment = (dt: number): Moment => ({ t: 0, dt, beat: 0, pace: 1, say: () => undefined, work: { seconds: 0, steps: 0, edits: 0 } });
  const small: Size = { width: 192, height: 108 };

  test("they take turns, one dissolving into the next", () => {
    const reel = new Reel(small, MITT, "any", 0, "train");
    const field = new Field(small.width, small.height);
    const seen = [reel.saver.id];
    for (let minute = 0; minute < 80; minute += 0.05) {
      reel.go(moment(3));
      if (reel.saver.id !== seen[seen.length - 1]) seen.push(reel.saver.id);
    }
    assert.deepEqual(seen.slice(0, 7), [...SAVERS.map(({ id }) => id), "train"]);
    reel.turn(-1);
    reel.go(moment(1));
    reel.paint(field, false);
    assert.equal(clear(field), 0);
    assert.equal(reel.saver.id, SAVERS[(SAVERS.findIndex(({ id }) => id === seen[seen.length - 1]) - 1 + SAVERS.length) % SAVERS.length]!.id);
  });

  test("a chosen one stays, until the person turns it", () => {
    const reel = new Reel(small, MITT, "deep", 0);
    for (let minute = 0; minute < 30; minute += 0.05) reel.go(moment(3));
    assert.equal(reel.saver.id, "deep");
  });

  test("each has a manner of its own, and a name to be kept by", () => {
    assert.deepEqual(Object.keys(MANNERS).sort(), SAVERS.map(({ id }) => id).sort());
    assert.equal(saverOf("nothing"), undefined);
    assert.equal(saverOf("rain")?.name, "Rain on the roofs");
  });

  test("dots are of a size with the screen", () => {
    for (const [width, height] of [[1280, 800], [1920, 1080], [3840, 2160], [390, 844], [320, 568]] as const) {
      const dot = dotFor(width, height);
      const dots = (width * height) / dot ** 2;
      assert.ok(dots > 45_000 && dots < 300_000, `${width}×${height}: ${dots}`);
    }
  });
});

test("the work a scene shows is that of the run, and only what is done", () => {
  const said = (key: string): Item => ({ kind: "user", key, text: "Do it" });
  const call = (key: string, name: string, result?: ToolItem["result"]): Item => ({ kind: "tool", key, name, input: {}, ...(result ? { result } : {}) });
  const [ok, bad] = [{ status: "success" }, { status: "error" }] as const;
  assert.deepEqual(workOf([]), { steps: 0, edits: 0 });
  assert.deepEqual(workOf([said("a"), call("1", "edit_file", ok), said("b"), call("2", "read_file", ok), call("3", "edit_file", ok), call("4", "edit_file", bad), call("5", "bash")]), { steps: 3, edits: 1 });
});

test("the hammer falls on the beat, whoever swings it and however fast the music is", () => {
  assert.ok(RHYTHM.hammer);
  for (const glove of GLOVES) {
    for (const pace of [1.1, 1.3, 1.45]) {
      const actor = new Actor(glove, [], { x: 100 });
      const blows: number[] = [];
      let beat = 0.37;
      for (let t = 0; t < 14; t += 0.02) {
        // It has been about for a while when it takes the hammer.
        if (Math.abs(t - 2) < 0.01) actor.act("hammer", 12);
        beat += 0.02 * pace;
        actor.go({ t, dt: 0.02, beat, pace, work: { seconds: t, steps: 0, edits: 0 }, say: (noise) => noise === "hammer" && blows.push(beat) }, {});
      }
      assert.ok(blows.length >= 3, `${glove.id}: ${blows.length}`);
      for (const blow of blows) assert.ok(Math.abs(blow * 2 - Math.round(blow * 2)) < 0.25, `${glove.id} at ${blow.toFixed(2)}`);
    }
  }
});
