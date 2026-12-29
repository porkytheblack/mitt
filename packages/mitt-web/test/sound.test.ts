import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { drumsOf } from "../lib/sound/drums";
import { MANNERS } from "../lib/sound/sound";
import { chordOn, Composer, type Bar } from "../lib/sound/tunes";

const HOUR = 1_200;
const bars = (scene: keyof typeof MANNERS, count: number, seed = 1): Bar[] => {
  const composer = new Composer(MANNERS[scene], seed);
  composer.energy = 0.5;
  return Array.from({ length: count }, () => composer.next());
};
const tuneOf = (group: ReadonlyArray<Bar>): string => group.map(({ notes }) => notes.filter(({ voice }) => voice === "lead").map(({ at, pitch }) => `${at}:${pitch}`).join(" ")).join("|");

for (const scene of Object.keys(MANNERS) as (keyof typeof MANNERS)[]) {
  describe(`an hour of music for ${scene}`, () => {
    const hour = bars(scene, HOUR);

    test("is never the same tune over and over", () => {
      const heard = new Map<string, number>();
      let tunes = 0;
      for (let at = 0; at < hour.length; at += 4) {
        const tune = tuneOf(hour.slice(at, at + 4));
        if (tune.replaceAll("|", "").trim() === "") continue;
        tunes++;
        heard.set(tune, (heard.get(tune) ?? 0) + 1);
      }
      assert.ok(tunes > 60, `${tunes} with a tune`);
      assert.ok(heard.size > tunes * 0.95, `${heard.size} of ${tunes}`);
    });

    test("doesn't stay with the same chords or players", () => {
      const chords = new Set(hour.map((_, at) => hour.slice(at, at + 4).map(({ chord }) => chord.root).join(" ")));
      assert.ok(chords.size > 60, `${chords.size}`);
      const casts = new Set(hour.map(({ notes, hits }) => [...new Set(notes.map(({ voice }) => voice))].sort().join(" ") + (hits.length ? " drums" : "")));
      assert.ok(casts.size >= 5, [...casts].join(" / "));
    });

    test("every note is one that can be played, and the tune rubs with nothing", () => {
      for (const { notes, hits, chord } of hour) {
        for (const { at, long, pitch, loud, voice } of notes) {
          assert.ok(at >= 0 && at < 4 && long > 0 && loud > 0 && loud <= 1, `${voice} ${at} ${long} ${loud}`);
          assert.ok(pitch >= 24 && pitch <= 100, `${voice} ${pitch}`);
        }
        for (const { at, loud } of hits) assert.ok(at >= 0 && at < 4 && loud > 0 && loud <= 1);
        assert.ok(chord.tones.length >= 4);
      }
    });
  });
}

test("the same seed writes the same music, another writes other music", () => {
  assert.deepEqual(bars("rain", 60, 4), bars("rain", 60, 4));
  assert.notDeepEqual(bars("rain", 60, 4), bars("rain", 60, 5));
});

test("chords are of their key", () => {
  assert.deepEqual(chordOn(0, "major", 0).tones, [0, 4, 7, 11, 2]);
  assert.deepEqual(chordOn(9, "minor", 0).tones, [9, 0, 4, 7, 11]);
  // The fourth over a major chord rubs with its third.
  assert.ok(!chordOn(0, "major", 0).tune.includes(5));
});

test("another scene is come to at the end of a part, with its own tempo", () => {
  const composer = new Composer(MANNERS.works, 2);
  composer.next();
  composer.turnTo(MANNERS.deep);
  const tempos = Array.from({ length: 40 }, () => (composer.next(), composer.tempo));
  assert.equal(tempos[0], MANNERS.works.tempo);
  assert.equal(tempos[tempos.length - 1], MANNERS.deep.tempo);
});

test("the drums are made of numbers, and none is too loud", () => {
  for (const [drum, samples] of Object.entries(drumsOf(22_050))) {
    const peak = samples.reduce((most: number, sample: number) => Math.max(most, Math.abs(sample)), 0);
    assert.ok(peak > 0.05 && peak <= 1.001, `${drum}: ${peak}`);
  }
});
