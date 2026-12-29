import { clamp, ease, hash, mix, paint, paints, rough, wrap, type Field, type Paint } from "../field";
import { letters } from "../letters";
import type { Hour } from "../light";
import type { Noise } from "../noises";
import { bridged, WINDOW, type Land } from "./lands";

// What there is along the line, besides the country: on the hills a castle, a
// dragon asleep or a snail with a house on it; close by a station, a crossing,
// somebody on a bicycle who wants to know who is faster.

const INK = paint("#1c1826");
const WARM = paint("#ffd98a");
const CLOTHES = paints("#d9574a", "#4a78bf", "#e8b84a", "#5a9c6c", "#8a63b0", "#ececec");
const SKINS = paints("#e8b48c", "#8a5a3c", "#f3cba6", "#5d3b2a", "#d39a70");

// ── On the hills ─────────────────────────────────────────────────────────

export interface Seen {
  readonly t: number;
  readonly seed: number;
  readonly hour: Hour;
}
type Wonder = (field: Field, x: number, y: number, seen: Seen) => void;
/** Colours as they are at this hour, at the distance of the hills. */
const airy = ({ hour }: Seen) => (hex: string): Paint => mix(paint(hex), mix(hour.air, hour.wash, 0.55), clamp(0.14 + hour.share));

const castle: Wonder = (field, x, y, seen) => {
  const ink = airy(seen);
  for (let row = 0; row < 34; row++) field.run(x - 26 - row * 0.7 + rough(row / 4, seen.seed) * 8, x + 28 + row * 0.6 - rough(row / 5, seen.seed + 1) * 8, y - 22 + row, row < 3 ? ink("#a9b48a") : hash(row, 3) > 0.5 ? ink("#8a8290") : ink("#756d7e"));
  const [wall, shade, roof] = [ink("#e6dfd2"), ink("#b9afae"), ink("#4a6a9a")];
  for (const [dx, wide, tall] of [[-22, 9, 26], [-12, 26, 17], [-5, 10, 38], [13, 9, 30], [21, 6, 20]] as const) {
    field.rect(x + dx, y - 22 - tall, wide, tall + 4, wall);
    field.rect(x + dx + wide - 3, y - 22 - tall, 3, tall + 4, shade);
    if (wide < 12) for (let row = 0; row < wide + 4; row++) field.run(x + dx + wide / 2 - row * 0.5 - 1, x + dx + wide / 2 + row * 0.5, y - 22 - tall - wide - 4 + row, roof);
    else for (let notch = 0; notch < wide; notch += 4) field.rect(x + dx + notch, y - 24 - tall, 2, 2, wall);
    for (let row = 0; row < tall - 6; row += 8) {
      field.rect(x + dx + wide / 2 - 1, y - 17 - tall + row, 2, 3, seen.hour.night > 0.3 ? WARM : shade);
    }
    if (tall > 25) {
      const top = y - 22 - tall - wide - 4;
      field.rect(x + dx + wide / 2, top - 6, 1, 6, shade);
      for (let wave = 0; wave < 7; wave++) field.rect(x + dx + wide / 2 + 1 + wave, top - 6 + Math.sin(seen.t * 5 + wave) * 0.8, 1, 3, ink("#e0503f"));
    }
  }
  field.rect(x - 2, y - 27, 6, 8, ink("#5a4038"));
};

/** It was there before the line was, and nobody has liked to wake it. */
const dragon: Wonder = (field, x, y, seen) => {
  const ink = airy(seen);
  const breath = Math.sin(seen.t * 0.9);
  const [body, light, shade] = [ink("#4f9a78"), ink("#8fd09c"), ink("#33705c")];
  for (let part = 0; part < 26; part++) {
    const share = part / 25;
    const r = 4 + Math.sin(share * Math.PI) * 13 + breath * Math.sin(share * Math.PI) * 1.4;
    field.disc(x - 34 + share * 62, y + 2 - r * 0.6, r, body);
    if (part % 3 === 0) field.shape([[x - 37 + share * 62, y + 4 - r * 1.6], [x - 31 + share * 62, y + 4 - r * 1.6], [x - 35 + share * 62, y - 2 - r * 1.8]], ink("#e8b04a"));
  }
  for (let scale = 0; scale < 34; scale++) field.put(x - 24 + hash(scale, 1) * 46, y - 4 - hash(scale, 2) * 11, scale % 2 ? light : shade);
  for (let part = 0; part < 15; part++) field.disc(x + 28 + part * 1.7, y - 3 + part * 0.36, 5 - part * 0.12, body);
  field.oval(x + 57, y + 2, 9, 5, body);
  field.rect(x + 53, y - 1, 6, 1, INK);
  field.shape([[x + 48, y - 2], [x + 52, y - 3], [x + 44, y - 9]], light);
  for (let part = 0; part < 24; part++) field.disc(x - 36 - part * 1.2, y + 2 - Math.sin(part / 5) * 5, 4 - part * 0.13, body);
  for (let puff = 0; puff < 5; puff++) {
    const age = wrap(seen.t * 0.22 + puff / 5, 1);
    for (let dot = 0; dot < 8; dot++) field.tint(x + 66 + age * 13 + Math.cos(dot) * age * 5, y - 2 - age * 32 + Math.sin(dot) * age * 5, paint("#f6f0ee"), 0.7 * (1 - age));
  }
  letters(field, "Z", x + 62 + Math.sin(seen.t) * 3, y - 17 - wrap(seen.t * 4, 18), ink("#f4ffe8"));
};

/** Somebody has built a glove as high as a church. Nobody will say who. */
const monument: Wonder = (field, x, y, seen) => {
  const ink = airy(seen);
  const [stone, light, shade] = [ink("#c9c0b2"), ink("#eee6d6"), ink("#948a86")];
  field.rect(x - 21, y - 6, 43, 14, shade);
  field.rect(x - 21, y - 6, 43, 2, light);
  for (let finger = 0; finger < 4; finger++) {
    const at = x - 17 + finger * 10;
    field.rect(at, y - 20, 6, 15, stone);
    field.rect(at, y - 20, 1, 15, light);
    field.rect(at + 5, y - 20, 1, 15, shade);
  }
  field.oval(x, y - 34, 20, 17, stone);
  field.oval(x - 5, y - 39, 11, 9, light);
  field.oval(x, y - 34, 17, 14, stone);
  field.rect(x - 14, y - 58, 29, 11, light);
  for (let rib = 0; rib < 7; rib++) field.rect(x - 12 + rib * 4, y - 57, 1, 9, shade);
  for (const eye of [-7, 5]) field.rect(x + eye, y - 38, 3, 6, INK);
  field.rect(x - 2, y - 29, 5, 1, INK);
  for (let bird = 0; bird < 3; bird++) field.rect(x - 9 + bird * 8, y - 60, 3, 2, ink("#4a4658"));
  for (let ivy = 0; ivy < 24; ivy++) field.rect(x - 19 + hash(ivy, 1) * 13, y - 28 + hash(ivy, 2) * 28, 2, 2, ink("#5f9a58"));
};

const fair: Wonder = (field, x, y, seen) => {
  const ink = airy(seen);
  const { t, hour } = seen;
  const lit = (colour: Paint) => (hour.night > 0.3 ? colour : mix(colour, hour.air, 0.2));
  field.line(x, y - 36, x - 15, y + 3, ink("#8a93a5"), 2);
  field.line(x, y - 36, x + 15, y + 3, ink("#8a93a5"), 2);
  field.ring(x, y - 36, 30, ink("#d9dee6"), 2);
  for (let spoke = 0; spoke < 10; spoke++) {
    const angle = t * 0.16 + (spoke / 10) * Math.PI * 2;
    const [cx, cy] = [x + Math.cos(angle) * 30, y - 36 + Math.sin(angle) * 30];
    field.line(x, y - 36, cx, cy, ink("#b9c2d0"));
    const colour = lit(CLOTHES[spoke % 5]!);
    field.rect(cx - 3, cy + 1, 7, 4, colour);
    field.run(cx - 3, cx + 3, cy - 1, colour);
    if (hour.night > 0.3) field.glow(cx, cy, 8, colour, 0.6);
  }
  for (const [dx, colour] of [[-52, "#d8483a"], [44, "#4a78bf"]] as const) {
    for (let row = 0; row < 13; row++) for (let at = -row - 5; at <= row + 5; at++) field.put(x + dx + at, y - 24 + row, Math.floor((at + 40) / 4) % 2 ? ink(colour) : ink("#fff6e4"));
    field.rect(x + dx - 16, y - 11, 33, 14, ink(colour));
    for (let stripe = -14; stripe < 16; stripe += 8) field.rect(x + dx + stripe, y - 11, 4, 14, ink("#fff6e4"));
    field.rect(x + dx - 2, y - 7, 5, 10, hour.night > 0.3 ? WARM : INK);
    field.rect(x + dx, y - 31, 1, 7, INK);
    field.rect(x + dx + 1, y - 31, 5, 3, lit(paint("#ffd34d")));
  }
};

/** On its way since the spring. Smoke comes from its chimney. */
const snail: Wonder = (field, x, y, seen) => {
  const ink = airy(seen);
  const crawl = Math.sin(seen.t * 0.7) * 2;
  field.oval(x + 4, y + 1, 34 + crawl, 5, ink("#e0b88a"));
  field.rect(x - 34, y + 3, 70, 3, ink("#b98a64"));
  for (let part = 0; part < 14; part++) field.disc(x + 30 + part * 0.7 + crawl, y - part * 1.4, 5 - part * 0.08, ink("#e0b88a"));
  for (const [dx, high] of [[38, 30], [44, 27]] as const) {
    field.line(x + dx + crawl, y - 18, x + dx + 4 + Math.sin(seen.t * 1.3 + dx) * 2 + crawl, y - high, ink("#e0b88a"));
    field.disc(x + dx + 4 + Math.sin(seen.t * 1.3 + dx) * 2 + crawl, y - high, 1.6, INK);
  }
  const [shell, light, shade] = [ink("#c9604a"), ink("#f0a070"), ink("#8f3f3a")];
  field.disc(x - 3, y - 19, 21, shell);
  for (let turn = 0; turn < 150; turn++) {
    const angle = turn / 9;
    field.disc(x - 3 + Math.cos(angle) * (20 - turn * 0.13), y - 19 + Math.sin(angle) * (20 - turn * 0.13), 0.7, turn % 50 < 26 ? light : shade);
  }
  field.rect(x - 11, y - 52, 18, 13, ink("#f2e3c6"));
  field.run(x - 13, x + 9, y - 53, ink("#455268"));
  for (let row = 0; row < 8; row++) field.run(x - 3 - row * 1.4, x - 1 + row * 1.4, y - 61 + row, ink("#5b6c86"));
  for (const pane of [-8, 0]) field.rect(x + pane, y - 48, 4, 4, seen.hour.night > 0.25 ? WARM : ink("#7a93b4"));
  field.rect(x + 3, y - 64, 3, 7, ink("#8a5a44"));
  for (let puff = 0; puff < 4; puff++) {
    const age = wrap(seen.t * 0.24 + puff / 4, 1);
    field.disc(x + 4 - age * 13, y - 66 - age * 17, 1 + age * 3, mix(ink("#f6f0ee"), seen.hour.sky[1], age));
  }
};

const stones: Wonder = (field, x, y, seen) => {
  const ink = airy(seen);
  for (const [dx, tall, up] of [[-38, 19, 0], [-25, 24, -3], [-6, 25, -5], [13, 24, -4], [30, 20, -1]] as const) {
    field.rect(x + dx, y - tall + up, 8, tall + 4, ink("#9a968e"));
    field.rect(x + dx, y - tall + up, 2, tall + 4, ink("#c9c5b8"));
    field.rect(x + dx + 6, y - tall + up, 2, tall + 4, ink("#6d6a6a"));
  }
  field.rect(x - 27, y - 32, 31, 6, ink("#a9a59c"));
  field.rect(x - 8, y - 34, 31, 6, ink("#b9b5aa"));
  // At night they are not only stones.
  const { night } = seen.hour;
  if (night < 0.4) return;
  const glow = paint("#7dffd0");
  for (let rune = 0; rune < 5; rune++) if (Math.sin(seen.t * 0.8 + rune * 1.3) > -0.2) {
    const at = x + [-35, -22, -3, 16, 33][rune]!;
    field.rect(at, y - 14, 3, 1, glow);
    field.rect(at + 1, y - 16, 1, 6, glow);
    field.glow(at + 1, y - 13, 14, glow, 0.5 * night);
  }
  for (let fly = 0; fly < 12; fly++) field.put(x + Math.sin(seen.t * 0.4 + fly * 2.1) * 40, y - 24 + Math.sin(seen.t * 0.7 + fly) * 17, glow);
};

/** They listen, day and night, for somebody to say something. */
const dishes: Wonder = (field, x, y, seen) => {
  const ink = airy(seen);
  for (const [dx, r] of [[-44, 12], [0, 18], [46, 13]] as const) {
    const lean = Math.sin(seen.t * 0.07 + dx) * 0.6 - 0.9;
    const [cx, cy] = [x + dx, y - r * 1.5];
    field.line(cx, cy, cx - r * 0.5, y + 3, ink("#8a93a5"), 2);
    field.line(cx, cy, cx + r * 0.5, y + 3, ink("#8a93a5"), 2);
    const [ux, uy] = [Math.cos(lean), Math.sin(lean)];
    for (let across = -r; across <= r; across += 0.5) {
      const deep = (1 - (across / r) ** 2) * r * 0.42;
      for (let step = 0; step < deep; step += 0.7) field.put(cx - uy * across - ux * step + ux * 3, cy + ux * across - uy * step + uy * 3, step < 1 ? ink("#ffffff") : ink("#d3dae4"));
    }
    field.line(cx, cy, cx + ux * r * 0.8, cy + uy * r * 0.8, ink("#8a93a5"));
    const say = wrap(seen.t * 0.5 + dx, 1);
    if (Math.sin(seen.t * 0.6 + dx) > 0.2) for (let dot = -5; dot < 6; dot++) field.tint(cx + ux * (r + say * 26) - uy * dot * (1 + say), cy + uy * (r + say * 26) + ux * dot * (1 + say), paint("#a5f0ff"), 0.8 * (1 - say));
    if (Math.sin(seen.t * 3 + dx) > 0) field.rect(cx + ux * r * 0.8, cy + uy * r * 0.8, 2, 2, paint("#ff5a5a"));
  }
};

const aqueduct: Wonder = (field, x, y, seen) => {
  const ink = airy(seen);
  const [stone, light, shade] = [ink("#d9c4a0"), ink("#f2e2c0"), ink("#a88e72")];
  for (let dx = -84; dx < 84; dx++) for (let row = 0; row < 48; row++) {
    const low = row > 20;
    const [every, half] = low ? [28, 10] : [14, 5];
    const across = wrap(dx + 84, every) - every / 2;
    const within = Math.abs(across) < half && row - (low ? 20 : 3) > 4 + half - Math.sqrt(Math.max(0, half * half - across * across));
    if (within && (low || row < 20)) continue;
    field.put(x + dx, y - 44 + row, row < 2 || row === 20 ? light : hash(dx >> 2, row >> 2) > 0.7 ? shade : stone);
  }
  for (let dx = -84; dx < 84; dx += 2) if (Math.sin(seen.t * 3 + dx) > 0.2) field.put(x + dx, y - 45, ink("#9adcf0"));
  for (let row = 0; row < 40; row++) for (let dx = 0; dx < 4; dx++) if (hash(dx, Math.floor(row - seen.t * 30)) > 0.4) field.put(x + 84 + dx + row * 0.05, y - 43 + row, ink("#d6f6ff"));
};

export const WONDERS: ReadonlyArray<Wonder> = [castle, dragon, monument, fair, snail, stones, dishes, aqueduct];

// ── Close by ─────────────────────────────────────────────────────────────

export interface By extends Seen {
  readonly rail: number;
  /** How long this has been in sight, and how fast the train is. */
  readonly speed: number;
  /** Colours as they are at this hour. */
  readonly wash: (colour: Paint) => Paint;
  readonly beat: number;
}
export interface Wayside {
  readonly id: "station" | "tunnel" | "race" | "viaduct" | "crossing" | "balloons" | "herd" | "river" | "walkers" | "whale" | "airship";
  /** How long it is, in cells of track. */
  readonly long: number;
  readonly suits: (land: Land) => boolean;
  /** What is heard of it now and then. */
  readonly noise: Noise;
  /** Behind the train, and in front of it. `x` is where it begins. */
  readonly behind?: (field: Field, x: number, by: By) => void;
  readonly before?: (field: Field, x: number, by: By) => void;
}

/** Somebody seen from the platform side. */
function person(field: Field, x: number, y: number, seed: number, t: number, wash: (colour: Paint) => Paint, wave = true): void {
  const [shirt, skin] = [wash(CLOTHES[Math.floor(hash(seed, 1) * 6)]!), wash(SKINS[Math.floor(hash(seed, 2) * 5)]!)];
  const small = hash(seed, 3) > 0.75 ? 3 : 0;
  const top = y - 17 + small;
  field.rect(x, top + 6, 6, 7 - small * 0.6, shirt);
  field.rect(x + 1, top + 1, 4, 5, skin);
  field.rect(x + 1, top, 4, 2, wash(mix(paint("#2c1f1a"), paint("#d9a14a"), hash(seed, 4))));
  if (hash(seed, 5) > 0.7) field.rect(x, top - 1, 6, 2, wash(CLOTHES[Math.floor(hash(seed, 6) * 6)]!));
  field.rect(x + 1, y - 5, 1, 5, wash(INK));
  field.rect(x + 4, y - 5, 1, 5, wash(INK));
  if (wave && hash(seed, 7) > 0.35) {
    const up = Math.sin(t * 9 + seed) * 2;
    field.line(x + 5, top + 7, x + 8 + up * 0.5, top, shirt);
    field.put(x + 8 + up * 0.5, top - 1, skin);
    if (hash(seed, 8) > 0.6) field.rect(x + 8 + up * 0.5, top - 5, 4, 4, wash(paint("#ffffff")));
  } else field.rect(x + 6, top + 7, 1, 4, shirt);
}

const [FIRST, SECOND] = [
  ["LITTLE", "UPPER", "LOWER", "GREAT", "OLD", "FAR", "NEARLY", "ST", "LONG", "PORT", "MOUNT", "EAST"],
  ["PLUM", "NOWHERE", "BUTTON", "MARROW", "TICKING", "THIMBLE", "PATIENCE", "KETTLE", "MITTEN", "OWLS", "PUDDLE", "ELSEWHERE", "SUPPER"],
] as const;
export const nameOf = (seed: number): string => `${FIRST[Math.floor(hash(seed, 1) * FIRST.length)]!} ${SECOND[Math.floor(hash(seed, 2) * SECOND.length)]!}`;

const station: Wayside = {
  id: "station",
  long: 470,
  suits: (land) => !bridged(land),
  noise: "bell",
  behind: (field, x, { rail, seed, t, wash, hour }) => {
    const look = Math.floor(hash(seed, 9) * 3);
    const [wall, trim, roof] = [paints("#b8604a", "#f2e3c6", "#4a5a6a"), paints("#e8d8b4", "#8a5a44", "#9a4a3c"), paints("#7a9aa0", "#f6f0e2", "#3f5560")][look]!.map(wash) as [Paint, Paint, Paint];
    const lit = hour.night > 0.25;
    // The house, higher than the coaches, with a clock that is right.
    const [left, top] = [x + 150, rail - 92];
    field.rect(left, top, 130, 94, wall);
    for (let row = 0; row < 94; row += 6) for (let brick = row % 12 ? 0 : 5; brick < 130; brick += 11) field.put(left + brick, top + row, mix(wall, INK, 0.25));
    for (let row = 0; row < 13; row++) field.run(left - 6 + row, left + 135 - row, top - row, roof);
    field.rect(left - 6, top, 142, 2, trim);
    for (let pane = 0; pane < 7; pane++) {
      if (pane === 3) continue;
      field.rect(left + 8 + pane * 17, top + 9, 11, 17, trim);
      field.rect(left + 9 + pane * 17, top + 10, 9, 15, lit ? WARM : wash(WINDOW));
      field.rect(left + 13 + pane * 17, top + 10, 1, 15, trim);
      field.rect(left + 6 + pane * 17, top + 26, 15, 3, wash(paint("#c9504a")));
      for (let bloom = 0; bloom < 5; bloom++) field.rect(left + 7 + pane * 17 + bloom * 3, top + 24, 2, 2, wash(CLOTHES[(bloom + pane) % 6]!));
    }
    field.rect(left + 54, top - 32, 23, 52, wall);
    for (let row = 0; row < 12; row++) field.run(left + 65 - row, left + 65 + row, top - 44 + row, roof);
    field.disc(left + 65, top - 20, 8, trim);
    field.disc(left + 65, top - 20, 7, wash(paint("#fffaf0")));
    for (const [turn, long] of [[t / 60, 6], [t / 720 + 2, 4]] as const) field.line(left + 65, top - 20, left + 65 + Math.sin(turn * Math.PI * 2) * long, top - 20 - Math.cos(turn * Math.PI * 2) * long, INK);
    if (lit) field.glow(left + 65, top - 20, 22, WARM, 0.5);
    // The roof over the platform, on iron.
    for (let post = 0; post < 9; post++) {
      const at = x + 12 + post * 55;
      field.rect(at, rail - 62, 2, 64, wash(paint("#3f5a52")));
      for (let arm = 0; arm < 8; arm++) {
        field.put(at - arm, rail - 54 - arm * 0.9, wash(paint("#3f5a52")));
        field.put(at + 1 + arm, rail - 54 - arm * 0.9, wash(paint("#3f5a52")));
      }
      field.rect(at + 26, rail - 60, 3, 4, WARM);
      if (lit) field.glow(at + 27, rail - 56, 30, WARM, 0.5);
      field.rect(at + 11, rail - 60, 5, 3, wash(paint("#7a4a34")));
      field.disc(at + 13, rail - 61, 3, wash(paint("#e06a8a")));
    }
    field.rect(x, rail - 65, 470, 5, wash(paint("#5a7a70")));
    for (let tooth = 0; tooth < 470; tooth += 6) field.rect(x + tooth, rail - 60, 3, 2, trim);
    // The bridge over the line, and those who came to see the smoke.
    const bridge = x + 392;
    field.rect(bridge, rail - 98, 4, 100, wash(paint("#3f5a52")));
    field.rect(bridge + 34, rail - 98, 4, 100, wash(paint("#3f5a52")));
    for (let one = 0; one < 3; one++) person(field, bridge + 5 + one * 10, rail - 84, seed + one + 40, t, wash);
    field.rect(bridge - 4, rail - 90, 46, 9, wash(paint("#4f7a6c")));
    for (let bar = 0; bar < 46; bar += 5) field.line(bridge - 4 + bar, rail - 90, bridge + bar, rail - 82, wash(paint("#7ab09c")));
    const name = nameOf(seed);
    const wide = name.length * 8 + 8;
    field.rect(x + 40, rail - 84, wide, 17, trim);
    field.rect(x + 41, rail - 83, wide - 2, 15, wash(paint("#2f5a8a")));
    letters(field, name, x + 45, rail - 80, trim, 2);
  },
  before: (field, x, { rail, seed, t, wash }) => {
    const top = rail + 12;
    field.rect(x, top, 470, field.height, wash(paint("#b5aca4")));
    field.rect(x, top, 470, 2, wash(paint("#f2ead8")));
    for (let slab = 0; slab < 470; slab += 18) field.rect(x + slab, top + 2, 1, field.height, wash(paint("#948b86")));
    for (let one = 0; one < 15; one++) {
      const at = x + 18 + one * 30 + hash(seed, one) * 12;
      const what = hash(seed, one + 20);
      if (what > 0.86) {
        // Trunks, and on top of them a bird in a cage.
        field.rect(at, top + 3, 17, 9, wash(paint("#8a5a34")));
        field.rect(at + 3, top - 4, 12, 7, wash(paint("#b0503f")));
        field.rect(at, top + 7, 17, 1, wash(paint("#e8c06a")));
        field.rect(at + 6, top - 12, 6, 8, wash(paint("#e8c06a")));
        field.rect(at + 7, top - 11, 4, 6, wash(paint("#fff6dc")));
        field.rect(at + 8, top - 9 + Math.sin(t * 5), 2, 2, wash(paint("#4a9ad8")));
      } else if (what > 0.74) {
        field.oval(at + 5, top + 7, 6, 3, wash(paint("#c98a54")));
        field.disc(at + 11, top + 3, 2.6, wash(paint("#c98a54")));
        field.line(at, top + 6, at - 4, top + 2 + Math.sin(t * 14) * 2, wash(paint("#c98a54")));
      } else person(field, at, top + 10, seed + one, t, wash);
    }
  },
};

const race: Wayside = {
  id: "race",
  long: 900,
  suits: (land) => !bridged(land),
  noise: "horn",
  before: (field, x, { rail, seed, t, wash, hour, speed }) => {
    const top = rail + 11;
    const [from, to] = [Math.max(0, x), Math.min(field.width, x + 900)];
    if (to <= from) return;
    field.rect(from, top, to - from, field.height, wash(paint("#6a6670")));
    field.rect(from, top, to - from, 1, wash(paint("#e8dcc4")));
    for (let dash = 0; dash < 900; dash += 22) field.rect(x + dash, top + 10, 11, 1, wash(paint("#f6f0e2")));
    // They come up from behind, keep level a while, and one after the other gives up.
    const gone = clamp((field.width - x) / (900 + field.width));
    for (let one = 0; one < 3; one++) {
      const at = field.width * (-0.15 + 1.1 * Math.sin(Math.PI * clamp(gone * 1.15 - one * 0.09)) * (0.42 + one * 0.2));
      const y = top + 9 + (one % 2) * 7;
      if (at < x - 20 || at > x + 890 || at < -30) continue;
      const kind = Math.floor(hash(seed, one) * 4 + one) % 4;
      const turn = t * speed * 0.35;
      if (kind === 0) {
        for (const wheel of [0, 13]) {
          field.ring(at + wheel, y - 4, 4, wash(INK));
          field.line(at + wheel - Math.cos(turn) * 3, y - 4 - Math.sin(turn) * 3, at + wheel + Math.cos(turn) * 3, y - 4 + Math.sin(turn) * 3, wash(paint("#c9d2dc")));
        }
        field.line(at, y - 4, at + 5, y - 10, wash(paint("#d8483a")));
        field.line(at + 5, y - 10, at + 12, y - 10, wash(paint("#d8483a")));
        field.line(at + 12, y - 11, at + 13, y - 4, wash(paint("#d8483a")));
        field.rect(at + 4, y - 18, 5, 7, wash(CLOTHES[Math.floor(hash(seed, one + 5) * 6)]!));
        field.rect(at + 7, y - 23, 4, 5, wash(SKINS[one]!));
        field.rect(at + 6, y - 24, 6, 2, wash(paint("#ffd34d")));
        field.line(at + 6, y - 11, at + 6 + Math.cos(turn) * 2, y - 4 + Math.sin(turn) * 2, wash(paint("#3a4a7a")), 2);
        for (let scarf = 0; scarf < 9; scarf++) field.rect(at + 5 - scarf, y - 18 + Math.sin(t * 9 + scarf) * 1.4, 1, 2, wash(paint("#fff0d8")));
      } else if (kind === 1) {
        // An open car, with everybody in it.
        const body = wash(CLOTHES[Math.floor(hash(seed, one + 7) * 5)]!);
        field.rect(at - 4, y - 9, 30, 6, body);
        field.rect(at + 16, y - 11, 9, 3, body);
        field.rect(at - 4, y - 9, 30, 1, mix(body, paint("#ffffff"), 0.4));
        for (let who = 0; who < 3; who++) {
          field.rect(at - 1 + who * 6, y - 13, 4, 4, wash(CLOTHES[(who + one) % 6]!));
          field.rect(at - 1 + who * 6, y - 17 + Math.sin(t * 6 + who) * 0.8, 4, 4, wash(SKINS[(who + one) % 5]!));
        }
        field.line(at + 16, y - 10, at + 13, y - 15, wash(paint("#cfe5ea")));
        for (const wheel of [1, 20]) {
          field.disc(at + wheel, y - 3, 3, wash(INK));
          field.disc(at + wheel, y - 3, 1, wash(paint("#c9d2dc")));
        }
        if (hour.night > 0.3) for (let step = 0; step < 34; step++) for (let row = -step * 0.1; row < step * 0.2; row++) field.tint(at + 26 + step, y - 7 + row, paint("#fff0b8"), 0.4);
      } else {
        // A dog, or something larger that thinks it is one.
        const big = kind === 2 ? 1 : 1.7;
        const leap = Math.abs(Math.sin(turn * 0.6)) * 3;
        const coat = wash(kind === 2 ? paint("#b9824a") : paint("#8a8078"));
        field.oval(at + 6, y - 6 * big - leap, 6 * big, 2.6 * big, coat);
        if (kind === 3) for (let neck = 0; neck < 13; neck++) field.rect(at + 13 + neck * 0.3, y - 11 - neck - leap, 2, 1, coat);
        field.oval(at + 6 + 7 * big, y - (kind === 3 ? 25 : 9) - leap, 3, 2, coat);
        field.put(at + 7 + 7 * big, y - (kind === 3 ? 26 : 10) - leap, INK);
        for (const [leg, off] of [[1, 0], [3, 2], [9, 1], [11, 3]] as const) field.line(at + leg * big, y - 4 * big - leap, at + leg * big + Math.sin(turn + off) * 4, y, coat);
        if (kind === 2) field.line(at, y - 7 - leap, at - 5, y - 10 + Math.sin(t * 13) * 2, coat);
        else field.oval(at - 3, y - 13 - leap, 4, 3, wash(paint("#f4eee6")));
      }
    }
  },
};

const viaduct: Wayside = {
  id: "viaduct",
  long: 760,
  suits: (land) => land !== "city" && !bridged(land),
  noise: "whistle",
  behind: (field, x, { rail, seed, t, wash, hour }) => {
    // The other line. They wave, each from their own roof.
    const top = rail - 74;
    const [stone, light, shade] = [paint("#b0a094"), paint("#d9ccba"), paint("#84776f")].map((colour) => mix(wash(colour), hour.air, 0.2)) as [Paint, Paint, Paint];
    const [from, to] = [Math.max(0, x), Math.min(field.width, x + 760)];
    for (let column = from; column < to; column++) {
      const at = column - x;
      const across = wrap(at, 40) - 20;
      const arch = Math.sqrt(Math.max(0, 1 - (across / 15) ** 2)) * 15;
      const ends = Math.min(at, 760 - at);
      for (let y = top; y < rail + 2; y++) {
        if (Math.abs(across) < 15 && y > top + 24 - arch) break;
        field.put(column, y, y < top + 2 ? light : (y - top) % 6 === 0 || wrap(at + (Math.floor((y - top) / 6) % 2) * 5, 10) < 1 ? shade : stone);
      }
      if (ends < 40) for (let y = top; y < rail + 2; y++) if (hash(column - x, y) > ends / 44) field.put(column, y, wash(paint("#6fa64c")));
    }
    const head = field.width * 0.2 + (field.width - x) * 0.42;
    const [body, trim] = [paints("#3f7a5a", "#d8c04a"), paints("#8a3f6a", "#f0d0e0"), paints("#3a5aa0", "#fff0c0")][Math.floor(hash(seed, 1) * 3)]!.map(wash) as [Paint, Paint];
    for (let coach = 0; coach < 5; coach++) {
      const left = Math.round(head - coach * 33);
      if (left < x + 6 || left + 30 > x + 756) continue;
      if (!coach) {
        field.rect(left, top - 9, 24, 7, body);
        field.rect(left, top - 15, 9, 13, body);
        field.rect(left + 2, top - 13, 5, 4, hour.night > 0.3 ? WARM : wash(WINDOW));
        field.rect(left + 18, top - 14, 3, 5, wash(INK));
        for (let puff = 0; puff < 9; puff++) field.disc(left + 18 - puff * 7, top - 17 - puff * 2 - wrap(t * 5, 2), 2 + puff * 0.6, mix(paint("#f7f3ee"), hour.sky[1], 0.2 + puff * 0.08));
      } else {
        field.rect(left, top - 14, 31, 12, body);
        field.rect(left - 1, top - 15, 33, 2, trim);
        for (let pane = 0; pane < 5; pane++) field.rect(left + 3 + pane * 6, top - 11, 4, 4, hour.night > 0.3 ? WARM : wash(WINDOW));
        if (coach === 2) {
          // Somebody's cousin.
          field.rect(left + 10, top - 26, 10, 8, wash(paint("#e8b070")));
          field.rect(left + 9, top - 28, 12, 3, wash(paint("#fff0d8")));
          for (let finger = 0; finger < 4; finger++) field.rect(left + 10 + finger * 3, top - 18, 2, 3, wash(paint("#e8b070")));
          field.rect(left + 12, top - 24, 1, 3, INK);
          field.rect(left + 16, top - 24, 1, 3, INK);
          field.line(left + 20, top - 23, left + 24, top - 28 + Math.sin(t * 9) * 2, wash(paint("#e8b070")), 2);
        }
      }
      for (const wheel of [4, 9, 20, 25]) field.disc(left + wheel, top - 2, 1.8, wash(INK));
    }
  },
};

const crossing: Wayside = {
  id: "crossing",
  long: 240,
  suits: (land) => !bridged(land),
  noise: "bell",
  behind: (field, x, { rail, t, wash, hour, seed }) => {
    // The keeper's house, and the lamps that go left, right.
    const [left, top] = [x + 34, rail - 74];
    field.rect(left, top, 44, 76, wash(paint("#f2e3c6")));
    for (let row = 0; row < 15; row++) field.run(left + 22 - row * 1.8, left + 22 + row * 1.8, top - 15 + row, wash(row % 3 ? paint("#c65a3f") : paint("#9d4231")));
    for (const pane of [8, 27]) {
      field.rect(left + pane, top + 9, 9, 11, wash(paint("#5a7a4a")));
      field.rect(left + pane + 1, top + 10, 7, 9, hour.night > 0.25 ? WARM : wash(WINDOW));
    }
    for (let line = 0; line < 60; line++) field.put(left + 44 + line, top + 14 + Math.sin((line / 60) * Math.PI) * 5, wash(INK));
    for (let sheet = 0; sheet < 4; sheet++) field.rect(left + 50 + sheet * 13, top + 17 + Math.sin(t * 3 + sheet), 9, 11, wash(CLOTHES[(sheet + Math.floor(hash(seed, 3) * 5)) % 6]!));
    field.rect(left + 104, top + 6, 2, 70, wash(paint("#6a5040")));
    const post = x + 172;
    field.rect(post, rail - 70, 3, 72, wash(paint("#f4eee6")));
    for (let band = 0; band < 7; band++) field.rect(post, rail - 66 + band * 10, 3, 5, wash(paint("#c9372c")));
    for (const [dx, on] of [[-7, Math.sin(t * 6) > 0], [5, Math.sin(t * 6) <= 0]] as const) {
      field.rect(post + dx, rail - 68, 6, 6, INK);
      field.rect(post + dx + 1, rail - 67, 4, 4, on ? paint("#ff4a4a") : paint("#5a1f24"));
      if (on) field.glow(post + dx + 3, rail - 65, 20, paint("#ff4a4a"), 0.6);
    }
    field.line(post - 9, rail - 84, post + 11, rail - 74, wash(paint("#f4eee6")), 2);
    field.line(post + 11, rail - 84, post - 9, rail - 74, wash(paint("#f4eee6")), 2);
  },
  before: (field, x, { rail, t, wash, seed }) => {
    const y = field.height;
    field.shape([[x + 88, rail + 9], [x + 168, rail + 9], [x + 184, y], [x + 60, y]], wash(paint("#6a6670")));
    for (let band = 0; band < 14; band++) field.rect(x + 74 + band * 7, rail + 9, 7, 3, wash(band % 2 ? paint("#c9372c") : paint("#f4eee6")));
    for (let one = 0; one < 5; one++) person(field, x + 82 + one * 16, rail + 27, seed + one, t, wash);
    field.rect(x + 14, rail + 11, 44, 15, wash(paint("#4a78bf")));
    field.rect(x + 14, rail + 11, 44, 2, wash(paint("#8ab0e8")));
    field.rect(x + 48, rail + 14, 8, 6, wash(paint("#cfe5ea")));
    letters(field, "PEARS", x + 19, rail + 16, wash(paint("#fff6dc")));
  },
};

const balloons: Wayside = {
  id: "balloons",
  long: 1_000,
  suits: () => true,
  noise: "steam",
  behind: (field, x, { t, seed, hour, rail }) => {
    const from = field.width - x;
    for (let one = 0; one < 11; one++) {
      const r = 7 + hash(seed, one) * 9;
      const at = field.width + 30 + hash(seed, one + 20) * 500 - from * (0.34 + r * 0.02);
      const y = rail * (0.1 + hash(seed, one + 40) * 0.42) + Math.sin(t * 0.4 + one) * 4;
      if (at < -20 || at > field.width + 20) continue;
      const [a, b] = [CLOTHES[one % 5]!, CLOTHES[(one * 3 + 2) % 6]!].map((colour) => mix(mix(colour, hour.air, 0.16), paint("#1a2150"), hour.night * 0.5)) as [Paint, Paint];
      const burn = Math.sin(t * 1.7 + one * 2) > 0.5;
      for (let row = -r; row < r * 1.1; row++) {
        const half = row < r * 0.3 ? r * Math.sqrt(1 - (row / r) ** 2) : r * 0.95 * (1 - (row - r * 0.3) / (r * 1.1));
        for (let dx = -Math.floor(half); dx <= half; dx++) {
          const gore = Math.floor(((dx / (half + 0.5)) * 0.5 + 0.5) * 6);
          const colour = one % 3 === 0 ? (Math.floor((row + r) / 4) % 2 ? a : b) : gore % 2 ? a : b;
          field.put(at + dx, y + row, burn && hour.night > 0.2 ? mix(colour, paint("#ffb84d"), 0.5) : colour);
        }
      }
      field.rect(at - 2, y + r * 1.4, 5, 3, paint("#8a5a34"));
      field.put(at - 2, y + r * 1.2, INK);
      field.put(at + 2, y + r * 1.2, INK);
      if (burn) {
        field.rect(at, y + r * 1.15, 1, 2, paint("#ffe27a"));
        field.glow(at, y + r * 0.6, r * 1.5, paint("#ffcf6a"), 0.25 + hour.night * 0.5);
      }
    }
  },
};

const herd: Wayside = {
  id: "herd",
  long: 860,
  suits: (land) => !["sea", "clouds", "city", "village"].includes(land),
  noise: "tap",
  before: (field, x, { rail, seed, t, wash }) => {
    const gone = clamp((field.width - x) / (860 + field.width));
    const kind = Math.floor(hash(seed, 1) * 3);
    for (let one = 0; one < 12; one++) {
      const at = field.width * (-0.25 + Math.sin(Math.PI * gone) * 1.1) - one * 24 + hash(seed, one) * 14 + Math.sin(t * 0.6 + one) * 9;
      const y = rail + 13 + (one % 3) * 6;
      const run = t * 11 + one * 1.7;
      const up = Math.abs(Math.sin(run * 0.5)) * 3;
      const coat = wash([paints("#8a5a3a", "#5a3a2a", "#c98a54", "#e8dcc8"), paints("#c98a54", "#b87440", "#d8a068", "#a8683a"), paints("#f0c060", "#e8a848", "#f6d080", "#d89838")][kind]![one % 4]!);
      const small = one % 5 === 4 ? 0.65 : 1;
      field.oval(at, y - 7 * small - up, 7 * small, 3 * small, coat);
      const neck = kind === 2 ? 15 : 6;
      for (let step = 0; step < neck * small; step++) field.rect(at + 5 * small + step * (kind === 2 ? 0.35 : 0.8), y - 8 * small - step - up, 3 * small, 2, coat);
      const [hx, hy] = [at + 6 * small + neck * small * (kind === 2 ? 0.35 : 0.8), y - 9 * small - neck * small - up];
      field.rect(hx, hy, 6 * small, 3 * small, coat);
      field.put(hx + 3, hy + 1, INK);
      if (kind === 0) for (let mane = 0; mane < 5; mane++) field.rect(at + 3 + mane, y - 10 * small - mane * 1.4 - up + Math.sin(run + mane), 2, 3, wash(INK));
      if (kind === 1 && small === 1) for (const side of [0, 3]) {
        field.line(hx + side, hy, hx + side - 2, hy - 6, wash(paint("#e8dcc4")));
        field.line(hx + side - 1, hy - 3, hx + side + 2, hy - 6, wash(paint("#e8dcc4")));
      }
      if (kind === 2) for (let spot = 0; spot < 6; spot++) field.rect(at - 5 + spot * 2, y - 9 + (spot % 3) * 2 - up, 1, 1, wash(paint("#8a5a2a")));
      for (const [leg, off] of [[-5, 0], [-3, 1.6], [3, 0.8], [5, 2.4]] as const) field.line(at + leg * small, y - 5 * small - up, at + leg * small + Math.sin(run + off) * 5, y + 1 - Math.max(0, Math.cos(run + off)) * 3, coat);
      if (hash(one, Math.floor(t * 7)) > 0.5) field.disc(at - 9 - hash(one, 3) * 7, y, 2, wash(paint("#e8dcc8")));
    }
  },
};

const river: Wayside = {
  id: "river",
  long: 1_050,
  suits: (land) => !["sea", "clouds", "desert"].includes(land),
  noise: "splash",
  before: (field, x, { rail, seed, t, wash, hour }) => {
    for (let column = Math.max(0, x); column < Math.min(field.width, x + 1_050); column++) {
      const at = column - x;
      const ends = Math.min(at, 1_050 - at);
      const top = rail + 11 + Math.max(0, 1 - ends / 60) * 22 + rough(at / 30, seed) * 3;
      for (let y = Math.round(top); y < field.height; y++) field.put(column, y, y - top < 1 ? wash(paint("#e8dcb4")) : Math.sin(at / 6 + y * 1.7 - t * 2) > 0.86 ? mix(paint("#e6fbff"), hour.sky[2], 0.4) : mix(wash(paint("#4a9ac8")), hour.sky[1], 0.3));
      if (hash(at, seed) > 0.9) {
        const tall = 4 + hash(at, seed + 1) * 9;
        field.rect(column, top - tall, 1, tall, wash(paint("#5a8a4a")));
        if (hash(at, seed + 2) > 0.4) field.rect(column, top - tall - 3, 1, 4, wash(paint("#8a5a34")));
      }
    }
    for (let one = 0; one < 6; one++) {
      const at = x + 110 + one * 155 + Math.sin(t * 0.3 + one) * 8;
      const y = rail + 21 + Math.sin(t * 1.4 + one) * 0.8;
      const what = Math.floor(hash(seed, one) * 6 + one) % 4;
      if (what === 0) {
        // Rows, and gets nowhere, and doesn't mind.
        field.shape([[at - 14, y - 2], [at + 15, y - 2], [at + 11, y + 4], [at - 10, y + 4]], wash(paint("#b0603a")));
        field.rect(at - 14, y - 2, 29, 1, wash(paint("#e89a64")));
        const pull = Math.sin(t * 2.2);
        field.rect(at - 2 + pull, y - 9, 5, 7, wash(CLOTHES[one % 6]!));
        field.rect(at - 1 + pull, y - 14, 4, 5, wash(SKINS[one % 5]!));
        field.oval(at + 1 + pull, y - 14, 4, 1, wash(paint("#e8d08a")));
        field.line(at + 1 + pull, y - 6, at - 9 - pull * 4, y + 4, wash(paint("#e8dcc4")));
      } else if (what === 1) for (let duck = 0; duck < 5; duck++) {
        const dx = at - duck * 9;
        const size = duck ? 0 : 1;
        field.oval(dx, y, 3 + size, 1.6 + size, wash(duck ? paint("#ffd34d") : paint("#f6f0e4")));
        field.rect(dx + 2 + size, y - 3 - size, 2 + size, 2 + size, wash(duck ? paint("#ffd34d") : paint("#3f8a5a")));
        field.put(dx + 4 + size * 2, y - 2, wash(paint("#ff8a2c")));
      } else if (what === 2) {
        field.rect(at, y - 9, 6, 7, wash(CLOTHES[(one + 2) % 6]!));
        field.rect(at + 1, y - 14, 4, 5, wash(SKINS[(one + 1) % 5]!));
        field.rect(at - 8, y - 2, 26, 3, wash(paint("#8a6a44")));
        for (const pole of [-5, 14]) field.rect(at + pole, y, 2, 9, wash(paint("#6a4a30")));
        field.line(at + 5, y - 7, at + 20, y - 17, wash(paint("#6a4a30")));
        field.line(at + 20, y - 17, at + 24, y + 5, wash(paint("#e8f4ff")));
        if (Math.sin(t * 1.1 + one) > 0.4) field.disc(at + 24, y + 4, 1.4, paint("#ff5a4a"));
      } else {
        // An otter, on its back.
        field.oval(at, y + 1, 10, 3, wash(paint("#8a5a3c")));
        field.oval(at, y, 6, 2, wash(paint("#d8b48a")));
        field.disc(at + 11, y - 1, 3, wash(paint("#8a5a3c")));
        field.put(at + 12, y - 2, INK);
        field.disc(at - 1, y - 2 - Math.abs(Math.sin(t * 3)) * 2, 1.4, wash(paint("#e8c8a0")));
      }
    }
  },
};

/** Taller than the trees, each with a village on its back, on the way to somewhere better. */
const walkers: Wayside = {
  id: "walkers",
  long: 1_100,
  suits: (land) => land !== "city" && land !== "village",
  noise: "whale",
  behind: (field, x, { rail, t, seed, hour, beat }) => {
    const ink = (hex: string) => mix(mix(paint(hex), hour.wash, hour.share * 0.8), hour.air, 0.3);
    const from = field.width - x;
    for (let one = 0; one < 3; one++) {
      const big = one === 2 ? 0.55 : 1 - one * 0.12;
      const at = field.width + 60 + one * 130 - from * 0.46;
      if (at < -110 || at > field.width + 110) continue;
      const step = beat * 0.32 + one;
      const high = rail - 26 - 74 * big;
      const [skin, light, shade] = one % 2 ? [ink("#8a7a9a"), ink("#b0a0bc"), ink("#665a78")] : [ink("#7a8aa0"), ink("#a5b4c6"), ink("#5a6880")];
      for (const [leg, off] of [[-26, 0], [-15, 3.1], [16, 1.6], [27, 4.7]] as const) {
        const swing = Math.sin(step + off) * 11 * big;
        const up = Math.max(0, Math.cos(step + off)) * 6 * big;
        const [kx, ky] = [at + leg * big + swing * 0.6, high + 40 * big];
        field.line(at + leg * big, high + 8 * big, kx, ky, off > 2 ? shade : skin, Math.max(3, Math.round(7 * big)));
        field.line(kx, ky, at + leg * big + swing, rail - 12 - up, off > 2 ? shade : skin, Math.max(2, Math.round(5 * big)));
        field.rect(at + leg * big + swing - 4 * big, rail - 14 - up, 9 * big, 4, off > 2 ? shade : light);
      }
      const y = high + Math.sin(step * 2) * 1.5;
      field.oval(at, y, 37 * big, 16 * big, skin);
      field.oval(at - 4, y - 5 * big, 28 * big, 9 * big, light);
      field.oval(at, y + 2 * big, 34 * big, 12 * big, skin);
      field.disc(at + 40 * big, y - 5 * big, 13 * big, skin);
      field.oval(at + 32 * big, y - 4 * big, 8 * big, 11 * big, shade);
      field.rect(at + 43 * big, y - 9 * big, 2, 3, INK);
      for (let part = 0; part < 30 * big; part++) field.disc(at + 51 * big + Math.sin(part / 9 + t * 0.9) * 4, y + part * 1.2, Math.max(1, (4.5 - part * 0.1) * big), skin);
      field.line(at + 48 * big, y + 4, at + 60 * big, y - 2, ink("#fff6e4"), 2);
      field.line(at - 36 * big, y, at - 43 * big + Math.sin(t * 1.4) * 3, y + 16 * big, shade, 2);
      // The village.
      for (let house = 0; house < 5; house++) {
        const [hx, tall] = [at - 26 * big + house * 11 * big, (8 + hash(seed + one, house) * 10) * big];
        const foot = y - 11 * big - Math.sin(((house + 0.7) / 5.4) * Math.PI) * 5 * big;
        field.rect(hx, foot - tall, 9 * big, tall + 5, ink(["#f2e3c6", "#e8a07a", "#dcd8cf", "#c9d6cf", "#f0d090"][house]!));
        for (let row = 0; row < 6 * big; row++) field.run(hx + 4.5 * big - row - 1, hx + 4.5 * big + row, foot - tall - 6 * big + row, ink(house % 2 ? "#5b6c86" : "#c65a3f"));
        field.rect(hx + 3 * big, foot - tall + 3, 2, 3, hour.night > 0.25 ? WARM : ink("#5a6f8e"));
        if (house === 2) for (let puff = 0; puff < 4; puff++) field.disc(hx - puff * 4, foot - tall - 9 - puff * 3 - wrap(t * 2, 3), 1 + puff * 0.7, mix(ink("#f6f0ee"), hour.sky[1], puff * 0.2));
      }
    }
  },
};

const whale: Wayside = {
  id: "whale",
  long: 900,
  suits: bridged,
  noise: "whale",
  behind: (field, x, { rail, t, seed, hour }) => {
    // Up it comes, right over, and down, and then the others.
    const gone = field.width - x;
    for (let one = 0; one < 3; one++) {
      const share = clamp((gone - 120 - one * 260) / 330);
      if (share <= 0 || share >= 1) continue;
      const at = field.width * (0.78 - one * 0.2) - share * field.width * 0.4;
      const big = 1 - one * 0.24;
      const angle = (share - 0.5) * 2.1;
      const arc = Math.sin(share * Math.PI) * 74;
      const [body, light, belly] = paints("#3f5a8a", "#6f90bc", "#d9e4ee").map((colour) => mix(mix(colour, hour.wash, hour.share * 0.7), hour.air, 0.14)) as [Paint, Paint, Paint];
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      const level = rail - 14;
      const place = (a: number, b: number) => [at + (a * cos - b * sin) * big, level + 26 - arc + (a * sin + b * cos) * big] as const;
      for (let part = 0; part <= 60; part++) {
        const a = 44 - part * 1.6;
        const r = part < 34 ? 5 + 11 * Math.sin((part / 34) * Math.PI * 0.62) : Math.max(1.5, 15 * (1 - (part - 34) / 30));
        for (let b = -r; b <= r; b += 0.6) {
          const [px, py] = place(a, b);
          if (py < level) field.rect(px, py, 2, 1, b < -r + 2 ? light : b > r * 0.35 ? (Math.floor(b) % 3 ? belly : light) : body);
        }
      }
      for (const [a, b, r] of [[-54, -8, 8], [-54, 8, 8], [8, 17, 9]] as const) for (let step = 0; step < r; step++) {
        const [px, py] = place(a - step * 0.6, b * (step / r) + (a > 0 ? 10 : 0));
        if (py < level) field.disc(px, py, 2 * big, body);
      }
      const [ex, ey] = place(30, 1);
      if (ey < level) field.rect(ex, ey, 2, 2, INK);
      for (let drop = 0; drop < 40; drop++) {
        const age = wrap(t * 1.2 + hash(drop, seed), 1);
        const side = drop % 2 ? 46 : -46;
        const [px] = place(side, 0);
        const close = drop % 2 ? ease(share, 0.45, 0.95) : 1 - ease(share, 0.05, 0.5);
        if (close > 0.1) field.rect(px + (hash(drop, 2) - 0.5) * 40, level - Math.sin(age * Math.PI) * 24 * close * hash(drop, 5), 1 + (drop % 3 === 0 ? 1 : 0), 2, paint("#f0fbff"));
      }
    }
  },
};

const airship: Wayside = {
  id: "airship",
  long: 1_000,
  suits: () => true,
  noise: "plane",
  behind: (field, x, { t, seed, hour, rail }) => {
    const from = field.width - x;
    const at = field.width + 100 - from * 0.36;
    const y = rail * 0.24 + Math.sin(t * 0.5) * 4;
    if (at < -120 || at > field.width + 120) return;
    const ink = (hex: string) => mix(mix(paint(hex), hour.wash, hour.share * 0.7), hour.air, 0.1);
    const [skin, light, shade] = [["#e8a03c", "#ffd88a", "#a86a2c"], ["#5a9ab0", "#a5dce4", "#36687e"], ["#c9607a", "#f4a5b4", "#8a3a56"]][Math.floor(hash(seed, 1) * 3)]!.map(ink) as [Paint, Paint, Paint];
    for (let row = -18; row <= 18; row++) {
      const half = 78 * Math.sqrt(1 - (row / 18.5) ** 2);
      field.run(at - half, at + half, y + row, row < -11 ? light : row > 7 ? shade : skin);
      if (Math.abs(row) % 6 === 0) field.run(at - half, at + half, y + row, mix(skin, shade, 0.5));
    }
    for (const [dy, tip] of [[-9, -26], [9, 26], [0, 0]] as const) field.shape([[at - 62, y + dy - 3], [at - 90, y + tip - 5], [at - 90, y + tip + 5], [at - 52, y + dy + 3]], shade);
    field.rect(at - 26, y + 21, 54, 10, ink("#7a4a34"));
    field.rect(at - 26, y + 21, 54, 2, ink("#c98a54"));
    for (let pane = 0; pane < 8; pane++) field.rect(at - 22 + pane * 6, y + 24, 4, 4, hour.night > 0.2 ? WARM : ink("#a9c2dc"));
    for (const rope of [-20, 0, 22]) field.line(at + rope, y + 15, at + rope, y + 21, INK);
    const blade = Math.sin(t * 31) * 7;
    field.rect(at - 33, y + 25, 6, 3, INK);
    field.rect(at - 34, y + 26 - Math.abs(blade), 1, Math.abs(blade) * 2 + 1, paint("#f4eee6"));
    letters(field, ["MITT AIR", "SLOWLY", "NO HURRY", "ALL IS WELL"][Math.floor(hash(seed, 2) * 4)]!, at - 36, y - 5, ink("#fff6e4"), 2);
    if (hour.night > 0.3) for (let lamp = 0; lamp < 9; lamp++) {
      const colour = CLOTHES[(lamp + Math.floor(t * 2)) % 5]!;
      field.rect(at - 60 + lamp * 15, y + 14 - Math.abs(lamp - 4), 2, 2, colour);
      field.glow(at - 59 + lamp * 15, y + 15 - Math.abs(lamp - 4), 9, colour, 0.6);
    }
    // Post, let down on a string.
    const drop = Math.max(0, Math.sin(t * 0.4)) * 40;
    field.rect(at + 6, y + 31, 1, drop, INK);
    field.rect(at + 3, y + 31 + drop, 7, 5, ink("#c98a54"));
  },
};

const tunnel: Wayside = { id: "tunnel", long: 1_000, suits: (land) => !bridged(land) && land !== "tulips", noise: "drop" };

export const WAYSIDES: ReadonlyArray<Wayside> = [station, tunnel, race, viaduct, crossing, balloons, herd, river, walkers, whale, airship];
