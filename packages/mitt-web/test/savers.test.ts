import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { GLOVES, MITT } from "../lib/mitt/gloves";
import { Actor } from "../lib/savers/actor";
import { Field } from "../lib/savers/field";
import { RHYTHM, type Noise } from "../lib/savers/noises";
import { Passage } from "../lib/savers/passage";
import { kindAt, Pieces } from "../lib/savers/pieces";
import { dotFor, Reel, SAVERS, saverOf, workOf } from "../lib/savers/savers";
import type { Moment, Scene, Show, Size } from "../lib/savers/scene";
import { FAR } from "../lib/savers/scenes/aloft";
import { SPOTS } from "../lib/savers/scenes/bar";
import { BRIDGE } from "../lib/savers/scenes/bridge";
import { CAFE } from "../lib/savers/scenes/cafe";
import { FLIGHT } from "../lib/savers/scenes/flight";
import { Ground, LAND, LANDS } from "../lib/savers/scenes/ground";
import { MOON } from "../lib/savers/scenes/moon";
import { SPACE } from "../lib/savers/scenes/space";
import { SUSHI } from "../lib/savers/scenes/sushi";
import { WRITER } from "../lib/savers/scenes/writer";
import { isTime } from "../lib/savers/use-saver";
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

test("one gets out of a seat to travel, and sits in it again as before", () => {
  const seats = SAVERS.filter((saver) => saver.begin(DESK, MITT, 1).seat);
  assert.deepEqual(seats.map(({ id }) => id), ["drive", "flight", "space", "moon", "bridge", "cafe", "sushi", "writer"]);
  for (const saver of seats) for (const size of [DESK, PHONE]) {
    const show = saver.begin(size, MITT, 4);
    play(show, 12);
    const [sat, out, back] = [1, 0, 1].map((share) => {
      show.seat!(share);
      const field = new Field(size.width, size.height);
      show.paint(field, false);
      assert.equal(clear(field), 0, `${saver.id} at ${share}`);
      return { cells: field.cells, foot: show.glove.y };
    });
    assert.deepEqual(sat, back);
    assert.ok(out!.foot > size.height, saver.id);
    assert.ok(out!.cells.filter((cell, index) => cell !== sat!.cells[index]).length > (size.width * size.height) / 4, saver.id);
  }
});

test("the airplane is never flown into a mountain", () => {
  const show = FLIGHT.begin(DESK, MITT, 9);
  const plane = show as unknown as { readonly x: number; readonly y: number; readonly high: number; readonly ground: Ground };
  const over = new Set<string>();
  play(show, 1_800, {
    dt: 0.1,
    each: (t) => {
      over.add(plane.ground.land(plane.y).id);
      assert.ok(plane.high - plane.ground.at(plane.x, plane.y) > 6, `at ${t.toFixed(1)}`);
    },
  });
  assert.equal(over.size, LANDS.length);
});

test("the land is the same from wherever one comes, and one land goes over into the next", () => {
  const [one, two] = [new Ground(5), new Ground(5)];
  const [x, y] = [700, LAND - 40];
  one.see(x, y, 0, 1, FAR);
  for (const [from, to] of [[x - 300, y - 500], [x, y]] as const) two.see(from, to, 0.3, 1, FAR);
  two.see(x, y, 0, 1, FAR);
  assert.notEqual(one.land(y), one.land(y + LAND));
  for (let ahead = 0; ahead < 300; ahead += 3) for (let side = -30; side < 30; side += 3) {
    const place = one.index(x + side, y + ahead);
    assert.equal(one.high[place], two.high[place]);
    assert.equal(one.ink[place], two.ink[place]);
    assert.notEqual(one.ink[place], 0);
  }
});

test("whoever comes into the café gets what they asked for, and all goes back to its place", () => {
  interface Visitor {
    readonly want: string;
    readonly state: string;
    readonly since: number;
  }
  const show = CAFE.begin(DESK, MITT, 5);
  const bar = show as unknown as { readonly visitors: ReadonlyArray<Visitor>; readonly town: number; readonly job: unknown[]; readonly step: unknown; readonly cup: unknown; readonly tools: object; readonly pause: unknown } & Readonly<Record<"jug" | "kettle" | "sieve", { readonly at: unknown }>>;
  const [got, towns] = [new Map<string, number>(), new Set<number>()];
  const waits = new Set<Visitor>();
  let idle = 0;
  play(show, 2_400, {
    dt: 0.1,
    each: (t) => {
      towns.add(bar.town);
      for (const visitor of bar.visitors) {
        if (visitor.state === "wait") waits.add(visitor);
        if (visitor.state === "take" && waits.delete(visitor)) got.set(visitor.want, (got.get(visitor.want) ?? 0) + 1);
        assert.ok(visitor.state !== "wait" || visitor.since < 75, `one waits for ${visitor.want} at ${t.toFixed(1)}`);
      }
      if (bar.step || bar.job.length || bar.pause) return;
      idle++;
      assert.deepEqual([bar.jug.at, bar.kettle.at], [SPOTS.jug, SPOTS.kettle], `at ${t.toFixed(1)}`);
      assert.deepEqual(bar.tools, {});
    },
  });
  assert.ok(waits.size <= 1);
  assert.ok(idle > 20);
  assert.deepEqual([...got.keys()].sort(), ["cake", "cocoa", "espresso", "iced", "latte", "matcha", "tea"]);
  assert.ok([...got.values()].reduce((sum, count) => sum + count, 0) > 40, JSON.stringify([...got]));
  assert.ok(towns.size > 4);
});

const JOBS: ReadonlyArray<readonly [Scene, ReadonlyArray<string>]> = [
  [BRIDGE, ["beast", "button", "cat", "go", "hail", "rocks", "sign", "tea"]],
  [MOON, ["box", "flag", "golf", "photo", "rabbit", "ride", "rock"]],
  [SUSHI, ["cat", "cone", "gunkan", "hone", "maki", "nigiri", "tea"]],
  [WRITER, ["bind", "cat", "crumple", "feed", "lamp", "line", "mark", "tea"]],
  [SPACE, ["board", "bulb", "cables", "leak", "photo", "stray", "wing"]],
];
for (const [scene, jobs] of JOBS) test(`${scene.name}: every job is come to, and what was taken is put back`, () => {
  const show = scene.begin(DESK, MITT, 5);
  const one = show as unknown as { readonly doing: string; readonly job: unknown[]; readonly step: unknown; readonly pause: unknown; readonly tools: Readonly<Record<string, { readonly at: unknown }>> };
  const where = () => Object.entries(one.tools).map(([kind, { at }]) => [kind, at]);
  const home = where();
  const done = new Set<string>();
  let idle = 0;
  play(show, 1_500, {
    dt: 0.1,
    each: (t) => {
      if (one.doing !== "none") done.add(one.doing);
      if (one.step || one.job.length || one.pause) return;
      idle++;
      assert.deepEqual(where(), home, `at ${t.toFixed(1)}`);
    },
  });
  assert.ok(idle > 20);
  assert.deepEqual([...done].sort(), jobs);
});

test("the one behind the bar waits with the cup in hand while it is called away, and then goes on", () => {
  const show = CAFE.begin(DESK, MITT, 5);
  const bar = show as unknown as { readonly step: { readonly share: number; readonly of: unknown } | undefined; readonly gone: number };
  const field = new Field(DESK.width, DESK.height);
  let t = 0;
  const go = (seconds: number, away: boolean) => play(show, seconds, { dt: 0.05, from: t, each: (now) => ((t = now), show.paint(field, away)) });
  while (!bar.step && t < 60) go(0.5, false);
  assert.ok(bar.step);
  go(1, true);
  const before = { ...bar.step };
  assert.equal(bar.gone, 1);
  go(5, true);
  assert.deepEqual({ ...bar.step }, before);
  go(8, false);
  assert.notDeepEqual({ ...bar.step }, before);
});

describe("which one is on", () => {
  const moment = (dt: number): Moment => ({ t: 0, dt, beat: 0, pace: 1, say: () => undefined, work: { seconds: 0, steps: 0, edits: 0 } });
  const small: Size = { width: 192, height: 108 };

  test("it goes on and on, never back to where it was lately", () => {
    const reel = new Reel(small, MITT, "any", 4, "train");
    const field = new Field(small.width, small.height);
    const seen: string[] = [reel.saver.id];
    const bound = new Set<string>();
    for (let time = 0; time < 9_000; time += reel.bound ? 0.5 : 3) {
      reel.go(moment(reel.bound ? 0.5 : 3));
      if (reel.bound) bound.add(`${seen.length} ${reel.bound.id}`);
      if (reel.saver.id !== seen[seen.length - 1]) seen.push(reel.saver.id);
    }
    assert.ok(seen.length > 14, seen.join(" "));
    seen.forEach((id, index) => assert.ok(!seen.slice(Math.max(0, index - 3), index).includes(id), `${id} again: ${seen.join(" ")}`));
    assert.equal(new Set(seen).size, SAVERS.length);
    // Never there without having gone there.
    assert.ok(bound.size >= seen.length - 1);

    // And back, when the person wants that.
    while (reel.bound) reel.go(moment(0.2));
    const [before, here] = [seen[seen.length - 2], reel.saver.id];
    reel.turn(-1);
    assert.equal(reel.saver.id, here);
    assert.equal((reel as Reel).bound?.id, before);
    while (reel.bound) {
      reel.go(moment(0.2));
      reel.paint(field, false);
      assert.equal(clear(field), 0);
    }
    assert.equal(reel.saver.id, before);
    reel.turn(1, true);
    assert.equal(reel.saver.id, here);
  });

  test("the time of day goes along", () => {
    const reel = new Reel(small, MITT, "any", 2, "rain", 0.5);
    const { day } = reel;
    reel.turn(1);
    while (reel.bound) reel.go(moment(0.2));
    assert.ok(reel.day - day > 0 && reel.day - day < 0.2, `${day} to ${reel.day}`);
  });

  test("none is there twice until all have been, nor twice within a little while", () => {
    for (const kinds of [3, 5, 12, 15]) for (const seed of [0, 7, 91]) {
      const row = Array.from({ length: kinds * 40 }, (_, index) => kindAt(index - kinds * 9, kinds, seed));
      for (let round = 0; round < 40; round++) assert.equal(new Set(row.slice(round * kinds, (round + 1) * kinds)).size, kinds);
      const few = Math.floor(kinds / 3);
      row.forEach((kind, index) => assert.ok(!row.slice(Math.max(0, index - few), index).includes(kind), `${kinds} kinds, place ${index}`));
    }
  });

  test("what is behind is forgotten, and is the same when one comes back", () => {
    let made = 0;
    const pieces = new Pieces((index) => (made++, index * 3), 4);
    for (let index = 0; index < 50; index++) assert.equal(pieces.at(index), index * 3);
    assert.equal(pieces.at(49), 147);
    assert.equal(made, 50);
    assert.equal(pieces.at(0), 0);
    assert.equal(made, 51);
    assert.deepEqual([...pieces.between(250, 200, 100)].map(([, at, index]) => [at, index]), [[-50, 2], [50, 3], [150, 4]]);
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

test("one comes on by itself once the page was left alone for long enough, and stays away for a while when it was sent away", () => {
  const minute = 60_000;
  const now = 100 * minute;
  assert.equal(isTime({ now, touched: now - minute + 1, after: 1 }), false);
  assert.equal(isTime({ now, touched: now - minute, after: 1 }), true);
  assert.equal(isTime({ now, touched: now - 9 * minute, after: 10 }), false);
  assert.equal(isTime({ now, touched: 0, after: 0 }), false, "only when it is asked for");
  assert.equal(isTime({ now, touched: now - 5 * minute, sentAway: now - 5 * minute, after: 1 }), false);
  assert.equal(isTime({ now, touched: now - 10 * minute, sentAway: now - 10 * minute, after: 1 }), true);
});
