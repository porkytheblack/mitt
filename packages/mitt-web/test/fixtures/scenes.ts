import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { GLOVES, MITT } from "../../lib/mitt/gloves";
import { Field } from "../../lib/savers/field";
import type { Noise } from "../../lib/savers/noises";
import { Passage } from "../../lib/savers/passage";
import { SAVERS } from "../../lib/savers/savers";
import type { Moment, Show, Size } from "../../lib/savers/scene";

export const DESK: Size = { width: 480, height: 270 };
export const PHONE: Size = { width: 195, height: 422 };

/** Plays a scene, a step at a time, with work that goes on in it. */
export function play(show: Show, seconds: number, { dt = 0.25, from = 0, pace = 1.2, say = () => undefined as void, each = () => undefined as void }: { dt?: number; from?: number; pace?: number; say?: Moment["say"]; each?: (t: number) => void } = {}): void {
  for (let count = 1; count <= seconds / dt; count++) {
    const t = from + count * dt;
    show.go({ t, dt, beat: t * pace, pace, say, work: { seconds: t, steps: Math.floor(t / 9), edits: Math.floor(t / 40) } });
    each(t);
  }
}
export const clear = (field: Field): number => field.cells.reduce((count, cell) => count + (cell >>> 24 === 255 ? 0 : 1), 0);

/** An hour of each scene takes its time, so there are as many files of them, which are run side by side. */
const PARTS = 4;
/** What goes for every scene, for those of one file. */
export function everyScene(part: 0 | 1 | 2 | 3): void {
  for (const saver of SAVERS.filter((_, index) => index % PARTS === part)) {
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

      test("is always somewhere else", () => {
        const show = saver.begin(DESK, MITT, 11);
        const seen: Uint32Array[] = [];
        for (let minute = 0; minute < 40; minute += 8) {
          play(show, 480, { from: minute * 60 });
          const field = new Field(DESK.width, DESK.height);
          show.paint(field, true);
          for (const before of seen) {
            const other = field.cells.reduce((count, cell, index) => count + (cell === before[index] ? 0 : 1), 0) / field.cells.length;
            assert.ok(other > 0.3, `minute ${minute}: ${other.toFixed(2)} of it is new`);
          }
          seen.push(field.cells);
        }
      });

      test("there is a way from it to any other, and no hole in it", () => {
        for (const [index, other] of SAVERS.filter(({ id }) => id !== saver.id).entries()) {
          // Every other time in haste, and on a phone.
          const haste = index % 2 === 1;
          const size = haste ? PHONE : DESK;
          const field = new Field(size.width, size.height);
          const from = saver.begin(size, MITT, index);
          play(from, 20 + index * 40);
          const to = other.begin(size, MITT, index + 1, from.day);
          const way = new Passage(size, MITT, index, { id: saver.id, show: from }, { id: other.id, show: to }, haste);
          let next = 0;
          play({ ...from, go: (moment) => way.go(moment) } as Show, 60, {
            dt: 0.1,
            each: () => {
              if (way.over || way.share < next) return;
              next += 0.07;
              way.paint(field, false);
              assert.equal(clear(field), 0, `to ${other.id}, at ${way.share.toFixed(2)}`);
              assert.ok(Number.isFinite(way.glove.x) && Number.isFinite(way.glove.y));
            },
          });
          assert.ok(way.over, `to ${other.id}`);
        }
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
}
