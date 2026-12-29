import { Actor } from "../actor";
import { clamp, cloudy, dice, dither, ease, Field, hash, mix, noise, paint, paints, picture, rough, wrap, type Paint } from "../field";
import { letters } from "../letters";
import { stars } from "../light";
import type { Moment, Scene, Show, Size } from "../scene";
import type { Glove } from "../../mitt/gloves";

// Rain on the roofs. A city at night, seen from a roof with a noodle cart on
// it. It pours, it eases off, now and then it stops and the moon comes out.
// Nobody is up when it begins; every step that is done, somebody puts a lamp on.

const NIGHT = paints("#0c0a24", "#241443", "#5c2458", "#a8416a") as [Paint, Paint, Paint, Paint];
const INK = paint("#0d0b1e");
const NEON = paints("#ff4f9a", "#45e6ff", "#ffc93c", "#7dff9a", "#b57aff", "#ff7a45");
const GLASS = paints("#ffdf94", "#ffc46a", "#fff2c9", "#ffb0a0", "#a8e8ff");

interface Pane {
  readonly x: number;
  readonly y: number;
  readonly wide: number;
  readonly tall: number;
}
interface Sign {
  readonly x: number;
  readonly y: number;
  readonly colour: Paint;
  readonly kind: "word" | "bowl" | "arrow" | "cat" | "ring" | "fish" | "moon";
  readonly text: string;
  readonly down: boolean;
}
/** How long the clouds are before they come round again. */
const LONG = 640;

/** How much wider than the picture the houses are: the picture drifts along them. */
const SPARE = 90;

class Rain implements Show {
  private t = 0;
  private steps: number | undefined;
  private base = 0;
  private flash = -99;
  private nextThunder = 60;
  private hum = 5;
  private readonly far: Field;
  private readonly mid: Field;
  private readonly near: Field;
  private readonly deep: Field;
  private readonly clouds: Float32Array;
  private readonly pools: Float32Array;
  private readonly panes: Pane[] = [];
  private readonly signs: Sign[] = [];
  private readonly actor: Actor;
  private readonly roof: number;
  private readonly cart: number;
  private lit: number[] = [];

  constructor(
    private readonly size: Size,
    glove: Glove,
    private readonly seed: number,
  ) {
    const { width, height } = size;
    this.roof = Math.round(height - Math.max(42, height * 0.17));
    this.cart = Math.round(width * (width > 300 ? 0.74 : 0.68));
    this.deep = this.sky();
    this.far = this.skyline();
    this.mid = this.houses();
    this.near = this.edge();
    // Both are too much to work out anew for every picture.
    const high = Math.round(this.roof * 0.66);
    this.clouds = new Float32Array(LONG * high);
    for (let y = 0; y < high; y++) for (let x = 0; x < LONG; x++) {
      const thick = (at: number) => cloudy(at / 58, y / 21, seed) * 0.68 + cloudy(at / 19, y / 9, seed + 3) * 0.32;
      const seam = clamp((x - LONG + 130) / 130);
      this.clouds[y * LONG + x] = thick(x) * (1 - seam) + thick(x - LONG) * seam;
    }
    this.pools = new Float32Array(width * height);
    for (let y = this.roof; y < height; y++) for (let x = 0; x < width; x++) this.pools[y * width + x] = cloudy(x / 34, (y - this.roof) / 7, seed + 8);
    const [from, to] = [Math.max(24, width * 0.1), this.cart - 48];
    const along = () => from + hash(seed, Math.floor(this.t * 3)) * (to - from);
    this.actor = new Actor(
      glove,
      [
        { mood: "glance", for: 1.6, at: along, odds: 1.5 },
        { mood: "idle", for: 9, at: () => this.cart - 34, odds: 2 },
        { mood: "read", for: 10, at: along },
        { mood: "sleep", for: 15, at: along, odds: 0.7 },
        { mood: "wiggle", for: 2, at: along, when: () => this.fall < 0.35, odds: 2 },
        { mood: "yoyo", for: 5.6, at: along, when: () => this.fall < 0.35, odds: 2 },
        { mood: "habit", for: 1, at: along },
        { mood: "hello", for: 1.7, at: () => this.cart - 40 },
        { mood: "swat", for: 4, at: along, when: () => this.fall < 0.3 },
      ],
      { x: width * 0.38, seed },
    );
  }

  /** How hard it comes down, 0 to 1. */
  private get fall(): number {
    return clamp((rough(this.t / 95 + 3, this.seed) - 0.3) * 2.3);
  }

  private sky(): Field {
    return picture(this.size.width, this.size.height, (field) => {
      field.sky([{ at: 0, paint: NIGHT[0] }, { at: 0.42, paint: NIGHT[1] }, { at: 0.72, paint: NIGHT[2] }, { at: 1, paint: NIGHT[3] }], 0, this.roof);
      field.rect(0, this.roof, field.width, field.height, INK);
    });
  }

  private skyline(): Field {
    return picture(this.size.width + SPARE, this.roof, (field) => {
      const random = dice(this.seed + 3);
      for (const [level, colour] of [[0.58, "#40204f"], [0.44, "#331b48"]] as const) for (let x = -8; x < field.width; ) {
        const [wide, tall] = [12 + random() * 22, field.height * level * (0.5 + random() * 0.75)];
        const top = field.height - tall;
        const body = paint(colour);
        field.rect(x, top, wide, tall, body);
        if (random() > 0.7) {
          field.rect(x + wide / 2 - 1, top - 20, 2, 20, body);
          field.put(x + wide / 2, top - 21, paint("#ff5a6a"));
        } else if (random() > 0.6) field.shape([[x, top], [x + wide, top], [x + wide, top - 9]], body);
        for (let row = 0; row < tall / 5; row++) for (let column = 0; column < (wide - 3) / 3; column++) if (random() > 0.78) field.put(x + 2 + column * 3, top + 4 + row * 5, mix(paint("#ffc98a"), body, random() * 0.7));
        x += wide + random() * 3;
      }
    });
  }

  private houses(): Field {
    return picture(this.size.width + SPARE, this.roof, (field) => {
      const random = dice(this.seed + 11);
      const words = ["MITT", "HOTEL", "NOODLES", "TEA", "OPEN", "24H", "CINEMA", "BOOKS", "JAZZ", "BATHS", "PEARS", "RECORDS"];
      let house = 0;
      for (let x = -14; x < field.width; house++) {
        const wide = Math.round(38 + random() * 34);
        const tall = Math.round(field.height * (0.3 + random() * 0.38) + (house % 3 === 1 ? 20 : 0));
        const top = field.height - tall;
        const body = paints("#241a3e", "#2b1b3c", "#1e2145", "#301f42")[house % 4]!;
        const side = mix(body, INK, 0.45);
        field.rect(x, top, wide, tall, body);
        field.rect(x + wide - 7, top, 7, tall, side);
        field.rect(x - 1, top - 3, wide + 2, 3, mix(body, paint("#8a5a9a"), 0.35));
        // What stands on the roofs over there.
        const what = random();
        if (what > 0.66) {
          field.rect(x + 8, top - 21, 17, 13, mix(body, paint("#7a4a5a"), 0.35));
          field.shape([[x + 7, top - 21], [x + 26, top - 21], [x + 16, top - 28]], side);
          for (const leg of [9, 23]) field.rect(x + leg, top - 9, 1, 7, side);
        } else if (what > 0.33) {
          field.rect(x + 12, top - 25, 1, 23, side);
          for (let bar = 0; bar < 4; bar++) field.rect(x + 7 + bar, top - 23 + bar * 4, 11 - bar * 2, 1, side);
        } else for (let box = 0; box < 3; box++) field.rect(x + 5 + box * 11, top - 8, 8, 6, side);
        const signed = random() > 0.2;
        for (let row = 0; row < Math.floor((tall - 12) / 11); row++) for (let column = 0; column < Math.floor((wide - 14) / 9); column++) {
          const [px, py] = [x + 5 + column * 9, top + 8 + row * 11];
          if (signed && row < 2) continue;
          field.rect(px - 1, py - 1, 7, 8, side);
          field.rect(px, py, 5, 6, mix(paint("#3d3a6e"), body, 0.35));
          field.put(px + 1, py + 1, paint("#5a5590"));
          if (random() > 0.82) field.rect(px, py + 7, 6, 3, mix(body, paint("#6d6488"), 0.5));
          this.panes.push({ x: px, y: py, wide: 5, tall: 6 });
        }
        if (signed) {
          const colour = NEON[house % NEON.length]!;
          const text = words[house % words.length]!;
          const size = text.length * 8 < wide - 10 ? 2 : 1;
          this.signs.push({ x: Math.round(x + (wide - 7 - (text.length * 4 - 1) * size) / 2), y: top + 8, colour, kind: "word", text, down: false });
        }
        if (random() > 0.4) {
          const kinds = ["bowl", "arrow", "cat", "ring", "fish", "moon"] as const;
          this.signs.push({ x: x + wide - 4, y: top + 26 + Math.round(random() * 14), colour: NEON[(house * 3 + 1) % NEON.length]!, kind: kinds[house % kinds.length]!, text: "", down: true });
        }
        x += wide + (random() > 0.55 ? 9 : 2);
      }
      // Every pane once, in no order.
      this.panes.sort((a, b) => hash(a.x, a.y + this.seed) - hash(b.x, b.y + this.seed));
      this.base = Math.floor(this.panes.length * 0.13);
      this.lit = Array.from({ length: this.base }, () => -99);
    });
  }

  /** The roof they stand on, and what is on that. */
  private edge(): Field {
    const { width, height } = this.size;
    return picture(width, height, (field) => {
      const { roof } = this;
      const [wall, light, shade] = paints("#3a2c50", "#6a5078", "#241a38") as [Paint, Paint, Paint];
      // A tank on legs, pipes, a fan box, and plants somebody keeps.
      const left = width > 300 ? 14 : -20;
      for (const leg of [4, 18, 32]) field.rect(left + leg, roof - 34, 2, 36, shade);
      field.line(left + 4, roof - 6, left + 34, roof - 30, shade);
      field.rect(left, roof - 74, 38, 40, paint("#5a3a4a"));
      for (let plank = 0; plank < 38; plank += 5) field.rect(left + plank, roof - 74, 1, 40, paint("#3e2838"));
      for (const hoop of [68, 54, 40]) field.rect(left, roof - hoop, 38, 1, paint("#8a6a7a"));
      field.shape([[left - 3, roof - 74], [left + 41, roof - 74], [left + 19, roof - 90]], paint("#7a4a55"));
      field.rect(0, roof - 9, width, 11, wall);
      field.rect(0, roof - 11, width, 2, light);
      for (let x = 0; x < width; x += 11) for (let row = 0; row < 2; row++) field.rect(x + row * 5, roof - 9 + row * 5, 1, 5, shade);
      field.rect(0, roof + 2, width, height, paint("#2a2140"));
      for (let y = roof + 2; y < height; y++) for (let x = 0; x < width; x++) if ((x + Math.floor((y - roof) * 1.4)) % 38 === 0 || (y - roof - 2) % 13 === 0) field.put(x, y, paint("#1d1631"));
      for (const [index, x] of [width * 0.17, width * 0.22, width * 0.53, width * 0.57].entries()) {
        field.rect(x - 4, roof - 1, 9, 6, paints("#a85a48", "#4a7a8a", "#c98a4a", "#8a5a8a")[index]!);
        field.rect(x - 5, roof - 2, 11, 2, paints("#c97a60", "#6a9aaa", "#e8aa6a", "#aa7aaa")[index]!);
        for (let leaf = -4; leaf <= 4; leaf++) field.line(x, roof - 2, x + leaf * 2, roof - 11 - hash(index, leaf + 9) * 9 + Math.abs(leaf), leaf % 2 ? paint("#3a7a5a") : paint("#58a870"), 1);
        if (index % 2) for (let bloom = 0; bloom < 4; bloom++) field.rect(x - 6 + bloom * 4, roof - 14 - hash(index, bloom) * 5, 2, 2, paint("#ff8ab0"));
      }
    });
  }

  get glove() {
    return { x: this.actor.x, y: this.ground };
  }
  private get ground(): number {
    return Math.round(this.roof + (this.size.height - this.roof) * 0.4);
  }

  poke(): void {
    this.actor.act("five");
  }

  go(moment: Moment): void {
    const { t, dt, work, say } = moment;
    this.t = t;
    this.actor.go(moment, { side: (this.actor.x / this.size.width - 0.5) * 0.8 });
    if (this.steps !== undefined) for (let step = this.steps; step < Math.min(work.steps, this.steps + 6); step++) {
      if (this.lit.length < this.panes.length) this.lit.push(t);
      else this.lit[step % this.lit.length] = t;
      say("chime", { step: step % 7, loud: 0.55, side: hash(step, 4) - 0.5 });
    }
    this.steps = work.steps;
    this.nextThunder -= dt;
    if (this.nextThunder < 0) {
      this.nextThunder = 70 + hash(this.seed, Math.floor(t)) * 90;
      if (this.fall > 0.55) {
        this.flash = t;
        say("thunder", { loud: 0.7 });
      }
    }
    this.hum -= dt;
    if (this.hum < 0) {
      this.hum = 9 + hash(this.seed, Math.floor(t) + 7) * 14;
      say(this.fall < 0.2 && hash(3, Math.floor(t)) > 0.5 ? "cat" : hash(4, Math.floor(t)) > 0.5 ? "neon" : "horn", { loud: 0.3, side: hash(5, Math.floor(t)) * 1.6 - 0.8 });
    }
  }

  paint(field: Field, away: boolean): void {
    const { t, roof, fall } = this;
    const { width, height } = field;
    field.stamp(this.deep, 0, 0);
    const clear = clamp(1 - fall * 2.6);
    stars(field, t, clear * 0.9, { bottom: roof * 0.6, seed: this.seed });
    this.weather(field, clear);
    const since = t - this.flash;
    const bright = since < 0.09 || (since > 0.17 && since < 0.3) ? 1 : 0;
    if (since < 0.34) this.bolt(field, bright);
    // The picture drifts along the houses and back.
    const drift = (Math.sin(t / 47) + 1) / 2;
    const [farX, midX] = [-Math.round(drift * SPARE * 0.4), -Math.round(drift * SPARE)];
    field.stamp(this.far, farX, 0);
    if (bright) for (let y = 0; y < roof; y++) for (let x = y & 1; x < width; x += 2) field.tint(x, y, paint("#c9c0ff"), 0.35);
    this.traffic(field, farX);
    for (let y = Math.round(roof * 0.5); y < roof; y++) for (let x = 0; x < width; x++) if (dither(x, y) < ((y - roof * 0.5) / (roof * 0.5)) * 0.6) field.tint(x, y, NIGHT[3], 0.24);
    field.stamp(this.mid, midX, 0);
    this.lamps(field, midX);
    for (const sign of this.signs) this.sign(field, sign, midX);
    this.rail(field);
    this.shower(field, 0.45, 60, roof, 0.26);
    field.stamp(this.near, 0, 0);
    this.things(field);
    this.puddles(field);
    this.noodles(field);
    if (!away) this.somebody(field);
    this.shower(field, 1, 74, height, 0.42);
    // Where it lands.
    for (let index = 0; index < fall * 46; index++) {
      const beat = Math.floor(t * 7 + hash(index, 1) * 9);
      const [x, y] = [hash(index, beat) * width, roof + 4 + hash(index, beat + 1) * (height - roof - 5)];
      const age = wrap(t * 7 + hash(index, 1) * 9, 1);
      if (age < 0.5) field.tint(x, y - 2, paint("#d9e8ff"), 0.7);
      else for (const dx of [-2, 2]) field.tint(x + dx, y - 1, paint("#d9e8ff"), 0.5);
      const over = hash(index, beat + 2) * width;
      if (age < 0.5) field.tint(over, roof - 13, paint("#d9e8ff"), 0.6);
    }
    this.shower(field, 1.8, 26, height, 0.3);
  }

  private weather(field: Field, clear: number): void {
    const { t, roof } = this;
    const { width } = field;
    const [mx, my] = [Math.round(width * 0.24), Math.round(roof * 0.2)];
    if (clear > 0.05) {
      field.glow(mx, my, 46, paint("#ffe9c9"), 0.5 * clear);
      field.disc(mx, my, 14, mix(NIGHT[1], paint("#fff4dc"), clear));
      for (const [dx, dy, r] of [[-5, -3, 3], [4, 4, 2.4], [5, -5, 1.5], [-3, 6, 1.5]] as const) field.disc(mx + dx, my + dy, r, mix(NIGHT[1], paint("#e2cfb4"), clear));
    }
    // Lit from below, by all those signs.
    const much = 0.6 - (1 - clear) * 0.26;
    const high = Math.round(roof * 0.66);
    const at = Math.floor(t * 5);
    const [lit, body, dark] = [paint("#7a3f78"), paint("#4a2a62"), paint("#2c1a48")];
    for (let y = 0; y < high; y++) {
      const less = much + (y / roof) * 0.16;
      for (let x = 0; x < width; x++) {
        const thick = this.clouds[y * LONG + ((x + at) % LONG)]! - less;
        if (thick <= 0 || (thick < 0.09 && dither(x, y) > thick * 11)) continue;
        const under = thick - (this.clouds[Math.min(high - 1, y + 5) * LONG + ((x + at) % LONG)]! - less);
        const light = under * 5 + 0.3 - thick;
        field.tint(x, y, light > 0.42 + dither(x, y) * 0.22 ? lit : light > 0.02 + dither(x, y) * 0.2 ? body : dark, 0.85);
      }
    }
  }

  private bolt(field: Field, bright: number): void {
    if (!bright) return;
    let x = field.width * (0.2 + hash(Math.floor(this.flash), 1) * 0.6);
    for (let y = 0; y < this.roof * 0.72; y += 5) {
      const next = x + (hash(Math.floor(this.flash), y + 2) - 0.5) * 13;
      field.line(x, y, next, y + 5, paint("#fff6ff"), 2);
      if (hash(Math.floor(this.flash), y + 3) > 0.8) field.line(next, y + 5, next + (hash(y, 4) - 0.5) * 34, y + 21, paint("#d5c0ff"));
      x = next;
    }
  }

  private lamps(field: Field, at: number): void {
    const { t } = this;
    this.lit.forEach((since, index) => {
      const pane = this.panes[index]!;
      const x = pane.x + at;
      if (x < -8 || x > field.width + 8) return;
      const age = t - since;
      const colour = GLASS[Math.floor(hash(pane.x, pane.y) * GLASS.length)]!;
      // It takes a lamp a moment.
      if (age < 0.5 && Math.floor(age * 16) % 3 === 1) return;
      field.rect(x, pane.y, pane.wide, pane.tall, colour);
      const who = hash(pane.y, pane.x);
      if (who > 0.82) {
        const walk = Math.sin(t * 0.3 + pane.x) * 1.6;
        field.rect(x + 1.5 + walk, pane.y + 3, 2, 3, mix(colour, INK, 0.75));
        field.rect(x + 1.5 + walk, pane.y + 1, 2, 2, mix(colour, INK, 0.75));
      } else if (who > 0.66) field.rect(x, pane.y, 2, pane.tall, mix(colour, paint("#a8486a"), 0.6));
      else if (who > 0.52) {
        const flick = hash(Math.floor(t * 5), pane.x);
        field.rect(x, pane.y, pane.wide, pane.tall, mix(paint("#5f8fff"), paint("#c9e0ff"), flick));
      } else field.rect(x + 2, pane.y, 1, pane.tall, mix(colour, paint("#7a4a3a"), 0.4));
      field.glow(x + 2, pane.y + 3, age < 3 ? 20 - age * 3.4 : 9, colour, age < 3 ? 0.8 - age * 0.18 : 0.22);
    });
  }

  private sign(field: Field, { x: from, y, colour, kind, text }: Sign, at: number): void {
    const { t } = this;
    const x = from + at;
    if (x < -50 || x > field.width + 30) return;
    // One of them has something loose.
    const loose = Math.floor(hash(from, 3) * 6) === 0;
    const on = !loose || noise(t * 3, from) > 0.3 || hash(Math.floor(t * 14), from) > 0.4;
    const ink = on ? mix(colour, paint("#ffffff"), 0.35) : mix(colour, INK, 0.72);
    if (kind === "word") {
      const size = text.length * 8 < 44 ? 2 : 1;
      const wide = (text.length * 4 - 1) * size;
      field.rect(x - 3, y - 3, wide + 6, 5 * size + 6, INK);
      if (on) field.glow(x + wide / 2, y + 2 * size, wide * 0.75 + 8, colour, 0.4);
      const shown = hash(from, 5) > 0.6 ? text.slice(0, Math.min(text.length, Math.floor(wrap(t * 2, text.length + 4)) + 1)) : text;
      letters(field, text, x, y, mix(colour, INK, 0.7), size);
      if (on) letters(field, shown, x, y, ink, size);
      for (let bulb = 0; bulb < wide + 6; bulb += 4) {
        if (!on || (bulb / 4 + Math.floor(t * 3)) % 3 !== 0) continue;
        field.put(x - 3 + bulb, y - 4, colour);
        field.put(x - 3 + bulb, y + 5 * size + 3, colour);
      }
      return;
    }
    field.rect(x - 1, y - 3, 17, 19, INK);
    field.rect(x - 1, y - 4, 17, 1, paint("#5a4a6a"));
    if (on) field.glow(x + 7, y + 6, 19, colour, 0.42);
    if (kind === "bowl") {
      for (let row = 0; row < 6; row++) field.run(x + 2 + row, x + 13 - row, y + 6 + row, ink);
      field.line(x + 9, y + 5, x + 13, y - 1, paint("#fff0c0"));
      for (let wisp = 0; wisp < 3; wisp++) field.put(x + 4 + wisp * 2 + (Math.sin(t * 3 + wisp) > 0 ? 1 : 0), y + 3 - (Math.floor(t * 3) + wisp) % 4, paint("#ffffff"));
    } else if (kind === "arrow") {
      for (let head = 0; head < 3; head++) if ((Math.floor(t * 4) + 3 - head) % 4 !== 0) for (let row = -4; row <= 4; row++) field.rect(x + 3 + head * 4 + (4 - Math.abs(row)) * 0.7 - 1, y + 6 + row, 2, 1, ink);
    } else if (kind === "cat") {
      field.disc(x + 7, y + 7, 4.4, ink);
      field.rect(x + 3, y + 1, 2, 3, ink);
      field.rect(x + 10, y + 1, 2, 3, ink);
      const wink = Math.sin(t * 1.3) > 0.9;
      field.rect(x + 5, y + 6, 1, 2, INK);
      field.rect(x + 9, y + (wink ? 7 : 6), 1, wink ? 1 : 2, INK);
    } else if (kind === "ring") {
      field.ring(x + 7, y + 6, 6, ink);
      field.ring(x + 7, y + 6, 1 + wrap(t * 2, 5), mix(colour, paint("#ffffff"), 0.1));
    } else if (kind === "fish") {
      const swim = Math.round(Math.sin(t * 3));
      field.oval(x + 6, y + 6 + swim, 4.4, 3, ink);
      field.shape([[x + 10, y + 6 + swim], [x + 14, y + 2 + swim], [x + 14, y + 10 + swim]], ink);
      field.put(x + 4, y + 5 + swim, INK);
    } else {
      field.disc(x + 7, y + 6, 5.6, ink);
      field.disc(x + 9.5, y + 4.5, 4.6, INK);
    }
  }

  /** What flies between the houses, and the line that runs behind the nearest. */
  private traffic(field: Field, at: number): void {
    const { t } = this;
    for (let lane = 0; lane < 3; lane++) for (let car = 0; car < 5; car++) {
      const way = lane % 2 ? -1 : 1;
      const x = wrap(car * 143 + hash(car, lane) * 80 + way * t * (15 + lane * 6), field.width + 90) - 45 + at * 0.3;
      const y = this.roof * (0.3 + lane * 0.12) + Math.sin(t * 0.8 + car) * 2;
      field.rect(x, y, 8, 2, paint("#1a1030"));
      field.rect(x + 2, y - 1, 4, 1, paint("#3a3060"));
      field.put(way > 0 ? x + 8 : x - 1, y, paint("#fff6d8"));
      field.put(way > 0 ? x - 1 : x + 8, y, paint("#ff4a5a"));
      for (let trail = 1; trail < 9; trail++) field.tint(way > 0 ? x - 1 - trail : x + 8 + trail, y, paint("#ff4a5a"), 0.5 - trail * 0.05);
    }
  }
  private rail(field: Field): void {
    const { t } = this;
    const y = Math.round(this.roof * 0.79);
    field.rect(0, y, field.width, 3, paint("#120d28"));
    field.rect(0, y, field.width, 1, paint("#6a4a7a"));
    for (let x = 30; x < field.width; x += 118) field.rect(x, y + 3, 5, this.roof - y, paint("#120d28"));
    const gone = wrap(t, 38);
    if (gone > 15) return;
    const head = gone * 62 - 40;
    for (let coach = 0; coach < 4; coach++) {
      const x = Math.round(head - coach * 47);
      field.rect(x, y - 15, 45, 14, paint("#d9dcec"));
      field.rect(x, y - 5, 45, 2, paint("#ff4f9a"));
      field.rect(x, y - 1, 45, 1, paint("#3a3458"));
      if (coach === 0) field.shape([[x + 45, y - 15], [x + 54, y - 4], [x + 45, y - 1]], paint("#d9dcec"));
      for (let pane = 0; pane < 6; pane++) {
        field.rect(x + 3 + pane * 7, y - 12, 5, 6, paint("#ffe6a0"));
        if (hash(coach, pane) > 0.45) field.rect(x + 4 + pane * 7, y - 9, 3, 3, paint("#5a3a4a"));
      }
      field.glow(x + 22, y - 8, 28, paint("#ffe6a0"), 0.3);
    }
    field.glow(head + 54, y - 5, 17, paint("#ffffff"), 0.8);
  }

  private shower(field: Field, near: number, count: number, bottom: number, share: number): void {
    const many = Math.round((count * this.fall * field.width) / 200);
    for (let index = 0; index < many; index++) {
      const speed = 210 * (0.6 + near * 0.6);
      const fallen = hash(index, near * 10) * (bottom + 40) + this.t * speed * (0.9 + hash(index, 7) * 0.2);
      const y = wrap(fallen, bottom + 30) - 20;
      const round = Math.floor(fallen / (bottom + 30));
      const x = hash(index + round * 31, near * 10 + 2) * (field.width + 60) - y * 0.16;
      for (let step = 0; step < 4 + near * 6; step++) if (y + step < bottom) field.tint(x - step * 0.16, y + step, paint("#c9dcff"), share);
    }
  }

  private things(field: Field): void {
    const { t, roof } = this;
    const { width } = field;
    // A line of lamps from the tank to the cart.
    const [from, to] = [width > 300 ? 50 : 14, this.cart - 24];
    for (let step = 0; step <= 60; step++) {
      const share = step / 60;
      const x = from + (to - from) * share;
      const y = roof - 66 + Math.sin(share * Math.PI) * 13 + Math.sin(t * 0.9 + share * 5) * 0.8;
      field.line(x, y, x + (to - from) / 60, y, paint("#1a1230"));
      if (step % 6 === 3) {
        const colour = [paint("#ffd98a"), paint("#ff9ab0"), paint("#9ae0ff")][(step / 6 | 0) % 3]!;
        field.rect(x, y + 1, 2, 3, colour);
        field.glow(x, y + 2, 12, colour, 0.5 + 0.1 * Math.sin(t * 2 + step));
      }
    }
    // The cat has found the only dry place.
    const cat = [Math.round(width > 300 ? 31 : 4), roof - 1] as const;
    const coat = paint("#1a1226");
    field.oval(cat[0] + 4, cat[1] - 3, 6, 4, coat);
    field.disc(cat[0] - 2, cat[1] - 6, 3, coat);
    field.put(cat[0] - 4, cat[1] - 10, coat);
    field.put(cat[0], cat[1] - 10, coat);
    if (Math.sin(t * 0.7) > -0.6) for (const eye of [-3, -1]) field.put(cat[0] + eye, cat[1] - 6, paint("#ffe27a"));
    for (let tail = 0; tail < 8; tail++) field.put(cat[0] + 9 + tail * 0.7, cat[1] - 2 - Math.sin(tail / 3 + t) * 2, coat);
    // The box that hums.
    const box = Math.round(width * 0.44);
    field.rect(box, roof - 17, 27, 16, paint("#6a6a8a"));
    field.rect(box, roof - 17, 27, 2, paint("#9a9aba"));
    field.disc(box + 9, roof - 8, 6, paint("#2a2540"));
    for (let blade = 0; blade < 3; blade++) {
      const angle = t * 7 + (blade * Math.PI * 2) / 3;
      field.line(box + 9, roof - 8, box + 9 + Math.cos(angle) * 5, roof - 8 + Math.sin(angle) * 5, paint("#9a9aba"));
    }
    for (let slat = 0; slat < 4; slat++) field.rect(box + 18, roof - 13 + slat * 3, 7, 1, paint("#3a3458"));
  }

  /** What stands over the roof, once more in the wet of it. */
  private puddles(field: Field): void {
    const { t, roof } = this;
    const wet = 0.2 + this.fall * 0.3;
    const top = roof + 3;
    for (let y = field.height - 1; y >= top; y--) for (let x = 0; x < field.width; x++) {
      const pool = this.pools[y * field.width + x]!;
      const share = pool > 0.5 ? wet + 0.22 : wet * 0.5;
      const from = roof - 2 - (y - top) * 3.1;
      const wave = Math.round(Math.sin(y * 1.3 + t * 2.2 + x / 17) * 1.4);
      const colour = field.at(clamp(x + wave, 0, field.width - 1), Math.round(from));
      if (colour) field.tint(x, y, colour, share);
    }
  }

  private noodles(field: Field): void {
    const { t, cart: x, ground } = this;
    const y = ground - 2;
    const wood = paints("#a8623c", "#d08a55", "#74402c") as [Paint, Paint, Paint];
    field.glow(x + 27, y - 34, 68, paint("#ff9a4c"), 0.42);
    // Posts, a roof with stripes, and a curtain.
    for (const post of [2, 55]) field.rect(x + post, y - 58, 2, 40, wood[2]);
    field.rect(x + 4, y - 46, 51, 24, paint("#5a2f34"));
    for (let bottle = 0; bottle < 8; bottle++) {
      field.rect(x + 8 + bottle * 6, y - 43, 3, 7, paints("#7ad0a0", "#e8a04a", "#d0605a", "#a0c0e8")[bottle & 3]!);
      field.put(x + 9 + bottle * 6, y - 44, paint("#fff0d0"));
    }
    field.rect(x + 6, y - 36, 48, 1, wood[1]);
    // The one who cooks.
    const nod = Math.sin(t * 2.4) > 0 ? 1 : 0;
    field.rect(x + 25, y - 34 + nod, 9, 10, paint("#e8c49a"));
    field.rect(x + 23, y - 37 + nod, 13, 4, paint("#ffffff"));
    field.rect(x + 24, y - 35 + nod, 11, 1, paint("#e8455a"));
    field.put(x + 27, y - 30 + nod, INK);
    field.put(x + 31, y - 30 + nod, INK);
    field.rect(x + 27, y - 27 + nod, 5, 1, paint("#8a5a4a"));
    field.rect(x + 22, y - 25 + nod, 15, 6, paint("#3a5a9a"));
    field.line(x + 37, y - 23, x + 42, y - 27 - Math.sin(t * 5) * 2, paint("#e8c49a"), 2);
    field.rect(x, y - 20, 60, 15, wood[0]);
    field.rect(x - 2, y - 22, 64, 3, wood[1]);
    for (let plank = 0; plank < 60; plank += 10) field.rect(x + plank, y - 19, 1, 14, wood[2]);
    letters(field, "NOODLES", x + 17, y - 15, paint("#ffe6b0"));
    for (const wheel of [11, 48]) {
      field.disc(x + wheel, y - 2, 6, INK);
      field.disc(x + wheel, y - 2, 4, wood[2]);
      field.disc(x + wheel, y - 2, 1.4, wood[1]);
    }
    // Pots, bowls, steam.
    field.rect(x + 40, y - 28, 13, 6, paint("#9aa0b8"));
    field.rect(x + 39, y - 29, 15, 1, paint("#d5daea"));
    for (const bowl of [7, 15]) {
      field.rect(x + bowl, y - 25, 6, 2, paint("#ffffff"));
      field.rect(x + bowl + 1, y - 23, 4, 1, paint("#d8486a"));
    }
    for (let puff = 0; puff < 9; puff++) {
      const age = wrap(t * 0.3 + puff / 9, 1);
      const [px, py, r] = [x + 46 + Math.sin(t * 0.9 + puff * 2 + age * 3) * 4 + age * 8, y - 31 - age * 40, 1.5 + age * 5];
      for (let row = -r; row <= r; row++) for (let dx = -r; dx <= r; dx++) if (dx * dx + row * row < r * r && dither(px + dx, py + row) > age * 0.9) field.tint(px + dx, py + row, paint("#ffe9e0"), 0.4 * (1 - age * 0.6));
    }
    for (let stripe = 0; stripe < 11; stripe++) {
      const colour = stripe % 2 ? paint("#fff0dc") : paint("#e8455a");
      field.shape([[x - 6 + stripe * 6 + 4, y - 66], [x + stripe * 6 + 2, y - 66], [x + stripe * 6.4, y - 56], [x - 6.4 + stripe * 6.4, y - 56]], colour);
      field.rect(x - 6 + stripe * 6.4, y - 56, 6, 3 + (Math.sin(t * 1.4 + stripe) > 0.3 ? 1 : 0), colour);
    }
    for (const [index, lamp] of [-4, 62].entries()) {
      const swing = Math.sin(t * 1.1 + index) * 1.2;
      field.rect(x + lamp + swing / 2, y - 55, 1, 5, INK);
      field.oval(x + lamp + swing, y - 45, 4, 5, paint("#ff6a4a"));
      field.rect(x + lamp + swing - 1, y - 49, 3, 9, paint("#ffb07a"));
      field.rect(x + lamp + swing - 2, y - 40, 5, 1, paint("#ffd34d"));
      field.glow(x + lamp + swing, y - 45, 21, paint("#ff8a5a"), 0.7);
    }
  }

  private somebody(field: Field): void {
    const { actor, fall, t, ground } = this;
    const x = Math.round(actor.x);
    const quiet = actor.mood === "idle" || actor.mood === "walk" || actor.mood === "read" || actor.mood === "sleep" || actor.mood === "glance" || actor.mood === "habit";
    const open = quiet ? ease(fall, 0.12, 0.24) : 0;
    const top = ground - 62 + (actor.mood === "walk" ? Math.round(Math.abs(Math.sin(t * 5))) : 0);
    // The umbrella, with its handle behind the cuff.
    if (open > 0) field.line(x - 17, top + 3, x - 17, ground - 17, paint("#d9c9a8"));
    // What it stands on shows it again, the wrong way up.
    for (let row = 0; row < 14; row++) for (let dx = -20; dx <= 20; dx++) field.tint(x + dx, ground + row, INK, 0.42 * clamp(1 - Math.abs(dx) / 21) * (1 - row / 14));
    actor.paint(field, ground, { wash: NIGHT[2], share: 0.13, ...(open > 0 && actor.mood !== "read" ? { pose: { thumb: "hi" } } : {}) });
    if (open > 0) field.line(x - 17, ground - 30, x - 17, ground - 17, paint("#d9c9a8"));
    if (open <= 0) return;
    const half = Math.round(27 * open);
    for (let dx = -half; dx <= half; dx++) {
      const high = Math.sqrt(1 - (dx / (half + 1)) ** 2) * 15;
      const panel = Math.floor(((dx + half) / (half * 2 + 1)) * 6);
      const scallop = Math.abs(((dx + half) % 9) - 4) < 3 ? 1 : 0;
      field.rect(x + dx - 6, top + 9 - high, 1, high + scallop, panel % 2 ? paint("#ffd34d") : paint("#f0a83c"));
      field.put(x + dx - 6, top + 9 - high, paint("#fff0b0"));
      // It runs off the edge.
      if (dx % 9 === 4 && hash(dx, Math.floor(t * 4)) < fall) field.rect(x + dx - 6, top + 12 + wrap(t * 90 + dx * 7, 50), 1, 3, paint("#c9dcff"));
    }
    field.rect(x - 6, top - 9, 1, 4, paint("#d9c9a8"));
  }
}

export const RAIN: Scene<"rain"> = {
  id: "rain",
  name: "Rain on the roofs",
  about: "A city at night with all its signs on, and somebody who sells noodles up there.",
  work: "Every step that is done, somebody puts a lamp on.",
  begin: (size, glove, seed) => new Rain(size, glove, seed),
};
