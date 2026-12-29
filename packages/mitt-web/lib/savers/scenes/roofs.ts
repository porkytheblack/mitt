import { clamp, dither, hash, mix, noise, paint, paints, wrap, type Field, type Paint } from "../field";
import { letters } from "../letters";
import type { Mood } from "../../mitt/moods";
import type { Noise } from "../noises";

// What there is on the roofs. There is somebody on nearly every one of them.

export interface Up {
  readonly t: number;
  readonly beat: number;
  /** The row of the wall behind, and the row one walks on. */
  readonly roof: number;
  readonly ground: number;
  readonly seed: number;
  readonly night: number;
  readonly fall: number;
}
export interface Stand {
  /** What the glove does when it gets there, for how long, and how far beside it. */
  readonly mood: Mood;
  readonly for: number;
  readonly aside: number;
  /** What is heard of it when it is near. */
  readonly noise: Noise;
  /** Paints it with its middle at x. */
  readonly draw: (field: Field, x: number, up: Up) => void;
}

const INK = paint("#0d0b1e");
const WHITE = paint("#ffffff");
const LAMP = paint("#ffd98a");
const WOOD = paints("#a8623c", "#d08a55", "#74402c") as [Paint, Paint, Paint];
const METAL = paints("#8a90b0", "#c9cfe8", "#565a7a") as [Paint, Paint, Paint];

export function steam(field: Field, x: number, y: number, t: number, { count = 9, high = 40, wide = 5 }: { count?: number; high?: number; wide?: number } = {}): void {
  for (let puff = 0; puff < count; puff++) {
    const age = wrap(t * 0.3 + puff / count, 1);
    const [px, py, r] = [x + Math.sin(t * 0.9 + puff * 2 + age * 3) * 4 + age * 8, y - age * high, 1.5 + age * wide];
    for (let row = -Math.floor(r); row <= r; row++) for (let dx = -Math.floor(r); dx <= r; dx++) if (dx * dx + row * row < r * r && dither(Math.round(px + dx), Math.round(py + row)) > age * 0.9) field.tint(px + dx, py + row, paint("#ffe9e0"), 0.4 * (1 - age * 0.6));
  }
}
function paperLamp(field: Field, x: number, y: number, t: number, colour: Paint = paint("#ff6a4a")): void {
  const swing = Math.sin(t * 1.1 + x) * 1.2;
  field.rect(x + swing / 2, y - 10, 1, 5, INK);
  field.oval(x + swing, y, 4, 5, colour);
  field.rect(x + swing - 1, y - 4, 3, 9, mix(colour, WHITE, 0.4));
  field.rect(x + swing - 2, y + 5, 5, 1, paint("#ffd34d"));
  field.glow(x + swing, y, 21, colour, 0.65);
}
/** Somebody, seen from the side they turn: hat, coat and all. Their feet on y. */
function person(field: Field, x: number, y: number, seed: number, bow = 0): void {
  const coat = paints("#c9504a", "#3f7ab0", "#d9a04a", "#5f9a6a", "#8a63b0", "#e07aa0")[Math.floor(hash(seed, 1) * 6)]!;
  const skin = paints("#e8c49a", "#a8714a", "#f4d8b8", "#7a4a34")[Math.floor(hash(seed, 2) * 4)]!;
  field.rect(x - 2, y - 5, 2, 5, INK);
  field.rect(x + 1, y - 5, 2, 5, INK);
  field.rect(x - 3 + bow * 0.4, y - 14, 7, 10, coat);
  field.rect(x - 3 + bow, y - 21, 7, 7, skin);
  if (hash(seed, 3) > 0.5) {
    field.rect(x - 4 + bow, y - 22, 9, 2, mix(coat, INK, 0.4));
    field.rect(x - 2 + bow, y - 25, 5, 3, mix(coat, INK, 0.4));
  } else field.rect(x - 4 + bow, y - 22, 8, 3, paints("#3a2a30", "#e8e0d8", "#7a4a2a")[Math.floor(hash(seed, 4) * 3)]!);
  field.put(x + 2 + bow, y - 18, INK);
}
function catOn(field: Field, x: number, y: number, t: number, coat: Paint, asleep = false): void {
  field.oval(x + 4, y - 3, 6, 4, coat);
  const head = asleep ? 3 : 6;
  field.disc(x - 2, y - head, 3, coat);
  field.put(x - 4, y - head - 4, coat);
  field.put(x, y - head - 4, coat);
  if (!asleep && Math.sin(t * 0.7 + x) > -0.6) for (const eye of [-3, -1]) field.put(x + eye, y - head, paint("#ffe27a"));
  for (let tail = 0; tail < 8; tail++) field.put(x + 9 + tail * 0.7, y - 2 - Math.sin(tail / 3 + t) * 2, coat);
}

function noodles(field: Field, middle: number, { t, ground }: Up): void {
  const [x, y] = [Math.round(middle) - 30, ground - 2];
  field.glow(x + 27, y - 34, 68, paint("#ff9a4c"), 0.42);
  for (const post of [2, 55]) field.rect(x + post, y - 58, 2, 40, WOOD[2]);
  field.rect(x + 4, y - 46, 51, 24, paint("#5a2f34"));
  for (let bottle = 0; bottle < 8; bottle++) {
    field.rect(x + 8 + bottle * 6, y - 43, 3, 7, paints("#7ad0a0", "#e8a04a", "#d0605a", "#a0c0e8")[bottle & 3]!);
    field.put(x + 9 + bottle * 6, y - 44, paint("#fff0d0"));
  }
  field.rect(x + 6, y - 36, 48, 1, WOOD[1]);
  // The one who cooks.
  const nod = Math.sin(t * 2.4) > 0 ? 1 : 0;
  field.rect(x + 25, y - 34 + nod, 9, 10, paint("#e8c49a"));
  field.rect(x + 23, y - 37 + nod, 13, 4, WHITE);
  field.rect(x + 24, y - 35 + nod, 11, 1, paint("#e8455a"));
  field.put(x + 27, y - 30 + nod, INK);
  field.put(x + 31, y - 30 + nod, INK);
  field.rect(x + 27, y - 27 + nod, 5, 1, paint("#8a5a4a"));
  field.rect(x + 22, y - 25 + nod, 15, 6, paint("#3a5a9a"));
  field.line(x + 37, y - 23, x + 42, y - 27 - Math.sin(t * 5) * 2, paint("#e8c49a"), 2);
  field.rect(x, y - 20, 60, 15, WOOD[0]);
  field.rect(x - 2, y - 22, 64, 3, WOOD[1]);
  for (let plank = 0; plank < 60; plank += 10) field.rect(x + plank, y - 19, 1, 14, WOOD[2]);
  letters(field, "NOODLES", x + 17, y - 15, paint("#ffe6b0"));
  for (const wheel of [11, 48]) {
    field.disc(x + wheel, y - 2, 6, INK);
    field.disc(x + wheel, y - 2, 4, WOOD[2]);
    field.disc(x + wheel, y - 2, 1.4, WOOD[1]);
  }
  field.rect(x + 40, y - 28, 13, 6, paint("#9aa0b8"));
  field.rect(x + 39, y - 29, 15, 1, paint("#d5daea"));
  for (const bowl of [7, 15]) {
    field.rect(x + bowl, y - 25, 6, 2, WHITE);
    field.rect(x + bowl + 1, y - 23, 4, 1, paint("#d8486a"));
  }
  steam(field, x + 46, y - 31, t);
  for (let stripe = 0; stripe < 11; stripe++) {
    const colour = stripe % 2 ? paint("#fff0dc") : paint("#e8455a");
    field.shape([[x - 6 + stripe * 6 + 4, y - 66], [x + stripe * 6 + 2, y - 66], [x + stripe * 6.4, y - 56], [x - 6.4 + stripe * 6.4, y - 56]], colour);
    field.rect(x - 6 + stripe * 6.4, y - 56, 6, 3 + (Math.sin(t * 1.4 + stripe) > 0.3 ? 1 : 0), colour);
  }
  for (const lamp of [-4, 62]) paperLamp(field, x + lamp, y - 45, t);
}

function tank(field: Field, x: number, { t, roof }: Up): void {
  const left = Math.round(x) - 19;
  const shade = paint("#241a38");
  for (const leg of [4, 18, 32]) field.rect(left + leg, roof - 34, 2, 36, shade);
  field.line(left + 4, roof - 6, left + 34, roof - 30, shade);
  field.rect(left, roof - 74, 38, 40, paint("#5a3a4a"));
  for (let plank = 0; plank < 38; plank += 5) field.rect(left + plank, roof - 74, 1, 40, paint("#3e2838"));
  for (const hoop of [68, 54, 40]) field.rect(left, roof - hoop, 38, 1, paint("#8a6a7a"));
  field.shape([[left - 3, roof - 74], [left + 41, roof - 74], [left + 19, roof - 90]], paint("#7a4a55"));
  field.rect(left + 40, roof - 70, 2, 72, METAL[2]);
  const drop = wrap(t * 0.8, 1);
  field.rect(left + 12, roof - 34 + drop * drop * 30, 1, 2, paint("#c9dcff"));
  // The cats have found the only dry place, and there is always room for one more.
  for (const [index, dx] of [6, 21, 33].entries()) catOn(field, left + dx, roof - 1, t + index * 2, paints("#1a1226", "#c97a3c", "#d9d0c4")[index]!, index === 1);
}

function greenhouse(field: Field, x: number, { t, roof, night, seed }: Up): void {
  const [left, wide, tall] = [Math.round(x) - 44, 88, 46];
  const [frame, glass] = [paint("#d9e6e0"), paint("#4f8f86")];
  field.glow(x, roof - 24, 74, paint("#c9ff9a"), 0.24 + night * 0.24);
  field.rect(left, roof - tall, wide, tall, glass);
  for (let plant = 0; plant < 15; plant++) {
    const [px, high] = [left + 5 + plant * 5.6, 12 + hash(plant, seed) * 27];
    const green = paints("#3f8a4a", "#6fc05a", "#a5dc6a")[plant % 3]!;
    for (let leaf = 0; leaf < 5; leaf++) field.line(px, roof - 4 - high * (leaf / 6), px + (leaf % 2 ? 7 : -7), roof - 9 - high * (leaf / 5) + Math.sin(t * 0.8 + plant) * 1, green, 2);
    if (plant % 3 === 0) field.disc(px, roof - 6 - high, 3, paints("#ff7ab0", "#ffd34d", "#ff8a5a", "#c08aff")[plant % 4]!);
  }
  for (let column = 0; column <= wide; column += 11) field.rect(left + column, roof - tall, 1, tall, frame);
  field.rect(left, roof - tall, wide + 1, 1, frame);
  field.rect(left, roof - 25, wide + 1, 1, frame);
  for (let row = 0; row < 15; row++) for (const side of [-1, 1]) {
    field.put(x + side * (wide / 2 - row * 2.9), roof - tall - row, frame);
    for (let dx = 0; dx < wide / 2 - row * 2.9; dx++) field.tint(x + side * dx, roof - tall - row, glass, 0.8);
  }
  for (let fly = 0; fly < 5; fly++) field.glow(x + Math.sin(t * 0.7 + fly * 2) * 38, roof - 26 + Math.sin(t * 1.1 + fly) * 14, 5, paint("#f4ff9a"), 0.9 * Math.abs(Math.sin(t * 2 + fly)));
  // She waters them, whatever the weather.
  person(field, x + 22, roof - 1, seed + 4, 1);
  field.rect(x + 27, roof - 13, 6, 4, paint("#e8604a"));
}

function pigeons(field: Field, x: number, { t, roof, seed }: Up): void {
  const left = Math.round(x) - 28;
  field.rect(left, roof - 44, 56, 44, paint("#7a5a4a"));
  for (let plank = 0; plank < 56; plank += 6) field.rect(left + plank, roof - 44, 1, 44, paint("#5a4038"));
  field.shape([[left - 5, roof - 43], [left + 61, roof - 43], [left + 46, roof - 58], [left + 10, roof - 58]], paint("#3f7a8a"));
  for (let hole = 0; hole < 8; hole++) {
    const [hx, hy] = [left + 5 + (hole % 4) * 13, roof - 38 + Math.floor(hole / 4) * 18];
    field.rect(hx, hy, 9, 10, INK);
    field.rect(hx - 1, hy + 10, 11, 2, paint("#c9a070"));
    if (hash(hole, seed) > 0.35) {
      const nod = Math.sin(t * 3 + hole * 2) > 0.7 ? 1 : 0;
      field.disc(hx + 4, hy + 7, 3, METAL[0]);
      field.disc(hx + 5 + nod, hy + 3, 2, METAL[1]);
      field.put(hx + 8 + nod, hy + 3, paint("#ffb04a"));
    }
  }
  // Some of them are out, round and round.
  for (let bird = 0; bird < 9; bird++) {
    const angle = t * 0.8 + bird * 0.23;
    const [bx, by] = [x + Math.cos(angle) * (52 + bird * 2), roof - 88 + Math.sin(angle) * 15 + bird];
    const flap = Math.sin(t * 11 + bird) > 0 ? -2 : 2;
    field.rect(bx - 1, by, 4, 2, METAL[1]);
    field.line(bx, by, bx - 3, by + flap, WHITE);
    field.line(bx + 1, by, bx + 4, by + flap, WHITE);
  }
}

function washing(field: Field, x: number, { t, roof, seed, fall }: Up): void {
  for (const post of [-52, 0, 52]) field.rect(x + post, roof - 52, 2, 52, WOOD[2]);
  for (const row of [0, 1]) for (let step = -52; step < 52; step++) {
    const sag = Math.sin((wrap(step, 52) / 52) * Math.PI) * 5;
    field.put(x + step, roof - 50 + row * 20 + sag, paint("#d9d0e6"));
  }
  const wind = 1 + fall * 2;
  for (let piece = 0; piece < 12; piece++) {
    const row = piece % 2;
    const [px, sag] = [x - 47 + piece * 8, Math.sin((wrap(piece * 8 + 5, 52) / 52) * Math.PI) * 5];
    const colour = paints("#ff8a7a", "#fff4dc", "#6fc0e8", "#ffd34d", "#b58af0", "#8ad09a")[Math.floor(hash(piece, seed) * 6)]!;
    const top = roof - 49 + row * 20 + sag;
    const kind = Math.floor(hash(piece, seed + 1) * 4);
    for (let line = 0; line < (kind === 1 ? 17 : 13); line++) {
      const blow = Math.sin(t * 2.2 + piece + line / 4) * line * 0.12 * wind;
      const half = kind === 0 ? (line < 4 ? 5 : 3) : kind === 1 ? 5 : kind === 2 ? 2 : line > 5 ? 0 : 3;
      if (kind === 3 && line > 5) {
        field.rect(px - 3 + blow, top + line, 2, 1, colour);
        field.rect(px + 2 + blow, top + line, 2, 1, colour);
      } else field.rect(px - half + blow, top + line, half * 2 + 1, 1, kind === 1 && line % 5 === 2 ? mix(colour, paint("#d8486a"), 0.6) : colour);
    }
    field.rect(px, top - 1, 1, 3, WOOD[1]);
  }
  field.rect(x + 34, roof - 7, 13, 7, WOOD[1]);
}

function observatory(field: Field, x: number, { t, roof, seed, night }: Up): void {
  field.rect(x - 27, roof - 34, 55, 34, paint("#8a86b0"));
  field.rect(x - 27, roof - 34, 55, 2, METAL[1]);
  field.rect(x + 16, roof - 34, 12, 34, paint("#65618a"));
  field.rect(x - 6, roof - 20, 11, 20, INK);
  field.rect(x - 5, roof - 19, 9, 19, LAMP);
  field.glow(x, roof - 10, 26, LAMP, 0.6);
  const turn = Math.sin(t * 0.13 + seed) * 12;
  for (let row = 0; row < 25; row++) {
    const half = 25 * Math.sqrt(1 - (row / 25) ** 2);
    for (let dx = -Math.floor(half); dx <= half; dx++) field.put(x + dx, roof - 35 - row, Math.abs(dx - turn - row * 0.2) < 5 ? INK : dx > half * 0.45 ? METAL[2] : dx < -half * 0.6 ? METAL[1] : METAL[0]);
  }
  field.line(x + turn, roof - 42, x + turn + 17, roof - 74, paint("#e6c27a"), 6);
  field.line(x + turn + 14, roof - 69, x + turn + 19, roof - 79, paint("#fff0c0"), 8);
  // What it has found up there, for those who are quick.
  if (night > 0.4) for (let step = 0; step < 60; step += 2) field.tint(x + turn + 20 + step * 0.52, roof - 80 - step, paint("#cfe6ff"), 0.5 - step * 0.008);
  person(field, x - 38, roof - 1, seed + 1, 0);
}

function billboard(field: Field, x: number, { t, roof, seed, beat }: Up): void {
  for (const leg of [-34, 0, 34]) {
    field.rect(x + leg, roof - 34, 2, 34, METAL[2]);
    field.line(x + leg, roof - 4, x + leg + 14, roof - 30, METAL[2]);
  }
  field.rect(x - 48, roof - 88, 97, 56, INK);
  field.rect(x - 46, roof - 86, 93, 52, paints("#2a4fa0", "#a03a6a", "#1f6f6a")[seed % 3]!);
  const show = Math.floor(t / 7 + seed) % 4;
  const cy = roof - 60;
  if (show === 0) {
    letters(field, "MITT", x - 31, cy - 9, paint("#fff0b0"), 4);
    for (let bulb = 0; bulb < 23; bulb++) if ((bulb + Math.floor(beat * 2)) % 3 === 0) for (const y of [-24, 23]) field.rect(x - 44 + bulb * 4, cy + y, 2, 1, paint("#ffd34d"));
  } else if (show === 1) {
    // A fizzy drink, so it says.
    field.rect(x - 34, cy - 14, 15, 32, paint("#7de0b0"));
    field.rect(x - 30, cy - 22, 7, 9, paint("#7de0b0"));
    field.rect(x - 34, cy - 4, 15, 9, WHITE);
    for (let fizz = 0; fizz < 9; fizz++) field.disc(x - 27 + Math.sin(fizz * 3 + t) * 9, cy - 12 - wrap(t * 14 + fizz * 5, 14), 1, WHITE);
    letters(field, "FIZZ", x - 9, cy - 5, WHITE, 3);
  } else if (show === 2) {
    // The weather, a little late.
    field.disc(x - 25, cy, 11, paint("#ffd34d"));
    for (let ray = 0; ray < 8; ray++) field.line(x - 25 + Math.cos(ray * 0.785 + t * 0.4) * 14, cy + Math.sin(ray * 0.785 + t * 0.4) * 14, x - 25 + Math.cos(ray * 0.785 + t * 0.4) * 19, cy + Math.sin(ray * 0.785 + t * 0.4) * 19, paint("#ffd34d"));
    letters(field, "SUNNY", x - 1, cy - 5, WHITE, 2);
  } else {
    // Two eyes that follow whoever goes by.
    for (const side of [-19, 19]) {
      field.oval(x + side, cy, 15, 12, WHITE);
      field.disc(x + side + Math.sin(t * 0.5) * 6, cy + 1, 5, paint("#4fc0f0"));
      field.disc(x + side + Math.sin(t * 0.5) * 7, cy + 1, 2.4, INK);
      if (wrap(t, 4) < 0.16) field.oval(x + side, cy, 15, 12, paint("#ff9ab0"));
    }
  }
  field.glow(x, cy, 76, paint("#a5c9ff"), 0.2);
  for (const lamp of [-30, 0, 30]) field.glow(x + lamp, roof - 91, 14, WHITE, 0.5);
}

function jazz(field: Field, x: number, { roof, beat, seed }: Up): void {
  const bob = (who: number) => (wrap(beat + who * 0.5, 1) < 0.3 ? 1 : 0);
  field.glow(x, roof - 30, 78, paint("#ff8ac0"), 0.34);
  field.rect(x - 52, roof - 4, 104, 5, WOOD[0]);
  field.rect(x - 52, roof - 4, 104, 1, WOOD[1]);
  for (const post of [-52, 50]) field.rect(x + post, roof - 62, 2, 58, WOOD[2]);
  for (let step = 0; step < 104; step++) {
    const y = roof - 60 + Math.sin((wrap(step, 26) / 26) * Math.PI) * 5;
    field.put(x - 52 + step, y, INK);
    if (step % 13 === 6) {
      const colour = paints("#ffd98a", "#ff9ab0", "#9ae0ff", "#b5ff9a")[(step / 13) & 3]!;
      field.rect(x - 53 + step, y + 1, 2, 3, colour);
      field.glow(x - 52 + step, y + 2, 9 + bob(step) * 5, colour, 0.6);
    }
  }
  // A double bass, a horn, and one who only needs a box.
  person(field, x - 31, roof - 4, seed + 11, bob(0));
  field.oval(x - 22, roof - 12, 6, 8, paint("#a85a2c"));
  field.oval(x - 22, roof - 20, 4, 5, paint("#c9743c"));
  field.rect(x - 23, roof - 41, 2, 26, paint("#5a2f1c"));
  field.line(x - 28, roof - 16, x - 21, roof - 18 + Math.sin(beat * Math.PI * 2) * 2, paint("#e8c49a"), 2);
  person(field, x + 2, roof - 4, seed + 12, bob(1));
  field.line(x + 5, roof - 19, x + 14, roof - 14 - bob(1) * 3, paint("#ffd34d"), 2);
  field.disc(x + 16, roof - 14 - bob(1) * 3, 4, paint("#ffd34d"));
  field.disc(x + 16, roof - 14 - bob(1) * 3, 2, paint("#a06a1c"));
  field.rect(x + 28, roof - 16, 14, 12, WOOD[1]);
  field.disc(x + 35, roof - 10, 3, INK);
  person(field, x + 34, roof - 13, seed + 13, bob(0));
  field.rect(x + 29, roof - 18 + bob(0) * 2, 4, 2, paint("#e8c49a"));
  field.rect(x + 38, roof - 18 + bob(1) * 2, 4, 2, paint("#e8c49a"));
  for (let note = 0; note < 4; note++) {
    const age = wrap(beat / 4 + note / 4, 1);
    const [nx, ny] = [x + 18 + age * 26 + Math.sin(age * 9 + note) * 4, roof - 22 - age * 48];
    const colour = mix(paint("#fff0b0"), paint("#ff8ac0"), age);
    if (age > 0.9) continue;
    field.rect(nx, ny, 3, 2, colour);
    field.rect(nx + 2, ny - 6, 1, 7, colour);
    field.rect(nx + 3, ny - 6, 2, 2, colour);
  }
}

function bath(field: Field, x: number, { t, roof, ground, seed }: Up): void {
  // A hot tub made of half a barrel, and those who sit in it best.
  const y = Math.round((roof + ground) / 2) - 3;
  field.glow(x, y - 18, 64, paint("#ffb07a"), 0.34);
  field.rect(x - 41, y - 22, 82, 23, WOOD[0]);
  for (let plank = 0; plank < 82; plank += 6) field.rect(x - 41 + plank, y - 22, 1, 23, WOOD[2]);
  for (const hoop of [-18, -6]) field.rect(x - 42, y + hoop, 84, 2, METAL[2]);
  field.oval(x, y - 22, 41, 6, WOOD[1]);
  field.oval(x, y - 22, 38, 5, paint("#5fc0d0"));
  for (let one = 0; one < 3; one++) {
    const [cx, sink] = [x - 23 + one * 23, Math.sin(t * 0.9 + one * 2) * 1.2];
    const fur = one === 1 ? paint("#b07a4a") : paint("#8a5a38");
    field.rect(cx - 8, y - 35 + sink, 16, 13, fur);
    field.rect(cx + (one === 2 ? -11 : 5), y - 31 + sink, 6, 7, mix(fur, INK, 0.15));
    field.rect(cx - 7, y - 37 + sink, 3, 3, fur);
    field.rect(cx + 2, y - 37 + sink, 3, 3, fur);
    field.rect(cx + (one === 2 ? -6 : 3), y - 31 + sink, 2, 1, INK);
    // With an orange on top, or a towel.
    if (one === (seed & 1)) {
      field.disc(cx - 1, y - 39 + sink, 3, paint("#ff9a3c"));
      field.put(cx - 1, y - 43 + sink, paint("#6fae4c"));
    } else field.rect(cx - 6, y - 38 + sink, 10, 3, WHITE);
    field.oval(cx, y - 22, 10, 1.6, paint("#a8e6ee"));
  }
  steam(field, x - 20, y - 34, t, { count: 8, high: 46, wide: 6 });
  steam(field, x + 18, y - 34, t + 5, { count: 8, high: 52, wide: 6 });
  paperLamp(field, x - 52, y - 36, t, paint("#ffb35a"));
  paperLamp(field, x + 52, y - 36, t + 1, paint("#ffb35a"));
}

function cinema(field: Field, x: number, { t, roof, seed }: Up): void {
  // Somebody has hung out a sheet, and shows the old ones.
  for (const post of [-56, 34]) field.rect(x + post, roof - 78, 2, 78, WOOD[2]);
  field.rect(x - 54, roof - 76, 88, 52, paint("#e8e6f0"));
  const flick = 0.05 * hash(Math.floor(t * 12), 2);
  const grey = (light: number) => mix(paint("#2a2834"), paint("#f6f2e8"), clamp(light + flick));
  field.rect(x - 51, roof - 73, 82, 46, grey(0.55));
  const [cx, cy, film] = [x - 10, roof - 50, Math.floor(t / 11 + seed) % 4];
  if (film === 0) {
    // A rocket, and a moon that minds.
    field.disc(cx + 18, cy - 4, 14, grey(0.95));
    for (const eye of [13, 21]) field.rect(cx + eye, cy - 8, 2, 3, grey(0.1));
    const at = wrap(t * 9, 60);
    field.shape([[cx - 38 + at, cy + 8 - at * 0.2], [cx - 38 + at, cy + 14 - at * 0.2], [cx - 28 + at, cy + 10 - at * 0.2]], grey(0.1));
    field.oval(cx + 18, cy + (at > 40 ? 3 : 2), at > 40 ? 4 : 5, at > 40 ? 4 : 1, grey(0.1));
  } else if (film === 1) {
    // A chase that never ends.
    for (let house = 0; house < 6; house++) field.rect(cx - 40 + wrap(house * 16 - t * 26, 82), cy - 8 - hash(house, 2) * 8, 11, 32, grey(0.4));
    for (const [index, dx] of [-20, 10].entries()) {
      const hop = Math.abs(Math.sin(t * 9 + index)) * 3;
      field.rect(cx + dx, cy + 4 - hop, 7, 10, grey(index ? 0.95 : 0.08));
      field.rect(cx + dx + 1, cy - 3 - hop, 5, 6, grey(0.9));
      field.rect(cx + dx, cy - 5 - hop, 7, 2, grey(0.05));
      field.line(cx + dx + 2, cy + 14 - hop, cx + dx + 2 + Math.sin(t * 14) * 4, cy + 20, grey(0.05), 2);
    }
  } else if (film === 2) {
    // Two who dance.
    const turn = Math.sin(t * 1.4);
    for (const side of [-1, 1]) {
      field.rect(cx + side * 5 * turn - 3, cy - 6, 6, 20, grey(side > 0 ? 0.95 : 0.05));
      field.disc(cx + side * 5 * turn, cy - 11, 3.4, grey(0.85));
    }
    field.shape([[cx + 5 * turn, cy], [cx + 5 * turn + 11, cy + 16], [cx + 5 * turn - 9, cy + 16]], grey(0.95));
  } else {
    const left = 3 - Math.floor(wrap(t, 4));
    field.ring(cx, cy, 18, grey(0.05), 2);
    field.line(cx, cy, cx + Math.sin(t * 6.28) * 18, cy - Math.cos(t * 6.28) * 18, grey(0.05));
    field.rect(cx - 3, cy - 7, 7, 14, grey(0.1));
    for (let row = 0; row < left; row++) field.rect(cx - 1, cy - 5 + row * 4, 3, 2, grey(0.95));
  }
  // The beam, the box it comes from, and the backs of those who watch.
  for (let step = 0; step < 34; step++) for (let row = -step * 0.66; row < step * 0.66; row++) if (dither(Math.round(x + 60 - step), Math.round(roof - 34 + row)) < 0.24) field.tint(x + 64 - step, roof - 34 - step * 0.45 + row, WHITE, 0.34);
  field.rect(x + 62, roof - 40, 13, 10, METAL[2]);
  field.disc(x + 65, roof - 44, 4, METAL[0]);
  field.disc(x + 73, roof - 44, 4, METAL[0]);
  field.rect(x + 67, roof - 30, 2, 30, METAL[2]);
  field.glow(x + 62, roof - 35, 15, WHITE, 0.8);
  for (let seat = 0; seat < 6; seat++) {
    const sx = x - 48 + seat * 14;
    field.rect(sx, roof - 9, 8, 9, paint("#3a2c50"));
    if (hash(seat, seed) > 0.25) field.disc(sx + 4, roof - 13, 3.4, paints("#3a2a30", "#8a5a34", "#d9cfc4", "#5a3a5a")[seat & 3]!);
  }
}

function tree(field: Field, x: number, { t, roof, seed, night }: Up): void {
  // In a tub that somebody carried up when it was small.
  const [one, two, three] = [paints("#ffb0d0", "#ffd9e8", "#e87aac"), paints("#ff9a4c", "#ffd07a", "#d8603a"), paints("#8fd07a", "#d6f0a0", "#4f9a5a")][seed % 3]! as [Paint, Paint, Paint];
  field.rect(x - 21, roof - 11, 42, 12, WOOD[0]);
  field.rect(x - 23, roof - 13, 46, 3, WOOD[1]);
  for (let step = 0; step < 34; step++) field.rect(x - 3 + Math.sin(step / 9) * 3, roof - 13 - step, 7 - step / 9, 1, paint("#5a3a34"));
  field.line(x + 2, roof - 36, x - 18, roof - 54, paint("#5a3a34"), 3);
  field.line(x + 2, roof - 36, x + 20, roof - 52, paint("#5a3a34"), 3);
  for (let blot = 0; blot < 28; blot++) {
    const angle = blot * 2.4;
    const far = Math.sqrt(blot / 28);
    const [bx, by] = [x + Math.cos(angle) * far * 38 + Math.sin(t * 0.6 + blot) * 0.8, roof - 62 + Math.sin(angle) * far * 20];
    field.disc(bx, by, 9, by > roof - 58 ? three : one);
    field.disc(bx - 2, by - 3, 5, by > roof - 60 ? one : two);
  }
  for (const [dx, dy] of [[-26, -42], [0, -38], [25, -44]] as const) paperLamp(field, x + dx, roof + dy, t + dx, LAMP);
  for (let petal = 0; petal < 24; petal++) {
    const age = wrap(t * 0.13 + hash(petal, 1), 1);
    field.rect(x - 34 + hash(petal, 2) * 68 + age * 30 + Math.sin(t * 1.6 + petal) * 5, roof - 58 + age * 74, 2, 1, petal % 3 ? one : two);
  }
  field.glow(x, roof - 60, 58, two, 0.12 + night * 0.12);
  field.rect(x + 30, roof - 8, 24, 2, WOOD[1]);
  field.rect(x + 32, roof - 6, 2, 6, WOOD[2]);
  field.rect(x + 50, roof - 6, 2, 6, WOOD[2]);
}

function chess(field: Field, x: number, { t, roof, seed }: Up): void {
  // It has been going on for eleven years.
  field.rect(x, roof - 62, 2, 62, METAL[1]);
  for (let dx = -38; dx <= 38; dx++) {
    const high = Math.sqrt(1 - (dx / 39) ** 2) * 16;
    field.rect(x + dx, roof - 58 - high, 1, high + (dx % 10 ? 2 : 0), Math.floor((dx + 38) / 11) % 2 ? paint("#fff0dc") : paint("#4a8ac0"));
  }
  field.rect(x - 13, roof - 17, 27, 3, WOOD[1]);
  field.rect(x - 2, roof - 14, 5, 14, WOOD[2]);
  for (let square = 0; square < 13; square++) field.rect(x - 12 + square * 2, roof - 18, 2, 1, square % 2 ? INK : WHITE);
  for (let piece = 0; piece < 6; piece++) field.rect(x - 11 + Math.floor(hash(piece, Math.floor(t / 13)) * 11) * 2, roof - 21, 1, 3, piece % 2 ? INK : WHITE);
  const thinks = Math.floor(t / 6.5) % 2;
  person(field, x - 21, roof - 1, seed + 20, thinks ? 1 : 0);
  person(field, x + 24, roof - 1, seed + 27, thinks ? 0 : -2);
  field.rect(x - 28, roof - 6, 13, 6, WOOD[0]);
  field.rect(x + 18, roof - 6, 13, 6, WOOD[0]);
  const [bx, by] = [x + (thinks ? -26 : 20), roof - 42];
  for (let dot = 0; dot < 3; dot++) field.rect(bx + dot * 5, by + (Math.sin(t * 4 + dot) > 0 ? -1 : 0), 2, 2, WHITE);
  field.glow(x, roof - 34, 44, LAMP, 0.4);
}

function pond(field: Field, x: number, { t, roof, ground, seed }: Up): void {
  const y = Math.round((roof + ground) / 2) - 1;
  field.oval(x, y, 50, 8, paint("#7a7690"));
  field.oval(x, y, 46, 6, paint("#1f5a7a"));
  field.oval(x - 6, y - 1, 36, 3.4, paint("#2f7a98"));
  for (let fish = 0; fish < 5; fish++) {
    const angle = t * (0.25 + fish * 0.04) + fish * 1.4;
    const [fx, fy] = [x + Math.cos(angle) * 34, y + Math.sin(angle) * 3.4];
    const colour = paints("#ff7a3c", "#fff4e8", "#ffd34d", "#ff5a4a", "#f0e0d0")[fish]!;
    field.oval(fx, fy, 4, 1.6, colour);
    field.put(fx - Math.sign(-Math.sin(angle)) * 5, fy, colour);
  }
  for (let pad = 0; pad < 5; pad++) {
    const px = x - 36 + pad * 17 + hash(pad, seed) * 6;
    field.oval(px, y + (pad % 2 ? 3 : -3), 5, 1.6, paint("#4f9a5a"));
    if (pad % 2) field.disc(px, y + 1, 2, paint("#ffb0d0"));
  }
  // A red bridge that goes from one side to the same side.
  for (let step = -44; step <= 44; step++) {
    const top = y - 6 - Math.sqrt(1 - (step / 46) ** 2) * 20;
    field.rect(x + step, top, 1, 4, paint("#d8483a"));
    field.rect(x + step, top - 10, 1, 2, paint("#f06a4a"));
    if (step % 11 === 0) field.rect(x + step, top - 11, 2, 12, paint("#a8342c"));
  }
  const frog = wrap(t, 6);
  field.oval(x + 20, y - 1 - (frog < 0.6 ? Math.sin((frog / 0.6) * Math.PI) * 9 : 0), 3, 2, paint("#8fd84c"));
  for (const side of [-50, 50]) {
    field.rect(x + side - 3, y - 13, 7, 13, METAL[0]);
    field.rect(x + side - 5, y - 16, 11, 3, METAL[1]);
    field.rect(x + side - 1, y - 11, 3, 4, LAMP);
    field.glow(x + side, y - 9, 20, LAMP, 0.6);
  }
}

function workshop(field: Field, x: number, { t, roof, seed }: Up): void {
  // An aeroplane, nearly.
  const [body, light] = paints("#e8604a", "#ff9a7a") as [Paint, Paint];
  const y = roof - 20;
  field.oval(x, y, 37, 8, body);
  field.oval(x - 4, y - 3, 28, 2.4, light);
  field.shape([[x - 36, y - 2], [x - 49, y - 18], [x - 40, y - 18], [x - 26, y - 4]], body);
  field.rect(x - 14, y - 27, 38, 3, paint("#ffd34d"));
  field.rect(x - 14, y + 2, 38, 3, paint("#ffd34d"));
  for (const strut of [-10, 18]) field.rect(x + strut, y - 25, 1, 28, WOOD[2]);
  for (let rib = 0; rib < 7; rib++) field.rect(x - 32 + rib * 3, y - 4, 1, 8, paint("#7a2f24"));
  const turn = Math.sin(t * 0.7) > 0 ? t * 24 : 0.6;
  field.line(x + 39, y - Math.cos(turn) * 13, x + 39, y + Math.cos(turn) * 13, WOOD[1], 2);
  field.disc(x + 38, y, 2.4, METAL[1]);
  field.disc(x + 12, y + 13, 5, INK);
  field.disc(x + 12, y + 13, 2, METAL[0]);
  field.rect(x - 30, y + 7, 3, 13, WOOD[2]);
  person(field, x - 6, roof - 1, seed + 30, 1);
  const blow = wrap(t * 1.6, 1);
  field.line(x + 1, roof - 13, x + 5, roof - 17 - (1 - blow) * 5, METAL[1], 2);
  if (blow < 0.12) for (let spark = 0; spark < 6; spark++) field.put(x + 7 + hash(spark, Math.floor(t)) * 8, roof - 22 + hash(spark, Math.floor(t) + 1) * 8, paint("#fff0a0"));
  field.rect(x + 50, roof - 60, 2, 60, METAL[2]);
  field.shape([[x + 44, roof - 58], [x + 57, roof - 58], [x + 53, roof - 64], [x + 48, roof - 64]], paint("#3f7a6a"));
  field.glow(x + 50, roof - 52, 54, LAMP, 0.5);
}

function clocks(field: Field, x: number, { t, roof, beat }: Up): void {
  // The tower whose clock is right twice a day.
  field.rect(x - 21, roof - 82, 42, 82, paint("#6a4a5a"));
  field.rect(x + 13, roof - 82, 8, 82, paint("#4a3246"));
  for (let y = 0; y < 80; y += 6) for (let brick = 0; brick < 4; brick++) field.rect(x - 21 + brick * 11 + (y % 12 ? 5 : 0), roof - 80 + y, 1, 5, paint("#523a4c"));
  field.shape([[x - 25, roof - 82], [x + 25, roof - 82], [x, roof - 112]], paint("#3f7a8a"));
  field.rect(x - 1, roof - 121, 2, 10, METAL[1]);
  field.disc(x, roof - 60, 17, paint("#c98f3e"));
  field.disc(x, roof - 60, 15, paint("#fff3cf"));
  field.glow(x, roof - 60, 36, paint("#fff0b0"), 0.5);
  for (let mark = 0; mark < 12; mark++) field.rect(x + Math.cos((mark * Math.PI) / 6) * 12, roof - 60 + Math.sin((mark * Math.PI) / 6) * 12, 1, 1, INK);
  const tick = Math.floor(beat) + clamp(wrap(beat, 1) * 6);
  field.line(x, roof - 60, x + Math.sin(tick * 0.105) * 12, roof - 60 - Math.cos(tick * 0.105) * 12, INK, 2);
  field.line(x, roof - 60, x + Math.sin(tick * 0.0087) * 8, roof - 60 - Math.cos(tick * 0.0087) * 8, INK, 2);
  field.rect(x - 9, roof - 38, 18, 38, INK);
  // Its works, through the door.
  for (const [dx, dy, r, way] of [[-3, -26, 6, 1], [4, -16, 5, -1], [-3, -8, 4, 1]] as const) {
    field.disc(x + dx, roof + dy, r, paint("#c98f3e"));
    for (let spoke = 0; spoke < 4; spoke++) field.line(x + dx, roof + dy, x + dx + Math.cos(tick * way * 0.4 + spoke * 1.57) * r, roof + dy + Math.sin(tick * way * 0.4 + spoke * 1.57) * r, INK);
  }
  const owl = Math.sin(t * 0.9) > 0.94;
  field.oval(x + 13, roof - 87, 4, 5, paint("#8a6a4a"));
  if (!owl) for (const eye of [11, 15]) field.disc(x + eye, roof - 89, 1, paint("#ffe27a"));
}

function kites(field: Field, x: number, { t, roof, seed }: Up): void {
  // Children who should be in bed.
  for (let one = 0; one < 3; one++) {
    const px = x - 32 + one * 31;
    person(field, px, roof - 1, seed + 40 + one, 0);
    const [kx, ky] = [px + 26 + Math.sin(t * 0.8 + one) * 10, roof - 82 - one * 9 + Math.sin(t * 1.3 + one * 2) * 7];
    for (let step = 0; step < 40; step++) field.tint(px + 3 + ((kx - px - 3) * step) / 40, roof - 14 + ((ky - roof + 14) * step) / 40 + Math.sin((step / 40) * Math.PI) * 9, paint("#e6dcf5"), 0.5);
    const colour = paints("#ffd34d", "#4fc4e0", "#ff7a8a")[one]!;
    if (one === 1) {
      // A fish.
      field.oval(kx, ky, 11, 6, colour);
      field.shape([[kx - 10, ky], [kx - 18, ky - 6 + Math.sin(t * 6) * 2], [kx - 18, ky + 6 + Math.sin(t * 6) * 2]], colour);
      field.disc(kx + 6, ky - 1, 1.6, INK);
    } else {
      field.shape([[kx, ky - 11], [kx + 9, ky], [kx, ky + 12], [kx - 9, ky]], colour);
      field.line(kx, ky - 11, kx, ky + 12, INK);
      for (let bow = 0; bow < 16; bow++) field.rect(kx - bow * 1.1, ky + 12 + bow + Math.sin(bow / 2 + t * 4) * 2, bow % 5 === 3 ? 4 : 1, 1, bow % 5 === 3 ? WHITE : colour);
    }
    field.glow(kx, ky, 20, colour, 0.24);
  }
}

export const STANDS: ReadonlyArray<Stand> = [
  { mood: "idle", for: 9, aside: -52, noise: "bell", draw: noodles },
  { mood: "hello", for: 1.7, aside: 34, noise: "cat", draw: tank },
  { mood: "glance", for: 3, aside: -24, noise: "drop", draw: greenhouse },
  { mood: "watch", for: 7, aside: -42, noise: "bird", draw: pigeons },
  { mood: "swat", for: 4, aside: -8, noise: "flag", draw: washing },
  { mood: "read", for: 10, aside: 34, noise: "comet", draw: observatory },
  { mood: "watch", for: 7, aside: 8, noise: "neon", draw: billboard },
  { mood: "wiggle", for: 9, aside: -66, noise: "horn", draw: jazz },
  { mood: "sleep", for: 12, aside: 66, noise: "bubble", draw: bath },
  { mood: "yoyo", for: 5.6, aside: 48, noise: "tap", draw: cinema },
  { mood: "sleep", for: 13, aside: -40, noise: "chime", draw: tree },
  { mood: "think", for: 7, aside: -44, noise: "tap", draw: chess },
  { mood: "idle", for: 7, aside: 0, noise: "splash", draw: pond },
  { mood: "hammer", for: 4.7, aside: 30, noise: "clank", draw: workshop },
  { mood: "habit", for: 1, aside: -34, noise: "owl", draw: clocks },
  { mood: "hello", for: 1.7, aside: -48, noise: "giggle", draw: kites },
];

/** What stands far off among the houses, where there is only a shape and lamps to be seen of it. */
export function landmark(field: Field, kind: number, x: number, foot: number, t: number, body: Paint): void {
  const lamps = paints("#ffd98a", "#ff8ac0", "#7de8ff", "#b5ff9a");
  if (kind === 0) {
    // A great wheel.
    for (const side of [-1, 1]) field.line(x, foot - 62, x + side * 24, foot, body, 3);
    for (let spoke = 0; spoke < 14; spoke++) {
      const angle = t * 0.12 + (spoke / 14) * Math.PI * 2;
      const [sx, sy] = [x + Math.cos(angle) * 46, foot - 62 + Math.sin(angle) * 46];
      field.line(x, foot - 62, sx, sy, mix(body, lamps[2]!, 0.12));
      field.rect(sx - 2, sy, 5, 4, lamps[spoke & 3]!);
      field.glow(sx, sy + 1, 8, lamps[spoke & 3]!, 0.5);
    }
    field.ring(x, foot - 62, 46, mix(body, lamps[1]!, 0.5));
  } else if (kind === 1) {
    for (let floor = 0; floor < 6; floor++) {
      const [half, y] = [27 - floor * 3.4, foot - 14 - floor * 16];
      field.rect(x - half * 0.7, y - 4, half * 1.4, 19, mix(body, paint("#a8486a"), 0.24));
      for (let row = 0; row < 5; row++) field.run(x - half - 5 + row * 1.6, x + half + 5 - row * 1.6, y - row, mix(body, INK, 0.2));
      for (const side of [-1, 1]) field.rect(x + side * (half + 5), y + 1, 1, 2, lamps[0]!);
      field.glow(x, y + 7, 13, lamps[0]!, 0.6);
    }
    field.rect(x, foot - 118, 1, 16, body);
  } else if (kind === 2) {
    // The mast that everybody hears.
    for (let y = 0; y < 120; y += 1) {
      const half = 1 + ((120 - y) / 120) ** 2 * 17;
      field.put(x - half, foot - y, body);
      field.put(x + half, foot - y, body);
      if (y % 12 === 0) field.run(x - half, x + half, foot - y, body);
      else field.put(x + (((y % 12) / 6 - 1) * half), foot - y, body);
    }
    for (const [index, y] of [40, 80, 121].entries()) if (Math.sin(t * 2.4 - index) > 0.2) field.glow(x, foot - y, 9, paint("#ff4a5a"), 1);
    for (let ring = 0; ring < 3; ring++) field.ring(x, foot - 121, wrap(t * 9 + ring * 9, 27), mix(body, paint("#ff8a9a"), 0.35 * (1 - wrap(t * 9 + ring * 9, 27) / 27)));
  } else if (kind === 3) {
    // A bridge over a river there must be.
    for (const tower of [-58, 58]) {
      field.rect(x + tower - 3, foot - 78, 7, 78, body);
      field.rect(x + tower - 5, foot - 80, 11, 3, mix(body, lamps[0]!, 0.3));
    }
    for (let step = -110; step <= 110; step++) {
      const inside = Math.abs(step) < 58;
      const y = foot - 76 + (inside ? (1 - (step / 58) ** 2) * 48 : (Math.abs(step) - 58) * 0.95);
      field.put(x + step, y, mix(body, lamps[0]!, 0.24));
      if (step % 8 === 0) field.rect(x + step, y, 1, Math.max(0, foot - 22 - y), body);
      if (step % 11 === 0) field.rect(x + step, y - 1, 1, 1, lamps[0]!);
    }
    field.rect(x - 112, foot - 24, 225, 4, body);
    for (let car = 0; car < 9; car++) field.put(x - 110 + wrap(car * 27 + t * 9, 220), foot - 25, car % 2 ? WHITE : paint("#ff5a5a"));
  } else {
    // Somebody very large, sitting among the houses, as kind as can be.
    const breath = Math.sin(t * 0.7) * 1.4;
    field.oval(x, foot - 26, 40, 38 + breath, body);
    field.oval(x, foot - 66 - breath, 27, 22, body);
    for (const side of [-1, 1]) {
      field.shape([[x + side * 24, foot - 76 - breath], [x + side * 17, foot - 100 - breath], [x + side * 7, foot - 84 - breath]], body);
      const blink = wrap(t, 5.3) < 0.2;
      field.rect(x + side * 11 - 2, foot - 70 - breath, 4, blink ? 1 : 4, lamps[0]!);
      field.glow(x + side * 11, foot - 68 - breath, 11, lamps[0]!, 0.6);
    }
    for (let line = 0; line < 3; line++) field.tint(x, foot - 58 - breath + line, INK, 0.6);
  }
}

/** What comes from the sky when the sky has nothing else to do. */
export function fireworks(field: Field, t: number, seed: number, foot: number, much: number): void {
  for (let one = 0; one < 4; one++) {
    const round = Math.floor(t / 3.6 + one * 0.37);
    const age = (t / 3.6 + one * 0.37 - round) * 3.6;
    if (hash(round, one + seed) > much) continue;
    const [x, top] = [field.width * (0.1 + hash(round, one + 7) * 0.8), foot * (0.14 + hash(round, one + 8) * 0.3)];
    const colour = paints("#ff6f8a", "#ffd34d", "#6fe0ff", "#b58aff", "#8affa0")[Math.floor(hash(round, one + 9) * 5)]!;
    if (age < 1) {
      const y = foot - (foot - top) * (1 - (1 - age) ** 2);
      for (let tail = 0; tail < 9; tail++) field.tint(x + Math.sin(tail) * 0.6, y + tail, paint("#ffe9b0"), 0.9 - tail * 0.1);
      continue;
    }
    const open = age - 1;
    if (open > 2) continue;
    if (open < 0.2) field.glow(x, top, 60, colour, 0.8);
    const reach = 40 * (1 - Math.exp(-open * 2.6));
    for (let spark = 0; spark < 44; spark++) {
      const angle = spark * 2.39996;
      const far = reach * (hash(round, one + 11) > 0.5 ? 0.5 + 0.5 * hash(spark, round) : spark % 2 ? 1 : 0.6);
      const [sx, sy] = [x + Math.cos(angle) * far, top + Math.sin(angle) * far + open * open * 7];
      const fade = 1 - open / 2;
      if (fade < 0.4 && noise(t * 20, spark) > fade * 2) continue;
      field.tint(sx, sy, spark % 3 ? colour : WHITE, fade);
      field.tint(sx - Math.cos(angle) * 2, sy - Math.sin(angle) * 2, colour, fade * 0.6);
    }
  }
}
