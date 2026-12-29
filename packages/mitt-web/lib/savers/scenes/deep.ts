import { Actor } from "../actor";
import { clamp, dither, ease, Field, hash, mix, noise, paint, paints, picture, rough, wrap, type Paint } from "../field";
import { kindAt } from "../pieces";
import type { Moment, Scene, Show, Size } from "../scene";
import type { Glove } from "../../mitt/gloves";
import { REGIONS, type Down, type Region } from "./regions";

// The deep. The glove goes along the bottom of the sea in a small yellow
// submarine, and the bottom goes on: a reef, a forest, a street with lights in
// it, a trench where something opens an eye. Which comes next, and how deep
// that lies, is another matter every time.

interface Water {
  readonly top: Paint;
  readonly mid: Paint;
  readonly low: Paint;
  readonly rock: Paint;
  readonly sand: Paint;
}
const water = (top: string, mid: string, low: string, rock: string, sand: string): Water => ({ top: paint(top), mid: paint(mid), low: paint(low), rock: paint(rock), sand: paint(sand) });
const DEPTHS = [water("#8be8ec", "#35b1d0", "#1c78b0", "#2f7f9c", "#e8d9a0"), water("#2f9ec8", "#1b6fae", "#134b88", "#1d5583", "#9fae9a"), water("#1a5a9c", "#123c7c", "#0d2559", "#142f63", "#4f6a8c"), water("#0f2c63", "#0a1c49", "#070f30", "#0e1a42", "#26345f")];
/** How long a region is, and over how much of it one goes over into the next. */
const LONG = 1_500;
const OVER = 420;
/** How much of the way what stands in it goes by. */
const NEAR = 0.55;

const SUB = { wide: 86, tall: 44 };
const sub = picture(SUB.wide + 14, SUB.tall, (field) => {
  const [body, light, shade, trim] = paints("#f7b415", "#ffe07a", "#c07f12", "#8a4a1c") as [Paint, Paint, Paint, Paint];
  for (let row = 0; row < 26; row++) {
    const half = 38 * Math.sqrt(1 - ((row - 13) / 13.6) ** 2);
    field.run(46 - half, 46 + half, 16 + row, row < 4 ? light : row < 7 ? mix(light, body, 0.6) : row < 17 ? body : shade);
  }
  field.rect(26, 14, 40, 4, trim);
  field.rect(26, 14, 40, 1, paint("#d98a3c"));
  // Tail, rudder, portholes, rivets.
  field.shape([[12, 24], [1, 15], [1, 43], [12, 34]], shade);
  field.shape([[12, 25], [3, 18], [3, 30], [12, 30]], body);
  for (const x of [22, 36, 50, 64]) {
    field.disc(x, 30, 4.6, trim);
    field.disc(x, 30, 3.4, paint("#bfeeff"));
    field.disc(x - 1, 29, 1.2, paint("#ffffff"));
  }
  for (let x = 16; x < 80; x += 6) field.put(x, 37, light);
  field.rect(80, 26, 8, 7, trim);
  field.rect(86, 25, 4, 9, paint("#fff6cf"));
  // A claw for whatever lies about.
  field.line(70, 40, 80, 42, paint("#7c8a9c"), 2);
  field.line(80, 42, 85, 39, paint("#a9b6c6"));
  field.line(80, 42, 86, 43, paint("#a9b6c6"));
});

interface Swimmer {
  readonly kind: "whale" | "manta" | "turtle" | "squid" | "angler" | "shark";
  readonly from: number;
  readonly y: number;
  readonly side: 1 | -1;
  readonly speed: number;
}

const wide = (depth: number) => clamp(depth, 0, DEPTHS.length - 1);

class Deep implements Show {
  day: number;
  private t = 0;
  private way: number;
  private depth = 0;
  /** The region it is in, the one it goes over to, and how far it has. */
  private here: Region = REGIONS[0]!;
  private next: Region = REGIONS[0]!;
  private over = 0;
  private steps: number | undefined;
  private friends: Array<{ readonly seed: number; readonly from: number }> = [];
  private swimmer: Swimmer | undefined;
  private nextSwimmer = 9;
  private bubbles: Array<{ x: number; y: number; r: number }> = [];
  private nextBubble = 0;
  private readonly actor: Actor;
  private at = { x: 0, y: 0 };

  constructor(
    private readonly size: Size,
    glove: Glove,
    private readonly seed: number,
    day?: number,
  ) {
    this.day = day ?? 0.3 + hash(seed, 77) * 0.1;
    this.way = (3 + Math.floor(hash(seed, 1) * 400) + 0.2) * LONG;
    this.sound();
    this.actor = new Actor(
      glove,
      [
        { mood: "drive", for: 5.9, odds: 3 },
        { mood: "glance", for: 1.6, odds: 2 },
        { mood: "read", for: 9, odds: 1.4 },
        { mood: "habit", for: 1 },
        { mood: "wiggle", for: 2 },
        { mood: "hello", for: 1.7, when: () => this.swimmer !== undefined, odds: 5 },
        { mood: "sleep", for: 12, odds: 0.5 },
      ],
      { seed },
    );
    this.steer();
  }

  private regionAt(way: number): Region {
    return REGIONS[kindAt(Math.floor(way / LONG), REGIONS.length, this.seed)]!;
  }
  /** Finds out where it is, and how deep. */
  private sound(): void {
    const into = wrap(this.way, LONG);
    this.here = this.regionAt(this.way);
    this.next = this.regionAt(this.way + LONG);
    this.over = ease(into, LONG - OVER, LONG);
    this.depth = clamp(this.here.depth + (this.next.depth - this.here.depth) * this.over + (rough(this.way / 700, this.seed) - 0.5) * 0.4, 0, DEPTHS.length - 1);
  }

  private steer(): void {
    const { width, height } = this.size;
    this.at = { x: Math.round(width * 0.42 + Math.sin(this.t * 0.11) * width * 0.1), y: Math.round(height * 0.43 + Math.sin(this.t * 0.17) * height * 0.07 + Math.sin(this.t * 0.9) * 2) };
  }

  get glove() {
    return { x: this.at.x, y: this.at.y - 6 };
  }

  poke(): void {
    this.actor.act("five");
  }

  go(moment: Moment): void {
    const { t, dt, work, say } = moment;
    this.t = t;
    this.day += dt / 460;
    // It puts on speed now and then, and slows where there is something to see.
    this.way += dt * (15 + rough(t / 40, this.seed + 3) * 12);
    this.sound();
    this.steer();
    this.actor.go(moment);
    // Whatever is done, somebody comes along.
    if (this.steps !== undefined) for (let step = this.steps; step < Math.min(work.steps, this.steps + 5); step++) {
      this.friends.push({ seed: step, from: t });
      if (this.friends.length > 70) this.friends.shift();
      say("bubble", { step: step % 5, loud: 0.6 });
    }
    this.steps = work.steps;
    this.nextSwimmer -= dt;
    if (this.swimmer && t - this.swimmer.from > (this.size.width + 340) / this.swimmer.speed) this.swimmer = undefined;
    if (!this.swimmer && this.nextSwimmer < 0) {
      const roll = hash(this.seed, Math.floor(t));
      const kinds: ReadonlyArray<Swimmer["kind"]> = this.depth < 1.1 ? ["turtle", "manta", "shark", "whale"] : this.depth < 2.2 ? ["whale", "manta", "squid", "shark"] : ["angler", "squid", "angler", "whale"];
      const kind = kinds[Math.floor(roll * kinds.length)]!;
      this.swimmer = { kind, from: t, y: this.size.height * (0.16 + hash(this.seed, Math.floor(t) + 1) * 0.42), side: hash(this.seed, Math.floor(t) + 2) > 0.5 ? 1 : -1, speed: { whale: 15, manta: 21, turtle: 14, squid: 25, angler: 11, shark: 27 }[kind] };
      this.nextSwimmer = 34 + roll * 30;
      if (kind === "whale") say("whale", { side: -this.swimmer.side * 0.6 });
    }
    this.nextBubble -= dt;
    if (this.nextBubble < 0) {
      this.nextBubble = 0.35 + hash(this.seed, Math.floor(t * 5)) * 0.8;
      this.bubbles.push({ x: this.at.x - 40, y: this.at.y + 8, r: 0.6 + hash(3, Math.floor(t * 5)) * 1.6 });
    }
    for (const bubble of this.bubbles) {
      bubble.y -= dt * (13 + bubble.r * 6);
      bubble.x += Math.sin(t * 3 + bubble.r * 9) * dt * 7 - dt * 9;
    }
    this.bubbles = this.bubbles.filter(({ y }) => y > -4);
  }

  private get water(): Water {
    const at = wide(this.depth);
    const [a, b] = [DEPTHS[Math.floor(at)]!, DEPTHS[Math.min(DEPTHS.length - 1, Math.floor(at) + 1)]!];
    const share = at - Math.floor(at);
    const { here, next, over } = this;
    const both = (key: keyof Water) => mix(mix(mix(a[key], b[key], share), here.tint, here.share * (1 - over)), next.tint, next.share * over);
    return { top: both("top"), mid: both("mid"), low: both("low"), rock: both("rock"), sand: both("sand") };
  }

  paint(field: Field, away: boolean): void {
    const { width, height } = field;
    const { t, way, depth } = this;
    const sea = this.water;
    const sun = clamp(1 - depth / 1.7);
    const dark = ease(depth, 1.4, 2.8);
    field.sky([{ at: 0, paint: sea.top }, { at: 0.42, paint: sea.mid }, { at: 1, paint: sea.low }]);
    this.sunlight(field, sun);
    // Rocks, far ones first, each layer nearer the colour of the water the further it is.
    this.ridge(field, 0.12, height * 0.52, 62, 0.72, sea, 1);
    this.shoal(field, sea, 0);
    this.ridge(field, 0.3, height * 0.7, 48, 0.44, sea, 2);
    if (this.swimmer) this.swim(field, this.swimmer, sea, dark);
    this.stands(field, sea, dark);
    this.kelp(field, 0.42, 0.42, sea, height * 0.86);
    if (this.here.id !== "ice" && this.here.id !== "trench") this.jellies(field, dark, sun);
    this.shoal(field, sea, 1);
    this.bottom(field, sea, dark);
    this.company(field, dark);
    this.beam(field, dark);
    this.boat(field, away, dark, sea);
    for (const { x, y, r } of this.bubbles) {
      field.ring(x, y, r, mix(paint("#e9fcff"), sea.mid, 0.2));
      if (r > 1.4) field.put(x - 1, y - 1, paint("#ffffff"));
    }
    // What falls down all the time, in all that quiet.
    for (let index = 0; index < 90; index++) {
      const near = 0.3 + hash(index, 1) * 0.9;
      const [x, y] = [wrap(hash(index, 2) * width - way * near + Math.sin(t * 0.6 + index) * 4, width), wrap(hash(index, 3) * height + t * 3 * near, height)];
      field.tint(x, y, paint("#dff6ff"), 0.16 + near * 0.26);
    }
    this.kelp(field, 1.5, 0, { ...sea, rock: mix(sea.rock, sea.low, 0.6) }, height + 26);
  }

  private sunlight(field: Field, sun: number): void {
    if (sun <= 0) return;
    const { width, height } = field;
    for (let ray = 0; ray < 8; ray++) {
      const from = width * (0.02 + ray * 0.14) + Math.sin(this.t * 0.13 + ray) * 16;
      const strong = sun * (0.16 + 0.14 * Math.sin(this.t * 0.5 + ray * 1.7));
      const thick = 7 + hash(ray, 1) * 20;
      for (let y = 0; y < height * 0.82; y++) {
        const share = strong * (1 - y / (height * 0.82));
        const x0 = from + y * 0.42;
        for (let x = Math.floor(x0); x < x0 + thick + y * 0.12; x++) if (dither(x, y) < 0.35 + share * 1.8) field.tint(x, y, paint("#f2fff2"), share);
      }
    }
  }

  private ridge(field: Field, near: number, level: number, tall: number, far: number, sea: Water, seed: number): void {
    const drift = this.way * near;
    const [body, light, shade] = [mix(sea.rock, sea.mid, far), mix(mix(sea.rock, paint("#ffffff"), 0.16), sea.mid, far), mix(mix(sea.rock, paint("#050a20"), 0.3), sea.mid, far)];
    const top = (x: number) => level - (rough(x / 60, seed) - 0.35) * tall * 1.5 - Math.max(0, noise(x / 21, seed + 20) - 0.66) * tall * 1.6;
    for (let x = 0; x < field.width; x++) {
      const at = x + drift;
      const from = Math.round(top(at));
      const slope = top(at + 2) - top(at - 2);
      for (let y = Math.max(0, from); y < field.height; y++) {
        const crack = noise(at / 7 + y / 11, seed + 4);
        field.put(x, y, y - from < 2 ? light : slope < -1 && crack > 0.36 ? light : crack > 0.7 || slope > 2 ? shade : body);
      }
    }
  }

  /** What stands about in the region, and what hangs over it. */
  private stands(field: Field, sea: Water, dark: number): void {
    const drift = this.way * NEAR;
    const { t, seed } = this;
    const down: Down = { t, seed, dark, glass: sea.mid, ink: (hex) => mix(paint(hex), sea.mid, 0.3 + dark * 0.14) };
    const foot = Math.round(field.height * 0.84);
    // Whatever is in sight belongs to the region the boat is in when it is beside it.
    const long = LONG * NEAR;
    const lead = field.width * 0.42 * NEAR - field.width * 0.42;
    for (let part = Math.floor((drift + lead - 200) / long); part * long < drift + field.width + lead + 200; part++) {
      const { every, things } = this.regionAt(part * LONG + 1);
      for (let index = 0; (index + 0.75) * every < long + 40; index++) {
        const at = part * long + (index + 0.5) * every - lead;
        const x = Math.round(at - drift);
        if (x < -190 || x > field.width + 190) continue;
        things[kindAt(part * 9 + index, things.length, seed + 2)]!(field, x, foot + Math.round(hash(index, part) * 5), { ...down, seed: part * 31 + index });
      }
    }
    // It comes down from above, and is drawn up again.
    for (const [{ above }, share] of [[this.here, 1 - this.over], [this.next, this.over]] as const) if (above && share > 0) for (let x = 0; x < field.width; x++) above(field, x, x + Math.floor(drift), down, share);
  }

  private kelp(field: Field, near: number, far: number, sea: Water, foot: number): void {
    const drift = this.way * near;
    const every = near > 1 ? 74 : 31;
    for (let index = Math.floor(drift / every) - 1; index * every < drift + field.width + 40; index++) {
      const { life } = this.regionAt((index * every - field.width * 0.42 * near) / near);
      if (hash(index, 60 + near) > 0.12 + life * 0.6) continue;
      const x = index * every - drift + hash(index, 61) * every;
      const tall = (near > 1 ? 74 : 44) + hash(index, 62) * 66;
      const green = mix(near > 1 ? mix(sea.rock, paint("#04121c"), 0.55) : mix(paint("#3fa06a"), sea.rock, 0.35), sea.mid, far);
      const light = mix(green, paint("#c9f0a0"), near > 1 ? 0.06 : 0.28);
      for (let row = 0; row < tall; row++) {
        const bend = Math.sin(this.t * 0.8 + row / 17 + index) * (row / tall) * 9;
        const y = foot - row;
        field.rect(x + bend, y, near > 1 ? 3 : 2, 1, green);
        if (row % 7 === 0) {
          const side = (row / 7) % 2 ? 1 : -1;
          for (let leaf = 0; leaf < (near > 1 ? 11 : 7); leaf++) field.rect(x + bend + side * leaf, y - leaf * 0.7 + Math.sin(this.t + row) * 1, 2, 2, leaf < 3 ? green : light);
        }
      }
    }
  }

  private jellies(field: Field, dark: number, sun: number): void {
    const count = Math.round(3 + (1 - sun) * 6);
    for (let index = 0; index < count; index++) {
      const near = 0.35 + hash(index, 70) * 0.6;
      const r = 5 + near * 9;
      const x = wrap(hash(index, 71) * (field.width + 80) - this.way * near * 0.6, field.width + 80) - 40;
      const push = Math.sin(this.t * 1.5 + index * 2);
      const y = field.height * (0.14 + hash(index, 72) * 0.5) + Math.sin(this.t * 0.35 + index) * 14 - push * 2;
      const colour = paints("#ff8ad0", "#8ae0ff", "#c9a0ff", "#ffd08a")[index & 3]!;
      field.glow(x, y, r * 2.5, colour, 0.22 + dark * 0.36);
      const half = r * (1 + push * 0.13);
      for (let arm = 0; arm < 6; arm++) for (let row = 0; row < r * 2.3; row++) {
        const ax = x - half * 0.75 + (arm / 5) * half * 1.5 + Math.sin(this.t * 1.7 + row / 3.4 + arm + index) * (1 + row / 9);
        field.tint(ax, y + row, colour, 0.75 - row / (r * 3.2));
      }
      for (let row = 0; row < r * 0.9; row++) {
        const across = half * Math.sqrt(1 - (row / (r * 0.92)) ** 2);
        for (let dx = -Math.floor(across); dx <= across; dx++) field.tint(x + dx, y - row, row > r * 0.55 || dx < -across * 0.55 ? mix(colour, paint("#ffffff"), 0.55) : colour, 0.62);
      }
      for (let bit = -1; bit <= 1; bit++) field.tint(x + bit * r * 0.4, y - r * 0.35, paint("#ffffff"), 0.75);
    }
  }

  /** Small fish that turn all at once. */
  private shoal(field: Field, sea: Water, layer: number): void {
    const count = layer ? 26 : 46;
    const speed = layer ? 17 : 9;
    const lead = wrap(this.t * speed + layer * 260 + this.seed * 30, field.width + 260) - 130;
    const x = layer ? field.width - lead : lead;
    const way = layer ? -1 : 1;
    const y = field.height * (layer ? 0.62 : 0.3) + Math.sin(this.t * 0.4 + layer) * 26;
    const body = layer ? mix(paint("#ffb84a"), sea.mid, 0.18 + this.depth * 0.12) : mix(paint("#dff4ff"), sea.mid, 0.42);
    const shade = mix(body, sea.low, 0.35);
    for (let index = 0; index < count; index++) {
      const angle = hash(index, 80 + layer) * Math.PI * 2;
      const far = Math.sqrt(hash(index, 81 + layer));
      const fx = x + Math.cos(angle) * far * (layer ? 40 : 58) + Math.sin(this.t * 1.1 + index) * 5;
      const fy = y + Math.sin(angle) * far * 21 + Math.sin(this.t * 0.9 + index / 3) * 5 + Math.sin(this.t * 0.4 + layer + fx / 50) * 10;
      const long = layer ? 5 : 3;
      field.rect(fx, fy, long, layer ? 3 : 1, body);
      if (layer) {
        field.rect(fx, fy + 2, long, 1, shade);
        field.rect(fx + 2, fy, 1, 3, mix(paint("#ffffff"), sea.mid, 0.15));
        field.put(way > 0 ? fx + 4 : fx, fy + 1, paint("#1a2238"));
      }
      const tail = way > 0 ? fx - 1 : fx + long;
      field.put(tail, fy + (layer ? 1 : 0), shade);
      if (layer) {
        field.put(tail - way, fy + (Math.sin(this.t * 9 + index) > 0 ? 0 : 1), body);
        field.put(tail - way, fy + 2, body);
      }
    }
  }

  private bottom(field: Field, sea: Water, dark: number): void {
    const drift = this.way;
    const { width, height } = field;
    const top = (at: number) => height * 0.86 - (rough(at / 74, 41) - 0.4) * 26;
    const [light, shade] = [mix(sea.sand, paint("#ffffff"), 0.22), mix(sea.sand, sea.low, 0.5)];
    for (let x = 0; x < width; x++) {
      const from = Math.round(top(x + drift));
      for (let y = from; y < height; y++) {
        const ripple = Math.sin((x + drift) / 7 + (y - from) * 1.3 + Math.sin((x + drift) / 31) * 3);
        field.put(x, y, y === from ? light : mix(ripple > 0.75 ? light : ripple < -0.8 ? shade : sea.sand, sea.low, Math.floor(((y - from) / (height - from)) * 4) / 8));
      }
    }
    for (let index = Math.floor(drift / 23) - 2; index * 23 < drift + width + 40; index++) {
      const at = index * 23 + hash(index, 50) * 20;
      const [x, y, what] = [Math.round(at - drift), Math.round(top(at)), hash(index, 51)];
      // Not everywhere is a garden.
      const life = this.regionAt(at - width * 0.42).life;
      if (what > 0.33 && hash(index, 54) > life) continue;
      const colour = mix(paints("#ff6f7a", "#ff9e4a", "#d070e0", "#ffd34d", "#ff8ac0", "#7ae0c0")[Math.floor(hash(index, 52) * 6)]!, sea.mid, 0.12 + clamp(this.depth / 3) * 0.42);
      const pale = mix(colour, paint("#ffffff"), 0.4);
      if (what > 0.8) {
        for (let arm = -3; arm <= 3; arm++) {
          const [tx, ty] = [x + arm * 3.4, y - 11 - hash(index, arm + 9) * 13];
          field.line(x, y, x + arm * 1.7, y - 7, colour, 2);
          field.line(x + arm * 1.7, y - 7, tx, ty, colour, 2);
          field.put(tx, ty - 1, pale);
          if (dark > 0.2) field.glow(tx, ty, 4, colour, dark * 0.9);
        }
      } else if (what > 0.62) {
        for (let tube = 0; tube < 4; tube++) {
          const tall = 7 + hash(index, tube + 20) * 14;
          field.rect(x + tube * 5, y - tall, 4, tall + 2, colour);
          field.rect(x + tube * 5, y - tall, 1, tall, pale);
          field.rect(x + tube * 5 + 1, y - tall, 2, 1, mix(colour, paint("#1a1030"), 0.6));
        }
      } else if (what > 0.5) {
        field.oval(x, y - 2, 9, 7, colour);
        for (let line = 0; line < 9; line++) for (let row = 0; row < 7; row++) if ((line + row) % 3 === 0) field.put(x - 8 + line * 2, y - 8 + row, pale);
      } else if (what > 0.4) {
        for (let arm = 0; arm < 9; arm++) {
          const lean = Math.sin(this.t * 1.4 + arm * 0.8 + index) * 2;
          field.line(x + arm * 1.5 - 6, y, x + arm * 2.2 - 9 + lean, y - 8, arm % 2 ? colour : pale);
          field.put(x + arm * 2.2 - 9 + lean, y - 9, paint("#ffffff"));
        }
        if (hash(index, 53) > 0.4) {
          field.rect(x + Math.sin(this.t) * 3, y - 11, 5, 3, paint("#ff8a3c"));
          field.rect(x + Math.sin(this.t) * 3 + 2, y - 11, 1, 3, paint("#ffffff"));
        }
      } else if (what > 0.33) {
        field.disc(x, y - 1, 4, mix(sea.rock, sea.sand, 0.3));
        field.disc(x + 6, y, 3, mix(sea.rock, sea.sand, 0.15));
      } else if (what > 0.29) {
        // A chest that breathes.
        const open = Math.sin(this.t * 0.8 + index) > 0.2;
        field.rect(x, y - 6, 12, 7, paint("#7a4a2c"));
        field.rect(x, y - (open ? 10 : 8), 12, 3, paint("#a06a3c"));
        if (open) {
          field.rect(x + 2, y - 7, 8, 1, paint("#ffe27a"));
          field.glow(x + 6, y - 7, 11, paint("#ffd34d"), 0.55);
        }
      } else if (what > 0.24) {
        const step = Math.sin(this.t * 1.3 + index) * 9;
        field.oval(x + step, y - 2, 4, 2, paint("#e8604a"));
        for (const side of [-1, 1]) {
          field.put(x + step + side * 5, y - 4 - (Math.sin(this.t * 5) > 0 ? 1 : 0), paint("#e8604a"));
          field.put(x + step + side * 3, y, paint("#b8402f"));
        }
        field.put(x + step - 1, y - 5, paint("#ffffff"));
        field.put(x + step + 1, y - 5, paint("#ffffff"));
      } else if (what < 0.05 && dark > 0.3) {
        // A chimney of hot black water.
        for (let row = 0; row < 24; row++) field.run(x - 3 - row / 5, x + 3 + row / 5, y - 24 + row, row % 5 ? mix(sea.rock, paint("#1c1428"), 0.5) : mix(sea.rock, paint("#ff7a3c"), 0.3));
        field.glow(x, y - 25, 15, paint("#ff7a3c"), 0.9);
        for (let puff = 0; puff < 7; puff++) {
          const age = wrap(this.t * 0.35 + puff / 7, 1);
          field.disc(x + Math.sin(this.t + puff) * 3 * age + age * 8, y - 27 - age * 52, 2 + age * 6, mix(paint("#2a2438"), sea.mid, 0.2 + age * 0.75));
        }
      }
    }
  }

  /** One small light for every step that is done. They keep up as well as they can. */
  private company(field: Field, dark: number): void {
    const { at, t } = this;
    this.friends.forEach(({ seed, from }, index) => {
      const come = ease(t - from, 0, 5);
      const row = index / 7;
      const lag = 3 + row * 0.8;
      const x = at.x - 58 - row * 11 - hash(seed, 1) * 17 + Math.sin(t * 0.9 + seed) * 6 - (1 - come) * 90;
      const y = at.y + 4 + Math.sin(t * 0.8 - lag * 0.4 + hash(seed, 2) * 6) * (12 + row * 5) + (hash(seed, 3) - 0.5) * 34 + (1 - come) * 70;
      const colour = paints("#ffe27a", "#7dffe0", "#ff9ad0", "#9ac8ff")[seed & 3]!;
      field.glow(x + 1, y, 7, colour, 0.35 + dark * 0.4);
      field.rect(x - 1, y, 4, 2, colour);
      field.put(x + 3, y, mix(colour, paint("#ffffff"), 0.5));
      field.put(x - 2, y + (Math.sin(t * 10 + seed) > 0 ? -1 : 2), colour);
      field.put(x + 2, y, paint("#182038"));
    });
  }

  private beam(field: Field, dark: number): void {
    const { at } = this;
    const strong = 0.12 + dark * 0.34;
    for (let step = 0; step < field.width - at.x - 42; step++) {
      const half = 3 + step * 0.28;
      const share = strong * clamp(1 - step / (field.width * 0.62));
      for (let row = -half; row <= half; row++) {
        const [x, y] = [at.x + 43 + step, Math.round(at.y + 8 + row + step * 0.13)];
        if (dither(x, y) < share * 2.2 * (1.1 - Math.abs(row) / half)) field.tint(x, y, paint("#fff6c9"), 0.3 + share * 0.5);
      }
    }
  }

  private boat(field: Field, away: boolean, dark: number, sea: Water): void {
    const { at, t } = this;
    const [x, y] = [at.x - 46, at.y - 22];
    const wash = { wash: sea.mid, share: 0.1 + dark * 0.14 };
    // The screw.
    const turn = Math.sin(t * 17) * 7;
    field.line(x - 1, y + 29 - turn, x - 1, y + 29 + turn, paint("#c9d2dc"), 2);
    // The dome, the glove in it, and the glass over both.
    const [cx, cy] = [at.x, y + 14];
    for (let row = -39; row <= 0; row++) {
      const half = row < -19 ? 20 * Math.sqrt(1 - ((row + 19) / 20) ** 2) : 20;
      for (let dx = -Math.floor(half); dx <= half; dx++) field.tint(cx + dx, cy + row, paint("#d5f7ff"), 0.2 + dark * 0.05);
    }
    field.glow(cx, cy - 13, 26, paint("#ffe9b0"), 0.24 + dark * 0.34);
    if (!away) this.actor.paint(field, cy + 1, { x: at.x });
    for (let row = -39; row <= 0; row++) {
      const half = row < -19 ? 20 * Math.sqrt(Math.max(0, 1 - ((row + 19) / 20) ** 2)) : 20;
      field.tint(cx - half, cy + row, paint("#ffffff"), 0.75);
      field.tint(cx + half, cy + row, paint("#bfeaf5"), 0.6);
      if (row > -33 && row < -12) field.tint(cx - half + 4, cy + row, paint("#ffffff"), 0.5);
    }
    for (let dx = -9; dx <= 9; dx++) field.tint(cx + dx, cy - 39 + Math.round((dx * dx) / 40), paint("#ffffff"), 0.75);
    field.stamp(sub, x, y, wash);
    field.line(x + 20, y + 15, x + 20, y - 7, paint("#8a4a1c"), 2);
    field.rect(x + 20, y - 8, 7, 3, paint("#8a4a1c"));
    field.put(x + 26, y - 7, paint("#bfeeff"));
    field.glow(x + 88, y + 30, 13, paint("#fff6c9"), 0.85);
    if (dark > 0.2) for (const port of [22, 36, 50, 64]) field.glow(x + port, y + 30, 9, paint("#ffe9a0"), 0.55 * dark);
  }

  /** Somebody large goes by. */
  private swim(field: Field, { kind, from, y: level, side, speed }: Swimmer, sea: Water, dark: number): void {
    const { t } = this;
    const gone = (t - from) * speed - 150;
    const x = side > 0 ? gone : field.width - gone;
    const y = level + Math.sin(t * 0.5) * 8;
    const far = kind === "whale" ? 0.34 : 0.2;
    const paintOf = (hex: string) => mix(paint(hex), sea.mid, far + dark * 0.12);
    const put = (dx: number, dy: number, wide: number, tall: number, colour: Paint) => field.rect(side > 0 ? x + dx : x - dx - wide, y + dy, wide, tall, colour);
    if (kind === "whale") {
      const [body, light, belly, line] = ["#3d5f8f", "#5b82b5", "#d5e4ee", "#9fb8cc"].map(paintOf) as [Paint, Paint, Paint, Paint];
      for (let column = -96; column <= 70; column++) {
        const share = (column + 96) / 166;
        const wave = Math.sin(t * 1.3 - column / 34) * (column < 0 ? (-column / 96) * 8 : 0);
        const half = 29 * Math.pow(Math.sin(Math.PI * Math.pow(share, 0.62)), 0.78) + 1;
        for (let row = -half; row <= half * 0.92; row++) {
          const under = row > half * 0.28 && column > -34;
          put(column, Math.round(row + wave), 1, 1, under ? ((column + 200) % 5 === 0 ? line : belly) : row < -half * 0.62 ? light : body);
        }
      }
      const wave = Math.sin(t * 1.3 + 2.8) * 8;
      for (let fluke = 0; fluke < 22; fluke++) {
        put(-98 - fluke * 0.8, wave - fluke * 0.75, 6, 2, body);
        put(-98 - fluke * 0.8, wave + fluke * 0.6, 6, 2, light);
      }
      for (let fin = 0; fin < 26; fin++) put(8 - fin * 0.9, 14 + fin * 0.8 + Math.sin(t * 1.3) * fin * 0.16, 10 - fin * 0.25, 1, light);
      put(43, 0, 3, 3, paint("#0e1730"));
      put(44, 0, 1, 1, paint("#ffffff"));
      for (let mark = 0; mark < 9; mark++) put(48 + hash(mark, 1) * 14, -11 + hash(mark, 2) * 9, 2, 1, line);
    } else if (kind === "manta") {
      const [body, light] = ["#2e4468", "#5f7ea6"].map(paintOf) as [Paint, Paint];
      const flap = Math.sin(t * 1.9);
      for (let step = 0; step < 34; step++) {
        const lift = flap * (step / 34) ** 2 * 17;
        put(-step * 0.55, -lift - step * 0.12, Math.max(1, 27 - step * 0.75), 2, step < 5 ? light : body);
        put(-step * 0.55, lift * 0.55 + step * 0.1 + 2, Math.max(1, 27 - step * 0.75), 2, light);
      }
      for (let tail = 0; tail < 34; tail++) put(-10 - tail, 1 + Math.sin(t * 1.5 - tail / 8) * tail * 0.1, 1, 1, body);
      put(25, -1, 6, 1, body);
      put(25, 4, 6, 1, body);
    } else if (kind === "turtle") {
      const [shell, plate, skin] = ["#5a7a3c", "#a5b85a", "#9fc08a"].map(paintOf) as [Paint, Paint, Paint];
      const stroke = Math.sin(t * 1.7) * 7;
      for (let leg = 0; leg < 14; leg++) {
        put(9 - leg * 0.8, 4 + (leg * stroke) / 9, 4, 2, skin);
        put(-13 - leg * 0.4, 4 + (leg * -stroke) / 16, 3, 2, skin);
      }
      for (let row = -9; row <= 4; row++) put(-17 * Math.sqrt(1 - (row / 10) ** 2), row, 34 * Math.sqrt(1 - (row / 10) ** 2), 1, shell);
      for (const [dx, dy] of [[-9, -5], [-1, -7], [7, -5], [-5, -1], [4, -1]] as const) put(dx, dy, 5, 3, plate);
      put(-15, 4, 30, 2, skin);
      put(16, -3, 9, 6, skin);
      put(22, -2, 1, 2, paint("#182018"));
    } else if (kind === "shark") {
      const [body, light, belly] = ["#5c7288", "#8aa0b4", "#dbe6ec"].map(paintOf) as [Paint, Paint, Paint];
      for (let column = -40; column <= 34; column++) {
        const half = 9.5 * Math.pow(Math.sin((Math.PI * (column + 42)) / 82), 0.8);
        const wave = Math.sin(t * 3 - column / 14) * (column < 0 ? (-column / 40) * 5 : 0);
        for (let row = -half; row <= half; row++) put(column, Math.round(row + wave), 1, 1, row > half * 0.35 ? belly : row < -half * 0.5 ? light : body);
      }
      for (let fin = 0; fin < 12; fin++) {
        put(-6 - fin * 0.2, -9 - fin, 12 - fin, 1, body);
        put(4 - fin, 8 + fin * 0.7, 8 - fin * 0.4, 1, body);
      }
      const wave = Math.sin(t * 3 + 2.8) * 5;
      for (let fluke = 0; fluke < 13; fluke++) {
        put(-42 - fluke * 0.6, wave - fluke, 4, 1, body);
        put(-42 - fluke * 0.4, wave + fluke * 0.6, 4, 1, body);
      }
      put(25, -2, 1, 1, paint("#10182a"));
      for (let gill = 0; gill < 3; gill++) put(13 + gill * 2, -2, 1, 5, light);
    } else if (kind === "squid") {
      const [body, light] = ["#c8506a", "#f08a8a"].map(paintOf) as [Paint, Paint];
      const push = Math.max(0, Math.sin(t * 2.2));
      for (let column = 0; column < 40; column++) {
        const half = column > 30 ? (40 - column) * 0.75 : 5 + push * 1.6;
        for (let row = -half; row <= half; row++) put(column, row, 1, 1, row < -half * 0.3 ? light : body);
      }
      for (let fin = 0; fin < 9; fin++) {
        put(27 + fin * 0.6, -5 - fin * 0.8, 9 - fin, 1, light);
        put(27 + fin * 0.6, 5 + fin * 0.8, 9 - fin, 1, body);
      }
      for (let arm = 0; arm < 7; arm++) for (let step = 0; step < 24 + (arm % 3) * 7; step++) put(-step, (arm - 3) * (1.4 + step * 0.05 * (1 - push)) + Math.sin(t * 2.4 - step / 5 + arm) * step * 0.09, 1, 2, arm % 2 ? body : light);
      put(3, -2, 4, 4, paint("#fff4d8"));
      put(5, -1, 2, 2, paint("#101626"));
      if (dark > 0.2) field.glow(x, y, 34, paint("#ff7a9a"), 0.3 * dark);
    } else {
      const [body, shade] = ["#4a3a4c", "#2c2234"].map((hex) => mix(paint(hex), sea.mid, 0.12)) as [Paint, Paint];
      const lamp = [side > 0 ? x + 32 : x - 32, y - 17 + Math.sin(t * 1.8) * 3] as const;
      field.glow(lamp[0], lamp[1], 42, paint("#a8fff0"), 0.75);
      for (let column = -20; column <= 18; column++) {
        const half = 14 * Math.pow(Math.sin((Math.PI * (column + 24)) / 50), 0.7);
        for (let row = -half; row <= half; row++) put(column, row, 1, 1, row > half * 0.4 ? shade : body);
      }
      for (let fluke = 0; fluke < 9; fluke++) put(-23 - fluke * 0.7, -fluke + Math.sin(t * 3) * 2, 4, fluke * 2 + 1, shade);
      put(7, 2, 13, 5, paint("#1a0f1c"));
      for (let tooth = 0; tooth < 6; tooth++) put(8 + tooth * 2, tooth % 2 ? 2 : 4, 1, 3, paint("#f4f0dc"));
      put(8, -6, 4, 4, paint("#e9ffd8"));
      put(10, -5, 2, 2, paint("#101626"));
      for (let step = 0; step < 20; step++) put(6 + step * 1.25, -13 - Math.sin((step / 20) * Math.PI) * 9 + step * 0.2, 1, 1, body);
      field.disc(lamp[0], lamp[1], 2, paint("#eafff8"));
    }
  }
}

export const DEEP: Scene<"deep"> = {
  id: "deep",
  name: "Down there",
  about: "A yellow submarine, along the bottom of a sea that goes on: reefs, ice, a drowned street, and something that opens an eye.",
  work: "Every step that is done is one more light that swims along.",
  begin: (size, glove, seed, day) => new Deep(size, glove, seed, day),
};
