import { Actor } from "../actor";
import { clamp, dice, ease, Field, hash, lerp, mix, paint, paints, picture, rough, wrap, type Paint } from "../field";
import { kindAt, Pieces } from "../pieces";
import { bank } from "../between";
import { betweenHours, cloud, hourAt, stars, stopsOf, sunAndMoon } from "../light";
import { floorOf, ROOMS, WIDE, type Floor } from "../rooms";
import type { Moment, Scene, Show, Size } from "../scene";
import type { Glove } from "../../mitt/gloves";
import { ZONES, type Zone } from "./heights";

// The long build. A crane brings a floor, the glove hops, the floor slides in
// under it, and it nails it down. Each floor is somebody's: now and then the
// picture goes down the tower to look in on them. There is no plan for a roof:
// over the clouds are islands, over those the stars, and over the stars, as it
// turned out, a sea.

const INK = paint("#3a2b36");
const WARM = paint("#ffd58a");

/** How long there is between two floors when nothing is changed at all, in seconds. */
const SLOW = 13;
/** How high one kind of sky is. */
const ZONE = 390;
/** The crane needs this long for one. */
const LIFT = 7.5;

class Tower implements Show {
  private t = 0;
  day: number;
  private readonly floors: Floor[] = [];
  private high = 0;
  /** Floors ever built, and how high the lowest one stands that is kept. */
  private count = 0;
  private foot = 0;
  private coming: { readonly floor: Floor; at: number } | undefined;
  private wait = 3;
  private wanted = 0;
  private edits: number | undefined;
  /** How far up the picture is, in cells over the street, and where it wants to be. */
  private eye = 0;
  private tour = { from: 0, at: -1 };
  private dust: Array<{ x: number; y: number; dx: number; age: number }> = [];
  private readonly actor: Actor;
  private readonly x: number;
  private readonly street: Field;
  /** Others who build. */
  private readonly beside: Pieces<Floor>;
  private nextSay = 8;

  constructor(
    private readonly size: Size,
    private readonly gloved: Glove,
    private readonly seed: number,
    day?: number,
  ) {
    this.x = Math.round(size.width * (size.width > 300 ? 0.44 : 0.5) - WIDE / 2);
    this.day = day ?? 0.12 + hash(seed, 1) * 0.3;
    for (let index = 0; index < 6; index++) this.add(this.make());
    this.eye = this.top;
    const [from, to] = [this.x + 18, this.x + WIDE - 18];
    const along = () => lerp(from, to, hash(seed, Math.floor(this.t)));
    this.actor = new Actor(
      this.gloved,
      [
        { mood: "hammer", for: 4.7, at: along, odds: 2.6 },
        { mood: "glance", for: 1.6, at: along },
        { mood: "habit", for: 1, at: along },
        { mood: "read", for: 6, at: along },
        { mood: "wiggle", for: 2, at: along },
        { mood: "yoyo", for: 5.6, at: along, odds: 0.7 },
        { mood: "sleep", for: 14, odds: 0.8, when: () => hourAt(this.day).night > 0.6 && !this.wanted },
      ],
      { x: this.x + WIDE / 2, seed },
    );
    this.street = this.town();
    this.beside = new Pieces((index) => floorOf(ROOMS[kindAt(index, ROOMS.length, seed + 3)]!, seed * 90 + index), 24);
  }

  private make(): Floor {
    const { count } = this;
    return floorOf(ROOMS[kindAt(count, ROOMS.length, this.seed)]!, this.seed * 100 + count);
  }

  private add(floor: Floor): void {
    this.floors.push(floor);
    this.count++;
    this.high += floor.tall;
    // What is too far down to be looked in on again is let go.
    if (this.floors.length > 36) this.foot += this.floors.shift()!.tall;
  }

  /** Where the picture stands to see the glove at work. */
  private get top(): number {
    return Math.max(0, this.high - this.size.height * 0.52);
  }

  get glove() {
    return { x: this.actor.x, y: this.rowOf(this.high) };
  }

  poke(): void {
    this.actor.act("five");
  }

  /** The row something this high over the street is on. */
  private rowOf(high: number): number {
    return Math.round(this.size.height - 26 - (high - this.eye));
  }

  /** The houses at its foot. */
  private town(): Field {
    return picture(this.size.width, 120, (field) => {
      const random = dice(this.seed + 9);
      for (const [deep, colour] of [[0, "#8fa3c4"], [1, "#6f84ab"]] as const) {
        for (let x = -10; x < field.width; ) {
          const [wide, tall] = [12 + random() * 22, 26 + random() * (deep ? 34 : 62)];
          const body = mix(paint(colour), paint("#c98f8a"), random() * 0.3);
          field.rect(x, 94 - tall, wide, tall + 26, body);
          field.rect(x + wide * 0.7, 94 - tall, wide * 0.3, tall + 26, mix(body, paint("#3b4668"), 0.25));
          if (random() > 0.6) field.shape([[x, 94 - tall], [x + wide, 94 - tall], [x + wide / 2, 82 - tall]], mix(body, paint("#a8483c"), 0.5));
          for (let row = 0; row < tall / 6; row++) for (let column = 0; column < (wide - 4) / 4; column++) field.rect(x + 2 + column * 4, 98 - tall + row * 6, 2, 3, random() > 0.5 ? paint("#ffe2a0") : mix(body, paint("#2f3a5c"), 0.45));
          x += wide + (random() > 0.7 ? 5 : 0);
        }
      }
      for (let x = 0; x < field.width; x += 17) {
        field.rect(x + 5, 84, 2, 12, paint("#6b4a34"));
        field.disc(x + 6, 80, 6, paint("#4f8a4a"));
        field.disc(x + 4, 78, 4, paint("#86bf5c"));
      }
      field.rect(0, 94, field.width, 26, paint("#59607a"));
      field.rect(0, 94, field.width, 2, paint("#c9ccd6"));
      for (let x = 0; x < field.width; x += 16) field.rect(x, 106, 8, 1, paint("#f3e9c8"));
    });
  }

  go(moment: Moment): void {
    const { t, dt, work, say } = moment;
    this.t = t;
    this.day += dt / 460;
    if (this.edits !== undefined) this.wanted = Math.min(40, this.wanted + Math.max(0, work.edits - this.edits));
    this.edits = work.edits;
    this.wait -= dt;
    if (!this.coming && this.wait < 0 && this.actor.mood !== "hammer") {
      this.coming = { floor: this.make(), at: 0 };
      if (this.wanted) this.wanted--;
      say("crane", { loud: 0.5, side: 0.5 });
    }
    if (this.coming) {
      const before = this.coming.at;
      this.coming.at += dt / LIFT;
      // Before it is there, the glove takes itself off.
      if (before < 0.8 && this.coming.at >= 0.8) this.actor.act("stretch");
      if (this.coming.at >= 1) {
        this.add(this.coming.floor);
        this.coming = undefined;
        this.wait = this.wanted ? 6 : SLOW * (0.7 + hash(this.seed, Math.floor(t)) * 0.6);
        for (let index = 0; index < 26; index++) this.dust.push({ x: this.x + hash(index, 1) * WIDE, y: this.high - 0, dx: (hash(index, 2) - 0.5) * 34, age: 0 });
        for (const speck of this.dust) if (!speck.age) speck.y = this.high - this.floors[this.floors.length - 1]!.tall;
        say("set");
        this.actor.act("hammer");
      }
    }
    for (const speck of this.dust) speck.age += dt;
    this.dust = this.dust.filter(({ age }) => age < 1.1);
    this.actor.go(moment);
    // Now and then down along the tower, slowly, and up again.
    if (this.tour.at < 0 && !this.coming && t - this.tour.from > 75 && this.floors.length > 6) this.tour = { from: t, at: 0 };
    if (this.tour.at >= 0) {
      this.wait = Math.max(this.wait, 1);
      this.tour.at += dt / 46;
      if (this.tour.at >= 1) this.tour = { from: t, at: -1 };
    }
    const down = this.tour.at < 0 ? 0 : ease(this.tour.at, 0, 0.42) * (1 - ease(this.tour.at, 0.62, 1));
    const target = Math.max(-6, this.top - down * Math.min(this.high, 32 * 13));
    this.eye += (target - this.eye) * Math.min(1, dt * 1.5);
    this.nextSay -= dt;
    if (this.nextSay < 0) {
      this.nextSay = 7 + hash(this.seed, Math.floor(t)) * 9;
      say(this.zoneAt(this.eye).noise, { loud: 0.35, side: hash(this.seed, Math.floor(t) + 1) - 0.5, step: Math.floor(t) % 5 });
    }
  }

  /** What kind of sky there is this high. */
  private zoneAt(high: number): Zone {
    return ZONES[high < 120 ? 0 : kindAt(Math.floor((high - 120) / ZONE) + 1, ZONES.length, this.seed + 1)]!;
  }

  paint(field: Field, away: boolean): void {
    const { width, height } = field;
    const { t, eye, x } = this;
    const clear = hourAt(this.day);
    // The air of the height it is at, going over into that of the next.
    const middle = eye + height * 0.4;
    const into = wrap(middle - 120, ZONE) / ZONE;
    const [here, next] = [this.zoneAt(middle), this.zoneAt(middle + ZONE)];
    const over = middle < 120 ? 0 : ease(into, 0.72, 1);
    const of = ({ tint, share }: Zone) => ({ ...clear, sky: clear.sky.map((colour, index) => mix(colour, mix(tint, paint("#ffffff"), index * 0.1 * (1 - share)), share * (1 - index * 0.12))) as [Paint, Paint, Paint] });
    const hour = betweenHours(of(here), of(next), over);
    field.sky(stopsOf(hour, 0.6), 0, height);
    const dark = lerp(here.stars, next.stars, over);
    stars(field, t, Math.max(hour.night, dark), { seed: this.seed });
    sunAndMoon(field, this.day, height * 0.8);
    this.sky(field, hour);
    const wash = { wash: hour.wash, share: hour.share * 0.75 };
    // The hills behind the town, and the town.
    const ground = this.rowOf(0);
    if (ground < height + 170) {
      for (let column = 0; column < width; column++) for (const [layer, colour] of [[0, "#8fb0c9"], [1, "#7fa88f"]] as const) {
        const tall = 74 - layer * 30 + rough(column / (62 - layer * 20), layer + 4) * 52;
        const from = Math.round(ground + eye * 0.35 - tall);
        field.rect(column, from, 1, Math.max(0, height - from), mix(mix(paint(colour), hour.air, 0.42 - layer * 0.2), hour.wash, hour.share * 0.7));
      }
      field.stamp(this.street, 0, ground - 94, wash);
      if (hour.night > 0.3) for (let lamp = 0; lamp < width; lamp += 44) {
        field.rect(lamp + 20, ground - 15, 1, 15, INK);
        field.glow(lamp + 20, ground - 15, 17, WARM, 0.6 * hour.night);
      }
      for (let car = 0; car < 5; car++) {
        const at = wrap(car * 97 + t * (car % 2 ? 21 : -17), width + 40) - 20;
        const row = ground + (car % 2 ? 14 : 6);
        field.rect(at, row, 11, 4, mix(paints("#e8604a", "#f7c04c", "#5f9fd0", "#ffffff", "#7ab87a")[car]!, hour.wash, hour.share * 0.6));
        field.rect(at + 2, row - 3, 7, 3, mix(paint("#cfeaf5"), hour.wash, hour.share * 0.5));
        field.rect(at + 1, row + 4, 2, 1, INK);
        field.rect(at + 8, row + 4, 2, 1, INK);
        if (hour.night > 0.4) field.glow(at + (car % 2 ? 13 : -2), row + 2, 9, paint("#fff3c0"), 0.7);
      }
    }
    this.others(field, hour);
    // The mast of the crane, up the back of it.
    const steel = mix(paint("#f0a83c"), hour.wash, hour.share * 0.7);
    const mast = x + WIDE + 9;
    const crane = this.rowOf(this.high) - 84;
    for (let row = Math.max(0, crane); row < Math.min(height, ground); row++) {
      field.put(mast, row, steel);
      field.put(mast + 8, row, mix(steel, INK, 0.3));
      const zig = wrap(row + Math.round(this.eye), 16);
      field.put(mast + (zig < 8 ? zig : 16 - zig), row, mix(steel, INK, 0.2));
    }
    // The floors that are to be seen.
    let from = this.foot;
    for (const floor of this.floors) {
      const row = this.rowOf(from + floor.tall);
      if (row < height && row + floor.tall > 0) this.floor(field, floor, x, row, hour.night, hour.share * (0.75 - hour.night * 0.3), hour.wash);
      from += floor.tall;
    }
    this.lift(field, crane, mast, steel, hour);
    for (const speck of this.dust) {
      const at = [speck.x + speck.dx * speck.age, this.rowOf(speck.y) - 3 - speck.age * 9] as const;
      field.disc(at[0], at[1], 2.4 * (1 - speck.age * 0.6), mix(paint("#fff4e0"), hour.wash, hour.share * 0.6));
    }
    if (!away) {
      // Up in the air while the floor comes in under it.
      const into = this.coming ? clamp((this.coming.at - 0.86) / 0.14) : 0;
      const hop = into ? Math.max(Math.sin(into * Math.PI) * 26 + into * this.coming!.floor.tall * 0.9, 0) : 0;
      this.actor.paint(field, this.rowOf(this.high) - hop, { wash: hour.wash, share: hour.share * 0.4, ...(into ? { pose: { lift: 1, thumb: "hi", eyes: "wide", mouth: "grin" } } : {}) });
    }
    this.front(field, hour);
  }

  private floor(field: Field, floor: Floor, x: number, row: number, night: number, share: number, wash: Paint): void {
    field.stamp(floor.field, x, row, { wash, share });
    const { t } = this;
    const { kind, tall, seed } = floor;
    const dim = (colour: Paint) => mix(colour, wash, share);
    // What goes on in there.
    if (kind === "ghosts") {
      for (let ghost = 0; ghost < 3; ghost++) {
        const [gx, gy] = [x + 28 + ghost * 26 + Math.sin(t * 0.5 + ghost * 2) * 11, row + 11 + Math.sin(t * 1.1 + ghost) * 3];
        for (let line = 0; line < 12; line++) for (let dx = -3; dx <= 3; dx++) if (line > 2 - Math.abs(dx) * -0.4 - 1 && (line < 10 || (dx + Math.floor(t * 4)) % 2)) field.tint(gx + dx, gy + line, paint("#e6fff4"), 0.75);
        for (const eye of [-1, 1]) field.rect(gx + eye * 2 - (eye > 0 ? 1 : 0), gy + 4, 1, 2, INK);
      }
    } else if (kind === "skaters") {
      for (let one = 0; one < 4; one++) {
        const go = wrap(t * (9 + one * 2) + one * 41, 140);
        const at = x + 22 + (go < 70 ? go : 140 - go);
        field.rect(at, row + tall - 13, 4, 5, dim(paints("#e8604a", "#4a78bf", "#f0b83c", "#58a070")[one]!));
        field.rect(at, row + tall - 17, 4, 4, dim(paint("#f0c09a")));
        field.rect(at, row + tall - 18, 4, 2, dim(paints("#ffffff", "#c9504a", "#3f5a8a", "#e8b04a")[one]!));
        field.line(at + 1, row + tall - 8, at + 1 + Math.sin(t * 4 + one) * 3, row + tall - 6, dim(INK));
        for (let end = 0; end < 5; end++) field.put(at + (go < 70 ? -1 - end : 5 + end), row + tall - 13 + Math.round(Math.sin(t * 8 + end)), dim(paint("#ffffff")));
      }
    } else if (kind === "theatre") {
      for (let spark = 0; spark < 3; spark++) field.put(x + 40 + hash(spark, Math.floor(t * 2)) * 34, row + 10 + hash(spark, Math.floor(t * 2) + 3) * 9, paint("#fff0c0"));
    } else if (kind === "woods") {
      for (let spark = 0; spark < 5; spark++) field.put(x + 84 + Math.sin(t * 3 + spark * 2) * 3, row + tall - 12 - wrap(t * 9 + spark * 4, 15), paint("#ffb04a"));
    } else if (kind === "clock") {
      const [cx, cy] = [x + WIDE / 2, row + tall / 2];
      const minutes = this.day * 24 * Math.PI * 2;
      field.line(cx, cy, cx + Math.sin(minutes) * 11, cy - Math.cos(minutes) * 11, dim(INK));
      field.line(cx, cy, cx + Math.sin(minutes / 12) * 7, cy - Math.cos(minutes / 12) * 7, dim(INK), 2);
    } else if (kind === "tank") {
      for (let fish = 0; fish < 8; fish++) {
        const way = fish % 2 ? 1 : -1;
        const at = wrap(hash(seed, fish) * 86 + t * way * (4 + fish), 86);
        const y = row + 9 + hash(seed, fish + 9) * 16 + Math.sin(t + fish) * 1.5;
        const colour = dim(paints("#ff8a3c", "#ffd34d", "#ff6f9a", "#ffffff")[fish & 3]!);
        field.rect(x + 9 + at, y, 4, 2, colour);
        field.put(x + 9 + at + (way > 0 ? -1 : 4), y, colour);
        field.put(x + 9 + at + (way > 0 ? -1 : 4), y + 1, colour);
      }
      for (let bubble = 0; bubble < 6; bubble++) field.put(x + 16 + bubble * 15, row + tall - 9 - wrap(t * 6 + bubble * 5, 22), paint("#e2fbff"));
    } else if (kind === "laundry") {
      for (let machine = 0; machine < 5; machine++) {
        const angle = t * (3 + machine * 0.4);
        const [cx, cy] = [x + 17 + machine * 14, row + tall - 9];
        for (let bit = 0; bit < 3; bit++) field.rect(cx + Math.cos(angle + bit * 2.1) * 2, cy + Math.sin(angle + bit * 2.1) * 2, 2, 1, dim(paints("#e8604a", "#ffffff", "#5f9fd0")[bit]!));
      }
    } else if (kind === "arcade") {
      for (let machine = 0; machine < 6; machine++) for (let bit = 0; bit < 5; bit++) field.put(x + 13 + machine * 15 + Math.floor(hash(bit + Math.floor(t * 4), machine) * 6), row + tall - 17 + Math.floor(hash(bit, machine + Math.floor(t * 4)) * 4), paints("#ffffff", "#ff5f8f", "#5fe0ff", "#ffd34d")[bit & 3]!);
    } else if (kind === "music") {
      for (let note = 0; note < 4; note++) {
        const age = wrap(t * 0.4 + note / 4, 1);
        const [nx, ny] = [x + 30 + note * 17 + Math.sin(t * 2 + note) * 3, row + 16 - age * 12];
        field.put(nx, ny, paint("#ffe7f5"));
        field.rect(nx + 1, ny - 3, 1, 4, paint("#ffe7f5"));
        field.put(nx + 2, ny - 3, paint("#ffe7f5"));
      }
    } else if (kind === "bakery" || kind === "tea") {
      for (let wisp = 0; wisp < 3; wisp++) {
        const age = wrap(t * 0.5 + wisp / 3, 1);
        field.tint(x + (kind === "tea" ? 26 + wisp * 34 : 20 + wisp * 9) + Math.sin(t * 2 + age * 6), row + tall - 14 - age * 9, paint("#ffffff"), 0.7 * (1 - age));
      }
    }
    if (night > 0.2) for (const [lx, ly, r, colour] of floor.lamps) field.glow(x + lx, row + ly, r, colour, 0.5 * night);
  }

  /** The jib, its line, and the floor on the end of that. */
  private lift(field: Field, crane: number, mast: number, steel: Paint, hour: ReturnType<typeof hourAt>): void {
    const { x, t } = this;
    const [from, to] = [x - 34, mast + 62];
    for (let column = from; column <= to; column++) {
      field.put(column, crane, steel);
      field.put(column, crane + 6, mix(steel, INK, 0.25));
      const zig = wrap(column, 12);
      field.put(column, crane + (zig < 6 ? zig : 12 - zig), mix(steel, INK, 0.12));
    }
    field.line(mast + 4, crane - 16, from + 8, crane, steel);
    field.line(mast + 4, crane - 16, to - 6, crane, steel);
    field.rect(mast + 1, crane - 16, 7, 17, steel);
    field.rect(mast - 3, crane + 7, 14, 12, mix(paint("#e8604a"), hour.wash, hour.share * 0.6));
    field.rect(mast - 1, crane + 9, 7, 6, paint("#cdeef8"));
    field.rect(to - 14, crane + 6, 14, 10, mix(paint("#7c8496"), hour.wash, hour.share * 0.6));
    if (Math.sin(t * 3) > 0) field.glow(mast + 4, crane - 17, 10, paint("#ff4c4c"), 0.8);
    const rope = mix(paint("#2f2a3a"), hour.wash, 0.2);
    if (!this.coming) {
      const hook = x + WIDE * 0.7 + Math.sin(t * 0.7) * 7;
      field.rect(hook - 3, crane + 6, 7, 3, INK);
      field.line(hook, crane + 8, hook + Math.sin(t * 0.7 + 1) * 2, crane + 28, rope);
      field.rect(hook + Math.sin(t * 0.7 + 1) * 2 - 1, crane + 28, 3, 4, paint("#ffd34d"));
      return;
    }
    const { floor, at } = this.coming;
    // Up from the street at the right, across, and down on its place.
    const up = ease(at, 0, 0.5);
    const over = ease(at, 0.34, 0.8);
    const low = this.rowOf(this.high) - floor.tall;
    const swing = Math.sin(t * 1.7) * 5 * (1 - ease(at, 0.7, 0.95));
    const left = Math.round(lerp(field.width + 24, x, over) + swing);
    const row = Math.round(lerp(field.height + 40, low - 22, up) + ease(at, 0.8, 1) * 22);
    const trolley = clamp(left + WIDE / 2 - swing, from + 6, to - 4);
    field.rect(trolley - 3, crane + 6, 7, 3, INK);
    field.line(trolley, crane + 8, left + WIDE / 2, row - 14, rope);
    field.line(left + WIDE / 2, row - 14, left + 6, row, rope);
    field.line(left + WIDE / 2, row - 14, left + WIDE - 6, row, rope);
    this.floor(field, floor, left, row, hour.night, hour.share * 0.75, hour.wash);
  }

  /** Other towers, as far up as this one and further. Whoever lives there waves. */
  private others(field: Field, hour: ReturnType<typeof hourAt>): void {
    const { width, height } = field;
    if (width < 330) return;
    const { t, eye } = this;
    const tall = 32;
    for (const [side, near] of [[0, 0.62], [1, 0.5]] as const) {
      const up = eye * near;
      const left = side ? width - 74 : -46;
      for (let index = Math.floor((up - 40) / tall); index * tall < up + height; index++) {
        // Not at every height: they begin, and leave off.
        const block = Math.floor(index / 9);
        const top = 3 + Math.floor(hash(block, this.seed + side * 7) * 5);
        if (index < 3 || hash(block, this.seed + side) > 0.55 || wrap(index, 9) > top) continue;
        const floor = this.beside.at(index * 2 + side);
        const row = Math.round(height - 26 - (index * tall - up) - floor.tall);
        field.stamp(floor.field, left, row, { wash: mix(hour.sky[1], hour.wash, 0.4), share: 0.32 + hour.share * 0.5 });
        if (hour.night > 0.2) for (const [lx, ly, r, colour] of floor.lamps) field.glow(left + lx, row + ly, r * 0.8, colour, 0.35 * hour.night);
        if (wrap(index, 9) === top) {
          field.rect(left - 3, row - 3, WIDE + 6, 4, mix(paint("#8a6a5a"), hour.sky[1], 0.4));
          // On the roof somebody flies a flag.
          field.rect(left + 60, row - 26, 1, 24, INK);
          for (let wave = 0; wave < 15; wave++) field.rect(left + 61 + wave, row - 26 + Math.sin(t * 4 + wave / 2) * 1.6, 1, 8, mix(paint(side ? "#4a78bf" : "#e8604a"), hour.wash, hour.share * 0.6));
        } else if (wrap(index, 9) === 0) for (let puff = 0; puff < 8; puff++) field.disc(left + 4 + puff * 15, row + floor.tall + 2 + Math.sin(puff * 2) * 3, 13, mix(paint("#ffffff"), hour.sky[1], 0.35 + hour.night * 0.4));
      }
    }
  }

  /** Clouds and whoever else is up there, each at their own height. */
  private sky(field: Field, hour: ReturnType<typeof hourAt>): void {
    const { t, eye, seed } = this;
    const { width, height } = field;
    const at = (high: number, near: number) => height * 0.5 - (high - eye - height * 0.4) * near;
    const first = Math.floor((eye - 120) / ZONE) - 1;
    for (let zone = first; zone < first + 5; zone++) {
      const from = zone * ZONE + 120;
      if (from + ZONE < 0) continue;
      const { things, all, id } = this.zoneAt(from + 1);
      const aloft = { t, seed: seed + zone * 17, hour };
      if (all) {
        const [low, high] = [at(from + ZONE, 0.9), at(from, 0.9)];
        if (high > 0 && low < height) {
          all(field, low, high, aloft);
          if (id === "storm") for (const edge of [low, high]) bank(field, edge, t, seed + zone, [paint("#8a86ac"), paint("#5a567c"), paint("#38345a")], 0.8);
        }
      }
      things.forEach(({ near, draw }, index) => {
        const y = at(from + ((index + 0.5) / things.length) * ZONE, near);
        if (y > -70 && y < height + 70) draw(field, width / 2, Math.round(y), { ...aloft, seed: aloft.seed + index * 3 });
      });
    }
    for (let index = Math.floor((eye - 200) / 62); index < (eye + height * 3) / 62; index++) {
      const near = 0.35 + hash(index, 3) * 0.45;
      const high = index * 62 + hash(index, 4) * 50;
      if (high < 200 || hash(index, 8) > this.zoneAt(high).clouds) continue;
      const y = at(high, near);
      if (y < -30 || y > height + 40) continue;
      const x = wrap(hash(index, 5) * (width + 160) + t * (1.5 + near * 3), width + 160) - 80;
      cloud(field, x, y, 18 + near * 34, index + this.seed, mix(paint("#ffffff"), hour.sky[2], 0.12 + hour.night * 0.62), mix(paint("#ffffff"), hour.sky[1], 0.35 + hour.night * 0.4), mix(hour.sky[1], hour.sky[0], 0.35));
    }
  }

  /** A little of the weather comes by in front. */
  private front(field: Field, hour: ReturnType<typeof hourAt>): void {
    const high = this.eye;
    if (high < 260 || !this.zoneAt(high).clouds) return;
    for (let index = 0; index < 3; index++) {
      const x = wrap(hash(index, 80) * 900 + this.t * 9, field.width + 500) - 200;
      const y = field.height * (0.82 + hash(index, 81) * 0.3) + Math.sin(high / 90 + index * 2) * 40;
      cloud(field, x, y, 62, index + 40, mix(paint("#ffffff"), hour.sky[2], 0.1 + hour.night * 0.6), mix(paint("#ffffff"), hour.sky[1], 0.25 + hour.night * 0.45), mix(hour.sky[1], hour.sky[0], 0.2));
    }
  }
}

export const TOWER: Scene<"tower"> = {
  id: "tower",
  name: "The long build",
  about: "A tower with a bakery, a theatre, a wood and whatever comes next, up through storms, islands and stars, and no roof in sight.",
  work: "Every file that is changed is another floor.",
  begin: (size, glove, seed, day) => new Tower(size, glove, seed, day),
};
