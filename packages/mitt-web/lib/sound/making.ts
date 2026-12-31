// How a sound is worked out, value by value, from what makes it: things that
// ring, air that rushes, and what is let through of it.

export type Sample = Float32Array<ArrayBuffer>;
export type At = (t: number) => number;
export const TAU = Math.PI * 2;
/** There is little above twelve thousand hertz in any of it but the ring of glass and coins. */
export const FOLEY_RATE = 24_000;

/** One that is being made. The long ones take a while, so they are made a little at a time. */
export interface Making {
  /** Goes on for so many values, and has the whole of it when that was the last. */
  more(count?: number): Sample | undefined;
}
export function make(seconds: number, rate: number, at: At, finish = (sample: Sample): Sample => sample): Making {
  const sample = new Float32Array(Math.ceil(seconds * rate));
  let [index, most] = [0, 0];
  return {
    more(count = sample.length) {
      for (const end = Math.min(sample.length, index + count); index < end; index++) {
        const value = at(index / rate);
        sample[index] = value;
        most = Math.max(most, Math.abs(value));
      }
      if (index < sample.length) return undefined;
      const tail = Math.min(sample.length, Math.floor(rate * 0.012));
      for (let one = 0; one < sample.length; one++) sample[one]! *= (0.9 / (most || 1)) * Math.min(1, (sample.length - one) / tail);
      return finish(sample);
    },
  };
}

/** Lets through what is about so high, for a value at a time. However wide and high, it stays in hand. */
export function band(rate: number, hertz: number, q: number): (value: number, to?: number) => number {
  let [one, two, g, share, count] = [0, 0, 0, 0, 0];
  return (value, to = hertz) => {
    // Where it is moves slowly: once in a while will do.
    if (count++ % 32 === 0) {
      g = Math.tan((Math.PI * Math.min(to, rate * 0.42)) / rate);
      share = 1 / (1 + g * (g + 1 / q));
    }
    const mid = share * (one + g * (value - two));
    const low = two + g * mid;
    one = 2 * mid - one;
    two = 2 * low - two;
    return mid / q;
  };
}
export function under(rate: number, hertz: number): (value: number) => number {
  const share = 1 - Math.exp((-TAU * hertz) / rate);
  let held = 0;
  return (value) => (held += (value - held) * share);
}

/** Things that are hit: when, how hard, and on what. */
export interface Hit {
  readonly at: number;
  readonly loud: number;
  /** Its tones: so many hertz, so loud, and how fast they die away. */
  readonly tones: ReadonlyArray<readonly [hertz: number, loud: number, fade: number]>;
  /** The knock itself. */
  readonly click?: number;
}
export function hits(rate: number, seconds: number, all: ReadonlyArray<Hit>, noise: () => number, over: At = () => 0): Making {
  const sum = new Float32Array(Math.ceil(seconds * rate));
  for (const { at, loud, tones, click = 0.5 } of all) {
    const start = Math.floor(at * rate);
    for (const [hertz, much, fade] of tones) {
      if (hertz > rate * 0.45) continue;
      const end = Math.min(sum.length, start + Math.ceil((rate * 6) / fade));
      tone(sum, start, end, (TAU * hertz) / rate, Math.exp(-fade / rate), much * loud);
    }
    const end = Math.min(sum.length, start + Math.floor(rate * 0.012));
    for (let index = start; index < end; index++) sum[index]! += noise() * Math.exp((-(index - start) * 520) / rate) * click * loud;
  }
  let index = 0;
  return make(seconds, rate, (t) => (sum[index++] ?? 0) + over(t));
}

/** Adds one that dies away. Each value follows from the two before it, which takes no sine. */
export function tone(sum: Float32Array, start: number, end: number, step: number, fade: number, loud: number): void {
  const [turn, sink] = [2 * Math.cos(step) * fade, fade * fade];
  let [two, one] = [-Math.sin(step) / fade * loud, 0];
  for (let index = start; index < end; index++) {
    sum[index]! += one;
    [two, one] = [one, turn * one - sink * two];
  }
}

export const china = (hertz: number): Hit["tones"] => [[hertz, 1, 46], [hertz * 1.52, 0.6, 62], [hertz * 2.29, 0.42, 84], [hertz * 3.13, 0.22, 110], [236, 0.8, 70]];
export const glass = (hertz: number, fade = 12): Hit["tones"] => [[hertz, 1, fade], [hertz * 2.32, 0.44, fade * 1.6], [hertz * 3.86, 0.24, fade * 2.6]];
export const steel = (hertz: number, fade = 34): Hit["tones"] => [[hertz, 1, fade], [hertz * 2.27, 0.7, fade * 1.2], [hertz * 3.61, 0.5, fade * 1.5], [hertz * 5.4, 0.3, fade * 2]];

/** Something runs into something: hundreds of bubbles, each a short tone. The fuller it is, the higher they are. */
export function bubbles(rate: number, seconds: number, many: number, high: At, random: () => number, grit: () => number): Making {
  const sum = new Float32Array(Math.ceil(seconds * rate));
  for (let one = 0; one < many * seconds; one++) {
    const at = random() * seconds;
    const size = random();
    const hertz = high(at) * (0.55 + size * size * 2.6);
    const [fade, loud] = [16 + hertz * 0.034, (0.25 + random() ** 2) / (0.6 + size)];
    const start = Math.floor(at * rate);
    tone(sum, start, Math.min(sum.length, start + Math.ceil((rate * 5) / fade)), (TAU * hertz) / rate, Math.exp(-fade / rate), loud);
  }
  const splash = band(rate, 2_300, 0.6);
  let index = 0;
  return make(seconds, rate, () => sum[index++]! + splash(grit()) * 0.3);
}
