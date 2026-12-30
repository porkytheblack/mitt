import type { S2SAudioFormat } from "glove-voice-s2s";

/*
 * Sound on a call: 16-bit PCM, one channel. The line to the page and Scribe
 * and Gemini's ears have 16,000 samples a second.
 */

export const LINE_RATE = 16_000;
export const LINE_FORMAT: S2SAudioFormat = { sampleRate: LINE_RATE, channels: 1, encoding: "pcm_s16le" };

export const msOf = (samples: number, rate = LINE_RATE): number => (samples * 1_000) / rate;
export const samplesFor = (ms: number, rate = LINE_RATE): number => Math.round((ms * rate) / 1_000);

/** How loud it is on the whole: 0 to 32,768. */
export function loudness(pcm: Int16Array): number {
  let sum = 0;
  for (const sample of pcm) sum += sample * sample;
  return pcm.length ? Math.sqrt(sum / pcm.length) : 0;
}

/** Below this nobody hears anything. */
const INAUDIBLE = 40;
export const isAudible = (pcm: Int16Array): boolean => loudness(pcm) > INAUDIBLE;

/**
 * The same sound with the line's samples. Each new one is the average of what
 * it stands for, so that what is too high for the lower rate fades instead of
 * coming back as noise.
 */
export function forLine(pcm: Int16Array, rate: number): Int16Array {
  if (rate === LINE_RATE) return pcm;
  const step = rate / LINE_RATE;
  const out = new Int16Array(Math.round(pcm.length / step));
  for (let index = 0; index < out.length; index++) {
    const from = index * step;
    const to = Math.min(from + Math.max(step, 1), pcm.length);
    let sum = 0;
    for (let at = Math.floor(from); at < to; at++) sum += pcm[at]! * (Math.min(at + 1, to) - Math.max(at, from));
    out[index] = to > from ? Math.round(sum / (to - from)) : 0;
  }
  return out;
}

export const bytesOf = (pcm: Int16Array): Buffer => Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);

/** Bytes as samples, copied: a piece that came over a line may begin anywhere, and may have lost half a sample. */
export function samplesOf(bytes: Uint8Array): Int16Array {
  const whole = new Uint8Array(bytes.byteLength - (bytes.byteLength % 2));
  whole.set(bytes.subarray(0, whole.length));
  return new Int16Array(whole.buffer);
}
