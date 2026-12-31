import { clamp, cloudy, dice, dither, ease, Field, hash, lerp, mix, paint, paints, wrap, type Paint } from "../field";
import { letters } from "../letters";
import type { Spot } from "../worker";
import { giant, GIANTS } from "./planets";

// What is seen ahead from the bridge of a ship: stars, what is round them, and
// whoever calls. It is a picture of its own, that the room hangs on its wall.

export type View = "cruise" | "warp" | "hail" | "rocks" | "beast";
/** What there is where one arrives. */
export type Sight = "planet" | "station" | "hole" | "sign" | "fleet" | "twins" | "ring";
export const SIGHTS: ReadonlyArray<Sight> = ["planet", "station", "planet", "hole", "planet", "sign", "fleet", "planet", "twins", "ring"];
export type Caller = "blob" | "lizard" | "brain" | "octopus" | "telly" | "tiny" | "flower" | "duck";
export const CALLERS: ReadonlyArray<Caller> = ["blob", "octopus", "telly", "lizard", "tiny", "brain", "duck", "flower"];
/** How high they speak. */
export const VOICES: Readonly<Record<Caller, number>> = { blob: 0.62, lizard: 0.72, brain: 1.1, octopus: 0.84, telly: 0.95, tiny: 1.7, flower: 1.5, duck: 1.9 };
export type Beast = "whale" | "cat" | "jelly" | "eel";
export const BEASTS: ReadonlyArray<Beast> = ["whale", "cat", "jelly", "eel"];

export interface Star {
  readonly seed: number;
  readonly sight: Sight;
  /** What it is called. */
  readonly name: string;
}
const WHITE = paint("#ffffff");
const BLACK = paint("#05060f");
const DARK = paint("#15141f");
const CLOUDS = [["#3a2470", "#8a3a90", "#f08ab0"], ["#12405a", "#1f7a88", "#8af0d8"], ["#4a2038", "#b04a50", "#ffb878"], ["#1c2a6a", "#4a5ac8", "#b0c4ff"], ["#23401f", "#5a8a3a", "#e0f08a"]].map((inks) => paints(...inks) as [Paint, Paint, Paint]);
const BITS = ["ZO", "KA", "MI", "TRU", "BEL", "OX", "LA", "VEE", "NUR", "PIP", "QUA", "DO", "HUM", "IL", "SOK", "ARA", "GLOO", "TEA"];
export const nameOf = (seed: number): string => {
  const bit = (which: number) => BITS[Math.floor(hash(seed, which) * BITS.length)]!;
  return `${bit(1)}${bit(2)}${hash(seed, 3) > 0.6 ? bit(4) : ""} ${Math.floor(hash(seed, 5) * 90) + 2}`;
};

interface Mote {
  x: number;
  y: number;
  z: number;
  readonly ink: Paint;
}

export class Outlook {
  readonly view: Field;
  private readonly clouds: [Field, Field];
  /** The next sky, and how many rows of it there are. */
  private made: { readonly seed: number; row: number } | undefined;
  private readonly motes: Mote[] = [];
  private readonly rocks: (Mote & { readonly r: number; readonly seed: number })[] = [];
  private speed = 0.05;
  private drift = 0;
  /** Since when it shows what it shows. */
  private since = 0;
  private kind: View = "cruise";
  private t = 0;
  star: Star;
  caller: Caller = "blob";
  beast: Beast = "whale";
  talks = false;
  /** Something flies by so close that one holds on. */
  shook = 0;
  /** Where one steers to. */
  lean = 0;

  constructor(
    readonly width: number,
    readonly height: number,
    star: Star,
  ) {
    this.star = star;
    this.view = new Field(width, height);
    this.clouds = [new Field(width + 80, height), new Field(width + 80, height)];
    const random = dice(star.seed);
    for (let index = 0; index < 150; index++) this.motes.push({ x: random() * 2 - 1, y: random() * 2 - 1, z: 0.05 + random(), ink: paints("#ffffff", "#cfe0ff", "#ffe7c2", "#a9b6e8")[index & 3]! });
    for (let index = 0; index < 13; index++) this.rocks.push({ x: random() * 2 - 1, y: random() * 2 - 1, z: 0.1 + random(), ink: 0, r: 0.05 + random() * 0.09, seed: index });
    this.dream(star.seed, this.height);
    this.clouds.reverse();
    this.made = undefined;
  }

  /** So many rows more of a sky. */
  private dream(seed: number, rows: number): void {
    if (this.made?.seed !== seed) this.made = { seed, row: 0 };
    const [, into] = this.clouds;
    const [low, mid, high] = CLOUDS[Math.floor(hash(seed, 11) * CLOUDS.length)]!;
    const thin = hash(seed, 12) * 0.16;
    for (let count = 0; count < rows && this.made.row < this.height; count++, this.made.row++) {
      const y = this.made.row;
      for (let x = 0; x < into.width; x++) {
        const thick = cloudy(x / 52 + (seed % 97) * 3, y / 34 + (seed % 31), seed % 1_000) - thin;
        const dots = dither(x, y);
        let colour = BLACK;
        if (thick > 0.42) colour = (thick - 0.42) * 5 > dots ? low : BLACK;
        if (thick > 0.55 && (thick - 0.55) * 6 > dots) colour = mix(low, mid, 0.6);
        if (thick > 0.66 && (thick - 0.66) * 7 > dots) colour = mid;
        if (thick > 0.76 && (thick - 0.76) * 6 > dots) colour = high;
        if (hash(x, y * 5 + seed) > 0.9965) colour = WHITE;
        else if (hash(x, y * 5 + seed) > 0.991) colour = paint("#8f9bd0");
        into.cells[y * into.width + x] = colour;
      }
    }
  }
  /** Something else is on. */
  show(kind: View): void {
    if (this.kind === kind) return;
    this.kind = kind;
    this.since = this.t;
  }
  get shows(): View {
    return this.kind;
  }
  /** Where one is on one's way to: its sky is made while one flies there. */
  arrive(star: Star): void {
    while (this.made?.seed !== star.seed || this.made.row < this.height) this.dream(star.seed, 12);
    this.clouds.reverse();
    this.made = undefined;
    this.star = star;
    this.drift = 0;
  }

  go(dt: number, next: Star): void {
    this.t += dt;
    this.drift += dt;
    if (this.kind === "warp" || this.drift > 20) this.dream(next.seed, this.kind === "warp" ? 2 : 1);
    const to = this.kind === "warp" ? 2.6 : this.kind === "rocks" ? 0.42 : 0.035;
    this.speed += (to - this.speed) * Math.min(1, dt * 1.6);
    this.shook = Math.max(0, this.shook - dt);
    for (const mote of this.motes) {
      mote.z -= dt * this.speed;
      mote.x -= this.lean * dt * 0.35;
      if (mote.z < 0.04 || Math.abs(mote.x) > 1.6) Object.assign(mote, { x: hash(Math.floor(this.t * 900), mote.ink & 255) * 2 - 1, y: hash(Math.floor(this.t * 900), 7 + (mote.ink & 63)) * 2 - 1, z: 1 });
    }
    if (this.kind === "rocks") for (const rock of this.rocks) {
      rock.z -= dt * 0.36;
      rock.x -= this.lean * dt * 0.5;
      if (rock.z > 0.07) continue;
      if (Math.hypot(rock.x, rock.y) < 0.62) this.shook = 0.8;
      Object.assign(rock, { x: hash(rock.seed, Math.floor(this.t * 60)) * 1.8 - 0.9, y: hash(rock.seed, Math.floor(this.t * 60) + 1) * 1.8 - 0.9, z: 1.15 });
    }
  }

  /** `alarm`: how red it is. */
  paint(alarm: number): Field {
    const { view, width, height, t } = this;
    const [mx, my] = [width / 2, height * 0.48];
    if (this.kind === "hail") this.call(view);
    else {
      const fast = clamp((this.speed - 0.3) / 1.6);
      const [clouds] = this.clouds;
      const left = Math.round(clamp(40 + this.lean * 18 + this.drift * 0.35, 0, 80));
      for (let y = 0; y < height; y++) view.cells.set(clouds.cells.subarray(y * clouds.width + left, y * clouds.width + left + width), y * width);
      if (fast > 0) {
        view.veil(BLACK, fast);
        this.tunnel(view, fast, mx, my);
      } else if (this.kind === "cruise" || this.kind === "beast") this.sight(view);
      for (const { x, y, z, ink } of this.motes) {
        const [px, py] = [mx + (x / z) * width * 0.4, my + (y / z) * height * 0.5];
        if (this.speed < 0.2) {
          if (px >= 0 && px < width && Math.sin(t * 2 + x * 40) > -0.8) view.put(Math.round(px), Math.round(py), ink);
          continue;
        }
        const back = z + this.speed * lerp(0.045, 0.13, fast);
        view.line(px, py, mx + (x / back) * width * 0.4, my + (y / back) * height * 0.5, fast > 0.4 ? mix(ink, paint("#8ad0ff"), 0.4) : ink, z < 0.2 && fast > 0.5 ? 2 : 1);
      }
      if (this.kind === "rocks") this.stones(view);
      if (this.kind === "beast") this.creature(view, t - this.since);
    }
    this.frame(view, alarm);
    // Between one thing and the next there is snow for a moment.
    const snow = 1 - clamp((t - this.since) / 0.45);
    if (snow > 0 && this.since > 0) for (let y = 0; y < height; y++) {
      if (hash(y >> 1, Math.floor(t * 30)) > snow) continue;
      for (let x = 0; x < width; x++) if (hash(x, y + Math.floor(t * 30) * 7) > 0.45) view.put(x, y, hash(x, y) > 0.5 ? paint("#c8d8e8") : paint("#4a5a6a"));
    }
    return view;
  }

  private tunnel(view: Field, fast: number, mx: number, my: number): void {
    const { width, height, t } = this;
    const [a, b, c] = CLOUDS[Math.floor(hash(this.star.seed, 11) * CLOUDS.length)]!;
    for (let ring = 0; ring < 9; ring++) {
      const near = wrap(ring / 9 + t * 0.55, 1) ** 2.4;
      const [rx, ry] = [near * width * 0.8 + 4, near * height * 0.95 + 3];
      const ink = [a, b, c][ring % 3]!;
      for (let step = 0; step < 150; step++) {
        const way = (step / 150) * Math.PI * 2 + ring;
        const off = 1 + Math.sin(way * 5 + t * 3 + ring) * 0.06;
        for (let wide = 0; wide < 2 + near * 14; wide++) view.tint(mx + Math.cos(way) * (rx * off + wide), my + Math.sin(way) * (ry * off + wide), ink, fast * (0.95 - near * 0.35));
      }
    }
    view.glow(mx, my, 34, paint("#d8f0ff"), 0.9 * fast);
    view.disc(mx, my, 3 * fast, WHITE);
  }

  private sight(view: Field): void {
    const { width, height, t, star } = this;
    const near = ease(this.drift / 16);
    const any = (which: number) => hash(star.seed, which + 40);
    const x = width * (0.3 + any(1) * 0.42) - this.lean * 20 - (this.drift - 10) * 0.18;
    const y = height * (0.5 + (any(2) - 0.5) * 0.14);
    const r = lerp(8, height * (0.27 + any(3) * 0.1), near);
    switch (star.sight) {
      case "planet": {
        giant(view, Math.floor(any(4) * GIANTS), x, y, r, t, star.seed);
        const way = t * 0.12 + star.seed;
        view.disc(x + Math.cos(way) * r * 1.9, y + Math.sin(way) * r * 0.5, Math.max(1, r * 0.13), paint("#c8c4cc"));
        view.disc(x + Math.cos(way) * r * 1.9 + 1, y + Math.sin(way) * r * 0.5 + 1, Math.max(0.6, r * 0.09), paint("#8b8894"));
        return;
      }
      case "station": {
        // Round, so that one's tea stays in the cup.
        const [lit, body, shade] = paints("#eef2f8", "#b4bccc", "#6a7288") as [Paint, Paint, Paint];
        for (let lane = 0; lane < r * 0.26; lane++) for (let step = 0; step < 260; step++) {
          const way = (step / 260) * Math.PI * 2;
          const [px, py] = [x + Math.cos(way) * (r * 1.25 - lane), y + Math.sin(way) * (r * 0.42 - lane * 0.34)];
          view.put(px, py, lane < 2 ? lit : Math.sin(way) > 0 ? body : shade);
        }
        for (let lamp = 0; lamp < 22; lamp++) {
          const way = lamp * 0.286 + t * 0.07;
          view.put(x + Math.cos(way) * r * 1.14, y + Math.sin(way) * r * 0.38, Math.floor(t * 2 + lamp) % 5 ? paint("#ffe29a") : paint("#8af0ff"));
        }
        for (const spoke of [0.4, 1.6, 2.7, 4]) view.line(x, y, x + Math.cos(spoke + t * 0.07) * r * 1.05, y + Math.sin(spoke + t * 0.07) * r * 0.35, body, 2);
        view.oval(x, y, r * 0.24, r * 0.66, shade);
        view.oval(x - r * 0.04, y, r * 0.19, r * 0.62, body);
        view.rect(x - r * 0.12, y - r * 0.46, 2, r * 0.9, lit);
        for (let deck = 0; deck < 6; deck++) view.rect(x - r * 0.06, y - r * 0.4 + deck * r * 0.15, r * 0.14, 1, paint("#ffe29a"));
        view.line(x, y - r * 0.66, x, y - r * 0.95, lit);
        if (wrap(t, 1.4) < 0.3) view.glow(x, y - r * 0.95, 8, paint("#ff5a4a"), 1);
        this.boats(view, x, y, r, 3);
        return;
      }
      case "hole": {
        for (let lane = 0; lane < r * 0.7; lane++) for (let step = 0; step < 220; step++) {
          const way = (step / 220) * Math.PI * 2;
          const far = r * 0.72 + lane;
          if (dither(step, lane + Math.floor(t * 8)) < lane / (r * 0.75)) continue;
          view.tint(x + Math.cos(way) * far * 1.5, y + Math.sin(way) * far * 0.36, lane < r * 0.2 ? paint("#fff0c0") : lane < r * 0.45 ? paint("#ffa04a") : paint("#c03a4a"), 0.85);
        }
        view.disc(x, y, r * 0.66, paint("#ffcf8a"));
        view.disc(x, y, r * 0.6, paint("#000000"));
        for (let step = -r * 1.4; step < r * 1.4; step++) for (let lane = 0; lane < 5; lane++) view.tint(x + step, y + r * 0.26 * Math.sqrt(Math.max(0, 1 - (step / (r * 1.4)) ** 2)) + lane, paint("#ffe0a0"), 0.8 - lane * 0.14);
        return;
      }
      case "sign": {
        // Somebody lived here, once.
        const [wide, high] = [r * 1.7, r * 0.8];
        view.rect(x - 2, y, 4, height, paint("#8a6038"));
        view.block(x - wide, y - high, wide * 2, high * 1.5, paint("#b98a54"), paint("#e0b880"), paint("#7a5430"));
        const text = ["BACK IN 5 MIN", "NO PARKING", "MIND THE GAP", "YOU ARE HERE"][Math.floor(any(5) * 4)]!;
        if (near > 0.45) {
          const size = r > 30 ? 2 : 1;
          const words = text.length * 4 * size > wide * 1.9 ? [text.slice(0, text.lastIndexOf(" ")), text.slice(text.lastIndexOf(" ") + 1)] : [text];
          for (const [row, word] of words.entries()) letters(view, word, Math.round(x - word.length * 2 * size), Math.round(y - high * 0.52 + row * 7 * size), paint("#3a2418"), size);
        }
        for (const side of [-1, 1]) view.disc(x + side * (wide - 5), y - high + 5, 1.5, DARK);
        return;
      }
      case "fleet":
        this.boats(view, x, y, r, 9);
        return;
      case "twins":
        for (const [which, ink, core] of [[0, "#ff9a4a", "#ffe8a8"], [1, "#6ab8ff", "#e8f8ff"]] as const) {
          const way = t * 0.1 + which * Math.PI;
          const [sx, sy, sr] = [x + Math.cos(way) * r * 1.2, y + Math.sin(way) * r * 0.36, r * (which ? 0.42 : 0.64)];
          view.glow(sx, sy, sr * 2.4, paint(ink), 0.8);
          view.disc(sx, sy, sr, paint(ink));
          view.disc(sx - sr * 0.08, sy - sr * 0.08, sr * 0.8, paint(core));
          for (let flare = 0; flare < 6; flare++) view.line(sx + Math.cos(flare + t * 0.2) * sr, sy + Math.sin(flare + t * 0.2) * sr, sx + Math.cos(flare + t * 0.2) * sr * (1.2 + Math.sin(t * 3 + flare) * 0.12), sy + Math.sin(flare + t * 0.2) * sr * (1.2 + Math.sin(t * 3 + flare) * 0.12), paint(core), 2);
        }
        return;
      case "ring": {
        // A door. To where, it doesn't say.
        for (let step = 0; step < 200; step++) {
          const way = (step / 200) * Math.PI * 2;
          for (let lane = 0; lane < Math.max(2, r * 0.18); lane++) view.put(x + Math.cos(way) * (r - lane), y + Math.sin(way) * (r - lane), step % 25 < 3 ? paint("#8af0ff") : lane < 2 ? paint("#c4b8a0") : paint("#7a7060"));
        }
        for (let dy = -r * 0.78; dy < r * 0.78; dy++) for (let dx = -r * 0.78; dx < r * 0.78; dx++) {
          const far = Math.sqrt(dx * dx + dy * dy) / r;
          if (far > 0.8) continue;
          const wave = Math.sin(Math.atan2(dy, dx) * 3 + far * 14 - t * 2.2);
          view.put(x + dx, y + dy, wave > 0.3 ? paint("#5ad0e8") : wave > -0.4 ? paint("#2f8ac8") : paint("#c8f8ff"));
        }
        return;
      }
    }
  }
  /** Small ships, each about its own business. */
  private boats(view: Field, x: number, y: number, r: number, many: number): void {
    for (let boat = 0; boat < many; boat++) {
      const way = this.t * (0.1 + hash(boat, 1) * 0.12) + boat * 2.1;
      const [bx, by] = [x + Math.cos(way) * r * (1.5 + hash(boat, 2) * 1.6), y + Math.sin(way * 1.3) * r * (0.5 + hash(boat, 3) * 0.6)];
      const to = Math.sin(way) > 0 ? -1 : 1;
      const size = 1 + hash(boat, 4) * 1.4;
      const ink = paints("#e8eef6", "#f0a83c", "#6cc0a0", "#e07a9a")[boat % 4]!;
      view.shape([[bx + to * 7 * size, by], [bx - to * 5 * size, by - 3 * size], [bx - to * 3 * size, by], [bx - to * 5 * size, by + 3 * size]], ink);
      view.rect(bx - 1, by - 1, 2, 1, DARK);
      for (let trail = 1; trail < 9; trail++) view.tint(bx - to * (4 * size + trail * 2), by, paint("#8ad0ff"), 0.7 - trail * 0.08);
    }
  }

  private stones(view: Field): void {
    const { width, height, t } = this;
    for (const { x, y, z, r, seed } of [...this.rocks].sort((a, b) => b.z - a.z)) {
      const [px, py, size] = [width / 2 + (x / z) * width * 0.34, height * 0.48 + (y / z) * height * 0.44, (r / z) * height * 0.85];
      if (size < 1 || px < -size || px > width + size || size > height * 1.4) continue;
      const turn = t * (0.5 + hash(seed, 2)) + seed;
      const corner = (which: number, off: number): Spot => {
        const way = turn + which * 0.785;
        const far = size * (0.78 + hash(which, seed) * 0.34) * off;
        return [px + Math.cos(way) * far, py + Math.sin(way) * far];
      };
      const ring = (off: number, dx = 0, dy = 0): Spot[] => Array.from({ length: 8 }, (_, which) => {
        const [a, b] = corner(which, off);
        return [a + dx * size, b + dy * size];
      });
      const dim = clamp(1.1 - z, 0.25, 1);
      const tone = (hex: string) => mix(BLACK, paint(hex), dim);
      view.shape(ring(1), tone("#5a4a44"));
      view.shape(ring(0.82, -0.12, -0.12), tone("#8f7a6c"));
      view.shape(ring(0.5, -0.24, -0.24), tone("#c0a890"));
      for (let hole = 0; hole < 3; hole++) {
        const way = turn + hole * 2.2;
        view.disc(px + Math.cos(way) * size * 0.45, py + Math.sin(way) * size * 0.45, size * 0.14, tone("#4a3c38"));
      }
    }
    // Two beams, for the one that comes too close.
    const zap = wrap(t, 1.7);
    if (zap < 0.24) {
      const which = Math.floor(t / 1.7);
      const [tx, ty] = [width * (0.3 + hash(which, 5) * 0.4), height * (0.3 + hash(which, 6) * 0.4)];
      for (const side of [0.08, 0.92]) {
        view.line(width * side, height, tx, ty, paint("#6af0c0"), 3);
        view.line(width * side, height, tx, ty, WHITE);
      }
      view.glow(tx, ty, 26, paint("#ffcf6a"), 1);
      for (let bit = 0; bit < 9; bit++) view.line(tx, ty, tx + Math.cos(bit * 0.7) * (6 + zap * 80), ty + Math.sin(bit * 0.7) * (6 + zap * 60), paint("#ffe08a"));
    }
  }

  /** Larger than the ship. They mean no harm. */
  private creature(view: Field, since: number): void {
    const { width, height, t } = this;
    const come = ease(since, 0.4, 4.6);
    const leave = ease(since, 13.5, 17);
    if (this.beast === "whale") {
      const [x, y] = [lerp(width * 1.6, width * 0.52, come) - leave * width * 1.3, height * 0.54 + Math.sin(t * 0.6) * 5];
      const [body, lit, shade, belly] = paints("#3a5a98", "#6a8ed0", "#26406e", "#c8d8f0") as [Paint, Paint, Paint, Paint];
      const long = width * 0.4;
      const tail = Math.sin(t * 1.1) * 9;
      view.shape([[x + long * 0.6, y - 9], [x + long * 1.12, y - 4 + tail], [x + long * 1.12, y + 4 + tail], [x + long * 0.6, y + 12]], body);
      view.shape([[x + long * 1.05, y + tail], [x + long * 1.4, y - 24 + tail], [x + long * 1.24, y + tail], [x + long * 1.4, y + 20 + tail]], shade);
      view.oval(x, y, long * 0.78, height * 0.27, body);
      view.oval(x - 6, y - height * 0.06, long * 0.64, height * 0.17, lit);
      view.oval(x - long * 0.06, y + height * 0.12, long * 0.6, height * 0.13, belly);
      for (let line = 0; line < 9; line++) view.line(x - long * 0.55 + line * 9, y + height * 0.06, x - long * 0.45 + line * 10, y + height * 0.21, mix(belly, body, 0.5));
      view.shape([[x - 4, y + height * 0.12], [x + 26, y + height * 0.14], [x + 34 + Math.sin(t) * 6, y + height * 0.42]], shade);
      // Stars live on it.
      for (let spot = 0; spot < 26; spot++) if (Math.sin(t * 2 + spot * 1.7) > -0.4) view.put(x - long * 0.5 + hash(spot, 1) * long * 1.1, y - height * 0.2 + hash(spot, 2) * height * 0.22, spot % 3 ? paint("#bfe8ff") : WHITE);
      this.eye(view, x - long * 0.48, y, 8);
      view.line(x - long * 0.75, y + 8, x - long * 0.4, y + 14, shade);
    } else if (this.beast === "cat") {
      // One never knows how large the next one will be.
      const up = lerp(height * 1.1, 0, come) + leave * height * 1.2;
      const [x, y] = [width * 0.5 + Math.sin(t * 0.4) * 8, height * 0.66 + up];
      const [fur, lit, shade, pink] = paints("#e8923c", "#ffc078", "#b8661c", "#f09aa0") as [Paint, Paint, Paint, Paint];
      const r = height * 0.5;
      for (const side of [-1, 1]) {
        view.shape([[x + side * r * 0.34, y - r * 0.7], [x + side * r * 1.05, y - r * 0.5], [x + side * r * 0.98, y - r * 1.34]], fur);
        view.shape([[x + side * r * 0.54, y - r * 0.72], [x + side * r * 0.96, y - r * 0.6], [x + side * r * 0.92, y - r * 1.12]], pink);
      }
      view.oval(x, y, r * 1.22, r * 0.96, fur);
      view.oval(x, y - r * 0.3, r * 0.9, r * 0.5, mix(fur, lit, 0.35));
      for (const stripe of [-0.3, 0, 0.3]) view.shape([[x + stripe * r - 4, y - r * 0.92], [x + stripe * r + 4, y - r * 0.92], [x + stripe * r * 0.8, y - r * 0.5]], shade);
      view.oval(x, y + r * 0.34, r * 0.5, r * 0.32, lit);
      const [lx, ly] = [Math.sin(t * 0.8) * r * 0.07, Math.cos(t * 0.5) * r * 0.04];
      const slow = wrap(t, 5) < 0.5;
      for (const side of [-1, 1]) {
        const ex = x + side * r * 0.5;
        if (slow) view.line(ex - r * 0.2, y - r * 0.1, ex + r * 0.2, y - r * 0.1, shade, 3);
        else {
          view.oval(ex, y - r * 0.1, r * 0.25, r * 0.23, paint("#d8f07a"));
          view.oval(ex + lx, y - r * 0.1 + ly, r * 0.1, r * 0.2, DARK);
          view.disc(ex + lx - r * 0.05, y - r * 0.18, 2, WHITE);
        }
        for (const whisker of [-1, 0, 1]) view.line(x + side * r * 0.4, y + r * (0.3 + whisker * 0.07), x + side * r * 1.4, y + r * (0.26 + whisker * 0.18), WHITE);
      }
      view.shape([[x - r * 0.1, y + r * 0.14], [x + r * 0.1, y + r * 0.14], [x, y + r * 0.26]], pink);
      view.line(x, y + r * 0.26, x, y + r * 0.36, shade, 2);
      // It would like to know what one is made of.
      const pat = since > 7 && since < 12.6 ? Math.max(0, Math.sin((since - 7) * 2.25)) : 0;
      if (pat > 0) {
        const [px, py, pr] = [width * 0.74, lerp(height * 1.4, height * 0.62, pat), r * (0.3 + pat * 0.26)];
        view.line(px, height * 1.3, px, py, fur, pr * 1.5);
        view.disc(px, py, pr, lit);
        view.oval(px, py + pr * 0.2, pr * 0.42, pr * 0.34, pink);
        for (const toe of [-0.6, -0.2, 0.2, 0.6]) view.disc(px + toe * pr, py - pr * (0.62 - Math.abs(toe) * 0.4), pr * 0.17, pink);
        if (pat > 0.97) this.shook = 0.7;
      }
    } else if (this.beast === "jelly") for (let one = 0; one < 5; one++) {
      const rise = wrap(since * (0.035 + one * 0.006) + one * 0.23, 1.2) - 0.1;
      const [x, y] = [width * (0.14 + one * 0.19) + Math.sin(t * 0.5 + one) * 12, lerp(height * 1.4, -height * 0.5, rise)];
      const r = height * (0.13 + hash(one, 3) * 0.13);
      const [ink, lit] = [paints("#f08ad0", "#8ab0ff", "#8af0d0", "#ffc48a", "#c08af8")[one]!, paints("#ffd0f0", "#d8e4ff", "#d8fff0", "#ffeccc", "#ecd8ff")[one]!];
      const pulse = 1 + Math.sin(t * 2.2 + one) * 0.1;
      for (let arm = 0; arm < 7; arm++) for (let step = 0; step < r * 2.6; step++) view.tint(x + (arm - 3) * r * 0.26 + Math.sin(step / 7 + t * 2 + arm) * 4, y + step, arm % 2 ? ink : lit, 0.7 * (1 - step / (r * 2.6)));
      for (let row = -r; row < r * 0.3; row++) {
        const half = r * pulse * Math.sqrt(Math.max(0, 1 - (row / r) ** 2));
        for (let column = -half; column < half; column++) view.tint(x + column, y + row, Math.abs(column) > half - 2 || row < -r + 3 ? lit : ink, 0.62);
      }
      view.glow(x, y, r * 1.9, ink, 0.4);
      for (const side of [-1, 1]) view.rect(x + side * r * 0.3 - 1, y - r * 0.3, 2, 4, DARK);
    } else {
      // A ribbon of light that has somewhere to be.
      const head = lerp(-0.2, 1.7, clamp(since / 16));
      const inks = paints("#8af0c8", "#4ac8d8", "#5a8af0", "#a06af0", "#f06ac0");
      for (let ring = 90; ring >= 0; ring--) {
        const at = head - ring * 0.011;
        const [x, y] = [width * at, height * (0.5 + Math.sin(at * 6.5 + t * 0.6) * 0.3)];
        const r = (ring < 6 ? 9 : 8 * (1 - ring / 100)) * (height / 122);
        view.disc(x, y, r, inks[Math.floor(ring / 5) % inks.length]!);
        if (ring % 5 === 0) view.shape([[x - 3, y - r], [x + 3, y - r], [x - 5, y - r - 7]], WHITE);
      }
      const [x, y] = [width * head, height * (0.5 + Math.sin(head * 6.5 + t * 0.6) * 0.3)];
      view.disc(x + 5, y, 11, inks[0]!);
      this.eye(view, x + 8, y - 4, 4);
      for (const side of [-1, 1]) view.line(x + 10, y + side * 6, x - 6, y + side * 20 + Math.sin(t * 4) * 3, WHITE);
    }
  }
  private eye(view: Field, x: number, y: number, r: number): void {
    view.disc(x, y, r, WHITE);
    if (wrap(this.t, 4.3) < 0.16) return view.rect(x - r, y - 1, r * 2, 2, DARK);
    view.disc(x + Math.sin(this.t * 0.7) * r * 0.3, y + r * 0.1, r * 0.55, DARK);
    view.disc(x - r * 0.2, y - r * 0.3, r * 0.2, WHITE);
  }

  // ── Those who call ──────────────────────────────────────────────────────

  private call(view: Field): void {
    const { width, height, t, caller, talks } = this;
    const [x, foot] = [width / 2 + Math.sin(t * 0.5) * 3, height];
    const s = height / 122;
    const bob = Math.sin(t * 1.4) * 2 * s;
    const open = talks ? Math.abs(Math.sin(t * 11) * Math.sin(t * 4.3)) : 0;
    const blink = wrap(t + 1, 3.9) < 0.14;
    const [wall, lit, lamp] = ROOMS[caller];
    // Their own bridge, behind them.
    view.sky([{ at: 0, paint: mix(paint(wall), BLACK, 0.4) }, { at: 1, paint: paint(wall) }]);
    for (let rib = -3; rib <= 3; rib++) view.line(width / 2 + rib * 34 * s, 0, width / 2 + rib * 58 * s, height, paint(lit), 3);
    for (let row = 0; row < 3; row++) for (let light = 0; light < 16; light++) if (Math.floor(t * 1.5 + light * 1.3 + row) % 4) view.rect(8 + light * (width / 16), 14 * s + row * 24 * s, 3, 2, paint(lamp));
    const oval = (dx: number, dy: number, rx: number, ry: number, ink: Paint) => view.oval(x + dx * s, foot + dy * s, rx * s, ry * s, ink);
    const line = (x0: number, y0: number, x1: number, y1: number, ink: Paint, thick = 2) => view.line(x + x0 * s, foot + y0 * s, x + x1 * s, foot + y1 * s, ink, Math.max(1, Math.round(thick * s)));
    const shape = (ink: Paint, ...corners: ReadonlyArray<Spot>) => view.shape(corners.map(([dx, dy]) => [x + dx * s, foot + dy * s] as const), ink);
    const eye = (dx: number, dy: number, r: number, iris = DARK) => {
      if (blink) return line(dx - r, dy, dx + r, dy, DARK, 2);
      oval(dx, dy, r, r, WHITE);
      oval(dx + Math.sin(t * 0.9) * r * 0.24, dy + r * 0.1, r * 0.55, r * 0.6, iris);
      oval(dx - r * 0.25, dy - r * 0.3, r * 0.2, r * 0.2, WHITE);
    };
    switch (caller) {
      case "blob": {
        const [body, light, shade] = paints("#7ac85a", "#b8f08a", "#4a8a3a") as [Paint, Paint, Paint];
        oval(0, 0, 64, 40 - bob, shade);
        oval(0, -34 + bob, 44, 42, body);
        oval(-12, -50 + bob, 22, 18, light);
        for (const [dx, r] of [[-24, 9], [0, 11], [24, 9]] as const) {
          line(dx * 0.8, -62 + bob, dx, -82 + bob, body, 5);
          eye(dx, -88 + bob, r);
        }
        oval(0, -28 + bob, 17, 3 + open * 9, DARK);
        if (open > 0.3) oval(0, -24 + bob, 9, open * 4, paint("#e0607a"));
        for (let wart = 0; wart < 5; wart++) oval(-30 + wart * 15, -16 + (wart % 2) * 6, 3, 3, light);
        return;
      }
      case "lizard": {
        const [body, light, shade] = paints("#c8783c", "#f0b06a", "#8a4a20") as [Paint, Paint, Paint];
        const fan = 0.8 + open * 0.2;
        for (let ray = -4; ray <= 4; ray++) {
          const way = ray * 0.34 * fan;
          shape(ray % 2 ? paint("#e0483c") : paint("#f0c03c"), [Math.sin(way - 0.16) * 20, -46 + bob], [Math.sin(way) * 72, -46 - Math.cos(way) * 62 + bob], [Math.sin(way + 0.16) * 20, -46 + bob]);
        }
        shape(paint("#4a3a6a"), [-60, 0], [60, 0], [32, -26], [-32, -26]);
        oval(0, -26, 17, 22, shade);
        oval(0, -56 + bob, 27, 26, body);
        oval(0, -40 + bob, 22, 14, light);
        for (const side of [-1, 1]) {
          eye(side * 17, -64 + bob, 8, paint("#7a2a10"));
          view.put(x + side * 5 * s, foot + (-46 + bob) * s, DARK);
        }
        line(-17, -36 + bob, 17, -36 + bob, shade);
        oval(0, -33 + bob, 14, open * 8, DARK);
        if (open > 0.6) line(0, -32 + bob, 0, -16 + bob, paint("#f06a8a"), 3);
        return;
      }
      case "brain": {
        shape(paint("#5a6072"), [-44, 0], [44, 0], [36, -20], [-36, -20]);
        shape(paint("#8b93a6"), [-44, 0], [-30, 0], [-26, -20], [-36, -20]);
        for (let light = 0; light < 5; light++) oval(-22 + light * 11, -10, 3, 3, Math.floor(t * 4 + light) % 3 ? paint("#6cf09a") : paint("#ffcf3a"));
        for (let row = -96; row < -18; row++) {
          const half = 36 * Math.sqrt(Math.max(0, 1 - Math.max(0, (-60 - row) / 38) ** 2));
          for (let column = -half; column < half; column++) view.tint(x + column * s, foot + row * s, paint("#9ae8d8"), Math.abs(column) > half - 3 ? 0.8 : 0.34);
        }
        const pulse = 1 + open * 0.07;
        oval(0, -58 + bob, 27 * pulse, 21 * pulse, paint("#e07a9a"));
        oval(-8, -64 + bob, 14, 10, paint("#f8a8c0"));
        for (let fold = 0; fold < 6; fold++) line(-18 + fold * 7, -70 + bob + (fold % 2) * 4, -13 + fold * 6, -48 + bob - (fold % 2) * 5, paint("#b04a70"));
        for (let bubble = 0; bubble < 6; bubble++) oval(-26 + bubble * 10, -24 - wrap(t * 14 + bubble * 13, 64), 2, 2, WHITE);
        // Glasses, for want of a face.
        for (const side of [-1, 1]) {
          view.ring(x + side * 13 * s, foot + (-50 + bob) * s, 9 * s, DARK, 2);
          eye(side * 13, -50 + bob, 6);
        }
        line(-4, -50 + bob, 4, -50 + bob, DARK);
        return;
      }
      case "octopus": {
        const [body, light, shade] = paints("#a05ac0", "#d09af0", "#6a3488") as [Paint, Paint, Paint];
        for (let arm = 0; arm < 6; arm++) {
          let [ax, ay] = [-34 + arm * 14, -10];
          for (let step = 1; step < 9; step++) {
            const [nx, ny] = [ax + (arm - 2.5) * 2.4, ay - 7 * Math.sin(step * 0.5 + t * 1.6 + arm * 1.3)];
            line(ax, ay, nx, ny, arm % 2 ? shade : body, 11 - step);
            [ax, ay] = [nx, ny];
          }
        }
        oval(0, -50 + bob, 34, 38, body);
        oval(-11, -64 + bob, 14, 15, light);
        for (const side of [-1, 1]) eye(side * 14, -42 + bob, 9);
        oval(0, -23 + bob, 6 + open * 3, 3 + open * 6, DARK);
        // An admiral, as one sees.
        shape(paint("#2a3a6a"), [-30, -80 + bob], [30, -80 + bob], [20, -106 + bob], [-20, -106 + bob]);
        shape(paint("#1c2848"), [-37, -78 + bob], [37, -78 + bob], [30, -84 + bob], [-30, -84 + bob]);
        oval(0, -93 + bob, 6, 6, paint("#ffcf3a"));
        return;
      }
      case "telly": {
        shape(paint("#7a8a98"), [-50, 0], [50, 0], [40, -30], [-40, -30]);
        line(0, -28, 0, -40, paint("#5a6072"), 9);
        view.block(x - 40 * s, foot + (-98 + bob) * s, 80 * s, 60 * s, paint("#c8925a"), paint("#f0c08a"), paint("#8a5a30"));
        view.block(x - 33 * s, foot + (-91 + bob) * s, 54 * s, 46 * s, paint("#1c3a34"), paint("#0c1a18"), paint("#0c1a18"));
        const glow = paint("#8affc0");
        for (const side of [-1, 1]) if (!blink) view.rect(x + (-6 + side * 12 - 4) * s, foot + (-80 + bob) * s, 8 * s, 11 * s, glow);
        for (let bar = 0; bar < 11; bar++) {
          const tall = 1 + (talks ? Math.abs(Math.sin(t * 13 + bar * 1.7)) * 12 : bar === 0 || bar === 10 ? 4 : 1);
          view.rect(x + (-26 + bar * 4) * s, foot + (-56 + bob - tall / 2) * s, 3 * s, tall * s, glow);
        }
        for (const dial of [0, 1, 2]) oval(31, -84 + bob + dial * 14, 5, 5, paint("#5a3a20"));
        line(-6, -98 + bob, -24, -120 + bob, paint("#c4cad8"));
        line(6, -98 + bob, 24, -118 + bob, paint("#c4cad8"));
        for (const side of [-1, 1]) oval(side * 24, -120 + bob, 3, 3, paint("#ff5a4a"));
        return;
      }
      case "tiny": {
        // The chair was made for somebody else.
        shape(paint("#8a2a3a"), [-50, 0], [50, 0], [58, -100], [-58, -100]);
        shape(paint("#c84a5a"), [-40, 0], [40, 0], [46, -92], [-46, -92]);
        for (let button = 0; button < 6; button++) oval(-26 + (button % 3) * 26, -72 + Math.floor(button / 3) * 28, 3, 3, paint("#8a2a3a"));
        for (const side of [-1, 1]) view.block(x + (side * 58 - 11) * s, foot - 40 * s, 22 * s, 44 * s, paint("#c84a5a"), paint("#f07a8a"), paint("#8a2a3a"));
        const jump = Math.abs(Math.sin(t * (talks ? 7 : 1.4))) * (talks ? 7 : 1);
        oval(0, -9 - jump, 10, 9, paint("#5ab8e0"));
        oval(0, -23 - jump, 12, 11, paint("#8ad8f8"));
        for (const side of [-1, 1]) {
          eye(side * 5, -25 - jump, 4);
          line(side * 4, -33 - jump, side * 9, -41 - jump, paint("#5ab8e0"));
          oval(side * 9, -42 - jump, 2, 2, paint("#ffcf3a"));
          line(side * 9, -10 - jump, side * 18, (talks ? -20 : -4) - jump + Math.sin(t * 9 + side) * 3, paint("#5ab8e0"), 3);
        }
        oval(0, -17 - jump, 4, 1 + open * 4, DARK);
        return;
      }
      case "flower": {
        line(0, 0, Math.sin(t * 0.8) * 4, -54, paint("#4a8a44"), 9);
        for (const side of [-1, 1]) shape(paint("#6ab85a"), [0, -14], [side * 40, -34 + Math.sin(t * 1.3 + side) * 4], [side * 12, -34]);
        const dx = Math.sin(t * 0.8) * 4;
        for (let petal = 0; petal < 10; petal++) {
          const way = petal * 0.628 + t * 0.12;
          oval(dx + Math.cos(way) * 31, -70 + Math.sin(way) * 29, 13, 13, petal % 2 ? paint("#ffb03c") : paint("#ffd76a"));
        }
        oval(dx, -70, 25, 24, paint("#8a5a30"));
        oval(dx - 4, -74, 18, 16, paint("#b07a44"));
        for (const side of [-1, 1]) eye(dx + side * 9, -75, 6);
        oval(dx, -60, 8, 2 + open * 6, DARK);
        // And whoever does the talking for it.
        const bee = t * 1.7;
        oval(dx + Math.cos(bee) * 54, -76 + Math.sin(bee * 1.4) * 20, 5, 4, paint("#ffcf3a"));
        oval(dx + Math.cos(bee) * 54, -76 + Math.sin(bee * 1.4) * 20, 1.4, 4, DARK);
        oval(dx + Math.cos(bee) * 54, -82 + Math.sin(bee * 1.4) * 20, 3, 3, WHITE);
        return;
      }
      case "duck": {
        const [body, light, shade] = paints("#f8d040", "#ffe88a", "#d0a024") as [Paint, Paint, Paint];
        shape(body, [-62, -30], [-74, -52], [-40, -40], [30, -36], [54, 0], [-50, 0]);
        oval(-4, -14, 52, 26, body);
        shape(shade, [-30, -24], [22, -24], [4, -2]);
        oval(12, -66 + bob, 30, 29, body);
        oval(4, -76 + bob, 16, 13, light);
        const beak = 3 + open * 6;
        shape(paint("#f0803c"), [34, -68 + bob - beak / 2], [64, -62 + bob - beak], [36, -58 + bob]);
        shape(paint("#c8602c"), [34, -60 + bob], [58, -56 + bob + beak], [34, -54 + bob + beak / 2]);
        eye(20, -74 + bob, 7);
        shape(paint("#2a3a6a"), [-14, -90 + bob], [34, -92 + bob], [26, -108 + bob], [-6, -106 + bob]);
        oval(10, -98 + bob, 4, 4, paint("#ffcf3a"));
        return;
      }
    }
  }

  /** What the ship writes over it. */
  private frame(view: Field, alarm: number): void {
    const { width, height, t, star } = this;
    const ink = alarm > 0.3 ? paint("#ff8a6a") : paint("#8ad8e8");
    for (const [x, y, dx, dy] of [[10, 8, 1, 1], [width - 11, 8, -1, 1], [10, height - 9, 1, -1], [width - 11, height - 9, -1, -1]] as const) {
      view.rect(Math.min(x, x + dx * 9), y, 10, 1, ink);
      view.rect(x, Math.min(y, y + dy * 6), 1, 7, ink);
    }
    const text = this.kind === "hail" ? "CALLING" : this.kind === "warp" ? "FAST" : this.kind === "rocks" ? "MIND YOUR HEAD" : this.kind === "beast" ? "OH! HELLO" : star.name;
    if (this.kind !== "rocks" || wrap(t, 0.8) < 0.5) letters(view, text, 24, 9, ink);
    for (let bar = 0; bar < 7; bar++) view.rect(width - 48 + bar * 4, 13 - Math.round(2 + Math.abs(Math.sin(t * 1.3 + bar)) * 4), 2, 8, bar % 3 ? ink : WHITE);
  }
}
/** What it is like where they are: the walls, their ribs, the lamps. */
const ROOMS: Readonly<Record<Caller, readonly [string, string, string]>> = {
  blob: ["#2a3a58", "#3a4e74", "#8af0a0"], lizard: ["#4a2a34", "#6a3c48", "#ffb04a"], brain: ["#26343a", "#36505a", "#8affe0"], octopus: ["#123a4a", "#1c5468", "#ffd08a"],
  telly: ["#3a3448", "#524a66", "#ff8a6a"], tiny: ["#2c2440", "#44385e", "#ffe08a"], flower: ["#2a4a5a", "#3c6a7c", "#ffc8e0"], duck: ["#2a5a7a", "#3a789c", "#fff0a0"],
};
