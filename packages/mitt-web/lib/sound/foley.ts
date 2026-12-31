import { clamp, dice, ease, lerp } from "../savers/field";
import type { Handiwork } from "../savers/noises";

// What things sound like when they are touched: cups, glasses, beans, milk
// and steam, worked out sample by sample from what they are made of. What
// rings has its own few tones that die away, what pours is a lot of small
// bubbles, and what is ground or shaken is a lot of small knocks.

type Sample = Float32Array<ArrayBuffer>;
type At = (t: number) => number;
const TAU = Math.PI * 2;
/** There is little above twelve thousand hertz in any of it but the ring of glass and coins. */
export const FOLEY_RATE = 24_000;

/** One that is being made. The long ones take a while, so they are made a little at a time. */
export interface Making {
  /** Goes on for so many values, and has the whole of it when that was the last. */
  more(count?: number): Sample | undefined;
}
function make(seconds: number, rate: number, at: At, finish = (sample: Sample): Sample => sample): Making {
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
function band(rate: number, hertz: number, q: number): (value: number, to?: number) => number {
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
function under(rate: number, hertz: number): (value: number) => number {
  const share = 1 - Math.exp((-TAU * hertz) / rate);
  let held = 0;
  return (value) => (held += (value - held) * share);
}

/** Things that are hit: when, how hard, and on what. */
interface Hit {
  readonly at: number;
  readonly loud: number;
  /** Its tones: so many hertz, so loud, and how fast they die away. */
  readonly tones: ReadonlyArray<readonly [hertz: number, loud: number, fade: number]>;
  /** The knock itself. */
  readonly click?: number;
}
function hits(rate: number, seconds: number, all: ReadonlyArray<Hit>, noise: () => number, over: At = () => 0): Making {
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
function tone(sum: Float32Array, start: number, end: number, step: number, fade: number, loud: number): void {
  const [turn, sink] = [2 * Math.cos(step) * fade, fade * fade];
  let [two, one] = [-Math.sin(step) / fade * loud, 0];
  for (let index = start; index < end; index++) {
    sum[index]! += one;
    [two, one] = [one, turn * one - sink * two];
  }
}

const china = (hertz: number): Hit["tones"] => [[hertz, 1, 46], [hertz * 1.52, 0.6, 62], [hertz * 2.29, 0.42, 84], [hertz * 3.13, 0.22, 110], [236, 0.8, 70]];
const glass = (hertz: number, fade = 12): Hit["tones"] => [[hertz, 1, fade], [hertz * 2.32, 0.44, fade * 1.6], [hertz * 3.86, 0.24, fade * 2.6]];
const steel = (hertz: number, fade = 34): Hit["tones"] => [[hertz, 1, fade], [hertz * 2.27, 0.7, fade * 1.2], [hertz * 3.61, 0.5, fade * 1.5], [hertz * 5.4, 0.3, fade * 2]];

/** How many of each there are, so that none is the same twice in a row. */
const KINDS: Readonly<Partial<Record<Handiwork, number>>> = { cup: 5, clink: 4, coin: 3, tamp: 2, knock: 3, ice: 2, chair: 3, wipe: 3, sip: 3, shake: 2, pour: 2, door: 2 };
export const kindsOf = (noise: Handiwork): number => KINDS[noise] ?? 1;
/** In the order in which they are made ready: what is heard first comes first. */
export const FOLEY = ["door", "cup", "clink", "coin", "chair", "sip", "shower", "grind", "tamp", "lock", "pump", "froth", "knock", "pour", "wipe", "ice", "whisk", "cream", "shake", "tram", "switch", "purr"] as const satisfies ReadonlyArray<Handiwork>;
export type Foley = (typeof FOLEY)[number];

export function foleyOf(noise: Foley, kind = 0, rate = FOLEY_RATE): Making {
  const seed = kind * 97 + noise.length * 13 + noise.charCodeAt(0) * 7;
  const random = dice(seed);
  // There are some for every sample: quicker than dice, and as rough.
  let rough = seed * 7_919 + 1;
  const grit = () => {
    rough ^= rough << 13;
    rough ^= rough >>> 17;
    rough ^= rough << 5;
    return rough / 2_147_483_648;
  };
  const about = (value: number, by = 0.08) => value * (1 + (random() * 2 - 1) * by);
  switch (noise) {
    case "cup": {
      // Set down, and it settles.
      const tones = china(about(2_050, 0.16));
      const gap = about(0.052, 0.4);
      return hits(rate, 0.3, [{ at: 0, loud: 1, tones }, { at: gap, loud: 0.34, tones }, { at: gap * 1.5, loud: 0.16, tones }], grit);
    }
    case "clink":
      return hits(rate, 0.7, [{ at: 0, loud: 1, tones: glass(about(3_100, 0.2)), click: 0.3 }, { at: about(0.07, 0.4), loud: 0.3, tones: glass(about(3_600, 0.2)), click: 0.2 }], grit);
    case "ice":
      return hits(rate, 0.7, Array.from({ length: 17 }, (_, one) => ({ at: 0.02 + random() ** 1.3 * 0.46, loud: 0.3 + random() * 0.7, tones: glass(1_900 + random() * 3_400, 70), click: one % 3 ? 0.9 : 0.4 })), grit);
    case "coin": {
      // Into the glass, on top of the others.
      let [at, gap] = [0, about(0.085)];
      const all: Hit[] = [{ at: 0, loud: 0.8, tones: glass(about(2_700), 20) }];
      for (let one = 0; one < 7; one++) {
        all.push({ at, loud: 0.72 ** one, tones: [[about(4_350, 0.03), 1, 24], [about(6_900, 0.03), 0.8, 30], [about(9_300, 0.03), 0.6, 40]], click: 0.25 });
        at += gap;
        gap *= 0.7;
      }
      return hits(rate, 0.6, all, grit);
    }
    case "door": {
      // The little bell over it, and the latch.
      const bell = (hertz: number): Hit["tones"] => [[hertz, 1, 3.4], [hertz * 2.76, 0.5, 5], [hertz * 5.4, 0.22, 9], [hertz * 1.006, 0.5, 3.2]];
      const all: Hit[] = [{ at: 0, loud: 0.8, tones: [[310, 1, 60], [720, 0.5, 80]], click: 0.8 }];
      for (const [at, loud] of [[0.09, 0.8], [0.27, 1], [0.41, 0.55], [0.62, 0.4], [0.8, 0.2]] as const) all.push({ at: at * about(1), loud: loud * 0.7, tones: bell(random() > 0.5 ? 2_090 : 2_110), click: 0.2 });
      return hits(rate, 2.2, all, grit);
    }
    case "tamp": {
      const [dull, low] = [under(rate, 1_100), about(118)];
      return make(0.26, rate, (t) => Math.sin(TAU * (low * t + 1.6 * (1 - Math.exp(-t * 60)))) * Math.exp(-t * 24) + dull(grit()) * 1.6 * Math.exp(-t * 30) * (1 - Math.exp(-t * 700)) + Math.sin(TAU * 2_300 * t) * Math.exp(-t * 170) * 0.1);
    }
    case "lock": {
      // Metal goes round in metal, and is home.
      const rub = band(rate, 1_500, 2.6);
      return hits(rate, 0.62, [{ at: 0.27, loud: 1, tones: steel(410, 40), click: 0.8 }, { at: 0.31, loud: 0.4, tones: steel(520, 50) }, { at: 0.27, loud: 1.1, tones: [[128, 1, 34]] }], grit, (t) => rub(grit()) * 0.55 * Math.sin(clamp(t / 0.27) * Math.PI) * (0.7 + 0.3 * Math.sin(TAU * 46 * t)));
    }
    case "knock":
      return hits(rate, 0.36, [{ at: 0, loud: 1, tones: steel(about(640, 0.12), 30), click: 0.7 }, { at: 0, loud: 1.2, tones: [[about(150), 1, 42]] }], grit);
    case "grind": {
      // The motor comes up, the beans crack, and then it is only powder.
      const [crush, fine, box] = [band(rate, 1_250, 1.1), band(rate, 3_600, 0.9), under(rate, 900)];
      let [phase, crack] = [0, 0];
      const long = 2.2;
      return make(long, rate, (t) => {
        const runs = ease(t, 0, 0.16) * (1 - ease(t, long - 0.26, long));
        phase += (TAU * 98 * (0.35 + 0.65 * runs)) / rate;
        if (Math.abs(grit()) < (520 * (1 - 0.55 * ease(t, 0.2, 1.7))) / rate) crack = 0.4 + random() * 0.9;
        crack *= 0.985;
        const hum = box(Math.sign(Math.sin(phase)) * 0.3 + Math.sin(phase * 2) * 0.4 + Math.sin(phase * 7.03) * 0.13);
        return runs * (hum * 0.55 + crush(grit()) * (0.5 + crack * 1.8) + fine(grit()) * (0.35 + crack * 0.5));
      });
    }
    case "pump": {
      // Fifty times a second, against nine bars; then it lets go, and it drips.
      const [box, spit, drip] = [under(rate, 760), band(rate, 3_800, 0.7), band(rate, 2_100, 1.4)];
      const long = 5;
      let drop = 0;
      return make(long, rate, (t) => {
        const runs = ease(t, 0, 0.05) * (1 - ease(t, 4.3, 4.36));
        const push = 0.55 + 0.45 * ease(t, 0.5, 1.2);
        const beat = (t * 50) % 1;
        const buzz = box((beat < 0.3 ? 1 : -0.32) + Math.sin(TAU * 100 * t) * 0.7 + Math.sin(TAU * 350 * t) * 0.18) * push;
        if (t > 0.9 && Math.abs(grit()) < 85 / rate) drop = 1;
        drop *= 0.993;
        return buzz * 0.62 * runs + drip(grit()) * (0.05 + drop * 0.22) * ease(t, 0.9, 1.5) * (1 - ease(t, 4.4, 5)) + spit(grit()) * 0.8 * (t > 4.36 ? Math.exp(-(t - 4.36) * 9) : 0);
      });
    }
    case "pour":
      return bubbles(rate, 5, 74, (t) => lerp(kind ? 620 : 480, kind ? 1_500 : 1_150, clamp(t / 4.6)), random, grit);
    case "froth": {
      // Air is torn into it first; then it only turns, and gets warm.
      const [tear, roar, deep] = [band(rate, 4_700, 0.7), band(rate, 1_500, 0.8), under(rate, 420)];
      const long = 3.3;
      let [flap, phase] = [0, 0];
      return make(long, rate, (t) => {
        const air = 1 - ease(t, 0.75, 1.35);
        if (Math.abs(grit()) < (46 * air + 3) / rate) flap = 1;
        flap *= 0.9975;
        phase += (TAU * lerp(560, 890, ease(t, 1, long))) / rate;
        const on = ease(t, 0, 0.05) * (1 - ease(t, long - 0.2, long - 0.05));
        const puff = t > long - 0.18 ? 0.5 * Math.sin(((t - long + 0.18) / 0.18) * Math.PI) : 0;
        return on * (tear(grit()) * (0.34 + air * 0.5 + flap * air * 1.4) + roar(grit(), lerp(1_300, 2_000, t / long)) * (0.75 + 0.25 * Math.sin(TAU * 11 * t)) + deep(grit()) * 0.8 + Math.sin(phase) * 0.05 * ease(t, 1, 2)) + tear(grit()) * puff;
      });
    }
    case "whisk": {
      const [brush, bowl] = [band(rate, 3_300, 0.8), band(rate, 1_250, 2.4)];
      const long = 2.7;
      return make(long, rate, (t) => {
        // To and fro, and each way is a little other.
        const way = t * 5.4 * 2;
        const stroke = Math.sin((way % 1) * Math.PI) ** 1.7 * (Math.floor(way) % 2 ? 1 : 0.74);
        return ease(t, 0, 0.12) * (1 - ease(t, long - 0.3, long)) * (brush(grit(), 2_700 + stroke * 1_300) * stroke + bowl(grit()) * stroke * 0.6);
      });
    }
    case "cream": {
      const [rush, wet] = [band(rate, 3_400, 0.5), band(rate, 900, 1.2)];
      let spit = 1;
      return make(1.4, rate, (t) => {
        if (Math.abs(grit()) < (t > 1 ? 60 : 8) / rate) spit = random();
        const on = ease(t, 0, 0.03) * (1 - ease(t, 1.12, 1.36));
        return on * (rush(grit(), 4_200 - t * 900) + wet(grit()) * 0.8) * (0.55 + 0.45 * spit);
      });
    }
    case "shake": {
      const top = band(rate, 5_600, 0.8);
      return make(0.2, rate, (t) => top(grit()) * (Math.exp(-(((t - 0.035) / 0.018) ** 2)) + 0.6 * Math.exp(-(((t - 0.12) / 0.022) ** 2))));
    }
    case "wipe": {
      const [cloth, soft] = [band(rate, about(1_500), 0.6), under(rate, 2_600)];
      const long = about(0.44, 0.12);
      return make(long, rate, (t) => soft(cloth(grit(), 900 + 1_300 * Math.sin((t / long) * Math.PI))) * Math.sin((t / long) * Math.PI) ** 1.4);
    }
    case "chair": {
      // Wood that sticks, and slips, and sticks.
      const [wood, floor] = [band(rate, about(640, 0.2), 3), under(rate, 1_700)];
      const [long, low] = [about(0.38, 0.2), about(104, 0.15)];
      let phase = 0;
      return make(long, rate, (t) => {
        phase += (low * (1 + 0.24 * Math.sin((t / long) * 3))) / rate;
        const slip = Math.exp(-(phase % 1) * 7);
        return (wood(slip * 2 - 0.7 + grit() * 0.5) + floor(grit()) * 0.35 * slip) * Math.sin(clamp(t / long) * Math.PI) ** 0.7;
      });
    }
    case "sip": {
      const mouth = band(rate, 1_700, 1.6);
      let flap = 0;
      return make(0.34, rate, (t) => {
        if (Math.abs(grit()) < 90 / rate) flap = 1;
        flap *= 0.994;
        return mouth(grit(), 1_300 + t * 4_600) * (0.4 + flap) * Math.sin((t / 0.34) * Math.PI) ** 1.5;
      });
    }
    case "switch":
      return hits(rate, 0.2, [{ at: 0, loud: 0.6, tones: [[2_300, 1, 240], [980, 0.8, 180]] }, { at: 0.034, loud: 1, tones: [[1_700, 1, 200], [420, 1, 110]], click: 0.8 }], grit);
    case "tram": {
      // Out in the street, behind the glass.
      const [low, rail, wall] = [under(rate, 170), band(rate, 1_900, 7), under(rate, 1_500)];
      const long = 4.6;
      return make(long, rate, (t) => {
        const near = Math.sin((t / long) * Math.PI) ** 2;
        const bell = [0.7, 1.02].reduce((sum, at) => sum + (t > at ? (Math.sin(TAU * 1_240 * (t - at)) + 0.4 * Math.sin(TAU * 3_100 * (t - at))) * Math.exp(-(t - at) * 5) : 0), 0);
        return wall(low(grit()) * 5 * near + rail(grit(), 1_700 + near * 500) * 0.35 * near + bell * 0.2);
      });
    }
    case "purr": {
      const [chest, air] = [under(rate, 340), band(rate, 900, 0.8)];
      let phase = 0;
      return make(4.2, rate, (t) => {
        const breath = (t / 1.05) % 2;
        const inward = breath < 1;
        phase += (inward ? 27 : 23.5) / rate;
        const beat = Math.exp(-(phase % 1) * 5);
        const swell = Math.sin((breath % 1) * Math.PI) ** 0.6;
        return (chest(grit()) * 2.4 * beat + Math.sin(TAU * 84 * t) * beat * 0.35 + air(grit()) * beat * 0.12) * swell * (inward ? 1 : 0.72) * ease(t, 0, 0.3);
      });
    }
    case "shower": {
      // On the panes: a rush far off, and single drops near by.
      const long = 7;
      const [far, near, gutter] = [band(rate, 2_600, 0.45), band(rate, 3_900, 2), under(rate, 520)];
      let [drop, size] = [0, 0];
      // It joins up with itself.
      const [length, seam] = [Math.floor(long * rate), Math.floor(rate * 0.4)];
      const join = (raw: Sample): Sample => raw.slice(0, length).map((value, index) => (index < seam ? value * Math.sqrt(index / seam) + raw[length + index]! * Math.sqrt(1 - index / seam) : value));
      return make(long + 0.5, rate, (t) => {
        if (Math.abs(grit()) < 46 / rate) [drop, size] = [1, random() ** 2];
        drop *= 0.9965;
        return far(grit()) * (0.36 + 0.05 * Math.sin((TAU * t) / 3.5)) + near(grit(), 2_400 + size * 3_600) * drop * size * 1.7 + gutter(grit()) * 0.35;
      }, join);
    }
  }
}

/** Something runs into something: hundreds of bubbles, each a short tone. The fuller it is, the higher they are. */
function bubbles(rate: number, seconds: number, many: number, high: At, random: () => number, grit: () => number): Making {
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
