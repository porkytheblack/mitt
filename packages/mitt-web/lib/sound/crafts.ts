import { clamp, ease, lerp } from "../savers/field";
import type { Handiwork } from "../savers/noises";
import { band, hits, make, steel, TAU, under, type Hit, type Making, type Sample } from "./making";

// What the other trades sound like: out in the dark, where one hears only
// oneself, on the bridge of a ship, over a board with a knife, at a machine
// that writes, and at one that does as it is told.

export const CRAFTS = [
  "breath", "quindar", "drill", "latch", "tape", "crunch", "thud",
  "blip", "swoosh", "alarm", "warp", "engine",
  "slice", "chop", "pat", "torch", "bowl",
  "type", "ding", "zip", "crumple", "scratch", "feed", "fire", "tock",
  "keys", "click", "ping", "squeak", "plug",
] as const satisfies ReadonlyArray<Handiwork>;
export type Craft = (typeof CRAFTS)[number];
export const CRAFT_KINDS: Readonly<Partial<Record<Craft, number>>> = { breath: 2, quindar: 2, latch: 2, crunch: 4, thud: 2, blip: 8, slice: 3, chop: 4, pat: 3, type: 6, crumple: 2, scratch: 3, tock: 2, keys: 6, click: 2, squeak: 3 };

export interface Kit {
  readonly rate: number;
  readonly random: () => number;
  /** Rough noise, -1 to 1. */
  readonly grit: () => number;
  /** This, a little more or less. */
  readonly about: (value: number, by?: number) => number;
}

/** So that its end goes over into its beginning. */
function round(rate: number, long: number, seam: number): (raw: Sample) => Sample {
  const [length, over] = [Math.floor(long * rate), Math.floor(rate * seam)];
  return (raw) => {
    const all = raw.slice(0, length).map((value, index) => (index < over ? value * Math.sqrt(index / over) + raw[length + index]! * Math.sqrt(1 - index / over) : value));
    // Where both are the same, they come to more than either.
    const most = all.reduce((loudest, value) => Math.max(loudest, Math.abs(value)), 0);
    return all.map((value) => (value * 0.9) / (most || 1));
  };
}
const wood = (hertz: number, fade = 60): Hit["tones"] => [[hertz, 1, fade], [hertz * 2.1, 0.5, fade * 1.6], [hertz * 3.4, 0.3, fade * 2.2], [hertz * 0.42, 0.9, fade * 0.7]];

/** Small tunes of a machine that wants to be noticed: hertz, and when. */
const BLIPS: ReadonlyArray<ReadonlyArray<readonly [hertz: number, at: number, long: number]>> = [
  [[1_320, 0, 0.05], [1_760, 0.07, 0.06]],
  [[990, 0, 0.09]],
  [[1_480, 0, 0.03], [1_480, 0.06, 0.03], [1_480, 0.12, 0.03]],
  [[1_760, 0, 0.05], [1_320, 0.06, 0.05], [1_980, 0.12, 0.08]],
  [[660, 0, 0.12], [880, 0.14, 0.16]],
  [[2_200, 0, 0.025], [1_650, 0.04, 0.025], [2_200, 0.08, 0.025], [1_650, 0.12, 0.025]],
  [[1_175, 0, 0.07], [1_175, 0.11, 0.12]],
  [[784, 0, 0.06], [988, 0.07, 0.06], [1_175, 0.14, 0.06], [1_568, 0.21, 0.12]],
];

export function craftOf(noise: Craft, kind: number, { rate, random, grit, about }: Kit): Making {
  switch (noise) {
    case "breath": {
      // In a helmet, by way of a valve: in goes higher than out.
      const [throat, hiss, box] = [band(rate, kind ? 620 : 1_150, 1.1), band(rate, kind ? 1_500 : 2_700, 0.8), under(rate, 3_400)];
      const long = kind ? 1.9 : 1.5;
      return make(long, rate, (t) => {
        const share = t / long;
        const swell = kind ? ease(share, 0, 0.12) * (1 - share) ** 1.3 : Math.sin(share ** 0.8 * Math.PI) ** 1.1;
        const flap = 0.85 + 0.15 * Math.sin(TAU * (kind ? 23 : 34) * t);
        const click = t < 0.02 ? Math.exp(-t * 300) * 0.7 : 0;
        return box(throat(grit(), kind ? 700 - share * 220 : 900 + share * 500) + hiss(grit()) * (kind ? 0.3 : 0.55)) * swell * flap + grit() * click * 0.4;
      });
    }
    case "quindar": {
      // Somebody lets go of the button, or presses it.
      const hertz = kind ? 2_475 : 2_525;
      const air = band(rate, 1_800, 0.6);
      return make(0.34, rate, (t) => Math.sin(TAU * hertz * t) * ease(t, 0, 0.01) * (1 - ease(t, 0.24, 0.25)) * 0.8 + air(grit()) * 0.22 * (1 - ease(t, 0.26, 0.33)));
    }
    case "drill": {
      const [gear, box] = [band(rate, 1_900, 1.8), under(rate, 2_400)];
      const long = 1.9;
      let phase = 0;
      return make(long, rate, (t) => {
        const runs = ease(t, 0, 0.35) * (1 - ease(t, long - 0.22, long));
        // Near the end the bolt is home, and it only rattles.
        const home = t > 1.25 && t < 1.68;
        phase += (lerp(60, 340, runs) * (home ? 0.72 : 1)) / rate;
        const teeth = Math.sin(TAU * phase) * 0.6 + Math.sin(TAU * phase * 3.02) * 0.3 + (phase % 1 < 0.2 ? 0.5 : -0.1);
        const slip = home ? Math.exp(-((t * 17) % 1) * 9) : 0;
        return box(teeth * runs * 0.7 + gear(grit()) * runs * 0.5 + grit() * slip * 0.9 + Math.sin(TAU * 190 * t) * slip);
      });
    }
    case "latch":
      return hits(rate, 0.5, [{ at: 0, loud: 0.5, tones: steel(about(720), 50), click: 0.7 }, { at: about(0.085, 0.2), loud: 1, tones: steel(about(kind ? 330 : 440), 26), click: 0.9 }, { at: 0.09, loud: 1, tones: [[about(105), 1, 30]] }], grit);
    case "tape": {
      const [rip, back] = [band(rate, 2_900, 0.6), band(rate, 1_100, 1.5)];
      let tear = 0;
      return make(0.85, rate, (t) => {
        if (Math.abs(grit()) < (300 + t * 900) / rate) tear = 0.5 + random() * 0.5;
        tear *= 0.975;
        return (rip(grit(), 1_900 + t * 2_600) + back(grit()) * 0.6) * (0.25 + tear) * ease(t, 0, 0.04) * (1 - ease(t, 0.76, 0.85));
      });
    }
    case "crunch": {
      // Dust that nobody ever stepped on.
      const [grain, low] = [band(rate, about(1_450, 0.2), 0.7), under(rate, 260)];
      const long = about(0.36, 0.15);
      let crumb = 0;
      return make(long, rate, (t) => {
        if (Math.abs(grit()) < 700 / rate) crumb = random();
        crumb *= 0.982;
        const press = Math.exp(-(((t - 0.05) / 0.045) ** 2)) + 0.7 * Math.exp(-(((t - 0.19) / 0.07) ** 2));
        return (grain(grit()) * (0.3 + crumb * 1.5) + low(grit()) * 3.2) * press;
      });
    }
    case "thud": {
      const [body, low] = [under(rate, kind ? 420 : 240), about(kind ? 70 : 46)];
      return make(0.9, rate, (t) => (Math.sin(TAU * (low * t + 2.2 * (1 - Math.exp(-t * 26)))) + body(grit()) * 2.4 * Math.exp(-t * 9)) * Math.exp(-t * 6) * ease(t, 0, 0.004));
    }

    case "blip": {
      const tune = BLIPS[kind % BLIPS.length]!;
      const long = Math.max(...tune.map(([, at, lasts]) => at + lasts)) + 0.12;
      return make(long, rate, (t) => tune.reduce((sum, [hertz, at, lasts]) => {
        const into = t - at;
        if (into < 0 || into > lasts + 0.1) return sum;
        const on = ease(into, 0, 0.004) * (into > lasts ? Math.exp(-(into - lasts) * 60) : 1);
        return sum + (Math.sin(TAU * hertz * into) + 0.22 * Math.sin(TAU * hertz * 2 * into)) * on;
      }, 0));
    }
    case "swoosh": {
      // Two halves of a door, by air.
      const [rush, rail] = [band(rate, 1_600, 0.7), under(rate, 300)];
      const long = 0.8;
      return make(long, rate, (t) => {
        const move = Math.sin(clamp(t / 0.62) * Math.PI) ** 0.8;
        const stop = t > 0.6 ? Math.exp(-(t - 0.6) * 38) : 0;
        return rush(grit(), 900 + 2_600 * ease(t, 0, 0.5)) * move + rail(grit()) * move * 1.4 + Math.sin(TAU * 92 * t) * stop * 0.9 + (t < 0.05 ? rush(grit(), 3_000) * 0.8 : 0);
      });
    }
    case "alarm": {
      const box = under(rate, 1_500);
      let phase = 0;
      return make(1.7, rate, (t) => {
        const part = (t % 0.85) / 0.85;
        phase += lerp(420, 640, ease(part, 0, 0.7)) / rate;
        return box(Math.sin(TAU * phase) + 0.4 * Math.sin(TAU * phase * 2) + 0.2 * Math.sin(TAU * phase * 3)) * ease(part, 0, 0.06) * (1 - ease(part, 0.72, 0.95));
      });
    }
    case "warp": {
      const [rush, deep] = [band(rate, 600, 0.6), under(rate, 150)];
      const long = 5;
      let [one, two] = [0, 0];
      return make(long, rate, (t) => {
        // It gathers, it goes, and it is gone.
        const up = ease(t, 0, 2.1);
        const go = Math.exp(-(((t - 2.25) / 0.34) ** 2));
        const after = t > 2.2 ? Math.exp(-(t - 2.2) * 1.3) : up * 0.6;
        one += lerp(54, 330, up ** 2) / rate;
        two += lerp(81, 497, up ** 2) / rate;
        return (Math.sin(TAU * one) * 0.6 + Math.sin(TAU * two) * 0.4) * (t < 2.3 ? up * (1 - go * 0.5) : Math.exp(-(t - 2.3) * 5)) + rush(grit(), 260 + 3_600 * go + 700 * up) * (0.5 * up * after + go * 1.5) + deep(grit()) * 3.4 * after * ease(t, 1.2, 2.2);
      });
    }
    case "engine": {
      // Somewhere under the floor. Whole numbers of turns, so that it joins up.
      const long = 8;
      const [low, vent] = [under(rate, 120), band(rate, 520, 0.6)];
      const turns = [[48, 1], [48.125, 0.7], [72, 0.5], [96.25, 0.5]] as const;
      return make(long + 0.5, rate, (t) => turns.reduce((sum, [hertz, much]) => sum + Math.sin(TAU * hertz * t) * much, 0) * (0.8 + 0.2 * Math.sin((TAU * t) / 4)) + low(grit()) * 3 + vent(grit()) * 0.32, round(rate, long, 0.4));
    }

    case "slice": {
      // A long blade, drawn once.
      const [edge, flesh] = [band(rate, about(3_600, 0.15), 1.2), under(rate, 900)];
      const long = about(0.34, 0.15);
      return make(long, rate, (t) => {
        const draw = Math.sin((t / long) * Math.PI) ** 1.5;
        return edge(grit(), 2_600 + 2_600 * (t / long)) * draw + flesh(grit()) * draw * 1.2 + (t > long - 0.06 ? Math.sin(TAU * 310 * t) * Math.exp(-(t - long + 0.06) * 90) * 0.6 : 0);
      });
    }
    case "chop":
      return hits(rate, 0.24, [{ at: 0, loud: 1, tones: wood(about(410, 0.12), 64), click: 0.6 }, { at: 0.001, loud: 0.18, tones: [[about(4_200), 1, 60], [about(6_300), 0.6, 80]] }], grit);
    case "pat": {
      const [palm, grain] = [under(rate, about(520, 0.2)), band(rate, 2_300, 0.8)];
      return make(0.2, rate, (t) => (palm(grit()) * 2.6 + grain(grit()) * 0.22) * Math.exp(-(((t - 0.045) / 0.034) ** 2)));
    }
    case "torch": {
      const [roar, hiss, low] = [band(rate, 900, 0.5), band(rate, 4_600, 0.7), under(rate, 200)];
      const long = 3;
      let flick = 1;
      return make(long, rate, (t) => {
        if (Math.abs(grit()) < 30 / rate) flick = 0.65 + random() * 0.5;
        const on = ease(t, 0.12, 0.2) * (1 - ease(t, long - 0.25, long - 0.05));
        const pop = t > 0.11 && t < 0.4 ? Math.exp(-(t - 0.11) * 26) * 1.6 : 0;
        return (roar(grit()) * flick + hiss(grit()) * 0.5) * on + low(grit()) * (on * 2 * flick + pop * 3) + (t < 0.09 ? hiss(grit()) * 0.4 : 0);
      });
    }
    case "bowl":
      return hits(rate, 5, [{ at: 0, loud: 1, tones: [[312, 1, 1.1], [313.4, 0.7, 1], [861, 0.5, 1.9], [1_640, 0.22, 3], [2_610, 0.1, 5]], click: 0.1 }], grit);

    case "type": {
      // The lever, the letter on the paper, and what falls back.
      const hard = about(1, 0.2);
      return hits(rate, 0.24, [
        { at: 0, loud: 0.34, tones: [[about(520), 1, 120], [about(1_700), 0.5, 180]], click: 0.4 },
        { at: 0.024, loud: hard, tones: [[about(1_250), 0.7, 90], [about(2_900), 0.6, 130], [about(4_700), 0.4, 170], [about(180), 1, 70]], click: 1.4 },
        { at: about(0.092, 0.15), loud: 0.26, tones: [[about(900), 1, 130], [about(2_300), 0.6, 160]], click: 0.5 },
      ], grit);
    }
    case "ding":
      return hits(rate, 1.8, [{ at: 0, loud: 1, tones: [[2_637, 1, 3.2], [2_644, 0.5, 3], [7_100, 0.3, 8], [5_230, 0.24, 7]], click: 0.2 }], grit);
    case "zip": {
      // Back to where a line begins, over all the teeth there are.
      const teeth: Hit[] = Array.from({ length: 26 }, (_, tooth) => ({ at: 0.03 + (tooth / 26) ** 0.85 * 0.42, loud: 0.3 + random() * 0.25, tones: [[about(1_900), 1, 260], [about(3_300), 0.6, 300]], click: 0.8 }));
      const slide = band(rate, 1_300, 0.8);
      return hits(rate, 0.8, [...teeth, { at: 0.5, loud: 1, tones: steel(360, 40), click: 1 }, { at: 0.5, loud: 1, tones: [[140, 1, 36]] }], grit, (t) => slide(grit(), 900 + t * 2_400) * 0.5 * Math.sin(clamp(t / 0.5) * Math.PI));
    }
    case "crumple": {
      const sheet = band(rate, 3_200, 0.5);
      const long = 0.9;
      let fold = 0;
      return make(long, rate, (t) => {
        const press = 0.35 + Math.max(0, Math.sin(t * 13)) * 0.65;
        if (Math.abs(grit()) < (420 * press) / rate) fold = random() ** 2 * 1.4;
        fold *= 0.968;
        return sheet(grit(), 2_300 + fold * 3_200) * (0.08 + fold) * ease(t, 0, 0.03) * (1 - ease(t, 0.7, long));
      });
    }
    case "scratch": {
      const [nib, desk] = [band(rate, about(4_300, 0.1), 1), under(rate, 500)];
      const long = about(0.42, 0.25);
      return make(long, rate, (t) => {
        const stroke = Math.abs(Math.sin(t * about(26, 0) + kind)) ** 0.7;
        return (nib(grit(), 3_300 + stroke * 1_800) * stroke + desk(grit()) * stroke * 0.7) * Math.sin(clamp(t / long) * Math.PI) ** 0.4;
      });
    }
    case "feed":
      return hits(rate, 0.62, Array.from({ length: 9 }, (_, one) => ({ at: 0.02 + one * about(0.058, 0.12), loud: 0.5 + random() * 0.4, tones: [[about(1_500), 1, 150], [about(420), 0.8, 110]], click: 0.8 })), grit);
    case "fire": {
      const long = 9;
      const [breath, snap, low] = [band(rate, 420, 0.4), band(rate, 2_600, 1.2), under(rate, 130)];
      let [crack, high] = [0, 0.5];
      return make(long + 0.5, rate, (t) => {
        if (Math.abs(grit()) < (Math.sin(t * 1.9) + Math.sin(t * 3.1) > 0.7 ? 20 : 5) / rate) [crack, high] = [random() ** 2 + 0.1, random()];
        crack *= 0.9935 - high * 0.012;
        return breath(grit()) * (0.36 + 0.1 * Math.sin((TAU * t) / 4.5)) + snap(grit(), 1_200 + high * 3_600) * crack * 2.6 + low(grit()) * 1.3;
      }, round(rate, long, 0.4));
    }
    case "tock":
      return hits(rate, 0.16, [{ at: 0, loud: 1, tones: [[kind ? 1_150 : 1_480, 1, 110], [kind ? 2_700 : 3_300, 0.5, 160], [310, 0.5, 90]], click: 0.6 }], grit);

    case "keys": {
      // Down, and up again: plastic on plastic, on a plate of steel.
      const low = about(kind === 5 ? 210 : 330, 0.12);
      return hits(rate, 0.2, [
        { at: 0, loud: 1, tones: [[low, 1, 95], [low * 3.1, 0.5, 140], [about(2_400), 0.36, 200], [about(3_900), 0.24, 260]], click: 0.8 },
        { at: about(kind === 5 ? 0.11 : 0.078, 0.25), loud: 0.34, tones: [[low * 1.5, 1, 130], [about(3_100), 0.5, 230]], click: 0.6 },
      ], grit);
    }
    case "click":
      return hits(rate, 0.16, [{ at: 0, loud: 1, tones: [[2_900, 1, 300], [1_300, 0.6, 220]], click: 0.6 }, { at: kind ? 0.05 : 0.085, loud: 0.6, tones: [[3_500, 1, 340], [1_600, 0.5, 260]], click: 0.4 }], grit);
    case "ping":
      return hits(rate, 1.1, [[0, 1_047], [0.11, 1_568]].map(([at, hertz]) => ({ at: at!, loud: 1, tones: [[hertz!, 1, 7], [hertz! * 2, 0.3, 12], [hertz! * 3.01, 0.1, 20]], click: 0.05 })), grit);
    case "squeak": {
      // Air goes through a duck, and back.
      const nose = band(rate, 2_300, 2.4);
      let phase = 0;
      const top = about(kind === 2 ? 1_050 : 880, 0.1);
      return make(0.42, rate, (t) => {
        const out = t < 0.22;
        const share = out ? t / 0.22 : (t - 0.22) / 0.2;
        phase += (out ? lerp(top * 0.8, top * 1.25, Math.sin(share * Math.PI)) : lerp(top * 0.95, top * 0.62, share)) / rate;
        const reed = (phase % 1) * 2 - 1;
        return (nose(reed * 0.8 + grit() * 0.3) + reed * 0.16) * Math.sin(clamp(share) * Math.PI) ** 0.6 * (out ? 1 : 0.5);
      });
    }
    case "plug":
      return hits(rate, 0.3, [{ at: 0, loud: 0.5, tones: [[900, 1, 120], [2_100, 0.6, 180]], click: 0.8 }, { at: 0.06, loud: 1, tones: [[260, 1, 70], [1_400, 0.6, 130]], click: 1 }], grit, (t) => (t < 0.06 ? grit() * 0.12 : 0));
  }
}
