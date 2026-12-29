import type { Mood } from "../mitt/moods";
import type { Actor } from "./actor";
import type { Stuff } from "./between";
import { dither, hash, mix, paint, paints, wrap, type Field, type Paint } from "./field";
import type { Hour } from "./light";

// What the glove travels in between two scenes: something that goes up in the
// air, something that comes down, and what there is for the sea and the earth.

export type Ride = "umbrella" | "leaf" | "parachute" | "balloon" | "bunch" | "plane" | "rocket" | "bubble" | "submarine" | "lift" | "ladder" | "cart" | "bike";
export type Way = "down" | "up" | "along";

const CHOICES: Readonly<Record<Way, Readonly<Record<Stuff, ReadonlyArray<Ride>>>>> = {
  down: { stars: ["umbrella", "leaf", "rocket"], sky: ["umbrella", "leaf", "parachute", "plane"], clouds: ["umbrella", "leaf", "parachute", "plane"], sea: ["bubble", "submarine"], earth: ["lift"], house: ["lift"], tunnel: ["cart"] },
  up: { stars: ["balloon", "bunch", "rocket"], sky: ["balloon", "bunch", "plane", "rocket"], clouds: ["balloon", "bunch", "plane", "rocket"], sea: ["bubble", "submarine"], earth: ["ladder", "lift"], house: ["ladder", "lift"], tunnel: ["cart"] },
  along: { stars: ["rocket"], sky: ["plane"], clouds: ["plane"], sea: ["submarine"], earth: ["cart"], house: ["cart"], tunnel: ["cart", "bike"] },
};
/** What it would take here. What it is in will do as long as it does. */
export function rideFor(stuff: Stuff, way: Way, seed: number, now?: Ride): Ride {
  const choices = CHOICES[way][stuff];
  if (now && choices.includes(now)) return now;
  return choices[Math.floor(hash(seed, choices.length + 3) * choices.length)]!;
}

/** What it is about in there, one after the other. */
export const BUSY: Readonly<Record<Ride, ReadonlyArray<readonly [mood: Mood, seconds: number]>>> = {
  umbrella: [["idle", 3], ["glance", 0], ["hello", 0], ["idle", 4], ["wiggle", 1]],
  leaf: [["watch", 4], ["hello", 0], ["idle", 3], ["yoyo", 0]],
  parachute: [["fall", 6], ["fall", 6]],
  balloon: [["watch", 3], ["read", 5], ["hello", 0], ["idle", 3]],
  bunch: [["idle", 4], ["wiggle", 1], ["watch", 3], ["hello", 0]],
  plane: [["flight", 0]],
  rocket: [["drive", 0], ["watch", 3], ["hello", 0]],
  bubble: [["idle", 3], ["watch", 4], ["hello", 0], ["wiggle", 1]],
  submarine: [["read", 4], ["drive", 0], ["hello", 0]],
  lift: [["watch", 3], ["glance", 0], ["hello", 0], ["read", 4]],
  ladder: [["climb", 9], ["climb", 9]],
  cart: [["watch", 4], ["hello", 0], ["drive", 0], ["glance", 0]],
  bike: [["rev", 0], ["ride", 0]],
};

export interface Seen {
  readonly t: number;
  readonly seed: number;
  readonly way: Way;
  /** How fast it goes, 0 to 1. */
  readonly pace: number;
  readonly hour: Hour;
  /** The glove is needed elsewhere: what it was in goes on without it. */
  readonly away: boolean;
}

const INK = paint("#191226");
const WHITE = paint("#ffffff");
const WARM = paint("#ffcf7a");
const STEEL = paints("#c9d3e2", "#8a97ad", "#566179") as [Paint, Paint, Paint];

const PAIRS = [paints("#e8604a", "#fff0cf"), paints("#4a78bf", "#ffd98a"), paints("#8a63b0", "#ffc0dc"), paints("#f0a83c", "#d8483a"), paints("#3f9c8a", "#eafff0")] as ReadonlyArray<ReadonlyArray<Paint>>;

/** Paints it with the glove in it, its feet at x, y. */
export function ride(field: Field, kind: Ride, actor: Actor, x: number, y: number, seen: Seen): void {
  const { t, seed, away, hour, pace, way } = seen;
  const sway = Math.sin(t * 1.7) * 2.4 * pace;
  const wash = (colour: Paint) => mix(colour, hour.wash, hour.share * 0.45);
  const [one, two] = PAIRS[seed % PAIRS.length]! as [Paint, Paint];
  const glove = (gx: number, gy: number) => {
    if (!away) actor.paint(field, gy, { x: gx, wash: hour.wash, share: hour.share * 0.3 });
  };
  switch (kind) {
    case "umbrella": {
      // Open over it, its crook held by the thumb.
      const [ux, uy] = [x + 13 + sway, y - 59];
      for (let row = 0; row < 15; row++) {
        const half = 29 * Math.sqrt(1 - ((15 - row) / 16) ** 2) * (row > 12 ? 1 : 0.98);
        for (let dx = -Math.floor(half); dx <= half; dx++) {
          const rib = Math.floor(((dx / (half + 0.5) + 1) / 2) * 6);
          if (row > 12 && Math.abs(((((dx / (half + 0.5) + 1) / 2) * 6) % 1) - 0.5) < 0.3 && row > 13) continue;
          field.put(ux + dx, uy + row, wash(mix(rib % 2 ? one : two, INK, dx > half * 0.55 ? 0.2 : 0)));
        }
      }
      field.rect(ux, uy - 3, 1, 4, wash(STEEL[1]));
      field.line(ux, uy + 14, x + 13, y - 18, wash(paint("#6b4a34")), 1);
      glove(x, y);
      field.rect(x + 11, y - 17, 3, 1, wash(paint("#6b4a34")));
      return;
    }
    case "leaf": {
      const lean = Math.sin(t * 1.2) * 4 * pace;
      for (let dx = -32; dx <= 32; dx++) {
        const half = 6 * Math.sqrt(1 - (dx / 33) ** 2);
        const bend = y + 1 - Math.abs(dx) * 0.16 + (dx / 32) * lean;
        for (let row = -half * 0.5; row < half; row++) field.put(x + dx, bend + row, wash(row < 0 ? paint("#c9e87a") : (dx + 60) % 8 === 0 ? paint("#4f8a40") : paint("#7cb84e")));
      }
      field.line(x + 32, y - 4 + lean, x + 41, y - 11 + lean, wash(paint("#4f8a40")), 2);
      return glove(x, y);
    }
    case "parachute": {
      // Its own is a part of the reel; those who have none are given this.
      if (actor.glove.id !== "pilot") {
        for (let row = 0; row < 17; row++) {
          const half = 27 * Math.sqrt(1 - ((17 - row) / 18) ** 2);
          for (let dx = -Math.floor(half); dx <= half; dx++) field.put(x + sway + dx, y - 78 + row + (row > 14 ? Math.abs(Math.sin(dx / 4)) * 2 : 0), wash(mix(Math.floor((dx / (half + 0.5) + 1) * 3) % 2 ? one : two, INK, dx > half * 0.5 ? 0.2 : 0)));
        }
        for (const [far, near] of [[-25, -9], [-9, -5], [9, 5], [25, 9]] as const) field.line(x + sway + far, y - 62, x + near, y - 31, wash(paint("#e6dcc8")));
      }
      return glove(x, y);
    }
    case "balloon": {
      const [bx, by, r] = [x + sway * 0.6, y - 77, 31];
      for (let row = -r; row <= r + 5; row++) {
        const half = row < 8 ? r * Math.sqrt(Math.max(0, 1 - (row / (r + 0.5)) ** 2)) : r * 0.965 * (1 - ((row - 8) / 44));
        for (let dx = -Math.floor(half); dx <= half; dx++) {
          const gore = Math.floor(Math.asin(Math.max(-1, Math.min(1, dx / (half + 0.4)))) / 0.45 + 40);
          const star = Math.abs(row + 2) < 5 && gore % 2 === 0;
          field.put(bx + dx, by + row, wash(mix(star ? mix(two, WARM, 0.5) : gore % 2 ? one : two, INK, dx > half * 0.6 ? 0.26 : dx > half * 0.3 && dither(Math.round(bx + dx), Math.round(by + row)) > 0.5 ? 0.16 : 0)));
        }
        if (row > r - 2) field.run(bx - half, bx + half, by + row, wash(paint("#6b4a34")));
      }
      field.oval(bx - 12, by - 14, 6, 8, mix(two, WHITE, 0.4));
      for (const side of [-1, 1]) field.line(bx + side * 8, by + r + 5, x + side * 16, y - 10, wash(paint("#8a6a4a")));
      const flame = 5 + Math.sin(t * 19) * 2 + (Math.sin(t * 0.9) > 0 ? 5 : 0);
      field.shape([[x - 3, y - 36], [x + 3, y - 36], [x, y - 36 - flame]], paint("#ffb84a"));
      field.glow(x, y - 44, 34, WARM, 0.35 + 0.3 * hour.night);
      glove(x, y + 1);
      return basket(field, x, y, 17, wash);
    }
    case "bunch":
      // Every one that was left over from a birthday.
      for (let index = 0; index < 15; index++) {
        const [dx, dy] = [(hash(index, seed) - 0.5) * 52, -62 - hash(index, seed + 1) * 32 + Math.abs(hash(index, seed) - 0.5) * 22];
        const [bx, by] = [x + dx + Math.sin(t * 1.3 + index) * 2 + sway, y + dy + Math.cos(t * 1.7 + index) * 1.4];
        const colour = paints("#ff6f61", "#ffd34d", "#4fc4e0", "#a58af5", "#7fd07a", "#ff9ad0")[index % 6]!;
        field.line(bx, by + 8, x + 12, y - 17, wash(paint("#efe6da")));
        field.oval(bx, by, 7, 8.5, wash(colour));
        field.oval(bx - 2, by - 3, 2, 3, wash(mix(colour, WHITE, 0.6)));
        field.rect(bx - 1, by + 8, 2, 2, wash(mix(colour, INK, 0.2)));
      }
      return glove(x, y);
    case "plane":
      return glove(x, y);
    case "rocket": {
      const down = way === "down";
      const burn = 11 + Math.sin(t * 31) * 4;
      // Out of the back; on its way down it brakes with the same.
      for (const [wide, long, colour] of [[7, burn * 1.6, paint("#ff7a3c")], [5, burn * 1.1, paint("#ffcf5a")], [2, burn * 0.7, WHITE]] as const) field.shape([[x - wide, y + 13], [x + wide, y + 13], [x, y + 13 + long]], colour);
      field.glow(x, y + 24, 38, paint("#ff9a4a"), 0.6);
      for (let puff = 0; puff < 7; puff++) {
        const age = wrap(t * 1.3 + puff / 7, 1);
        field.disc(x + Math.sin(puff * 5 + t) * 9 * age, y + 30 + age * (down ? -8 : 44), 5 * (1 - age) + 1, mix(paint("#e6e0f0"), hour.sky[0], 0.2 + age * 0.6));
      }
      const [light, body, shade] = STEEL;
      glove(x, y - 3);
      for (let row = 0; row < 25; row++) {
        const half = 15 - (row > 18 ? (row - 18) * 0.8 : 0) - (row < 3 ? 2 - row : 0);
        for (let dx = -Math.floor(half); dx <= half; dx++) field.put(x + dx, y - 11 + row, row > 8 && row < 12 ? one : dx < -half * 0.4 ? light : dx < half * 0.4 ? body : shade);
      }
      for (const side of [-1, 1]) field.shape([[x + side * 14, y - 2], [x + side * 25, y + 17], [x + side * 12, y + 13]], side < 0 ? one : mix(one, INK, 0.25));
      field.rect(x - 6, y + 12, 13, 3, shade);
      field.disc(x, y - 5, 3, two);
      return;
    }
    case "bubble": {
      const r = 27 + Math.sin(t * 2.1) * 0.8;
      const [bx, by] = [x, y - 19 + Math.sin(t * 1.4)];
      glove(bx, y + Math.sin(t * 1.4));
      for (let row = -Math.floor(r); row <= r; row++) {
        const half = Math.sqrt(r * r - row * row);
        for (let dx = -Math.floor(half); dx <= half; dx++) {
          const far = Math.hypot(dx, row) / r;
          if (far > 0.8) field.tint(bx + dx, by + row, far > 0.955 ? WHITE : paint("#d6f8ff"), far > 0.955 ? 0.75 : (far - 0.8) * 2);
        }
      }
      field.oval(bx - 13, by - 14, 4, 6, WHITE);
      field.rect(bx - 17, by - 5, 2, 3, WHITE);
      field.tint(bx + 14, by + 15, WHITE, 0.8);
      return trail(field, x, y, t, way);
    }
    case "submarine": {
      const [body, light, shade] = paints("#ffc93f", "#ffe99a", "#c98a24").map(wash) as [Paint, Paint, Paint];
      const cy = y - 16;
      field.rect(x - 7, cy - 34, 3, 15, shade);
      field.rect(x - 7, cy - 35, 9, 3, shade);
      const turn = Math.sin(t * 13) * 9;
      field.line(x - 44, cy - turn, x - 44, cy + turn, STEEL[0], 2);
      field.rect(x - 43, cy - 2, 6, 4, shade);
      field.shape([[x - 39, cy - 14], [x - 28, cy - 4], [x - 28, cy + 4], [x - 39, cy + 14]], one);
      field.oval(x, cy, 37, 21, body);
      field.oval(x - 3, cy - 9, 27, 8, light);
      for (let dx = -34; dx <= 34; dx++) for (let row = 10; row < 20 * Math.sqrt(1 - (dx / 38) ** 2); row++) field.put(x + dx, cy + row, shade);
      // A window as large as it is.
      field.disc(x + 3, cy - 1, 18, shade);
      field.disc(x + 3, cy - 1, 16, paint("#bfeaf5"));
      if (!away) {
        field.disc(x + 3, cy - 1, 16, paint("#8fd0e4"));
        actor.paint(field, cy + 18, { x: x + 3, from: 41 });
      }
      for (let angle = 0; angle < 60; angle++) for (const r of [16, 17]) field.put(x + 3 + Math.cos(angle / 9.55) * r, cy - 1 + Math.sin(angle / 9.55) * r, shade);
      for (let row = 14; row < 27; row++) for (let dx = -18; dx <= 18; dx++) if (Math.hypot(dx, row) > 16.6 && Math.hypot(dx / 37, (row + 0) / 21) < 1) field.put(x + 3 + dx, cy - 1 + row, row > 12 ? shade : body);
      field.glow(x + 48, cy + 4, 34, paint("#fff3b0"), 0.6);
      field.rect(x + 35, cy + 1, 4, 6, WHITE);
      return trail(field, x - 40, cy + 6, t, way);
    }
    case "lift": {
      for (const side of [-13, 13]) for (let row = 0; row < y - 34; row++) field.put(x + side * 0.2, row, (row + Math.floor(t * 40)) % 4 < 2 ? paint("#c9ab7c") : paint("#8a6f4a"));
      field.line(x - 2, y - 40, x - 16, y - 26, paint("#a98a5c"));
      field.line(x + 2, y - 40, x + 16, y - 26, paint("#a98a5c"));
      field.rect(x - 16, y - 27, 1, 20, paint("#a98a5c"));
      field.rect(x + 16, y - 27, 1, 20, paint("#a98a5c"));
      glove(x, y + 1);
      basket(field, x, y, 17, (colour) => colour);
      field.rect(x - 21, y - 8, 4, 5, paint("#ffe9a0"));
      return field.glow(x - 19, y - 6, 46, WARM, 0.5);
    }
    case "ladder": {
      for (let row = 0; row < y + 26; row++) {
        const swing = row > y ? Math.sin(t * 3 + row / 8) * (row - y) * 0.09 : 0;
        const at = Math.floor(row - t * 0) % 4;
        field.put(x + 13 + swing, row, at < 2 ? paint("#d8b888") : paint("#9a7a50"));
        field.put(x + 14 + swing, row, at < 2 ? paint("#9a7a50") : paint("#d8b888"));
      }
      field.glow(x, y - 20, 44, WARM, 0.36);
      return glove(x, y);
    }
    case "cart": {
      const hop = Math.abs(Math.sin(t * 9)) > 0.93 ? 1 : 0;
      glove(x, y - 4 - hop);
      field.shape([[x - 21, y - 16 - hop], [x + 21, y - 16 - hop], [x + 16, y - 3 - hop], [x - 16, y - 3 - hop]], paint("#6f7f9a"));
      field.rect(x - 22, y - 18 - hop, 45, 3, STEEL[0]);
      for (const at of [-10, 0, 10]) field.rect(x + at, y - 15 - hop, 2, 11, STEEL[2]);
      for (const wheel of [-10, 10]) {
        field.disc(x + wheel, y - 1, 4, INK);
        const turn = t * 11;
        field.line(x + wheel - Math.cos(turn) * 3, y - 1 - Math.sin(turn) * 3, x + wheel + Math.cos(turn) * 3, y - 1 + Math.sin(turn) * 3, STEEL[0]);
      }
      field.rect(x + 21, y - 24 - hop, 5, 6, paint("#ffe9a0"));
      field.glow(x + 40, y - 16, 60, WARM, 0.6);
      if (Math.sin(t * 6) > 0.6) for (let spark = 0; spark < 5; spark++) field.put(x - 14 - hash(spark, Math.floor(t * 20)) * 12, y + 2 - hash(spark, Math.floor(t * 20) + 1) * 5, paint("#ffd34d"));
      return;
    }
    case "bike":
      field.glow(x + 38, y - 14, 56, WARM, 0.55);
      return glove(x, y);
  }
}

/** Woven, up to the waist of who stands in it. */
function basket(field: Field, x: number, y: number, half: number, wash: (colour: Paint) => Paint): void {
  for (let row = 0; row < 13; row++) for (let dx = -half + (row > 10 ? 1 : 0); dx <= half - (row > 10 ? 1 : 0); dx++) field.put(x + dx, y - 9 + row, wash(row < 2 ? paint("#d8a868") : ((dx + 40) >> 1) % 2 === ((row >> 1) & 1) ? paint("#a8763f") : paint("#8a5c30")));
}

function trail(field: Field, x: number, y: number, t: number, way: Way): void {
  for (let index = 0; index < 12; index++) {
    const age = wrap(t * 0.7 + index / 12, 1);
    field.ring(x + Math.sin(index * 4 + t * 2) * 9, y - 30 * (way === "down" ? 1 : -0.4) - age * (way === "down" ? 56 : -46), 0.6 + hash(index, 3) * 2.6, paint("#e6fbff"));
  }
}

/** Where one thing became another: a little smoke. */
export function puff(field: Field, x: number, y: number, age: number, colour: Paint = paint("#fff6ea")): void {
  if (age < 0 || age > 1) return;
  for (let index = 0; index < 13; index++) {
    const angle = index * 2.4;
    const far = 8 + age * 30 * (0.6 + hash(index, 5) * 0.6);
    field.disc(x + Math.cos(angle) * far, y - 20 + Math.sin(angle) * far * 0.8, (1 - age) * (4 + hash(index, 6) * 5), index % 3 ? colour : mix(colour, INK, 0.12));
  }
}
