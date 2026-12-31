import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { drumsOf, stringOf } from "../lib/sound/drums";
import { FOLEY, foleyOf, kindsOf } from "../lib/sound/foley";
import { MANNERS } from "../lib/sound/sound";
import { speechOf, VOICE_RATE } from "../lib/sound/talk";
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

test("nothing changes all at once: players come and go one at a time, and somebody always plays", () => {
  for (const scene of Object.keys(MANNERS) as (keyof typeof MANNERS)[]) {
    const composer = new Composer(MANNERS[scene], 8);
    let was = (composer.next(), composer.playing);
    let [together, least, most] = [0, 9, 0];
    for (let bar = 0; bar < HOUR; bar++) {
      const { notes } = composer.next();
      const now = composer.playing;
      const other = now.filter((player) => !was.includes(player)).length + was.filter((player) => !now.includes(player)).length;
      assert.ok(other <= 3, `${scene}, bar ${bar}: ${was.join(" ")} to ${now.join(" ")}`);
      if (other > 1) together++;
      assert.ok(notes.length > 0, `${scene}, bar ${bar} is empty`);
      [least, most, was] = [Math.min(least, now.length), Math.max(most, now.length), now];
    }
    assert.ok(together < HOUR * 0.09, `${scene}: ${together} times`);
    assert.ok(least <= 3 && most >= 7, `${scene}: from ${least} to ${most}`);
  }
});

test("the music goes along to another scene: the drums wait, and the tempo glides", () => {
  const composer = new Composer(MANNERS.works, 2);
  composer.energy = 1;
  for (let bar = 0; bar < 40; bar++) composer.next();
  const tempos = [composer.tempo];
  composer.turnTo(MANNERS.deep, true);
  for (let bar = 0; bar < 12; bar++) {
    composer.next();
    tempos.push(composer.tempo);
  }
  assert.ok(composer.playing.length > 0 && composer.playing.every((player) => ["pad", "strings", "arp"].includes(player)), composer.playing.join(" "));
  composer.turnTo(MANNERS.deep);
  for (let bar = 0; bar < 60; bar++) {
    composer.next();
    tempos.push(composer.tempo);
  }
  tempos.slice(1).forEach((tempo, bar) => assert.ok(Math.abs(tempo - tempos[bar]!) <= 1.5 + 1e-9, `bar ${bar}`));
  assert.ok(Math.abs(composer.tempo - MANNERS.deep.tempo) < 4, `${composer.tempo}`);
  assert.ok(composer.playing.length > 2);
});

test("a string is in tune", () => {
  const rate = 32_000;
  for (const hertz of [110, 220, 440]) {
    const string = stringOf(rate, hertz);
    // How far on it is most like itself again.
    const alike = (by: number): number => {
      let sum = 0;
      for (let at = 6_000; at < 12_000; at++) sum += string[at]! * (string[at + Math.floor(by)]! * (1 - (by % 1)) + string[at + Math.floor(by) + 1]! * (by % 1));
      return sum;
    };
    const whole = rate / hertz;
    const best = Array.from({ length: 81 }, (_, index) => whole * (0.96 + index * 0.001)).reduce((one, by) => (alike(by) > alike(one) ? by : one));
    assert.ok(Math.abs(1_200 * Math.log2(best / whole)) < 9, `${hertz}: ${(rate / best).toFixed(1)}`);
  }
});

test("the drums are made of numbers, and none is too loud", () => {
  for (const [drum, samples] of Object.entries(drumsOf(22_050))) {
    const peak = samples.reduce((most: number, sample: number) => Math.max(most, Math.abs(sample)), 0);
    assert.ok(peak > 0.05 && peak <= 1.001, `${drum}: ${peak}`);
  }
});

const loudest = (samples: Float32Array): number => samples.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);

test("everything there is to be heard at work can be made, a little at a time, and none is too loud", () => {
  for (const noise of FOLEY) for (let kind = 0; kind < kindsOf(noise); kind++) {
    const whole = foleyOf(noise, kind).more()!;
    assert.ok(whole.every(Number.isFinite), noise);
    assert.ok(loudest(whole) > 0.3 && loudest(whole) <= 1, `${noise}: ${loudest(whole)}`);
    // It ends in silence, and not with a click, unless it goes round and round.
    if (noise !== "shower" && noise !== "engine" && noise !== "fire") assert.ok(Math.abs(whole.at(-1)!) < 0.02, `${noise} breaks off`);
    const making = foleyOf(noise, kind);
    let bit: Float32Array | undefined;
    while (!(bit = making.more(5_000)));
    assert.deepEqual(bit, whole);
  }
});

test("people talk in syllables, some higher than others, and never say the same", () => {
  const said = new Set<string>();
  for (let seed = 0; seed < 24; seed++) {
    const speech = speechOf(seed, 0.8 + (seed % 5) * 0.15);
    assert.ok(speech.every(Number.isFinite) && loudest(speech) <= 1);
    // How loud it is, forty times a second: it comes and goes a few times in each of them.
    const step = VOICE_RATE / 40;
    const swell = Array.from({ length: Math.floor(speech.length / step) }, (_, at) => Math.sqrt(speech.slice(at * step, (at + 1) * step).reduce((sum, value) => sum + value * value, 0) / step));
    const mean = swell.reduce((sum, value) => sum + value, 0) / swell.length;
    const times = swell.filter((value, at) => at > 0 && value > mean !== swell[at - 1]! > mean).length / 2 / (speech.length / VOICE_RATE);
    assert.ok(times > 1.2 && times < 9, `${seed}: ${times.toFixed(1)} a second`);
    said.add(speech.slice(2_000, 2_020).join());
  }
  assert.equal(said.size, 24);
});
