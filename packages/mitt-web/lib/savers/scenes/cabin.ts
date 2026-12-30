import { clamp, dither, ease, Field, hash, lerp, mix, noise, paint, paints, picture, wrap, type Paint } from "../field";
import { letters } from "../letters";
import type { Hour } from "../light";
import type { Size } from "../scene";
import { LONG, type Country, type Road } from "./roads";

// The inside of the car: what there is between the seat and the road. Most of
// it is painted once; what moves in it moves every time.

const [TEAL, TEAL_LIGHT, TEAL_DARK, TEAL_DEEP] = paints("#3f8f8c", "#74bcb0", "#2c6a6c", "#1e4a50") as [Paint, Paint, Paint, Paint];
const [CREAM, CREAM_LIGHT, CREAM_SHADE] = paints("#f0e4ca", "#fffaea", "#c4b494") as [Paint, Paint, Paint];
const [CHROME, CHROME_LIGHT, CHROME_DARK] = paints("#b8c4d0", "#f4f8fc", "#707e90") as [Paint, Paint, Paint];
const [LINING, LINING_SHADE] = paints("#d8ccb4", "#b0a088") as [Paint, Paint];
const [RUBBER, INK] = paints("#2c2a36", "#191226") as [Paint, Paint];
const [DIAL, NEEDLE, LAMP, GREEN] = paints("#fff8e4", "#e8503c", "#ffcf7a", "#7af09a") as [Paint, Paint, Paint, Paint];

export interface Inside {
  readonly t: number;
  readonly beat: number;
  readonly hour: Hour;
  /** How far the wheel is turned, in radians. */
  readonly steer: number;
  /** How fast it goes, 0 to 1. */
  readonly speed: number;
  readonly day: number;
  /** Steps that are done: miles on the clock. It rolls on to a new one. */
  readonly miles: number;
  /** Which way it is about to go. */
  readonly blink: -1 | 0 | 1;
  /** The countries the cards behind the visor are from. */
  readonly cards: ReadonlyArray<Country>;
  /** How far the last of them is in, 0 to 1. */
  readonly slid: number;
  readonly wet: number;
  readonly road: Road;
  readonly z: number;
  /** A light that goes over everything, as of a lamp that is passed. */
  readonly flash: number;
  /** Nobody is at home: it has gone out. */
  readonly away: boolean;
  /** How far what hangs from the mirror swings. */
  readonly swing: number;
}

interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export class Cabin {
  /** One dot of what is drawn for a screen of the usual size. */
  private readonly u: number;
  /** Where the dashboard begins, in the middle of it. */
  readonly ledge: number;
  readonly wheel: { readonly x: number; readonly y: number; readonly r: number };
  readonly mirror: Box;
  readonly wing: Box | undefined;
  /** Where on the dashboard there is room to stand. */
  readonly room: readonly [number, number];
  private readonly radio: Box;
  private readonly map: Box;
  private readonly home: Box | undefined;
  private readonly visor: Box;
  private readonly shell: Field;
  private readonly wide: boolean;
  private readonly cards = new Map<string, Field>();

  constructor(private readonly size: Size) {
    const { width: W, height: H } = size;
    const u = (this.u = clamp(Math.sqrt(W * H) / 360, 0.8, 1.6));
    const wide = (this.wide = W > H);
    this.ledge = Math.round(H * (wide ? 0.7 : 0.72));
    const r = Math.min(H * 0.34, W * 0.44);
    this.wheel = { x: Math.round(W * (wide ? 0.31 : 0.35)), y: Math.round(this.ledge + r * 0.82), r };
    const box = (x: number, y: number, w: number, h: number): Box => ({ x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) });
    this.mirror = box(W * (wide ? 0.55 : 0.6) - 44 * u, 11 * u, 88 * u, 25 * u);
    this.wing = wide ? box(W * 0.042 - 19 * u, this.ledge - 34 * u, 38 * u, 25 * u) : undefined;
    this.visor = box(W * (wide ? 0.7 : 0.04), 0, wide ? W * 0.23 : 40, 13 * u);
    const below = this.ledge + 17 * u;
    const right = this.wheel.x + r;
    if (wide) {
      const rest = W - right - 12 * u;
      this.radio = box(right + 4 * u, below + 5 * u, Math.min(80 * u, rest * 0.36), 27 * u);
      this.map = box(this.radio.x + this.radio.w + 7 * u, below + 4 * u, Math.min(60 * u, rest * 0.27), 44 * u);
      const x = this.map.x + this.map.w + 8 * u;
      this.home = box(x, below + 5 * u, Math.min(W - x - 6 * u, 78 * u), 41 * u);
    } else {
      this.radio = box(W * 0.6, below + 4 * u, W * 0.38, 26 * u);
      this.map = box(W * 0.64, below + 38 * u, W * 0.33, H - below - 44 * u);
      this.home = undefined;
    }
    this.room = wide ? [Math.round(right + 26 * u), Math.round(W * 0.88)] : [Math.round(W * 0.52), Math.round(W * 0.86)];
    this.shell = picture(W, H, (field) => this.build(field));
  }

  /** The row the dashboard begins at: it is round, as they were. */
  edge(x: number): number {
    const off = (x - this.size.width * 0.46) / this.size.width;
    return Math.round(this.ledge + off * off * this.size.height * 0.07);
  }
  /** Where it stands on it. */
  stand(x: number): number {
    return this.edge(x) + Math.round(11 * this.u);
  }

  private build(field: Field): void {
    const { width: W, height: H } = field;
    const { u, wheel, wide } = this;
    // The roof, and what holds it up.
    const roof = (x: number) => Math.round(8 * u + (((x - W * 0.5) / W) ** 2) * 16 * u);
    for (let x = 0; x < W; x++) {
      const foot = roof(x);
      for (let y = 0; y < foot; y++) field.put(x, y, y > foot - 3 * u ? LINING_SHADE : hash(x >> 1, y >> 1) > 0.86 ? mix(LINING, CREAM_LIGHT, 0.35) : LINING);
      if (x % 4 < 2) field.put(x, Math.round(foot - 4 * u), CREAM_SHADE);
      field.put(x, foot, RUBBER);
      field.put(x, foot + 1, RUBBER);
    }
    const post = (top: readonly [number, number], bottom: readonly [number, number]) => {
      const to = this.ledge + 14 * u;
      for (let y = 0; y < to; y++) {
        const share = y / to;
        const [a, b] = [lerp(top[0], bottom[0], share), lerp(top[1], bottom[1], share)];
        field.run(a - 2, b + 2, y, RUBBER);
        field.run(a, b, y, LINING);
        field.run(lerp(a, b, 0.62), b, y, LINING_SHADE);
        field.run(a, a + 1, y, CREAM_LIGHT);
      }
    };
    if (wide) {
      post([W * 0.15, W * 0.178], [W * 0.084, W * 0.116]);
      post([W * 0.968, W * 1.01], [W * 1.002, W * 1.03]);
    } else {
      post([-6, W * 0.03], [-12, 0]);
      post([W * 0.985, W * 1.05], [W * 1.02, W * 1.08]);
    }
    // The dashboard: a ledge to put things on, a lip, and what is under it.
    const deck = 14 * u;
    for (let x = 0; x < W; x++) {
      const top = this.edge(x);
      for (let y = top; y < H; y++) {
        const down = y - top;
        field.put(
          x,
          y,
          down < 2 ? RUBBER
          : down < deck ? (down > deck - 2 ? TEAL_LIGHT : hash(x, y) > 0.9 ? TEAL : down < 5 * u ? TEAL_DEEP : TEAL_DARK)
          : down < deck + 3 * u ? CREAM_LIGHT
          : down < deck + 5 * u ? CREAM_SHADE
          : dither(x, y) > clamp(1.25 - (down - deck) / (H - top - deck)) ? TEAL_DARK : TEAL,
        );
      }
      // Where the warm air comes out.
      if (wrap(x, Math.round(34 * u)) < 20 * u && x > W * 0.12) field.rect(x, top + Math.round(4 * u), 1, 2, INK);
    }
    // The hood over the dials, and the dials' own places.
    const [hx, hy] = [wheel.x, this.edge(wheel.x)];
    const hood = 62 * u * (wide ? 1 : 0.9);
    field.oval(hx, hy + 24 * u, hood + 4 * u, 34 * u, TEAL_DEEP);
    field.oval(hx, hy + 25 * u, hood + 2 * u, 32 * u, TEAL_LIGHT);
    field.oval(hx, hy + 27 * u, hood, 31 * u, TEAL_DARK);
    field.oval(hx, hy + 30 * u, hood - 4 * u, 29 * u, mix(INK, TEAL_DEEP, 0.3));
    for (const [dx, r] of [[0, 21], [-38, 13], [38, 13]] as const) {
      const [x, y] = [hx + dx * u * (wide ? 1 : 0.9), hy + 29 * u];
      field.disc(x, y, (r + 2) * u, CHROME);
      field.disc(x + 1, y + 1, (r + 1) * u, CHROME_DARK);
      field.disc(x, y, r * u, DIAL);
      for (let mark = 0; mark <= 10; mark++) {
        const angle = Math.PI * (0.8 + (mark / 10) * 1.4);
        const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
        field.line(x + cos * (r - 1) * u, y + sin * (r - 1) * u, x + cos * (r - (mark % 2 ? 3 : 5)) * u, y + sin * (r - (mark % 2 ? 3 : 5)) * u, mark > 7 && r > 14 ? NEEDLE : INK);
      }
    }
    if (u >= 0.95) {
      letters(field, "E", hx - 48 * u, hy + 31 * u, INK);
      letters(field, "F", hx - 30 * u, hy + 31 * u, INK);
    }
    // The radio, the map, and a small front door.
    const { radio, map, home } = this;
    field.block(radio.x - 2, radio.y - 2, radio.w + 4, radio.h + 4, CHROME, CHROME_LIGHT, CHROME_DARK);
    field.rect(radio.x, radio.y, radio.w, radio.h, mix(INK, TEAL_DEEP, 0.35));
    if (wide) {
      // Under it, three levers for the air, and a small shelf.
      const y = radio.y + radio.h + 6 * u;
      for (let lever = 0; lever < 3; lever++) {
        field.rect(radio.x + 2, y + lever * 6 * u, radio.w - 4, 2, TEAL_DEEP);
        field.block(radio.x + radio.w * [0.25, 0.66, 0.46][lever]!, y + lever * 6 * u - 2, 5 * u, 5 * u, CREAM, CREAM_LIGHT, CREAM_SHADE);
      }
    }
    field.block(map.x - 3, map.y - 3, map.w + 6, map.h + 6, RUBBER, mix(RUBBER, CHROME, 0.3), INK);
    if (home) {
      const { x, y, w, h } = home;
      field.block(x, y, w, h, TEAL_DARK, TEAL_LIGHT, TEAL_DEEP);
      field.block(x + 2, y + 2, w - 4, h - 4, TEAL, TEAL_LIGHT, TEAL_DARK);
      const plate = Math.min(w - 8, 41);
      if (w > 48) {
        field.block(x + (w - plate) / 2, y + h - 12, plate, 9, CREAM, CREAM_LIGHT, CREAM_SHADE);
        letters(field, "GLOVE BOX", x + Math.round((w - 35) / 2), y + h - 10, TEAL_DEEP);
      }
      // Whoever lives in it has a letter box, a lamp and a flower.
      const [dx, dy] = [x + w / 2, y + h - 14];
      const high = h - 21;
      if (high > 12) {
        field.rect(dx - 8 * u, dy - high, 16 * u, high, CREAM_SHADE);
        field.rect(dx - 7 * u, dy - high + 1, 14 * u, high - 1, paint("#c8503c"));
        field.rect(dx - 5 * u, dy - high + 3, 10 * u, 5 * u, paint("#5a7898"));
        field.rect(dx - 0.5, dy - high + 3, 1, 5 * u, CREAM);
        field.rect(dx - 3 * u, dy - 6 * u, 6 * u, 2, CHROME);
        field.disc(dx + 5 * u, dy - 8 * u, 1, LAMP);
        field.rect(dx - 10 * u, dy, 20 * u, 2, CREAM);
        field.rect(dx + 13 * u, dy - 5 * u, 6 * u, 5 * u, paint("#b8653c"));
        for (const [fx, fy, colour] of [[14, 9, "#ff7a9a"], [18, 11, "#ffd34d"], [16, 13, "#ff7a9a"]] as const) {
          field.line(dx + 16 * u, dy - 5 * u, dx + fx * u, dy - fy * u, paint("#4f9a4c"));
          field.disc(dx + fx * u, dy - fy * u, 1.4 * u, paint(colour));
        }
        field.rect(dx - 17 * u, dy - high + 2, 4 * u, 1, CHROME_DARK);
        field.rect(dx - 16 * u, dy - high + 3, 3 * u, 4 * u, LAMP);
      }
    }
    // The visor, folded up, with a strap round it for the cards.
    const { x, w, h } = this.visor;
    field.block(x, 0, w, h, CREAM_SHADE, CREAM, LINING_SHADE);
    field.rect(x, h - 2, w, 2, LINING_SHADE);
    // The mirror hangs from the roof.
    const { mirror, wing } = this;
    field.rect(mirror.x + mirror.w / 2 - 2 * u, 0, 4 * u, mirror.y, RUBBER);
    frame(field, mirror, RUBBER, CHROME, CHROME_LIGHT);
    if (wing) {
      field.shape([[wing.x + wing.w - 6, wing.y + wing.h], [wing.x + wing.w + 6 * u, wing.y + wing.h + 12 * u], [wing.x + wing.w - 2, wing.y + wing.h + 12 * u], [wing.x + wing.w - 14, wing.y + wing.h]], CHROME_DARK);
      frame(field, wing, CHROME_DARK, CHROME, CHROME_LIGHT);
    }
    for (const box of [mirror, wing]) if (box) for (let row = 0; row < box.h; row++) for (let column = 0; column < box.w; column++) if (within(box, column, row)) field.cells[(box.y + row) * W + box.x + column] = 0;
  }

  /** Rain on the glass, and the two that wipe it off: over and back again in four beats. */
  wipe(field: Field, { wet, beat, hour }: Inside, drop: number): void {
    if (wet < 0.12) return;
    const { width: W } = this.size;
    const { u, ledge } = this;
    const phase = wrap(beat, 4);
    const sweep = phase < 2 ? ease(phase, 0, 1.5) : 1 - ease(phase, 2, 3.5);
    const arms = (this.wide ? [W * 0.3, W * 0.62] : [W * 0.34]).map((x) => ({ x, y: ledge + 8 * u + drop, long: this.wide ? ledge * 0.78 : W * 0.72 }));
    const [from, to] = [Math.PI * 1.03, Math.PI * 1.86];
    const many = Math.round(((W * ledge) / 520) * wet);
    for (let index = 0; index < many; index++) {
      const round = Math.floor(beat / 4 + hash(index, 2));
      const [x, y] = [hash(index, round * 3 + 5) * W, hash(index, round * 3 + 6) * ledge];
      // A drop is there from when it fell until a blade comes over it.
      let since = 2 + hash(index, 9) * 2;
      for (const arm of arms) {
        const far = Math.hypot(x - arm.x, y - arm.y);
        if (far > arm.long || far < arm.long * 0.2) continue;
        const at = clamp((wrap(Math.atan2(y - arm.y, x - arm.x), Math.PI * 2) - from) / (to - from));
        const [out, back] = [at * 1.5, 2 + (1 - at) * 1.5];
        const last = phase > back ? phase - back : phase > out ? phase - out : phase + 4 - back;
        since = Math.min(since, last - hash(index, 8) * 1.6);
      }
      if (since < 0) continue;
      const long = since > 1.5 && index % 3 === 0 ? 3 + Math.floor((since - 1.5) * 6) : 1;
      const [px, py] = [Math.round(x), Math.round(y + (long > 1 ? (since - 1.5) * 9 : 0))];
      // What is behind it is upside down in it, and brighter.
      const seen = field.at(px, Math.min(ledge - 1, py + 9)) || hour.air;
      for (let row = 0; row < long; row++) field.tint(px, py - row, mix(seen, DIAL, 0.45), row ? 0.3 : 0.8);
      if (index % 4 === 0) {
        field.tint(px + 1, py, mix(seen, INK, 0.35), 0.7);
        field.tint(px, py + 1, mix(seen, INK, 0.45), 0.7);
        field.tint(px + 1, py - 1, DIAL, 0.55);
      }
    }
    for (const { x, y, long } of arms) {
      const angle = lerp(from, to, sweep);
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      field.line(x, y, x + cos * long * 0.6, y + sin * long * 0.6, RUBBER, 2);
      field.line(x + cos * long * 0.22, y + sin * long * 0.22, x + cos * long, y + sin * long, INK, 2);
      field.line(x + cos * long * 0.22 + 1, y + sin * long * 0.22 - 1, x + cos * long + 1, y + sin * long - 1, mix(RUBBER, CHROME, 0.4));
    }
  }

  /** All that is behind whoever stands on the dashboard. `drop`: so far down it is, when one isn't in it. */
  paint(field: Field, now: Inside, mirrors: { readonly back: Field; readonly side: Field | undefined }, drop: number): void {
    const { hour, flash, t, beat } = now;
    const { u, wheel, mirror, wing } = this;
    const light = { wash: mix(hour.wash, LAMP, flash * 0.5), share: hour.share * 0.86 * (1 - flash * 0.55) };
    const tone = (colour: Paint, own = 0) => mix(colour, light.wash, light.share * (1 - own));
    const night = clamp(hour.night * 1.3);
    // What is over one's head goes up when what is before one goes down.
    const up = -Math.round(drop * 0.6);
    for (const [seen, box, dy] of [[mirrors.back, mirror, up], [mirrors.side, wing, Math.round(drop)]] as const) {
      if (!seen || !box) continue;
      for (let row = 0; row < box.h; row++) for (let column = 0; column < box.w; column++) if (within(box, column, row)) field.put(box.x + column, box.y + row + dy, mix(seen.cells[row * seen.width + column]!, CHROME_LIGHT, row + column / 3 < 4 ? 0.35 : 0.06));
    }
    if (drop > 0) this.halves(field, light, up, Math.round(drop));
    else field.stamp(this.shell, 0, 0, light);
    this.charm(field, now, tone, up);
    this.postcards(field, now, light, up);
    if (drop >= this.size.height - this.ledge) return;

    const y0 = Math.round(drop);
    // The dials.
    const [hx, hy] = [wheel.x, this.edge(wheel.x) + 29 * u + y0];
    const gap = 38 * u * (this.wide ? 1 : 0.9);
    if (night > 0.1) for (const [dx, r] of [[0, 27], [-gap, 17], [gap, 17]] as const) field.glow(hx + dx, hy, r * u, LAMP, 0.42 * night);
    const hand = (x: number, share: number, long: number, colour: Paint) => {
      const angle = Math.PI * (0.8 + clamp(share) * 1.4);
      field.line(x, hy, x + Math.cos(angle) * long, hy + Math.sin(angle) * long, tone(colour, 0.6), u > 1.2 ? 2 : 1);
      field.disc(x, hy, 1.6 * u, tone(INK, 0.4));
    };
    hand(hx, now.speed * 0.62 + Math.sin(t * 7) * 0.006, 16 * u, NEEDLE);
    hand(hx - gap, 1 - wrap(now.day * 1.7, 1) * 0.86, 9 * u, NEEDLE);
    hand(hx + gap, 0.46 + noise(t / 5, 3) * 0.1, 9 * u, INK);
    // Miles: one for every step that is done.
    const [cx, cy] = [Math.round(hx - 12), Math.round(hy + 5 * u)];
    field.rect(cx - 1, cy - 1, 26, 8, tone(INK));
    for (let place = 0; place < 5; place++) {
      const value = now.miles / 10 ** place;
      const whole = Math.floor(value);
      // It turns over with the one after it.
      const turn = place === 0 ? value - whole : clamp((wrap(now.miles, 10 ** place) - (10 ** place - 1)) / 1);
      for (const [digit, dy] of [[whole % 10, 0], [(whole + 1) % 10, 7]] as const) digitAt(field, digit, cx + (4 - place) * 5, cy + dy - Math.round(turn * 7), cy, tone(place ? DIAL : LAMP, 0.7));
    }
    if (now.blink && wrap(beat * 2, 1) < 0.55) {
      const x = hx + now.blink * 21 * u;
      field.shape([[x + now.blink * 5, hy - 16 * u], [x, hy - 16 * u - 4], [x, hy - 16 * u + 4]], GREEN);
      field.glow(x, hy - 16 * u, 9, GREEN, 0.7);
    }
    if (hour.night > 0.4) field.rect(hx - 1, hy - 24 * u, 3, 2, paint("#6ab8ff"));
    this.music(field, now, tone, y0, night);
    this.way(field, now, y0);
    this.door(field, now, tone, y0, night);
    this.nodder(field, now, tone, y0);
  }

  /** What is over one's head apart from the rest: the shell in two halves. */
  private halves(field: Field, light: { readonly wash: Paint; readonly share: number }, up: number, down: number): void {
    const { width: W, height: H, cells } = this.shell;
    const split = this.wide ? this.mirror.y + this.mirror.h + 6 : this.mirror.y + this.mirror.h + 4;
    for (let y = 0; y < H; y++) {
      const at = y + (y < split ? up : down);
      if (at < 0 || at >= H) continue;
      for (let x = 0; x < W; x++) {
        const colour = cells[y * W + x]!;
        if (colour) field.cells[at * W + x] = mix(colour, light.wash, light.share);
      }
    }
  }

  /** What hangs from the mirror: a pair of dice, knitted. */
  private charm(field: Field, { swing, beat }: Inside, tone: (colour: Paint) => Paint, up: number): void {
    const { u, mirror } = this;
    const [x, y] = [mirror.x + mirror.w / 2, mirror.y + mirror.h + 2 + up];
    for (const [index, long, colour] of [[0, 17, "#e8604a"], [1, 23, "#ffd34d"]] as const) {
      const angle = swing * (1 + index * 0.16) + Math.sin(beat * Math.PI + index) * 0.05;
      const [ex, ey] = [x + (index * 5 - 2) * u + Math.sin(angle) * long * u, y + Math.cos(angle) * long * u];
      field.line(x, y, ex, ey, tone(CREAM_SHADE));
      const half = 4 * u;
      field.rect(ex - half, ey, half * 2, half * 2, tone(paint(colour)));
      field.rect(ex - half, ey, half * 2, 1, tone(mix(paint(colour), DIAL, 0.4)));
      field.rect(ex + half - 1, ey, 1, half * 2, tone(mix(paint(colour), INK, 0.25)));
      const dots = index ? ([[-1, 1], [1, 3], [-1, 3], [1, 1], [0, 2]] as const) : ([[-1, 1], [1, 3], [0, 2]] as const);
      for (const [dx, dy] of dots) field.put(ex + dx * 2 * u - 0.5, ey + dy * 2 * u - 0.5, tone(DIAL));
    }
  }

  private postcards(field: Field, { cards, slid }: Inside, light: { readonly wash: Paint; readonly share: number }, up: number): void {
    const { u, visor } = this;
    const [w, h] = [Math.round(16 * u), Math.round(12 * u)];
    const most = Math.max(1, Math.floor((visor.w - 4) / (w * 0.82)));
    const shown = cards.slice(-most);
    shown.forEach((country, index) => {
      let card = this.cards.get(country.id);
      if (!card) this.cards.set(country.id, (card = picture(w, h, (into) => postcard(into, country))));
      const last = index === shown.length - 1;
      field.stamp(card, visor.x + 3 + index * w * 0.82, visor.h - 4 + (index % 2) * 2 + up + (last ? (1 - slid) * 26 : 0), light);
    });
    // The strap goes over them.
    if (shown.length) for (let x = visor.x; x < visor.x + visor.w; x++) if (visor.h - 3 + up >= 0) field.put(x, visor.h - 3 + up, mix(TEAL_DARK, light.wash, light.share));
  }

  private music(field: Field, { beat, t }: Inside, tone: (colour: Paint, own?: number) => Paint, y0: number, night: number): void {
    const { x, y: top, w, h } = this.radio;
    const y = top + y0;
    const glow = tone(LAMP, 0.7);
    // The needle wanders to another station with every few bars.
    const station = noise(Math.floor(beat / 32) * 0.7 + ease(wrap(beat, 32), 0, 2) * 0.7, 9);
    field.rect(x + 2, y + 2, w - 4, 7, tone(paint("#ffe9b0"), 0.5));
    for (let mark = 0; mark < w - 8; mark += 4) field.rect(x + 4 + mark, y + 2, 1, mark % 12 ? 2 : 4, tone(INK, 0.2));
    field.rect(x + 4 + station * (w - 9), y + 2, 1, 7, NEEDLE);
    if (w > 44) letters(field, "LOFI", x + w - 20, y + 12, glow);
    const bars = Math.min(13, Math.floor((w - (w > 44 ? 26 : 5)) / 4));
    const room = h - 13;
    for (let bar = 0; bar < bars; bar++) {
      const half = Math.floor(beat * 2);
      const hit = hash(half, bar) * (1 - wrap(beat * 2, 1) * 0.55) * (half % 4 === 0 && bar < 4 ? 1.3 : 1);
      const high = Math.round(clamp(0.16 + hit * 0.9 + Math.sin(t * 3 + bar) * 0.05) * room);
      for (let row = 0; row < high; row += 2) field.rect(x + 3 + bar * 4, y + h - 3 - row, 3, 1, row > room * 0.72 ? NEEDLE : row > room * 0.45 ? LAMP : GREEN);
    }
    if (w > 44) for (const dx of [18, 8]) {
      field.disc(x + w - dx, y + h - 5, 2.6, tone(CHROME));
      field.put(x + w - dx + Math.round(Math.sin(station * 6 + dx) * 2), y + h - 5 - Math.round(Math.cos(station * 6 + dx) * 2), tone(INK));
    }
    if (night > 0.1) field.glow(x + w / 2, y + 5, w * 0.6, LAMP, 0.25 * night, 0.4);
  }

  /** The map: the road as it will be, and what the next country is called. */
  private way(field: Field, { road, z, t }: Inside, y0: number): void {
    const { x, y: top, w, h } = this.map;
    const y = top + y0;
    const [here, next] = [road.at(z), road.country(road.number(z) + 1)];
    field.rect(x, y, w, h, mix(here.ground[0], paint("#12303a"), 0.5));
    const at = (px: number, py: number, colour: Paint, wide = 1) => {
      if (px >= x && px < x + w - wide + 1 && py >= y && py < y + h) field.rect(px, py, wide, 1, colour);
    };
    // Heights, as on a map.
    for (let row = 0; row < h; row++) for (let column = 0; column < w; column++) {
      const level = noise(column / 9 + 3, Math.floor(z / 900)) + noise((row - z / 14) / 8, 4);
      if (Math.floor(level * 7) !== Math.floor((level + 0.02) * 7)) at(x + column, y + row, mix(here.ground[1], paint("#12303a"), 0.25));
    }
    let [px, py, lean] = [x + w / 2, y + h - 9, 0];
    const border = (road.number(z) + 1) * LONG;
    for (let far = 0; far < 900; far += 9) {
      lean += road.bend(z + far) * 9;
      px += Math.sin(lean) * 0.72;
      py -= Math.max(0.12, Math.cos(lean)) * 0.72;
      const later = z + far > border;
      if (later && z + far - 9 <= border) field.rect(Math.max(x, px - 5), Math.max(y, py), Math.min(11, x + w - px + 5), 1, NEEDLE);
      if (py > y + 8) at(Math.round(px) - 1, Math.round(py), later ? LAMP : DIAL, 2);
    }
    field.shape([[x + w / 2, y + h - 14], [x + w / 2 + 5, y + h - 4], [x + w / 2, y + h - 7], [x + w / 2 - 4, y + h - 4]], wrap(t, 1) < 0.8 ? paint("#5ac8ff") : DIAL);
    field.rect(x, y, w, 7, paint("#12303a"));
    const text = next.sign.slice(0, Math.floor((w - 2) / 4));
    letters(field, text, x + Math.max(1, Math.round((w - text.length * 4) / 2)), y + 1, LAMP);
    // The light lies on the glass of it.
    for (let step = 0; step < h; step++) for (let wide = 0; wide < 5; wide++) if (dither(step, wide) > 0.4) field.tint(x + w * 0.75 - step * 0.5 + wide, y + step, DIAL, x + w * 0.75 - step * 0.5 + wide < x + w ? 0.09 : 0);
  }

  /** Its own front door: ajar when it has gone out. */
  private door(field: Field, { away, t }: Inside, tone: (colour: Paint, own?: number) => Paint, y0: number, night: number): void {
    const { home, u } = this;
    if (!home) return;
    const { x, y, w, h } = home;
    const high = h - 21;
    if (high <= 12) return;
    const [dx, dy] = [x + w / 2, y + h - 14 + y0];
    if (away) {
      field.rect(dx - 7 * u, dy - high + 1, 14 * u, high - 1, paint("#3a2430"));
      field.rect(dx - 5 * u, dy - high + 3, 11 * u, high - 3, LAMP);
      field.rect(dx - 7 * u, dy - high + 1, 4 * u, high - 1, tone(paint("#a83c30")));
      field.glow(dx, dy - high / 2, 17 * u, LAMP, 0.6);
    } else if (night > 0.1) {
      field.rect(dx - 5 * u, dy - high + 3, 10 * u, 5 * u, mix(paint("#5a7898"), LAMP, night));
      field.rect(dx - 0.5, dy - high + 3, 1, 5 * u, tone(CREAM));
    }
    if (night > 0.1) field.glow(dx - 15 * u, dy - high + 5 * u, 13 * u, LAMP, (0.6 + Math.sin(t * 9) * 0.04) * night);
  }

  /** A small dog who agrees with the music. */
  private nodder(field: Field, { beat }: Inside, tone: (colour: Paint) => Paint, y0: number): void {
    if (!this.wide) return;
    const { u } = this;
    const x = Math.round(this.size.width * 0.945);
    const y = this.stand(x) + y0;
    const nod = Math.sin(beat * Math.PI * 2) * 1.6 * u;
    const [fur, dark] = [tone(paint("#c88a4c")), tone(paint("#8a5a34"))];
    field.oval(x, y - 5 * u, 8 * u, 5 * u, fur);
    field.rect(x - 7 * u, y - 4 * u, 3 * u, 4 * u, fur);
    field.rect(x + 4 * u, y - 4 * u, 3 * u, 4 * u, dark);
    field.line(x + 7 * u, y - 7 * u, x + 11 * u, y - 11 * u, fur, 2);
    const [hx, hy] = [x - 7 * u, y - 12 * u + nod];
    field.oval(hx, hy, 5.5 * u, 4.6 * u, fur);
    field.oval(hx - 4 * u, hy + 2 * u, 3 * u, 2.2 * u, tone(paint("#f0d0a0")));
    field.rect(hx - 7 * u, hy, 2 * u, 2 * u, tone(INK));
    field.oval(hx + 3 * u, hy + 1.5 * u, 2 * u, 4 * u, dark);
    field.rect(hx - 2 * u, hy - 2 * u, Math.max(1, u), Math.max(1, 1.5 * u), tone(INK));
    field.rect(x - 9 * u, y - 8 * u, 6 * u, 1, tone(NEEDLE));
  }

  /** The wheel, in front of everything. */
  steer(field: Field, { hour, flash, steer }: Inside, drop: number): void {
    const { u } = this;
    const { x, r } = this.wheel;
    const y = this.wheel.y + drop;
    if (y - r > field.height) return;
    const light = mix(hour.wash, LAMP, flash * 0.5);
    const share = hour.share * 0.86 * (1 - flash * 0.55);
    const [body, bright, shade, dark, chrome] = [CREAM, CREAM_LIGHT, CREAM_SHADE, RUBBER, CHROME].map((colour) => mix(colour, light, share)) as [Paint, Paint, Paint, Paint, Paint];
    const thick = 8 * u;
    // Its spokes, then the horn, then the rim.
    for (const angle of [Math.PI * 1.04, Math.PI * -0.04, Math.PI * 0.5]) {
      const [cos, sin] = [Math.cos(angle + steer), Math.sin(angle + steer)];
      for (const [side, colour] of [[-2.6, bright], [-1, body], [0.8, body], [2.4, shade]] as const) field.line(x - sin * side * u, y + cos * side * u, x + cos * r * 0.92 - sin * side * u, y + sin * r * 0.92 + cos * side * u, colour, Math.max(1, Math.round(1.8 * u)));
    }
    // A ring to sound the horn with.
    for (let step = 0; step < 120; step++) {
      const angle = (step / 120) * Math.PI * 1.5 + Math.PI * 0.75 + steer + Math.PI / 4;
      field.rect(x + Math.cos(angle) * r * 0.55, y + Math.sin(angle) * r * 0.55, 2, 2, chrome);
    }
    field.disc(x, y, r * 0.22, shade);
    field.disc(x, y, r * 0.2, body);
    field.disc(x - 1, y - 1, r * 0.13, bright);
    for (let row = -Math.ceil(r); row <= r; row++) {
      const at = Math.round(y + row);
      if (at < 0 || at >= field.height) continue;
      const outer = Math.sqrt(Math.max(0, r * r - row * row));
      const [r2, r3] = [r - thick, r - thick * 0.3];
      const inner = Math.sqrt(Math.max(0, r2 * r2 - row * row));
      const lit = Math.sqrt(Math.max(0, r3 * r3 - row * row));
      for (const side of [-1, 1] as const) {
        const span = (a: number, b: number, colour: Paint) => field.run(Math.min(x + side * a, x + side * b), Math.max(x + side * a, x + side * b), at, colour);
        span(inner, outer, body);
        if (row < 0) span(lit, outer, bright);
        span(inner, Math.min(outer, inner + 1.4 * u), shade);
        span(outer, outer + 0.6, dark);
      }
    }
    // Where hands have held it it is dark; so one sees it turn.
    for (const [from, to] of [[1.12, 1.36], [1.64, 1.88]] as const) for (let step = 0; step <= 46; step++) {
      const angle = Math.PI * lerp(from, to, step / 46) + steer;
      const colour = step % 6 === 0 ? mix(dark, body, 0.35) : dark;
      for (let deep = 0; deep < thick; deep++) field.rect(x + Math.cos(angle) * (r - deep), y + Math.sin(angle) * (r - deep), 2, 2, colour);
    }
  }
}

const within = ({ w, h }: Box, column: number, row: number): boolean => {
  const r = Math.min(8, h / 2.4);
  const dx = Math.max(0, r - column - 0.5, column + 0.5 - (w - r));
  const dy = Math.max(0, r - row - 0.5, row + 0.5 - (h - r));
  return dx * dx + dy * dy < r * r;
};
function frame(field: Field, box: Box, dark: Paint, body: Paint, light: Paint): void {
  for (const [out, colour] of [[4, dark], [3, body], [1, dark]] as const) {
    const wider = { x: 0, y: 0, w: box.w + out * 2, h: box.h + out * 2 };
    for (let row = 0; row < wider.h; row++) for (let column = 0; column < wider.w; column++) if (within(wider, column, row)) field.put(box.x - out + column, box.y - out + row, colour === body && row < 2 ? light : colour);
  }
}

const small = new Map<number, Field>();
/** One figure of the clock; only what is in its window. */
function digitAt(field: Field, digit: number, x: number, y: number, window: number, colour: Paint): void {
  let figure = small.get(digit);
  if (!figure) small.set(digit, (figure = picture(3, 5, (into) => letters(into, String(digit), 0, 0, INK))));
  for (let row = 0; row < 5; row++) for (let column = 0; column < 3; column++) if (figure.at(column, row) && y + row >= window && y + row < window + 6) field.put(x + column + 1, y + row, colour);
}

/** Greetings from there. */
function postcard(field: Field, { ground, ridge, sea, rows, under }: Country): void {
  const { width: w, height: h } = field;
  field.rect(0, 0, w, h, CREAM_LIGHT);
  field.rect(1, 1, w - 2, h - 2, under ? paint("#2a7a9c") : paint("#8cc8f0"));
  field.disc(w - 5, 4, 1.6, under ? paint("#8af0ff") : paint("#ffe27a"));
  for (let x = 1; x < w - 1; x++) field.rect(x, Math.round(h * 0.5 - noise(x / 3, ridge[1] & 63) * h * 0.3), 1, Math.round(h * 0.4), ridge[1]);
  field.rect(1, Math.round(h * 0.62), w - 2, h - 1 - Math.round(h * 0.62), sea ? paint("#4aa8cc") : ground[0]);
  const tall = rows[0]?.things[0];
  const colour = { redwood: "#8f4f38", cherry: "#ffaecb", autumn: "#e8963a", cypress: "#3c7050", snowPine: "#3a7450", cactus: "#5c9458", tulips: "#e8483c", sunflowers: "#ffc42e", coral: "#ff9ab0", lamp: "#ffd890", blades: "#8cd06a" }[tall as string] ?? "#5c9458";
  for (const x of [3, 7, 10]) if (x < w - 2) field.rect(x, Math.round(h * 0.38), 2, Math.round(h * 0.38), paint(colour));
}
