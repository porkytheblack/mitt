import assert from "node:assert/strict";
import { test } from "node:test";
import { FRAME, paint, REST, type Pose } from "../lib/mitt/draw";
import { lengthOf, poseAt, REELS, stillOf, type Mood } from "../lib/mitt/moods";

const MOODS = Object.keys(REELS) as Mood[];
const posesOf = (mood: Mood): Pose[] => REELS[mood].frames.map((frame) => ({ ...REST, ...frame.pose }));

/** These come from outside the frame, or leave it. */
const PASSING: ReadonlyArray<Pose["prop"]> = ["confetti", "file"];

test("nothing it does is cut off by the edge of its frame", () => {
  const cut: string[] = [];
  for (const mood of MOODS) {
    posesOf(mood).forEach((pose, index) => {
      const picture = paint(PASSING.includes(pose.prop) ? { ...pose, prop: undefined } : pose);
      for (let y = 0; y < FRAME.height; y++) {
        for (let x = 0; x < FRAME.width; x++) {
          const edge = x === 0 || y === 0 || x === FRAME.width - 1 || y === FRAME.height - 1;
          // Whatever is there in full shows its outline. The shadow has none.
          if (edge && !".KU".includes(picture.at(x, y))) cut.push(`${mood}, frame ${index}, at ${x},${y}`);
        }
      }
    });
  }
  assert.deepEqual(cut, []);
});

test("neither of its middle fingers ever sticks out alone", () => {
  for (const mood of MOODS) {
    posesOf(mood).forEach((pose, index) => {
      const drawnIn = pose.legs.map(([, up]) => up);
      for (const middle of [1, 2]) {
        const others = drawnIn.filter((_, finger) => finger !== middle);
        assert.ok(Math.min(...others) - drawnIn[middle]! < 3, `${mood}, frame ${index}`);
      }
    });
  }
});

test("a mood that plays once hands over, and ends in one that goes on", () => {
  for (const mood of MOODS) {
    const seen = new Set<Mood>();
    let at: Mood | undefined = mood;
    while (at && REELS[at].then) {
      assert.ok(!seen.has(at), `${mood} goes round in circles`);
      seen.add(at);
      at = REELS[at].then;
    }
    assert.ok(at && REELS[at], `${mood} hands over to nothing`);
    assert.ok(stillOf(mood), `${mood} has no still`);
  }
});

test("a reel is where its clock says, and is over once", () => {
  for (const mood of MOODS) {
    const length = lengthOf(mood);
    let at = 0;
    let frames = 0;
    while (at < length) {
      const { until, over } = poseAt(mood, at);
      assert.ok(until > at && !over, `${mood} at ${at}`);
      at = until;
      frames++;
    }
    assert.equal(at, length);
    assert.equal(frames, REELS[mood].frames.length);
    assert.equal(poseAt(mood, length).over, Boolean(REELS[mood].then));
  }
});
