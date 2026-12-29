import { dither, hash, mix, noise, paint, paints, rough, wrap, type Field, type Paint } from "../field";
import { letters } from "../letters";

// What there is at the bottom of the sea, region by region. Each is at its own
// depth and in its own light, and has its own things standing about in it.

export interface Down {
  readonly t: number;
  readonly seed: number;
  /** How dark it is, 0 to 1. */
  readonly dark: number;
  /** Colours as they are through that much water. */
  readonly ink: (hex: string) => Paint;
  readonly glass: Paint;
}
/** One thing, with its foot on the sand at `y`. */
type Thing = (field: Field, x: number, y: number, down: Down) => void;
export interface Region {
  readonly id: string;
  /** 0 is just under the waves, 3 is where nobody goes. */
  readonly depth: number;
  /** What the water is tinted with, and how much. */
  readonly tint: Paint;
  readonly share: number;
  /** How far the things in it are apart. */
  readonly every: number;
  readonly things: ReadonlyArray<Thing>;
  /** How much grows there besides, 0 to 1. */
  readonly life: number;
  /** What hangs over it: `at` is how far along a column is, `much` how far it has come down. */
  readonly above?: (field: Field, x: number, at: number, down: Down, much: number) => void;
}

const DEEPEST = paint("#0a1024");
const WARM = paint("#ffdc8a");

const tableCoral: Thing = (field, x, y, { ink, seed }) => {
  for (let layer = 0; layer < 3; layer++) {
    const [cx, high, wide] = [x + (hash(seed, layer) - 0.5) * 34, 18 + layer * 17 + hash(seed, layer + 4) * 6, 34 - layer * 7];
    const colour = ink(["#ff7a8a", "#ffb04a", "#c97ae0", "#5fd0c0"][Math.floor(hash(seed, layer + 8) * 4)]!);
    for (let row = 0; row < high; row++) field.rect(cx - 2 - row * 0.03, y - row, 5, 1, mix(colour, DEEPEST, 0.35));
    field.oval(cx, y - high, wide, 5, mix(colour, DEEPEST, 0.25));
    field.oval(cx, y - high - 2, wide, 4, colour);
    for (let dot = 0; dot < wide; dot++) field.put(cx - wide + dot * 2, y - high - 2 - hash(dot, seed) * 3, mix(colour, paint("#ffffff"), 0.5));
  }
};
const fans: Thing = (field, x, y, { ink, seed, t }) => {
  for (let fan = 0; fan < 3; fan++) {
    const [cx, r] = [x - 34 + fan * 32, 22 + hash(seed, fan) * 17];
    const colour = ink(["#e0509a", "#ff8a4a", "#8a6af0"][wrap(fan + seed, 3)]!);
    for (let rib = -7; rib <= 7; rib++) {
      const angle = -Math.PI / 2 + rib * 0.15 + Math.sin(t * 0.8 + fan) * 0.04;
      field.line(cx, y, cx + Math.cos(angle) * r, y + Math.sin(angle) * r, colour);
    }
    for (let ring = 6; ring < r; ring += 4) for (let step = -14; step <= 14; step++) {
      const angle = -Math.PI / 2 + step * 0.075 + Math.sin(t * 0.8 + fan) * 0.04;
      field.put(cx + Math.cos(angle) * ring, y + Math.sin(angle) * ring, mix(colour, paint("#ffffff"), 0.25));
    }
  }
};
const clam: Thing = (field, x, y, { ink, t }) => {
  const open = 4 + Math.max(0, Math.sin(t * 0.7)) * 12;
  const [shell, light, flesh] = [ink("#b8a8c8"), ink("#e6dcf0"), ink("#7a4ac0")];
  field.oval(x, y - 5, 30, 9, shell);
  for (let rib = -5; rib <= 5; rib++) field.line(x + rib * 5, y - 2, x + rib * 6, y - 10, light);
  field.oval(x, y - 10 - open * 0.3, 25, 4, flesh);
  for (let row = 0; row < 12; row++) field.run(x - 28 + row * 1.2, x + 28 - row * 1.2, y - 12 - open - row, row % 4 ? shell : light);
  if (open > 7) {
    field.disc(x + 3, y - 14, 4, paint("#fff6ea"));
    field.glow(x + 3, y - 14, 20, paint("#fff0f8"), 0.7);
  }
};

const trunks: Thing = (field, x, y, { ink, t, seed }) => {
  for (let stem = 0; stem < 5; stem++) {
    const at = x - 60 + stem * 27 + hash(seed, stem) * 12;
    const [body, light] = [ink("#3f8a4a"), ink("#a5c85a")];
    for (let up = 0; up < y; up++) {
      const bend = Math.sin(t * 0.5 + up / 46 + stem + seed) * Math.min(1, up / 90) * 9;
      field.rect(at + bend, y - up, 3, 1, up % 9 < 2 ? light : body);
      if (up % 17 === stem) {
        const side = (up / 17) & 1 ? 1 : -1;
        field.disc(at + bend + side * 3, y - up, 1.6, ink("#d8d06a"));
        for (let leaf = 0; leaf < 19; leaf++) field.rect(at + bend + side * (4 + leaf), y - up - leaf * 0.35 + Math.sin(t * 1.3 + leaf / 4 + up) * 1.6, 1, 3 - leaf / 8, leaf % 5 ? body : light);
      }
    }
  }
};
const otters: Thing = (field, x, y, { ink, t }) => {
  for (let one = 0; one < 2; one++) {
    const angle = t * 0.7 + one * Math.PI;
    const [cx, cy] = [x + Math.cos(angle) * 34, y - 76 + Math.sin(angle) * 21];
    const [dx, dy] = [-Math.sin(angle), Math.cos(angle)];
    for (let part = -13; part < 15; part++) field.disc(cx + dx * part, cy + dy * part * 0.7 + Math.sin(t * 4 + part / 5), part < -6 ? 1.6 : 4 - Math.abs(part) * 0.07, ink("#8a5a3c"));
    field.disc(cx + dx * 16, cy + dy * 11, 4, ink("#a87450"));
    field.put(cx + dx * 18, cy + dy * 12 - 1, DEEPEST);
    for (let bead = 0; bead < 4; bead++) field.put(cx + dx * 20 + bead, cy + dy * 12 - wrap(t * 13 + bead * 6, 24), paint("#e9fcff"));
  }
};

const ship: Thing = (field, x, y, { ink, t, seed, glass }) => {
  const [body, light, dark] = [ink("#5a4a48"), ink("#9a8a78"), mix(glass, DEEPEST, 0.55)];
  field.shape([[x - 74, y - 52], [x + 80, y - 30], [x + 60, y + 8], [x - 52, y + 8]], body);
  field.line(x - 74, y - 52, x + 80, y - 30, light, 2);
  for (let plank = 0; plank < 6; plank++) field.line(x - 69 + plank * 4, y - 43 + plank * 9, x + 76 - plank * 4, y - 22 + plank * 6, mix(body, dark, 0.4));
  for (const hole of [-42, -14, 16, 44]) {
    field.oval(x + hole, y - 22 + hole * 0.12, 7, 6, dark);
    if (Math.sin(t * 0.5 + hole) > 0.3) for (const eye of [-2, 2]) field.put(x + hole + eye, y - 22 + hole * 0.12, paint("#e9ffb0"));
  }
  for (const [mast, tall] of [[-38, 84], [8, 72], [48, 46]] as const) {
    field.line(x + mast, y - 40, x + mast + 13, y - 40 - tall, body, 3);
    field.line(x + mast - 13, y - 32 - tall * 0.7, x + mast + 34, y - 42 - tall * 0.62, body, 2);
    const sway = Math.sin(t * 0.7 + mast) * 3;
    field.shape([[x + mast + 8, y - 38 - tall * 0.66], [x + mast + 32, y - 43 - tall * 0.58], [x + mast + 26 + sway, y - 58], [x + mast + 12 + sway, y - 50]], mix(light, glass, 0.35));
  }
  if (hash(seed, 1) > 0.4) letters(field, ["HOPE", "LUCKY", "UNSINKABLE", "NO HURRY"][Math.floor(hash(seed, 2) * 4)]!, x - 56, y - 38, light);
  for (let weed = 0; weed < 13; weed++) for (let row = 0; row < 7 + hash(weed, seed) * 10; row++) field.put(x - 60 + weed * 11 + Math.sin(t + row / 3 + weed) * 1.6, y - 47 + weed * 1.6 - row, ink("#4f9a6a"));
};
const aeroplane: Thing = (field, x, y, { ink, t }) => {
  const [body, light, dark] = [ink("#8a9aa0"), ink("#c9d6d6"), ink("#4a5a66")];
  field.shape([[x - 52, y - 30], [x + 40, y - 8], [x + 46, y + 4], [x + 26, y + 6], [x - 54, y - 20]], body);
  field.line(x - 52, y - 30, x + 40, y - 8, light, 2);
  field.shape([[x - 54, y - 26], [x - 70, y - 52], [x - 56, y - 52], [x - 42, y - 26]], ink("#c9604a"));
  field.shape([[x - 10, y - 14], [x + 14, y - 8], [x - 24, y - 62], [x - 34, y - 62]], dark);
  field.oval(x + 12, y - 19, 8, 6, ink("#a5e0e8"));
  for (let blade = 0; blade < 3; blade++) field.line(x + 48, y - 1, x + 48 + Math.cos(t * 0.5 + blade * 2.1) * 4, y - 1 + Math.sin(t * 0.5 + blade * 2.1) * 17, light, 2);
  field.disc(x + 48, y - 1, 3, dark);
  const fish = Math.sin(t * 0.6) * 9;
  field.oval(x + 12 + fish * 0.3, y - 19, 3, 2, paint("#ff9a4a"));
};
/** How it got here is another story. */
const engine: Thing = (field, x, y, { ink, t }) => {
  const [body, light, dark] = [ink("#3f5a5a"), ink("#7aa09a"), ink("#22343c")];
  field.rect(x - 40, y - 30, 62, 20, body);
  field.rect(x - 40, y - 30, 62, 3, light);
  field.rect(x + 14, y - 48, 27, 39, body);
  field.rect(x + 18, y - 43, 19, 14, dark);
  field.rect(x - 34, y - 46, 8, 17, dark);
  field.oval(x - 6, y - 31, 7, 6, ink("#c9a24a"));
  for (const [dx, r] of [[-30, 8], [-10, 8], [12, 8], [33, 6]] as const) {
    field.disc(x + dx, y - r + 3, r, dark);
    field.ring(x + dx, y - r + 3, r - 2, light);
  }
  for (let bead = 0; bead < 9; bead++) {
    const age = wrap(t * 0.3 + bead / 9, 1);
    field.ring(x - 30 + Math.sin(bead + t) * 4 * age, y - 47 - age * 60, 1 + age * 2, mix(paint("#e9fcff"), body, 0.2));
  }
  for (let star = 0; star < 3; star++) for (let arm = 0; arm < 5; arm++) field.line(x - 24 + star * 17, y - 20 + star, x - 24 + star * 17 + Math.cos(arm * 1.26) * 4, y - 20 + star + Math.sin(arm * 1.26) * 4, ink("#ff8a5a"));
};

/** People have moved out, others have moved in. */
const street: Thing = (field, x, y, { ink, t, seed, dark }) => {
  let at = x - 88;
  for (let house = 0; house < 5; house++) {
    const [wide, tall] = [25 + hash(seed, house) * 16, 44 + hash(seed, house + 9) * 42];
    const wall = ink(["#a88a8a", "#7a8a9a", "#9a946a", "#7a9a8a"][Math.floor(hash(seed, house + 20) * 4)]!);
    field.rect(at, y - tall, wide, tall + 6, wall);
    field.rect(at + wide - 5, y - tall, 5, tall + 6, mix(wall, DEEPEST, 0.35));
    if (house % 2) field.shape([[at - 2, y - tall], [at + wide + 2, y - tall], [at + wide / 2, y - tall - 15]], mix(wall, DEEPEST, 0.5));
    else for (let row = 0; row < 11; row++) field.run(at + wide / 2 - (wide / 2) * Math.sqrt(1 - (row / 11) ** 2), at + wide / 2 + (wide / 2) * Math.sqrt(1 - (row / 11) ** 2), y - tall - row, mix(wall, DEEPEST, 0.42));
    for (let row = 0; row < (tall - 14) / 13; row++) for (let column = 0; column < (wide - 6) / 10; column++) {
      const lit = hash(seed + row * 9, house * 7 + column) > 0.52;
      const [px, py] = [at + 4 + column * 10, y - tall + 8 + row * 13];
      field.rect(px, py, 6, 8, lit ? paint("#8affdc") : mix(wall, DEEPEST, 0.65));
      if (lit) field.glow(px + 3, py + 4, 12, paint("#8affdc"), 0.3 + dark * 0.3);
      if (lit && hash(column, row + house) > 0.5) {
        const swim = Math.sin(t * 0.7 + column + row) * 1.6;
        field.rect(px + 2 + swim, py + 3, 3, 2, paint("#ff8a5a"));
      }
    }
    at += wide + 3;
  }
  for (const lamp of [-64, 6, 72]) {
    field.rect(x + lamp, y - 34, 2, 38, ink("#3a4458"));
    field.rect(x + lamp - 3, y - 40, 8, 6, WARM);
    field.glow(x + lamp + 1, y - 36, 30, WARM, 0.4 + 0.1 * Math.sin(t * 3 + lamp));
  }
};
const temple: Thing = (field, x, y, { ink, t, dark, seed }) => {
  const [body, light, shade] = [ink("#8a9aa0"), ink("#d9e8e0"), ink("#5a6a78")];
  for (let step = 0; step < 4; step++) field.rect(x - 66 + step * 4, y + 4 - step * 5, 132 - step * 8, 5, step % 2 ? body : light);
  for (let column = 0; column < 8; column++) {
    const [cx, broken] = [x - 50 + column * 14, hash(seed, column) > 0.74];
    const tall = broken ? 22 + hash(seed, column + 9) * 20 : 58;
    field.rect(cx, y - 14 - tall, 8, tall, body);
    field.rect(cx, y - 14 - tall, 2, tall, light);
    field.rect(cx + 5, y - 14 - tall, 2, tall, shade);
    if (!broken) field.rect(cx - 2, y - 75, 12, 4, light);
  }
  field.shape([[x - 58, y - 75], [x + 66, y - 75], [x + 4, y - 100]], body);
  field.line(x - 58, y - 75, x + 4, y - 100, light, 2);
  // Whoever it was built for is still in.
  field.glow(x + 3, y - 38, 34, paint("#7dffe0"), 0.4 + dark * 0.3 + 0.1 * Math.sin(t));
  field.oval(x + 3, y - 34, 11, 8, ink("#c97ae0"));
  for (let arm = 0; arm < 6; arm++) for (let part = 0; part < 17; part++) field.disc(x - 8 + arm * 4.4 + Math.sin(t * 1.2 + part / 4 + arm) * part * 0.22, y - 29 + part, 1.6 - part * 0.06, ink("#a85ac8"));
  for (const eye of [-3, 6]) {
    field.disc(x + eye, y - 36, 2.4, paint("#fff6da"));
    field.put(x + eye, y - 36, DEEPEST);
  }
};

const crystals: Thing = (field, x, y, { t, seed }) => {
  for (let one = 0; one < 9; one++) {
    const [cx, tall, lean] = [x - 52 + one * 13, 26 + hash(seed, one) * 74, (hash(seed, one + 20) - 0.5) * 34];
    const colour = paints("#8a6af0", "#4ad0e8", "#f07ac8", "#6af0b8")[Math.floor(hash(seed, one + 30) * 4)]!;
    field.shape([[cx - 8, y + 5], [cx + lean - 1, y - tall], [cx + 9, y + 5]], mix(colour, DEEPEST, 0.4));
    field.shape([[cx - 8, y + 5], [cx + lean - 1, y - tall], [cx + 1, y + 5]], colour);
    field.line(cx - 6, y, cx + lean - 1, y - tall, mix(colour, paint("#ffffff"), 0.6));
    field.glow(cx + lean * 0.5, y - tall * 0.5, 36, colour, 0.26 + 0.14 * Math.sin(t * 0.9 + one * 1.7));
  }
};
const hanging = (field: Field, x: number, at: number, { t, ink, seed }: Down, much: number): void => {
  const long = much * (14 + rough(at / 34, seed) * 34 + (hash(Math.floor(at / 13), seed + 2) > 0.55 ? (1 - Math.abs(wrap(at, 13) - 6) / 7) * 42 : 0));
  const shiny = hash(Math.floor(at / 13), seed + 3) > 0.6 && wrap(at, 13) > 2 && wrap(at, 13) < 11;
  for (let y = 0; y < long; y++) field.put(x, y, y > long - 2 ? ink("#a59ad0") : shiny && y > long * 0.45 ? mix(paints("#8a6af0", "#4ad0e8", "#f07ac8")[Math.abs(Math.floor(at / 13)) % 3]!, paint("#ffffff"), wrap(at, 13) < 6 ? 0.35 + 0.15 * Math.sin(t + at / 13) : 0) : noise(at / 9 + y / 7, seed) > 0.6 ? ink("#4a4470") : ink("#383460"));
};

/** Something very big has its eyes shut, and then not. */
const eye: Thing = (field, x, y, { t, seed }) => {
  const cy = y - 62 - hash(seed, 1) * 40;
  const open = Math.max(0, Math.sin(t * 0.33 + seed)) ** 0.5;
  const high = 13 * open * (Math.sin(t * 0.33 + seed) > 0 && wrap(t + seed, 5.3) < 0.18 ? 0.1 : 1);
  if (high < 1) return;
  const colour = paints("#e8ff7a", "#ff9a6a", "#8affea")[Math.floor(hash(seed, 2) * 3)]!;
  field.glow(x, cy, 58, colour, 0.34 * open);
  field.oval(x, cy, 25, high, colour);
  field.oval(x + Math.sin(t * 0.7) * 9, cy, 4, high * 0.9, DEEPEST);
  field.oval(x, cy - high * 0.5, 13, high * 0.2, mix(colour, paint("#ffffff"), 0.6));
};
const lures: Thing = (field, x, y, { t, seed }) => {
  for (let one = 0; one < 8; one++) {
    const [cx, high] = [x - 70 + one * 20, 26 + hash(seed, one) * 90];
    const colour = paints("#8affea", "#ffb0f0", "#b0ff8a")[one % 3]!;
    for (let up = 0; up < high; up += 1) if (hash(one, up) > 0.2) field.put(cx + Math.sin(up / 19 + t * 0.7 + one) * (up / high) * 11, y - up, mix(colour, DEEPEST, 0.7 - (up / high) * 0.4));
    const [tx, ty] = [cx + Math.sin(high / 19 + t * 0.7 + one) * 11, y - high];
    field.disc(tx, ty, 2.4, mix(colour, paint("#ffffff"), 0.4));
    field.glow(tx, ty, 21, colour, 0.5 + 0.25 * Math.sin(t * 1.6 + one * 2));
  }
};

const smokers: Thing = (field, x, y, { t, seed, glass }) => {
  for (let one = 0; one < 4; one++) {
    const [cx, tall] = [x - 54 + one * 34, 30 + hash(seed, one) * 46];
    for (let row = 0; row < tall; row++) field.run(cx - 4 - row / 5 + hash(row, one) * 2, cx + 4 + row / 5 - hash(row, one + 5) * 2, y - tall + row, hash(row >> 1, one) > 0.7 ? paint("#6a3a34") : paint("#33202e"));
    field.glow(cx, y - tall, 24, paint("#ff7a3c"), 0.9);
    for (let puff = 0; puff < 9; puff++) {
      const age = wrap(t * 0.24 + puff / 9 + one * 0.2, 1);
      field.disc(cx + Math.sin(t * 0.7 + puff + one) * 5 * age + age * 11, y - tall - age * 92, 3 + age * 10, mix(paint("#3a2430"), glass, 0.15 + age * 0.8));
    }
  }
  for (let crack = 0; crack < 26; crack++) {
    const [cx, cy] = [x - 70 + crack * 5.6, y + 2 + rough(crack / 3, seed) * 13];
    field.rect(cx, cy, 5, 2, Math.sin(t * 1.7 + crack) > 0 ? paint("#ffb04a") : paint("#ff6a2c"));
    if (crack % 4 === 0) field.glow(cx, cy, 22, paint("#ff6a2c"), 0.5);
  }
};
const worms: Thing = (field, x, y, { t, seed, ink }) => {
  for (let one = 0; one < 22; one++) {
    const [cx, tall] = [x - 46 + one * 4.4, 14 + hash(seed, one) * 40];
    const out = Math.sin(t * 0.8 + one * 0.9) > -0.5;
    field.rect(cx, y - tall, 3, tall + 3, one % 3 ? ink("#e8dcd0") : ink("#b8a8a0"));
    if (out) for (let plume = -2; plume <= 2; plume++) field.line(cx + 1, y - tall, cx + 1 + plume * 1.6 + Math.sin(t * 2 + one) * 1.2, y - tall - 8 + Math.abs(plume), paint(plume % 2 ? "#ff4a4a" : "#ff8a7a"));
  }
};

const swarm: Thing = (field, x, y, { t, seed, dark }) => {
  for (let one = 0; one < 7; one++) {
    const r = 9 + hash(seed, one) * 21;
    const [cx, cy] = [x - 90 + one * 30, y - 40 - hash(seed, one + 9) * (y - 84) + Math.sin(t * 0.5 + one) * 9];
    const push = Math.sin(t * 1.2 + one * 1.9);
    const colour = paints("#ff8ad0", "#8ae0ff", "#c9a0ff", "#ffd08a", "#a0ffd8")[Math.floor(hash(seed, one + 20) * 5)]!;
    field.glow(cx, cy, r * 2.3, colour, 0.2 + dark * 0.24);
    const half = r * (1 + push * 0.12);
    for (let arm = 0; arm < 7; arm++) for (let row = 0; row < r * 2.6; row++) field.tint(cx - half * 0.75 + (arm / 6) * half * 1.5 + Math.sin(t * 1.4 + row / 6 + arm) * (1 + row / 11), cy + row, colour, 0.7 - row / (r * 4));
    for (let row = 0; row < r * 0.9; row++) {
      const across = half * Math.sqrt(1 - (row / (r * 0.92)) ** 2);
      for (let dx = -Math.floor(across); dx <= across; dx++) field.tint(cx + dx, cy - row, row > r * 0.55 || dx < -across * 0.6 ? mix(colour, paint("#ffffff"), 0.55) : colour, 0.6);
    }
  }
};

const ice = (field: Field, x: number, at: number, { t, seed, ink }: Down, much: number): void => {
  const long = much * (26 + rough(at / 60, seed) * 40 + Math.max(0, noise(at / 17, seed + 4) - 0.6) * 90);
  for (let y = 0; y < long; y++) {
    const crack = Math.abs(noise(at / 21 + y / 30, seed + 5) - 0.5) < 0.025;
    field.put(x, y, crack ? paint("#ffffff") : y > long - 3 ? paint("#e6fbff") : mix(ink("#e0f6fc"), ink("#7ac4e4"), y / long + dither(at, y) * 0.16));
  }
  if (hash(at, seed) > 0.985) field.put(x, long + wrap(t * 9 + at, 90), paint("#f4feff"));
};
const penguins: Thing = (field, x, y, { t, ink }) => {
  for (let one = 0; one < 6; one++) {
    const go = wrap(t * 46 + one * 39, 300) - 150;
    const [px, py] = [x + go, y - 84 + Math.sin(go / 34 + one) * 26 + one * 8];
    const up = Math.cos(go / 34 + one) * 0.6;
    for (let part = 0; part < 13; part++) field.disc(px - part, py - part * up, 3 - Math.abs(part - 5) * 0.2, ink("#24304a"));
    for (let part = 2; part < 10; part++) field.rect(px - part, py - part * up + 1, 1, 2, paint("#f4f8ff"));
    field.rect(px + 2, py + up, 3, 1, paint("#ffb04a"));
    field.line(px - 5, py, px - 9, py + Math.sin(t * 16 + one) * 5, ink("#24304a"), 2);
    for (let bead = 0; bead < 9; bead++) field.put(px - 14 - bead * 4, py - 13 * up - bead * up * 4 + hash(bead, Math.floor(t * 6)) * 4 - 2, paint("#e9fcff"));
  }
};
const berg: Thing = (field, x, y, { ink, seed, t }) => {
  field.shape([[x - 44, y + 6], [x - 30, y - 40], [x - 6, y - 62], [x + 18, y - 44], [x + 46, y + 6]], ink("#8accec"));
  field.shape([[x - 44, y + 6], [x - 30, y - 40], [x - 6, y - 62], [x - 10, y + 6]], ink("#d6f4fc"));
  // Somebody has been in there a long time, and looks well.
  field.oval(x + 8, y - 20, 14, 9, ink("#7a6a5a"));
  field.disc(x - 5, y - 27, 7, ink("#8a7a68"));
  for (let tusk = 0; tusk < 13; tusk++) field.rect(x - 11 - Math.sin(tusk / 5) * 6, y - 24 + tusk, 2, 1, paint("#fff8e6"));
  field.put(x - 7, y - 29, DEEPEST);
  if (Math.sin(t * 0.4 + seed) > 0.96) field.put(x - 7, y - 29, ink("#8a7a68"));
};

/** Every rib of it is higher than a house. */
const bones: Thing = (field, x, y, { ink, t, dark }) => {
  const [bone, light, shade] = [ink("#d9d4c0"), ink("#fffbe8"), ink("#9a968c")];
  for (let rib = 0; rib < 8; rib++) {
    const high = 54 + Math.sin(((rib + 1) / 9) * Math.PI) * 62;
    for (let step = 0; step < 60; step++) {
      const share = step / 60;
      field.rect(x - 82 + rib * 19 + Math.sin(share * 2.7) * 17, y + 6 - share * high, 4 - share * 2, 3, rib % 2 ? bone : light);
    }
    field.block(x - 78 + rib * 19, y - 2 - high, 13, 9, bone, light, shade);
  }
  field.oval(x + 98, y - 30, 32, 22, bone);
  field.shape([[x + 100, y - 46], [x + 160, y - 8], [x + 150, y + 2], [x + 92, y - 10]], bone);
  field.line(x + 100, y - 47, x + 160, y - 9, light, 2);
  field.disc(x + 92, y - 32, 7, DEEPEST);
  field.glow(x + 92, y - 32, 16, paint("#7dffe0"), 0.5 + 0.3 * Math.sin(t));
  for (let fly = 0; fly < 18; fly++) {
    const [px, py] = [x + Math.sin(t * 0.23 + fly * 2.3) * 84, y - 34 - Math.abs(Math.sin(t * 0.31 + fly)) * 60];
    field.put(px, py, paint("#d6ffea"));
    field.glow(px, py, 7, paint("#7dffe0"), 0.4 + dark * 0.3);
  }
};

const teaParty: Thing = (field, x, y, { ink, t }) => {
  // The gardener is at home, and has guests.
  const [skin, light] = [ink("#e8705a"), ink("#ffb09a")];
  field.oval(x, y - 34, 17, 19, skin);
  field.oval(x - 5, y - 41, 8, 8, light);
  for (let arm = 0; arm < 8; arm++) {
    const side = arm < 4 ? -1 : 1;
    const which = arm % 4;
    for (let part = 0; part < 30; part++) {
      const share = part / 30;
      field.disc(x + side * (6 + share * (18 + which * 11)), y - 19 + Math.sin(share * 3 + t * 0.9 + arm) * 6 + share * (which > 1 ? -8 : 17), 3 - share * 1.8, part % 6 ? skin : light);
    }
  }
  for (const eye of [-6, 6]) {
    field.disc(x + eye, y - 35, 3.4, paint("#fff6da"));
    field.rect(x + eye - 1 + Math.sin(t * 0.6), y - 36, 2, 3, DEEPEST);
  }
  field.rect(x - 12, y - 59, 25, 3, ink("#e8d08a"));
  field.rect(x - 7, y - 66, 15, 7, ink("#e8d08a"));
  field.rect(x - 7, y - 60, 15, 2, ink("#4a78bf"));
  for (const [dx, dy] of [[-51, -29], [50, -31], [38, -36]] as const) {
    const lift = Math.sin(t * 0.9 + dx) * 2;
    field.rect(x + dx, y + dy + lift, 8, 5, paint("#fff6ea"));
    field.rect(x + dx + 8, y + dy + lift + 1, 2, 2, paint("#fff6ea"));
    field.rect(x + dx, y + dy + lift, 8, 1, paint("#c97a4a"));
  }
  for (let crab = 0; crab < 3; crab++) {
    const cx = x - 66 + crab * 66 + Math.sin(t * 1.1 + crab) * 5;
    field.oval(cx, y - 3, 6, 4, ink("#ff8a4a"));
    for (const eye of [-2, 2]) field.rect(cx + eye, y - 9, 1, 3, paint("#ffffff"));
    for (const side of [-1, 1]) field.disc(cx + side * 9, y - 6 - Math.abs(Math.sin(t * 2 + crab)) * 3, 2, ink("#ff6a3c"));
  }
};
const beds: Thing = (field, x, y, { ink, t, seed }) => {
  for (let bed = 0; bed < 4; bed++) {
    const left = x - 78 + bed * 40;
    field.rect(left, y - 5, 34, 9, ink("#8a6a58"));
    field.rect(left, y - 5, 34, 2, ink("#b8927a"));
    const what = Math.floor(hash(seed, bed) * 4);
    for (let one = 0; one < 7; one++) {
      const [fx, sway] = [left + 3 + one * 5, Math.sin(t * 1.2 + one + bed) * 2];
      const tall = 11 + hash(bed + seed, one) * 11;
      field.line(fx, y - 5, fx + sway, y - 5 - tall, ink("#4fae7a"));
      const colour = ink(["#ff7ab0", "#ffd34d", "#8ad0ff", "#ff9a4a"][what]!);
      if (what === 0) for (let petal = 0; petal < 5; petal++) field.disc(fx + sway + Math.cos(petal * 1.26) * 2.6, y - 6 - tall + Math.sin(petal * 1.26) * 2.6, 1, colour);
      else if (what === 1) for (let arm = 0; arm < 5; arm++) field.line(fx + sway, y - 6 - tall, fx + sway + Math.cos(arm * 1.26 - 1.57) * 4, y - 6 - tall + Math.sin(arm * 1.26 - 1.57) * 4, colour);
      else if (what === 2) field.shape([[fx + sway - 4, y - 11 - tall], [fx + sway + 5, y - 11 - tall], [fx + sway, y - 3 - tall]], colour);
      else field.disc(fx + sway, y - 7 - tall, 3, colour);
    }
  }
  field.rect(x + 84, y - 21, 2, 25, ink("#8a6a58"));
  field.rect(x + 72, y - 31, 27, 11, ink("#c9a27a"));
  letters(field, "PLEASE", x + 74, y - 28, DEEPEST);
};

const domes: Thing = (field, x, y, { ink, t, seed }) => {
  for (const [dx, r] of [[-54, 32], [20, 46], [88, 25]] as const) {
    const cx = x + dx;
    for (let row = 0; row <= r; row++) {
      const half = r * Math.sqrt(1 - (row / (r + 0.3)) ** 2);
      field.run(cx - half, cx + half, y - row, mix(paint("#2a4a6a"), paint("#ffe0a0"), 0.3 + 0.35 * (1 - row / r)));
    }
    // In there it is always a fine evening.
    for (let house = 0; house < r / 9; house++) {
      const [hx, tall] = [cx - r * 0.66 + house * 13, 8 + hash(seed + dx, house) * r * 0.42];
      field.rect(hx, y - 4 - tall, 9, tall, ink(["#e8a07a", "#c9d6cf", "#d8b0c0", "#a0b8d8"][house % 4]!));
      for (let row = 0; row < tall - 4; row += 5) for (const pane of [1, 5]) field.rect(hx + pane, y - 2 - tall + row, 2, 3, hash(house * 9 + pane, row + seed) > 0.4 ? paint("#fff0a8") : ink("#4a5a78"));
    }
    for (let bush = 0; bush < r / 7; bush++) field.disc(cx - r * 0.7 + bush * 10, y - 5, 3 + hash(bush, seed) * 2, paint("#5fae5a"));
    field.rect(cx - r, y - 4, r * 2, 5, ink("#8a93a5"));
    field.rect(cx - r, y - 4, r * 2, 1, paint("#d9e6f0"));
    for (let angle = 0; angle < 60; angle++) {
      const turn = Math.PI * (1 + angle / 60);
      field.put(cx + Math.cos(turn) * r, y + Math.sin(turn) * r, paint("#e9fcff"));
      if (angle > 8 && angle < 22) field.tint(cx + Math.cos(turn) * (r - 4), y + Math.sin(turn) * (r - 4), paint("#ffffff"), 0.7);
    }
    field.glow(cx, y - r * 0.4, r * 1.7, paint("#ffe0a0"), 0.3);
  }
  // The tube, and who takes it to work.
  field.rect(x - 130, y - 1, 260, 9, mix(paint("#a5e0f0"), ink("#2a4a6a"), 0.5));
  field.rect(x - 130, y - 1, 260, 1, paint("#e9fcff"));
  const car = wrap(t * 26 + seed * 40, 320) - 160;
  if (Math.abs(car) < 118) {
    field.rect(x + car, y + 1, 25, 6, paint("#ff7a5a"));
    for (let pane = 0; pane < 4; pane++) field.rect(x + car + 2 + pane * 6, y + 2, 4, 3, paint("#fff0c0"));
  }
};

const ringed: Thing = (field, x, y, { ink, t, seed }) => {
  // Stones that something has put in a circle, one on the other.
  for (let pile = 0; pile < 5; pile++) {
    const cx = x - 60 + pile * 30;
    let foot = y + 3;
    for (let stone = 0; stone < 4 + (pile % 2) * 2; stone++) {
      const wide = 10 - stone * 1.4;
      foot -= 5;
      field.oval(cx + Math.sin(stone + pile) * 1.5, foot, wide, 3, stone % 2 ? ink("#8a93a0") : ink("#a9b2b8"));
      field.run(cx - wide * 0.6, cx + wide * 0.4, foot - 2, ink("#d0d8dc"));
    }
  }
  const drift = Math.sin(t * 0.3 + seed) * 30;
  for (let one = 0; one < 5; one++) {
    // Sea horses.
    const [hx, hy] = [x - 40 + one * 22 + drift, y - 58 - (one % 2) * 20 + Math.sin(t * 1.1 + one) * 5];
    const colour = ink(["#ffb04a", "#ff8ab0", "#ffe06a"][one % 3]!);
    for (let part = 0; part < 17; part++) field.disc(hx + Math.sin(part / 4) * 3, hy + part, part < 3 ? 2 : part < 9 ? 3 : 2.4 - (part - 9) * 0.2, colour);
    field.rect(hx + 2, hy - 1, 5, 2, colour);
    field.put(hx + 1, hy - 1, DEEPEST);
    field.tint(hx - 4, hy + 6 + Math.sin(t * 14 + one), paint("#ffffff"), 0.7);
  }
};

const region = (id: string, depth: number, life: number, tint: string, share: number, every: number, things: ReadonlyArray<Thing>, above?: Region["above"]): Region => ({ id, depth, life, tint: paint(tint), share, every, things, ...(above ? { above } : {}) });
export const REGIONS: ReadonlyArray<Region> = [
  region("reef", 0.15, 1, "#3fd8d0", 0.16, 240, [tableCoral, fans, clam, fans, tableCoral, ringed]),
  region("forest", 0.5, 0.7, "#4fae6a", 0.4, 150, [trunks, trunks, otters, trunks]),
  region("graves", 1.25, 0.5, "#2f7a9a", 0.2, 330, [ship, aeroplane, engine, ship]),
  region("town", 1.65, 0.45, "#1f6a8a", 0.2, 300, [street, temple, street, ringed]),
  region("crystals", 2.1, 0.2, "#4a3a9a", 0.4, 200, [crystals], hanging),
  region("trench", 2.95, 0.15, "#050818", 0.4, 250, [eye, lures, eye]),
  region("fires", 2.45, 0.2, "#5a2034", 0.42, 260, [smokers, worms, smokers]),
  region("bloom", 1.85, 0.4, "#4a2f8a", 0.34, 260, [swarm]),
  region("ice", 0.45, 0.25, "#a5e4f8", 0.42, 300, [penguins, berg, penguins], ice),
  region("bones", 2.3, 0.3, "#16405a", 0.3, 420, [bones, lures, bones]),
  region("garden", 0.95, 0.6, "#3aa0b0", 0.3, 250, [teaParty, beds, fans, beds]),
  region("domes", 1.5, 0.4, "#23548a", 0.3, 330, [domes, domes, ringed]),
];
