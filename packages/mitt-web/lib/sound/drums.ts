import { clamp, dice } from "../savers/field";
import type { Drum } from "./tunes";

// The drums, the crackle and the noise everything else is cut from, worked
// out sample by sample: small, soft and a little worn, as from an old record.

type Sample = Float32Array<ArrayBuffer>;
const make = (seconds: number, rate: number, at: (t: number, index: number) => number): Sample => {
  const sample = new Float32Array(Math.ceil(seconds * rate));
  for (let index = 0; index < sample.length; index++) sample[index] = at(index / rate, index);
  // No click at the end.
  const tail = Math.min(sample.length, Math.floor(rate * 0.004));
  for (let index = 0; index < tail; index++) sample[sample.length - 1 - index]! *= index / tail;
  return sample;
};
/** Keeps what is under a pitch, roughly. */
const under = (hertz: number, rate: number) => {
  const share = 1 - Math.exp((-2 * Math.PI * hertz) / rate);
  let held = 0;
  return (value: number) => (held += (value - held) * share);
};

export function drumsOf(rate: number): Readonly<Record<Drum, Sample>> {
  const random = dice(77);
  const noise = () => random() * 2 - 1;
  const soft = (value: number) => Math.tanh(value * 1.4) / 1.1;
  const kick = (() => {
    let phase = 0;
    const click = under(1_800, rate);
    return make(0.42, rate, (t) => {
      phase += (2 * Math.PI * (46 + 84 * Math.exp(-t * 32))) / rate;
      return soft(Math.sin(phase) * Math.exp(-t * 9.5) + click(noise()) * Math.exp(-t * 190) * 0.5);
    });
  })();
  const snare = (() => {
    const [dull, body] = [under(5_200, rate), under(700, rate)];
    return make(0.26, rate, (t) => {
      const grit = dull(noise());
      return soft(((grit - body(grit)) * 1.1 * Math.exp(-t * 21) + Math.sin(2 * Math.PI * 186 * t) * Math.exp(-t * 34) * 0.5) * (1 - Math.exp(-t * 1_800)));
    });
  })();
  const rim = make(0.09, rate, (t) => (Math.sin(2 * Math.PI * 820 * t) * 0.6 + Math.sin(2 * Math.PI * 1_710 * t) * 0.35) * Math.exp(-t * 74) + noise() * Math.exp(-t * 420) * 0.2);
  const tin = (seconds: number, fade: number) => {
    const [top, low] = [under(9_500, rate), under(5_600, rate)];
    return make(seconds, rate, (t) => {
      const grit = top(noise());
      return (grit - low(grit)) * 1.5 * Math.exp(-t * fade);
    });
  };
  const shaker = (() => {
    const [top, low] = [under(8_000, rate), under(3_600, rate)];
    return make(0.13, rate, (t) => {
      const grit = top(noise());
      return (grit - low(grit)) * 1.2 * Math.sin(clamp(t / 0.11) * Math.PI) ** 1.5;
    });
  })();
  return { kick, snare, rim, hat: tin(0.075, 62), open: tin(0.34, 13), shaker };
}

/** Dust on the record, for some seconds. */
export function crackleOf(rate: number, seconds = 11): Sample {
  const random = dice(5);
  const low = under(3_600, rate);
  let pop = 0;
  return make(seconds, rate, () => {
    if (random() < 5.5 / rate) pop = (random() * 2 - 1) * (random() ** 3) * 0.9;
    pop *= 0.93;
    return low((random() * 2 - 1) * 0.028 + pop * 1.5);
  });
}

/** Plain noise that joins up with itself, in two channels that differ. */
export function noiseOfAir(rate: number, seconds: number, seed: number): Sample {
  const random = dice(seed);
  // Deeper than hiss: every value leans on the ones before.
  const [a, b, c] = [under(240, rate), under(1_300, rate), under(6_000, rate)];
  const long = Math.floor(seconds * rate);
  const seam = Math.floor(rate * 0.5);
  const raw = Array.from({ length: long + seam }, () => {
    const value = random() * 2 - 1;
    return a(value) * 2.2 + b(value) * 0.9 + c(value) * 0.3;
  });
  const sample = new Float32Array(long);
  for (let index = 0; index < long; index++) {
    const share = index < seam ? index / seam : 1;
    sample[index] = raw[index]! * Math.sqrt(share) + (share < 1 ? raw[long + index]! * Math.sqrt(1 - share) : 0);
  }
  return sample;
}

/** The room it is all played in: what comes back from the walls. */
export function roomOf(rate: number, seconds: number, seed: number): Sample {
  const random = dice(seed);
  const low = under(3_400, rate);
  return make(seconds, rate, (t) => low(random() * 2 - 1) * Math.exp(-t * (4.6 / seconds)) * Math.min(1, t * 90) * 0.6);
}

/** A string that is plucked: a little noise that goes round and round, and gets duller each time. */
export function stringOf(rate: number, hertz: number): Sample {
  const random = dice(Math.round(hertz));
  // The filter in the round is half a sample long itself.
  const long = rate / hertz - 0.5;
  const whole = Math.floor(long);
  const rest = long - whole;
  const finger = under(2_600, rate);
  const round = new Float32Array(whole + 1).map(() => finger(random() * 2 - 1));
  let [place, last] = [0, 0];
  let most = 0;
  const sample = make(1.9, rate, (t) => {
    const next = (place + 1) % round.length;
    const came = round[place]! * rest + round[next]! * (1 - rest);
    const kept = (came + last) * 0.5 * 0.9965;
    last = came;
    round[place] = kept;
    place = next;
    most = Math.max(most, Math.abs(kept));
    return kept * Math.min(1, t * 700) * Math.exp(-t * 1.3);
  });
  return sample.map((value) => (value / most) * 0.9);
}
