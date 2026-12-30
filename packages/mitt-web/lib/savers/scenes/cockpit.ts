import { clamp, dither, Field, hash, lerp, mix, noise, paint, paints, picture, wrap, type Paint } from "../field";
import type { Hour } from "../light";
import type { Size } from "../scene";
import type { Land } from "./ground";

// The front seat of an old airplane with two wings and no roof: the wing over
// one's head, the struts and the wires, the nose with the propeller, and what
// there is to look at on the board. And in front of the glass, in the wind, the
// glove, which wouldn't have it otherwise.

const [CLOTH, CLOTH_LIGHT, CLOTH_SHADE, CLOTH_DEEP] = paints("#e4d2ac", "#f6e8c8", "#bfa67e", "#94795a") as [Paint, Paint, Paint, Paint];
const [RED, RED_LIGHT, RED_SHADE, RED_DEEP] = paints("#c8483a", "#e87a5c", "#97322f", "#6a2430") as [Paint, Paint, Paint, Paint];
const [WOOD, WOOD_LIGHT, WOOD_SHADE] = paints("#8a5a38", "#b07c4c", "#623c2a") as [Paint, Paint, Paint];
const [LEATHER, LEATHER_LIGHT, LEATHER_SHADE] = paints("#6a4232", "#8f5f46", "#442a26") as [Paint, Paint, Paint];
const [STEEL, STEEL_LIGHT, STEEL_DARK] = paints("#9aa4b2", "#dfe6ee", "#5a6474") as [Paint, Paint, Paint];
const [BRASS, BRASS_LIGHT, BRASS_DARK] = paints("#d0a048", "#f6d88a", "#8a6428") as [Paint, Paint, Paint];
const [DIAL, INK, NEEDLE, LAMP] = paints("#fff8e4", "#221c30", "#e8503c", "#ffcf7a") as [Paint, Paint, Paint, Paint];

/** The colours of the lands on a map. */
const LAND_INKS: Readonly<Record<string, readonly [Paint, Paint]>> = Object.fromEntries(
  Object.entries({
    islands: ["#8cd8dc", "#8cc870"], farms: ["#c4dc8c", "#e8d47c"], alps: ["#e4ecf6", "#a8a4b8"], city: ["#d4d4dc", "#a8acbc"], desert: ["#f4d89c", "#e0b070"], clouds: ["#f2f0fb", "#d0ccec"], autumn: ["#f0b060", "#d87a48"],
    quilt: ["#f0a0b0", "#ffd98a"], ice: ["#ffffff", "#b8dcf0"], terraces: ["#b4dc80", "#a8d8dc"], fire: ["#8a7480", "#ff8a4c"], canals: ["#f4c0d0", "#a8d080"], board: ["#7cc8a0", "#f0d078"], salt: ["#f8d4dc", "#a0d4d0"], canyon: ["#f0b080", "#d8805c"],
  }).map(([id, [one, two]]) => [id, [paint(one!), paint(two!)]] as const),
);

export interface Aboard {
  readonly t: number;
  readonly beat: number;
  readonly hour: Hour;
  readonly day: number;
  readonly roll: number;
  readonly climb: number;
  /** How high it is, in places. */
  readonly high: number;
  readonly speed: number;
  /** The lands it has been over: on the map. */
  readonly lands: ReadonlyArray<Land>;
  /** How far into the last of them, 0 to 1. */
  readonly into: number;
  /** A pin for every file that changed: which land it was over, and where in it. */
  readonly pins: ReadonlyArray<{ readonly land: number; readonly at: number; readonly dice: number }>;
  /** How far the last pin is in. */
  readonly pinned: number;
  /** How much cloud there is round one, 0 to 1. */
  readonly mist: number;
}

export class Cockpit {
  private readonly u: number;
  /** Where the board begins, in the middle. */
  readonly sill: number;
  private readonly mid: number;
  private readonly wide: boolean;
  readonly room: readonly [number, number];
  private readonly nose: { readonly y: number; readonly half: number };
  private readonly spin: number;
  private readonly shell: Field;
  private readonly dials: ReadonlyArray<{ readonly x: number; readonly y: number; readonly r: number }>;
  private readonly map: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
  private readonly radio: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };

  constructor(private readonly size: Size) {
    const { width: W, height: H } = size;
    const u = (this.u = clamp(Math.sqrt(W * H) / 360, 0.8, 1.6));
    const wide = (this.wide = W > H);
    this.mid = Math.round(W / 2);
    this.sill = Math.round(H * (wide ? 0.775 : 0.76));
    const [half, foot] = [W * (wide ? 0.11 : 0.19), H * (wide ? 0.565 : 0.61)];
    this.nose = { y: Math.round(foot), half: Math.round(half) };
    this.spin = Math.min(H * 0.44, W * 0.62);
    this.room = wide ? [Math.round(this.mid - W * 0.105), Math.round(this.mid + W * 0.105)] : [this.mid - 21, this.mid + 21];
    const y = this.sill + (wide ? 32 : 34) * u;
    const { mid } = this;
    const at = (dx: number, dy: number, r: number) => ({ x: Math.round(mid + dx * u), y: Math.round(y + dy * u), r: Math.round(r * u) });
    this.dials = wide ? [at(0, 0, 20), at(-43, 3, 16), at(43, 3, 16), at(-78, 7, 12)] : [at(0, 0, 20), at(-42, 3, 15), at(42, 3, 15), at(0, 44, 13)];
    const box = (x: number, top: number, w: number, h: number) => ({ x: Math.round(x), y: Math.round(top), w: Math.round(w), h: Math.round(h) });
    this.map = wide ? box(mid + 66 * u, this.sill + 13 * u, 62 * u, H - this.sill - 17 * u) : box(mid + 20 * u, y + 26 * u, W / 2 - 24 * u, H - y - 30 * u);
    this.radio = wide ? box(mid - 146 * u, this.sill + 19 * u, 50 * u, 30 * u) : box(4 * u, y + 28 * u, W / 2 - 24 * u, 34 * u);
    this.shell = picture(W, H, (field) => this.build(field));
  }

  /** Where one stands on the nose: it is round. */
  stand(x: number): number {
    const off = Math.abs(x - this.mid) / (this.size.width * (this.wide ? 0.27 : 0.42));
    return Math.round(this.sill - 2 * this.u - Math.sqrt(Math.max(0, 1 - off * off)) * (this.sill - this.nose.y) * 0.1);
  }

  private build(field: Field): void {
    const { width: W, height: H } = field;
    const { u, mid, sill, nose, wide } = this;
    // The wing over one's head, seen from under it, with a piece out of it to look up through.
    for (let x = 0; x < W; x++) {
      const off = Math.abs(x + 0.5 - mid) / (W / 2);
      const gap = clamp(1 - off / (wide ? 0.2 : 0.34)) ** 0.5;
      const foot = Math.round(H * (wide ? 0.112 : 0.078) + off * off * H * 0.035 - gap * H * 0.052);
      const rib = Math.abs(wrap(off * (wide ? 9 : 5), 1) - 0.5);
      for (let y = 0; y < foot; y++) {
        const up = foot - y;
        const colour = up < 2 ? CLOTH_DEEP : up < 5 * u ? (up < 3.4 * u && x % 5 < 2 ? CLOTH_LIGHT : CLOTH_SHADE) : rib > 0.46 ? CLOTH_SHADE : rib > 0.43 ? CLOTH_LIGHT : hash(x >> 2, y >> 1) > 0.965 ? CLOTH_LIGHT : CLOTH;
        field.put(x, y, off > 0.86 && up >= 5 * u ? (rib > 0.46 ? RED_SHADE : RED) : colour);
      }
    }
    // The wings below, one on either side, and a hand on each: so everybody knows whose it is.
    for (const side of [-1, 1] as const) {
      const at = (share: number) => mid + side * share * (W / 2);
      const [near, far] = [wide ? 0.5 : 0.8, 1.04];
      const top = (share: number) => H * (wide ? 0.72 : 0.73) - (share - near) * H * 0.045;
      const deep = (share: number) => H * (0.13 - (share - near) * 0.055);
      for (let x = 0; x < W; x++) {
        const share = (side * (x + 0.5 - mid)) / (W / 2);
        if (share < near || share > far) continue;
        const [from, to] = [Math.round(top(share)), Math.round(top(share) + deep(share))];
        const rib = Math.abs(wrap(share * 11, 1) - 0.5);
        for (let y = from; y < to; y++) {
          const down = y - from;
          field.put(x, y, down < 2 ? RED_LIGHT : down < 6 * u ? RED : to - y < 3 ? CLOTH_DEEP : rib > 0.46 ? CLOTH_SHADE : hash(x >> 2, y >> 1) > 0.965 ? CLOTH_LIGHT : CLOTH);
        }
      }
      if (wide) {
        const [cx, cy, r] = [at(0.79), H * 0.783, H * 0.042];
        field.oval(cx, cy, r * 1.9, r, RED);
        field.oval(cx, cy, r * 1.6, r * 0.8, CLOTH_LIGHT);
        for (let finger = 0; finger < 4; finger++) field.rect(cx - r * 0.66 + finger * r * 0.36, cy - r * [0.36, 0.56, 0.52, 0.3][finger]!, Math.max(1, r * 0.28), r * 0.66, RED);
        field.rect(cx - r * 0.66, cy - r * 0.06, r * 1.36, r * 0.48, RED);
        field.rect(cx + r * 0.7 * side * -1 - (side > 0 ? 1 : 0), cy - r * 0.02, r * 0.3, r * 0.22, RED);
      }
      // What holds the two apart: struts, and wires that cross between them.
      const strut = (x0: number, y0: number, x1: number, y1: number, thick: number) => {
        for (let step = 0; step < thick; step++) field.line(x0 + step, y0, x1 + step, y1, step === 0 ? WOOD_LIGHT : step > thick * 0.62 ? WOOD_SHADE : WOOD);
      };
      const roof = H * (wide ? 0.1 : 0.07);
      if (wide) {
        strut(at(0.9) - 2 * u, roof, at(0.885) - 2 * u, H * 0.71, Math.round(5 * u));
        strut(at(0.985) - 2 * u, roof, at(0.965) - 2 * u, H * 0.705, Math.round(4 * u));
      }
      strut(at(wide ? 0.31 : 0.5) - 2 * u, H * (wide ? 0.09 : 0.06), at(wide ? 0.2 : 0.4) - 2 * u, sill - (sill - nose.y) * 0.4, Math.round(4 * u));
      strut(at(wide ? 0.4 : 0.68) - 2 * u, roof, at(wide ? 0.255 : 0.5) - 2 * u, sill - (sill - nose.y) * 0.1, Math.round(4 * u));
    }
    // The nose: long and round, with the cylinders of the engine at the end of it.
    const half = W * (wide ? 0.27 : 0.42);
    field.oval(mid, nose.y + 15 * u, nose.half * 0.98, nose.half * 0.54, STEEL_DARK);
    field.oval(mid, nose.y + 16 * u, nose.half * 0.93, nose.half * 0.49, INK);
    for (const side of [-1, 1] as const) for (let pot = 0; pot < 3; pot++) {
      const angle = Math.PI * (0.5 + side * (0.14 + pot * 0.15));
      const [cx, cy] = [mid + Math.cos(angle) * nose.half * 1.02, nose.y + 15 * u - Math.sin(angle) * nose.half * 0.62];
      field.oval(cx, cy, 6.4 * u, 6.4 * u, INK);
      for (let fin = -2; fin <= 2; fin++) field.rect(cx - 5 * u, cy + fin * 2.2 * u, 10 * u, Math.max(1, u), fin % 2 ? STEEL_DARK : STEEL);
      field.rect(cx - 2 * u, cy - 7 * u, 4 * u, 2 * u, BRASS);
    }
    for (let y = nose.y; y < H; y++) {
      const share = (y - nose.y) / (sill - nose.y);
      const wideHere = share < 1 ? lerp(nose.half, half * 0.97, clamp(share) ** 1.15) : half * 0.97;
      for (let x = Math.floor(mid - wideHere); x <= mid + wideHere; x++) {
        const across = (x + 0.5 - mid) / wideHere;
        const top = nose.y + (1 - Math.sqrt(Math.max(0, 1 - across * across))) * 24 * u;
        if (y < top) continue;
        const light = across + (y - top) / (90 * u);
        const seam = Math.abs(wrap(share * 3.1, 1) - 0.5) > 0.485;
        field.put(x, y, y - top < 1.6 ? RED_LIGHT : seam ? RED_DEEP : light < -0.45 ? mix(RED_SHADE, RED, 0.5) : light < -0.2 ? RED : light < 0.18 ? (dither(x, y) > 0.5 ? RED_LIGHT : RED) : light < 0.62 ? RED : RED_SHADE);
      }
    }
    // Rivets, and a cap to pour the oil in.
    for (let row = 1; row < 3; row++) {
      const share = (row + 0.16) / 3.1;
      const y = nose.y + share * (sill - nose.y) + 5 * u;
      const reach = lerp(nose.half, half, share) * 0.8;
      for (let x = -reach; x <= reach; x += 7 * u) field.put(mid + x, y + (1 - Math.sqrt(1 - (x / reach / 1.3) ** 2)) * 20 * u, RED_DEEP);
    }
    // The board, with a roll of leather along it.
    const board = W * (wide ? 0.365 : 0.6);
    for (let x = 0; x < W; x++) {
      const across = (x + 0.5 - mid) / board;
      if (Math.abs(across) >= 1) continue;
      const top = this.lip(x);
      for (let y = top; y < H; y++) {
        const down = y - top;
        const roll = 8 * u;
        const grain = noise(x / 13 + noise(y / 5, 4) * 2, Math.floor(y / 3));
        field.put(x, y, down < roll ? (down < 1.5 ? LEATHER_SHADE : down < roll * 0.45 ? (Math.floor(x / (9 * u)) % 2 || x % Math.round(9 * u) ? LEATHER_LIGHT : LEATHER_SHADE) : x % Math.round(9 * u) === 0 ? LEATHER_SHADE : LEATHER) : down < roll + 2 ? INK : grain > 0.72 ? WOOD_LIGHT : grain < 0.26 ? WOOD_SHADE : WOOD);
      }
    }
    for (const { x, y, r } of this.dials) {
      field.disc(x, y, r + 3, BRASS_DARK);
      field.disc(x, y, r + 2, BRASS);
      field.disc(x - 1, y - 1, r + 1, BRASS_LIGHT);
      field.disc(x, y, r, DIAL);
      for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) field.rect(x + dx * (r + 2) * 0.86, y + dy * (r + 2) * 0.86, Math.max(1, 2 * u), Math.max(1, 2 * u), BRASS_DARK);
    }
    const [, speed, height, clock] = this.dials;
    for (const [dial, marks] of [[speed, 10], [height, 10], [clock, 12]] as const) if (dial) for (let mark = 0; mark < marks; mark++) {
      const angle = (mark / marks) * Math.PI * 2 - Math.PI / 2;
      const long = mark % (marks === 12 ? 3 : 5) === 0 ? 4 * u : 2.4 * u;
      field.line(dial.x + Math.cos(angle) * (dial.r - 1), dial.y + Math.sin(angle) * (dial.r - 1), dial.x + Math.cos(angle) * (dial.r - long), dial.y + Math.sin(angle) * (dial.r - long), INK);
    }
    // The map is on a board of its own, and the radio is held by a strap.
    const { map, radio } = this;
    field.block(map.x - 3, map.y - 3, map.w + 6, map.h + 9, LEATHER_SHADE, LEATHER_LIGHT, INK);
    field.rect(map.x + map.w / 2 - 6 * u, map.y - 6, 12 * u, 5, STEEL);
    field.rect(map.x + map.w / 2 - 6 * u, map.y - 6, 12 * u, 1, STEEL_LIGHT);
    field.block(radio.x, radio.y, radio.w, radio.h, WOOD_SHADE, WOOD_LIGHT, INK);
    field.rect(radio.x + 2, radio.y + 2, radio.w - 4, radio.h - 4, CLOTH_SHADE);
    for (let y = 3; y < radio.h - 3; y += 2) for (let x = 3; x < radio.w * 0.5; x += 2) field.put(radio.x + x + ((y >> 1) & 1), radio.y + y, CLOTH_DEEP);
    field.rect(radio.x + radio.w * 0.3, radio.y - 3, 5 * u, radio.h + 6, LEATHER);
    field.rect(radio.x + radio.w * 0.3 - 1, radio.y + radio.h * 0.5, 7 * u, 5 * u, BRASS);
  }

  /** The row the board begins at. */
  private lip(x: number): number {
    const across = Math.abs(x + 0.5 - this.mid) / (this.size.width * (this.wide ? 0.365 : 0.6));
    return Math.round(this.sill + across ** 4 * 34 * this.u);
  }

  /** The propeller: so fast that there is only a shimmer of it. It turns with the beat all the same. */
  whirl(field: Field, { beat, hour, t }: Aboard, drop: number): void {
    const { mid, nose, spin, u } = this;
    const y = nose.y + 11 * u + drop;
    const light = mix(paint("#ffffff"), hour.sky[2], 0.4);
    const turn = beat * Math.PI * 0.5 + t * 0.7;
    for (const [far, much] of [[0, 0.26], [0.16, 0.17], [0.32, 0.1], [0.48, 0.06]] as const) for (const blade of [0, Math.PI]) {
      const angle = turn - far + blade;
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      for (let out = nose.half * 0.5; out < spin; out++) {
        const wide = 2 + 4.6 * u * Math.sin((out / spin) * Math.PI) ** 0.6;
        const [px, py] = [mid + cos * out, y + sin * out];
        for (let across = -wide; across <= wide; across++) if (((Math.round(px + across) + Math.round(py)) & 1) === 0) field.tint(Math.round(px - sin * across), Math.round(py + cos * across), out > spin * 0.93 ? paint("#ffd34d") : light, much);
      }
    }
    // The edge of the disc catches the light.
    for (let step = 0; step < 260; step++) {
      const angle = (step / 260) * Math.PI * 2;
      if (Math.sin(angle * 2 + t * 3) > 0.35) field.tint(mid + Math.cos(angle) * spin, y + Math.sin(angle) * spin, light, 0.24);
    }
  }

  paint(field: Field, now: Aboard, drop: number): void {
    const { hour, t, beat, mist } = now;
    const { u, mid, nose } = this;
    const { width: W, height: H } = this.size;
    const light = { wash: mix(hour.wash, hour.air, mist * 0.4), share: clamp(hour.share * 0.84 + mist * 0.1) };
    const tone = (colour: Paint, own = 0) => mix(colour, light.wash, light.share * (1 - own));
    const night = clamp(hour.night * 1.3);
    const up = -Math.round(drop * 0.5);
    const down = Math.round(drop);
    const gone = clamp((drop / H - 0.2) / 0.3);
    // It hums: the wires are never still.
    if (this.wide) for (const side of [-1, 1] as const) {
      const at = (share: number) => mid + side * share * (W / 2);
      const wire = mix(STEEL_LIGHT, light.wash, light.share);
      const shiver = Math.sin(t * 40) > 0 ? 1 : 0;
      for (const [a, y0, b, y1] of [[0.44, 0.1, 0.89, 0.72], [0.89, 0.12, 0.52, 0.73], [0.42, 0.1, 0.9, 0.735]] as const) {
        const [xa, ya, xb, yb] = [at(a), H * y0 + up, at(b), H * y1 + down];
        const steps = Math.ceil(Math.max(Math.abs(xb - xa), Math.abs(yb - ya)));
        for (let step = 0; step < steps; step++) {
          const share = step / steps;
          field.tint(lerp(xa, xb, share) + (share > 0.3 && share < 0.7 ? shiver : 0), lerp(ya, yb, share), wire, 0.72 * (1 - gone));
        }
      }
    }
    if (drop > 0) this.halves(field, light, up, down, gone);
    else field.stamp(this.shell, 0, 0, light);
    // A scarf of somebody's, tied to a strut, says which way the wind is.
    if (gone < 0.4) this.ribbon(field, now, tone, up);
    if (down >= H - nose.y) return;

    // The hub, in front of the nose, turns too.
    const hub = nose.y + 11 * u + down;
    field.disc(mid, hub, 8 * u, tone(BRASS_DARK));
    field.disc(mid, hub, 6.6 * u, tone(BRASS));
    field.disc(mid - 1.4 * u, hub - 1.6 * u, 3.4 * u, tone(BRASS_LIGHT));
    const turn = beat * Math.PI * 2;
    field.rect(mid + Math.cos(turn) * 4.6 * u, hub + Math.sin(turn) * 4.6 * u, Math.max(1, 1.6 * u), Math.max(1, 1.6 * u), tone(BRASS_DARK));

    this.gauges(field, now, tone, night, down);
    this.chart(field, now, tone, night, down);
    this.wireless(field, now, tone, night, down);
    this.stick(field, now, tone, down);
  }

  /** What is over one's head goes up and the rest down, and what holds the two apart gets longer until there is no more of it. */
  private halves(field: Field, light: { readonly wash: Paint; readonly share: number }, up: number, down: number, gone: number): void {
    const { width: W, height: H, cells } = this.shell;
    const split = Math.round(H * 0.36);
    for (let y = 0; y < H; y++) {
      const from = y < split + up ? y - up : y < split + down ? split : y - down;
      for (let x = 0; x < W; x++) {
        const colour = cells[from * W + x]!;
        if (colour && dither(x, y) >= gone) field.cells[y * W + x] = mix(colour, light.wash, light.share);
      }
    }
  }

  private ribbon(field: Field, { t, roll }: Aboard, tone: (colour: Paint) => Paint, up: number): void {
    const { u, mid, wide } = this;
    const { width: W, height: H } = this.size;
    const [x, y] = [mid + (wide ? 0.29 : 0.47) * (W / 2), H * 0.2 + up];
    for (const [tail, colour] of [[0, RED_LIGHT], [1, DIAL]] as const) for (let step = 0; step < 26 * u; step++) {
      const wave = Math.sin(step / 4.4 - t * 11 + tail) * (0.6 + step * 0.13);
      field.rect(x + step * 0.92, y + wave + step * (0.26 + tail * 0.12) - roll * step, 1, Math.max(1, Math.round((3.4 - tail) * u - step * 0.05)), tone(step % 7 < 2 && !tail ? DIAL : colour));
    }
  }

  private gauges(field: Field, now: Aboard, tone: (colour: Paint, own?: number) => Paint, night: number, down: number): void {
    const { u } = this;
    const [level, speed, height, clock] = this.dials;
    // By night there is a small lamp in every one of them.
    if (night > 0.1) for (const dial of this.dials) {
      for (let row = -dial.r; row <= dial.r; row++) {
        const half = Math.floor(Math.sqrt(dial.r * dial.r - row * row));
        for (let column = -half; column <= half; column++) field.tint(dial.x + column, dial.y + down + row, LAMP, (0.62 - 0.3 * Math.hypot(row, column) / dial.r) * night);
      }
      field.glow(dial.x, dial.y + down, dial.r + 9, LAMP, 0.34 * night);
    }
    // How it lies: the line is the horizon, and the small wings are one's own.
    const { x, r } = level!;
    const y = level!.y + down;
    const [sky, earth] = [tone(paint("#6ab4e8"), 0.3), tone(paint("#8a6a44"), 0.3)];
    const slope = Math.tan(now.roll);
    for (let row = -r; row <= r; row++) {
      const half = Math.floor(Math.sqrt(r * r - row * row));
      for (let column = -half; column <= half; column++) {
        const over = row - column * slope - now.climb * 42 * u;
        const mark = Math.abs(Math.abs(over) - 7 * u) < 0.6 && Math.abs(column) < 6 * u;
        field.put(x + column, y + row, Math.abs(over) < 0.8 ? DIAL : mark ? tone(DIAL, 0.4) : over < 0 ? sky : earth);
      }
    }
    field.rect(x - 11 * u, y, 7 * u, Math.max(1, 2 * u), tone(BRASS_LIGHT, 0.5));
    field.rect(x + 5 * u, y, 7 * u, Math.max(1, 2 * u), tone(BRASS_LIGHT, 0.5));
    field.rect(x - 1, y - 1, 3, 3, tone(NEEDLE, 0.5));
    const hand = (dial: { x: number; y: number }, turn: number, long: number, colour: Paint) => {
      const angle = turn * Math.PI * 2 - Math.PI / 2;
      field.line(dial.x - Math.cos(angle) * 2 * u, dial.y + down - Math.sin(angle) * 2 * u, dial.x + Math.cos(angle) * long, dial.y + down + Math.sin(angle) * long, tone(colour, 0.5), u > 1.2 ? 2 : 1);
      field.disc(dial.x, dial.y + down, 1.2 * u, tone(INK, 0.3));
    };
    hand(speed!, 0.12 + now.speed * 0.5 + Math.sin(now.t * 9) * 0.004, speed!.r * 0.74, NEEDLE);
    // One hand for the tens, the other for the hundreds.
    hand(height!, now.high / 34, height!.r * 0.78, INK);
    hand(height!, now.high / 170, height!.r * 0.5, NEEDLE);
    if (clock) {
      // The hour it is out there: it is six when it dawns.
      const time = wrap(now.day, 1) * 24 + 6;
      hand(clock, time / 12, clock.r * 0.5, INK);
      hand(clock, time, clock.r * 0.78, INK);
    }
  }

  /** The map: a line for the way that has been flown, over the colours of the lands, and pins. */
  private chart(field: Field, { lands, into, pins, pinned, t }: Aboard, tone: (colour: Paint, own?: number) => Paint, night: number, down: number): void {
    const { u } = this;
    const { x, y: top, w, h } = this.map;
    const y = top + down;
    if (y > field.height) return;
    const each = Math.max(12, w / 2.3);
    const from = Math.max(0, (lands.length - 1 + into) * each - w * 0.78);
    const paper = tone(paint("#f4e8cc"));
    for (let column = 0; column < w; column++) {
      const place = (column + from) / each;
      const number = Math.floor(place + (noise(column / 5 + from / 5, 2) - 0.5) * 0.3);
      const land = lands[number];
      const inks = land && LAND_INKS[land.id];
      for (let row = 0; row < h; row++) {
        if (y + row >= field.height) break;
        const patch = noise((column + from) / 6, Math.floor(row / 5) + number * 9) > 0.55;
        const edge = Math.abs(row / h - 0.5) * 2 + noise((column + from) / 7, row >> 2) * 0.3 > 0.94;
        field.put(x + column, y + row, !inks || edge || place > lands.length - 1 + into + 0.6 ? paper : tone(inks[patch ? 1 : 0], 0.1));
      }
      if (column % Math.round(16 * u) === 0) for (let row = 0; row < h; row++) field.tint(x + column, y + row, INK, 0.08);
    }
    const line = (place: number) => h * (0.5 + (noise(place * 1.7, 5) - 0.5) * 0.7);
    const now = lands.length - 1 + into;
    if (night > 0.1) field.glow(x + w / 2, y, w * 0.7, LAMP, 0.4 * night);
    for (let step = Math.max(0, from / each); step < now; step += 0.03) if (Math.floor(step * 14) % 2 === 0) field.rect(x + step * each - from, y + line(step), 1, 1, tone(NEEDLE, 0.3));
    // Where we are.
    const [ax, ay] = [x + now * each - from, y + line(now)];
    field.rect(ax - 1, ay - 3 * u, 2, 6 * u, tone(INK, 0.2));
    field.rect(ax - 2, ay - 1, 4 * u, 2, wrap(t, 1) < 0.7 ? NEEDLE : tone(INK, 0.2));
    pins.forEach(({ land, at, dice }, index) => {
      const px = x + (land + at) * each - from;
      if (px < x + 1 || px > x + w - 2) return;
      const py = y + clamp(line(land + at) + (dice - 0.5) * h * 0.55, 6, h - 3) - (index === pins.length - 1 ? (1 - pinned) * 16 : 0);
      const colour = paints("#e8503c", "#ffcf4a", "#4a90c4", "#5ab08c")[Math.floor(dice * 97) & 3]!;
      field.line(px, py, px, py - 3 * u, tone(STEEL_DARK));
      field.disc(px, py - 4.4 * u, 1.3 * u, tone(colour, 0.3));
      field.put(px, py - 5 * u, tone(DIAL, 0.4));
    });
  }

  private wireless(field: Field, { beat, t }: Aboard, tone: (colour: Paint, own?: number) => Paint, night: number, down: number): void {
    const { u } = this;
    const { x, y: top, w, h } = this.radio;
    const y = top + down;
    if (y > field.height) return;
    // A magic eye that opens and shuts with the music.
    const [ex, ey, r] = [x + w * 0.74, y + h * 0.36, Math.min(w * 0.17, h * 0.27)];
    field.disc(ex, ey, r + 1.6, tone(BRASS));
    const half = Math.floor(beat * 2);
    const open = clamp(0.2 + hash(half, 3) * 0.8 * (1 - wrap(beat * 2, 1) * 0.6) + Math.sin(t * 5) * 0.03);
    for (let row = -Math.ceil(r); row <= r; row++) for (let column = -Math.ceil(r); column <= r; column++) if (column * column + row * row <= r * r) {
      const angle = Math.abs(Math.atan2(column, -row)) / Math.PI;
      field.put(ex + column, ey + row, column * column + row * row < 3 ? INK : angle < open ? paint("#8affb0") : paint("#1c5a4c"));
    }
    field.glow(ex, ey, r * 2.6, paint("#7affa8"), 0.16 + night * 0.3);
    for (const [dx, spin] of [[0.62, 0.7], [0.86, 0.2]] as const) {
      const [kx, ky] = [x + w * dx, y + h * 0.8];
      field.disc(kx, ky, 2.6 * u, tone(BRASS_LIGHT));
      field.put(kx + Math.round(Math.cos(beat * 0.1 + spin) * 2), ky + Math.round(Math.sin(beat * 0.1 + spin) * 2), tone(INK));
    }
  }

  /** The stick, which knows what it is about. */
  private stick(field: Field, { roll, climb }: Aboard, tone: (colour: Paint) => Paint, down: number): void {
    const { u, mid } = this;
    const { height: H } = this.size;
    const [x, y] = [mid + roll * 90 * u, H - (this.wide ? 6 : 24) * u - climb * 22 * u + down];
    for (let step = -2 * u; step <= 2 * u; step++) field.line(mid + step + (x - mid) * 0.3, H + 6 + down, x + step, y, tone(step < 0 ? STEEL : STEEL_DARK));
    field.oval(x, y, 6.6 * u, 5.4 * u, tone(LEATHER_SHADE));
    field.oval(x - 1, y - 1, 5 * u, 3.8 * u, tone(LEATHER));
    field.oval(x - 2 * u, y - 2 * u, 2 * u, 1.2 * u, tone(LEATHER_LIGHT));
  }
}
