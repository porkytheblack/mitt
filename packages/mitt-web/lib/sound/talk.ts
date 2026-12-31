import { clamp, dice } from "../savers/field";

// People who talk, in no language there is: a throat that hums, and a mouth
// that shapes it, syllable by syllable. From across a room that is all one
// hears of a conversation anyway.

/** Enough for voices, and a third of the work. */
export const VOICE_RATE = 16_000;

type Sample = Float32Array<ArrayBuffer>;
/** Where the mouth makes it ring, in hertz. */
type Mouth = readonly [number, number, number];

const VOWELS: ReadonlyArray<Mouth> = [[300, 2_240, 2_950], [430, 2_000, 2_620], [560, 1_790, 2_500], [740, 1_260, 2_550], [680, 1_080, 2_500], [560, 870, 2_450], [440, 910, 2_400], [330, 960, 2_300], [500, 1_480, 2_500], [500, 1_500, 2_480]];
const OPEN: Mouth = [760, 1_300, 2_560];
/** Where the tongue is as it lets go: at the lips, behind the teeth, and at the back. */
const STOPS: ReadonlyArray<Mouth> = [[260, 820, 2_200], [280, 1_760, 2_650], [270, 2_150, 2_500]];

/** A bit of speech: what the mouth is on its way to, and how much of throat, breath and hiss there is. */
interface Bit {
  readonly long: number;
  readonly mouth: Mouth;
  readonly throat: number;
  readonly breath?: number;
  readonly hiss?: readonly [hertz: number, loud: number];
  /** In half tones from where the voice lies. */
  readonly pitch: number;
}

export type Speech = "chat" | "ask" | "thanks" | "laugh";

export function speechOf(seed: number, high = 1, kind: Speech = "chat", syllables = 0): Sample {
  const random = dice(seed);
  const pick = <T>(from: ReadonlyArray<T>): T => from[Math.floor(random() * from.length)]!;
  const bits: Bit[] = [];
  const count = syllables || (kind === "laugh" ? 4 + Math.floor(random() * 3) : kind === "thanks" ? 2 + Math.floor(random() * 2) : 5 + Math.floor(random() * 9));
  if (kind === "laugh") {
    // Ha, ha, ha: quicker at first, and lower each time.
    for (let one = 0; one < count; one++) {
      const [pitch, loud] = [8 - one * 1.7 + random(), 1 - (one / count) * 0.6];
      bits.push({ long: 0.07 + one * 0.008, mouth: OPEN, throat: 0.04, breath: 0.5 * loud, pitch }, { long: 0.095 + one * 0.006, mouth: OPEN, throat: loud, breath: 0.1, pitch });
    }
  } else {
    let accent = Math.floor(random() * 2);
    let mouth: Mouth = pick(VOWELS);
    for (let one = 0; one < count; one++) {
      const share = one / Math.max(1, count - 1);
      const last = one === count - 1;
      const strong = one === accent;
      if (strong) accent += 2 + Math.floor(random() * 2);
      // It sinks as one runs out of breath, and goes up at the end of a question.
      const rises = kind === "ask" || (kind === "thanks" && seed % 2 === 0);
      const pitch = 2.2 - share * 4.2 + (strong ? 2.4 + random() * 2.2 : random() * 1.4 - 0.7) + (last ? (rises ? 6.5 : -2.6) : 0);
      const loud = (strong ? 1 : 0.58 + random() * 0.16) * (1 - share * 0.22) * (last && !rises ? 0.8 : 1);
      const next = pick(VOWELS);
      const way = random();
      if (way < 0.34) {
        // Shut, and open again with a little puff.
        const tongue = pick(STOPS);
        const voiced = random() > 0.45;
        bits.push({ long: 0.045 + random() * 0.03, mouth: tongue, throat: voiced ? 0.1 : 0, pitch }, { long: voiced ? 0.012 : 0.034, mouth: tongue, throat: voiced ? 0.3 : 0, breath: 0.35, hiss: [tongue[1] * 1.9, voiced ? 0.08 : 0.16], pitch });
      } else if (way < 0.52) bits.push({ long: 0.055 + random() * 0.03, mouth: [260, 1_100 + random() * 500, 2_200], throat: 0.34, pitch });
      else if (way < 0.72) bits.push({ long: 0.06 + random() * 0.05, mouth, throat: random() > 0.6 ? 0.2 : 0, hiss: random() > 0.35 ? [5_600, 0.12] : [3_100, 0.15], pitch });
      else if (way < 0.88) bits.push({ long: 0.05, mouth: random() > 0.5 ? [310, 2_100, 2_800] : [350, 1_050, 1_700], throat: 0.55, pitch });
      bits.push({ long: ((strong ? 0.135 : 0.072) + random() * 0.045) * (last ? 1.6 : 1), mouth: next, throat: loud, pitch: last ? pitch + (rises ? 2.5 : -1.5) : pitch });
      // Most sit on the way to the next; some end on something.
      if (random() > 0.72) bits.push(random() > 0.5 ? { long: 0.05, mouth: [260, 1_300, 2_300], throat: 0.3, pitch } : { long: 0.05, mouth: next, throat: 0, hiss: [5_200, 0.09], pitch });
      if (!last && count > 8 && random() > 0.9) bits.push({ long: 0.16 + random() * 0.14, mouth: next, throat: 0, pitch });
      mouth = next;
    }
  }
  bits.push({ long: 0.09, mouth: bits[bits.length - 1]!.mouth, throat: 0, pitch: -4 });
  return voice(bits, high, random);
}

/** The throat and the mouth. */
function voice(bits: ReadonlyArray<Bit>, high: number, random: () => number): Sample {
  const rate = VOICE_RATE;
  const total = bits.reduce((sum, { long }) => sum + long, 0);
  const sample = new Float32Array(Math.ceil(total * rate));
  const base = 122 * high ** 1.55;
  // Who is smaller has a smaller mouth, too.
  const small = 0.9 + 0.17 * high;
  const wide = [70, 95, 150, 260];
  const state = Array.from({ length: 5 }, () => ({ a: 0, b: 0, c: 0, one: 0, two: 0 }));
  const tune = (index: number, hertz: number, width: number) => {
    const r = Math.exp((-Math.PI * width) / rate);
    const one = state[index]!;
    one.c = -r * r;
    one.b = 2 * r * Math.cos((2 * Math.PI * Math.min(hertz, rate * 0.46)) / rate);
    one.a = 1 - one.b - one.c;
  };
  const pass = (index: number, value: number): number => {
    const one = state[index]!;
    const out = one.a * value + one.b * one.one + one.c * one.two;
    one.two = one.one;
    one.one = out;
    return out;
  };
  // What there is now, always on its way to what the bit asks for: that is what makes it flow.
  let [f1, f2, f3, throat, breath, hiss, at, pitch] = [...bits[0]!.mouth, 0, 0, 0, 4_000, bits[0]!.pitch] as [number, number, number, number, number, number, number, number];
  let [index, left, phase, shake, soft] = [0, bits[0]!.long * rate, 0, 1, 0];
  const FRAME = 48;
  const near = (seconds: number) => 1 - Math.exp(-FRAME / rate / seconds);
  const [slow, quick, tune1] = [near(0.021), near(0.007), near(0.045)];
  let most = 0;
  let rough = Math.floor(random() * 1e9) + 1;
  for (let n = 0; n < sample.length; n++) {
    if (left-- <= 0 && index < bits.length - 1) left = bits[++index]!.long * rate;
    if (n % FRAME === 0) {
      const bit = bits[index]!;
      f1 += (bit.mouth[0] - f1) * slow;
      f2 += (bit.mouth[1] - f2) * slow;
      f3 += (bit.mouth[2] - f3) * slow;
      throat += (bit.throat - throat) * quick;
      breath += ((bit.breath ?? 0) - breath) * quick;
      hiss += ((bit.hiss?.[1] ?? 0) - hiss) * quick;
      if (bit.hiss) at = bit.hiss[0];
      pitch += (bit.pitch - pitch) * tune1;
      tune(0, f1 * small, wide[0]!);
      tune(1, f2 * small, wide[1]!);
      tune(2, f3 * small, wide[2]!);
      tune(3, 3_500 * small, wide[3]!);
      tune(4, at, 1_300);
    }
    phase += (base * 2 ** (pitch / 12) * shake) / rate;
    if (phase >= 1) {
      phase -= 1;
      shake = 1 + (random() - 0.5) * 0.016;
    }
    rough ^= rough << 13;
    rough ^= rough >>> 17;
    rough ^= rough << 5;
    const grain = rough / 2_147_483_648;
    // Open, and shut with a snap: the snap is what one hears.
    const open = phase / 0.62;
    const flow = open < 1 ? 2 * open - 3 * open * open : 0;
    soft += (flow * throat + grain * (breath * 0.22 + throat * (open < 1 ? 0.035 : 0.008)) - soft) * 0.62;
    const out = pass(3, pass(2, pass(1, pass(0, soft)))) + pass(4, grain) * hiss * 0.8;
    sample[n] = out;
    most = Math.max(most, Math.abs(out));
  }
  const tail = Math.min(sample.length, Math.floor(rate * 0.02));
  for (let n = 0; n < sample.length; n++) sample[n]! *= (0.9 / (most || 1)) * clamp((sample.length - n) / tail) * clamp(n / 60);
  return sample;
}
