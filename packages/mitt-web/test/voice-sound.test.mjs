import assert from "node:assert/strict";
import { test } from "node:test";
import { LINE_RATE, PIECE, Playout, ToLine, loudnessOf } from "../lib/voice/worklet.mjs";

const tone = (hertz, rate, count, loud = 0.5) => Float32Array.from({ length: count }, (_, index) => Math.sin((index / rate) * Math.PI * 2 * hertz) * loud);
const pcm = (samples) => Int16Array.from(samples, (value) => Math.round(value * 32_767));
/** Plays this many blocks, as the audio thread asks for them. */
const play = (playout, blocks, size = 128) => {
  const all = [];
  for (let block = 0; block < blocks; block++) all.push(...playout.pull(new Float32Array(size)));
  return all;
};
/** How often it goes up through nothing: its tone, for a sound that has one. */
const waves = (samples) => samples.filter((value, index) => index > 0 && samples[index - 1] < 0 && value >= 0).length;

for (const rate of [16_000, 44_100, 48_000]) {
  test(`what a microphone hears at ${rate} goes over the line in pieces of 20 ms, as loud and as high as it was`, () => {
    const line = new ToLine(rate);
    const heard = tone(300, rate, rate);
    const pieces = [];
    for (let from = 0; from < heard.length; from += 128) pieces.push(...line.push(heard.subarray(from, from + 128)));
    assert.ok(pieces.length >= 49 && pieces.length <= 50, `${pieces.length} pieces`);
    assert.ok(pieces.every(({ pcm }) => pcm.length === PIECE));
    const sent = pieces.flatMap(({ pcm }) => [...pcm]);
    assert.ok(Math.abs(waves(sent) / (sent.length / LINE_RATE) - 300) < 6, "the same tone");
    for (const { level } of pieces) assert.ok(Math.abs(level - loudnessOf(heard)) < 0.03, `level ${level}`);
  });
}

test("a sound too loud for the line is cut, not turned over", () => {
  const [piece] = new ToLine(LINE_RATE).push(new Float32Array(PIECE).fill(1.7));
  assert.ok(piece.pcm.every((sample) => sample === 32_767));
});

test("it waits for a little sound before it begins, and then plays all of it", () => {
  const playout = new Playout(LINE_RATE);
  const said = tone(200, LINE_RATE, 1_600);
  playout.push(pcm(said.subarray(0, 800)));
  assert.equal(loudnessOf(play(playout, 1)), 0, "50 ms are not enough to begin with");
  playout.push(pcm(said.subarray(800)));
  const heard = play(playout, 20);
  assert.ok(playout.waiting === 0 && !playout.going);
  assert.ok(Math.abs(waves(heard) - 20) <= 1, "200 a second for 100 ms");
});

test("a word shorter than that is heard all the same", () => {
  const playout = new Playout(LINE_RATE);
  playout.push(pcm(tone(200, LINE_RATE, 400)));
  assert.ok(loudnessOf(play(playout, 30)) > 0.05);
  assert.equal(playout.waiting, 0);
});

test("pieces that come unevenly leave no hole", () => {
  const playout = new Playout(LINE_RATE);
  const said = tone(250, LINE_RATE, 16_000, 0.8);
  let sent = 0;
  const heard = [];
  // Every 40 ms, but for some that come late and then all at once.
  for (let block = 0; block < 125; block++) {
    const due = Math.min(16_000, Math.floor((block * 128) / 640 + 3) * 640);
    if (Math.floor(block / 5) % 4 !== 3 && due > sent) {
      playout.push(pcm(said.subarray(sent, due)));
      sent = due;
    }
    heard.push(...playout.pull(new Float32Array(128)));
  }
  const from = heard.findIndex((value) => Math.abs(value) > 0.1);
  const middle = heard.slice(from, from + 12_000);
  for (let at = 0; at + 64 <= middle.length; at += 64) assert.ok(loudnessOf(middle.slice(at, at + 64)) > 0.3, `a hole ${at} samples in`);
});

test("told to stop, it stops within a few milliseconds, without a click, and says what comes next", () => {
  const playout = new Playout(48_000);
  playout.push(pcm(tone(200, LINE_RATE, 32_000)));
  const before = play(playout, 100);
  playout.clear();
  const after = play(playout, 10);
  assert.ok(!playout.going && playout.waiting === 0);
  assert.equal(loudnessOf(after.slice(400)), 0, "quiet after 8 ms");
  const all = [...before.slice(-50), ...after];
  assert.ok(Math.max(...all.slice(1).map((value, index) => Math.abs(value - all[index]))) < 0.05, "no jump");
  playout.push(pcm(tone(200, LINE_RATE, 4_000)));
  assert.ok(loudnessOf(play(playout, 60)) > 0.1);
});

test("what comes right after it was told to stop isn't lost with the rest", () => {
  const playout = new Playout(LINE_RATE);
  playout.push(pcm(tone(200, LINE_RATE, 16_000)));
  play(playout, 20);
  playout.clear();
  playout.push(pcm(tone(200, LINE_RATE, 3_200)));
  assert.equal(playout.waiting, 3_200);
});
