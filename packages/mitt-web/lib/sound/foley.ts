import { clamp, dice, ease, lerp } from "../savers/field";
import type { Handiwork } from "../savers/noises";
import { craftOf, CRAFTS, CRAFT_KINDS, type Craft } from "./crafts";
import { band, bubbles, china, FOLEY_RATE, glass, hits, make, steel, TAU, under, type Hit, type Making, type Sample } from "./making";

// What things sound like when they are touched: cups, glasses, beans, milk
// and steam, worked out sample by sample from what they are made of. What
// rings has its own few tones that die away, what pours is a lot of small
// bubbles, and what is ground or shaken is a lot of small knocks.

/** How many of each there are, so that none is the same twice in a row. */
const KINDS: Readonly<Partial<Record<Handiwork, number>>> = { cup: 5, clink: 4, coin: 3, tamp: 2, knock: 3, ice: 2, chair: 3, wipe: 3, sip: 3, shake: 2, pour: 2, door: 2, ...CRAFT_KINDS };
export const kindsOf = (noise: Handiwork): number => KINDS[noise] ?? 1;
export const FOLEY = ["door", "cup", "clink", "coin", "chair", "sip", "shower", "grind", "tamp", "lock", "pump", "froth", "knock", "pour", "wipe", "ice", "whisk", "cream", "shake", "tram", "switch", "purr", ...CRAFTS] as const satisfies ReadonlyArray<Handiwork>;
export type Foley = (typeof FOLEY)[number];
const isCraft = (noise: Foley): noise is Craft => (CRAFTS as ReadonlyArray<Foley>).includes(noise);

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
  if (isCraft(noise)) return craftOf(noise, kind, { rate, random, grit, about });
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
