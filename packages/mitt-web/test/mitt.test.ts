import assert from "node:assert/strict";
import { test } from "node:test";
import { FRAME, paint, REST, type Pose } from "../lib/mitt/draw";
import { GLOVES, wayOf } from "../lib/mitt/gloves";
import { INK } from "../lib/mitt/ink";
import { lengthOf, poseAt, REELS, stillOf, type Mood, type Reel } from "../lib/mitt/moods";

const MOODS = Object.keys(REELS) as Mood[];
const posesOf = (reel: Reel): Pose[] => reel.frames.map((frame) => ({ ...REST, ...frame.pose }));
/** Every way every glove has of doing anything. */
const WAYS = GLOVES.flatMap((glove) => MOODS.map((mood) => ({ glove, mood, reel: wayOf(glove, mood), called: `${glove.id}: ${mood}` })));

/** These come from outside the frame, or leave it. */
const PASSING: ReadonlyArray<Pose["prop"]> = ["confetti", "file"];

test("nothing it does is cut off by the edge of its frame", () => {
  const cut: string[] = [];
  for (const { glove, reel, called } of WAYS) {
    posesOf(reel).forEach((pose, index) => {
      const picture = paint(PASSING.includes(pose.prop) ? { ...pose, prop: undefined } : pose, true, glove.dress);
      for (let y = 0; y < FRAME.height; y++) {
        for (let x = 0; x < FRAME.width; x++) {
          const edge = x === 0 || y === 0 || x === FRAME.width - 1 || y === FRAME.height - 1;
          // Whatever is there in full shows its outline. The shadow has none.
          if (edge && !".KU".includes(picture.at(x, y))) cut.push(`${called}, frame ${index}, at ${x},${y}`);
        }
      }
    });
  }
  assert.deepEqual(cut, []);
});

test("neither of its middle fingers ever sticks out alone", () => {
  for (const { reel, called } of WAYS) {
    posesOf(reel).forEach((pose, index) => {
      const drawnIn = pose.legs.map(([, up]) => up);
      for (const middle of [1, 2]) {
        const others = drawnIn.filter((_, finger) => finger !== middle);
        assert.ok(Math.min(...others) - drawnIn[middle]! < 3, `${called}, frame ${index}`);
      }
    });
  }
});

test("a mood that plays once hands over, and ends in one that goes on", () => {
  for (const { glove, mood, reel, called } of WAYS) {
    const seen = new Set<Mood>();
    let at: Mood | undefined = mood;
    while (at && wayOf(glove, at).then) {
      assert.ok(!seen.has(at), `${called} goes round in circles`);
      seen.add(at);
      at = wayOf(glove, at).then;
    }
    assert.ok(at && REELS[at], `${called} hands over to nothing`);
    assert.ok(reel.frames[reel.still] && stillOf(reel), `${called} has no still`);
    // A glove's own way doesn't turn a mood that lasts into one that ends, or the other way about.
    assert.equal(reel.then !== undefined, REELS[mood].then !== undefined, called);
  }
});

test("a reel is where its clock says, and is over once", () => {
  for (const { reel, called } of WAYS) {
    const length = lengthOf(reel);
    let at = 0;
    let frames = 0;
    while (at < length) {
      const { until, over } = poseAt(reel, at);
      assert.ok(until > at && !over, `${called} at ${at}`);
      at = until;
      frames++;
    }
    assert.equal(at, length);
    assert.equal(frames, reel.frames.length);
    assert.equal(poseAt(reel, length).over, Boolean(reel.then));
  }
});

test("each glove is somebody: its own look, its own small habit, its own way to be glad", () => {
  const looks = GLOVES.map((glove) => {
    const picture = paint(REST, false, glove.dress);
    const inks: Record<string, string | undefined> = { ...INK, ...glove.inks };
    return Array.from({ length: FRAME.width * FRAME.height }, (_, index) => inks[picture.at(index % FRAME.width, Math.floor(index / FRAME.width))] ?? "").join();
  });
  assert.equal(new Set(looks).size, GLOVES.length);
  for (const mood of ["habit", "hello", "done"] as const) assert.equal(new Set(GLOVES.map((glove) => wayOf(glove, mood))).size, GLOVES.length, mood);
  assert.equal(new Set(GLOVES.map(({ id }) => id)).size, GLOVES.length);
});
