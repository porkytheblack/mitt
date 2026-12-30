import type { Glove } from "../../mitt/gloves";
import { Actor } from "../actor";
import { clamp, dither, ease, Field, hash, lerp, mix, noise, wrap } from "../field";
import { hourAt } from "../light";
import type { Moment, Scene, Show, Size } from "../scene";
import { Aloft, FAR, headingAt, inCloud, type Flight, type Flyer } from "./aloft";
import { Cockpit, type Aboard } from "./cockpit";
import { Ground, LAND, type Land } from "./ground";

// Above it all: from the seat of an old airplane, over one land after the
// other. Nobody holds the stick; that is the agent's to do. The glove is out on
// the nose, where the wind is.

/** So many places it gets on in a beat. */
const BEAT = 12.5;
const DAY = 420;
/** So far apart are rings that are flown through: one with every other beat. */
const RINGS = BEAT * 2;

type Meeting = "geese" | "darts" | "friend" | "whale" | "rings" | "balloons" | "lanterns" | "cloud";
const MEETINGS: ReadonlyArray<Meeting> = ["rings", "geese", "cloud", "friend", "darts", "balloons", "cloud", "whale"];

class Aviator implements Show {
  private readonly cockpit: Cockpit;
  private readonly ground: Ground;
  private readonly view: Aloft;
  private readonly actor: Actor;
  private x: number;
  private y: number;
  /** How far it has flown, for which way it heads. */
  private way: number;
  private high = 60;
  private rise = 0;
  private lean = 0;
  private roll = 0;
  private t = 0;
  private beat = 0;
  private at: number;
  private mist = 0;
  private flyers: Flyer[] = [];
  private next = 9;
  private met = 0;
  /** It keeps its height until so far along: there is something to fly through. */
  private hold: { readonly until: number; high: number } | undefined;
  private rung = 0;
  private steps: number | undefined;
  private edits = 0;
  private due = 0;
  /** How many balloons have gone up. */
  private up = 0;
  private readonly lands: Land[] = [];
  private readonly from: number;
  private readonly pins: { land: number; at: number; dice: number }[] = [];
  private pinned = 1;
  private quiet = 12;
  private inside = 1;

  constructor(
    private readonly size: Size,
    glove: Glove,
    private readonly seed: number,
    day?: number,
  ) {
    const { width, height } = size;
    this.cockpit = new Cockpit(size);
    this.ground = new Ground(seed);
    const wide = width > height;
    this.view = new Aloft(width, 0.42 * width + 0.36 * height, width / 2, height * (wide ? 0.36 : 0.37));
    this.at = day ?? 0.3 + hash(seed, 1) * 0.2;
    this.x = 400 + hash(seed, 2) * 900;
    this.y = LAND * 0.2;
    this.way = this.y;
    this.from = Math.floor(this.y / LAND);
    this.lean = headingAt(this.way, seed);
    this.ground.see(this.x, this.y, this.lean, this.view.wide, FAR);
    this.high = this.wish(true);
    const [from, to] = this.cockpit.room;
    const place = (share: number) => Math.round(lerp(from, to, share));
    this.actor = new Actor(
      glove,
      [
        { mood: "watch", for: 7, at: place(0.5), odds: 2.2 },
        { mood: "read", for: 8, at: place(0.2), odds: 1.6 },
        { mood: "wiggle", for: 6, at: place(0.6), odds: 1.6 },
        { mood: "drive", for: 7, at: place(0.4), odds: 1.2 },
        { mood: "yoyo", for: 6, at: place(0.85), odds: 0.9 },
        { mood: "throw", for: 3, at: place(0.7), odds: 0.8 },
        { mood: "habit", for: 4, at: place(0.5), odds: 1 },
        { mood: "perch", for: 6, at: place(0.9), odds: 0.7 },
        { mood: "hammer", for: 4, at: place(0.1), odds: 0.4 },
        { mood: "stretch", for: 3, odds: 0.8 },
        { mood: "hello", for: 3, at: place(0.3), odds: 1.2, when: () => this.flyers.some(({ kind }) => kind === "friend" || kind === "geese" || kind === "whale") },
        { mood: "nap", for: 9, at: place(0.75), odds: 0.5, when: () => hourAt(this.at).night > 0.5 },
      ],
      { x: place(0.5), seed: seed + 5 },
    );
  }

  get day(): number {
    return this.at;
  }
  get glove(): { readonly x: number; readonly y: number } {
    return { x: this.actor.x, y: this.cockpit.stand(this.actor.x) + this.drop };
  }
  poke(): void {
    this.actor.act("five");
  }
  seat(share: number): void {
    this.inside = share;
  }
  private get drop(): number {
    return (1 - this.inside) * this.size.height * 0.62;
  }

  /** How high it would like to be: well over whatever is ahead. */
  private wish(flat = false): number {
    let most = 0;
    for (let far = 0; far < 150; far += 6) for (let side = -14 - far * 0.12; side <= 14 + far * 0.12; side += 7) {
      const top = this.ground.at(this.x + Math.sin(this.lean) * far + Math.cos(this.lean) * side, this.y + Math.cos(this.lean) * far - Math.sin(this.lean) * side);
      most = Math.max(most, top * (far < 90 ? 1 : 1 - (far - 90) / 200));
    }
    return Math.max(47, most + 25) + (flat ? 0 : (noise(this.t / 23, this.seed + 6) - 0.4) * 24);
  }

  go(moment: Moment): void {
    const { dt, beat, pace, work, say } = moment;
    this.t += dt;
    this.at += dt / DAY;
    this.beat = beat;
    // As far with every beat, and on a whole one when the music is.
    const behind = wrap(beat - this.way / BEAT + 0.5, 1) - 0.5;
    const on = BEAT * pace * dt * (1 + clamp(behind, -0.25, 0.25) * 0.5);
    this.way += on;
    const lean = headingAt(this.way, this.seed);
    const turn = on > 0 ? (lean - this.lean) / on : 0;
    this.lean = lean;
    this.x += Math.sin(lean) * on;
    this.y += Math.cos(lean) * on;
    const roll = clamp(turn * 78 + (noise(this.t / 2.3, 5) - 0.5) * 0.07, -0.34, 0.34);
    this.roll += (roll - this.roll) * Math.min(1, dt * 1.6);
    if (this.hold && this.way >= this.hold.until) this.hold = undefined;
    // Unless a mountain is in the way: then that goes up too.
    if (this.hold) this.hold.high += clamp(this.wish(true) - this.hold.high, 0, 9 * dt);
    const wish = this.hold ? this.hold.high : this.wish();
    const rise = clamp((wish - this.high) * 0.32, -5, 11);
    this.rise += (rise - this.rise) * Math.min(1, dt * 1.5);
    this.high += this.rise * dt;
    this.ground.see(this.x, this.y, lean, this.view.wide, FAR);

    // One hears it when it has to climb.
    this.quiet -= dt;
    if (this.rise > 5 && this.quiet < 0) {
      this.quiet = 26;
      say("motor", { loud: 0.6 });
    }

    const mist = inCloud(this.x, this.y + 6, this.high, this.seed, this.flyers);
    if (mist > 0.2 && this.mist <= 0.2) say("whoosh", { loud: 0.6 });
    this.mist = mist;

    const number = Math.floor(this.y / LAND);
    while (this.lands.length <= number - this.from) this.lands.push(this.ground.land((this.from + this.lands.length) * LAND + 1));
    this.meet(dt, say);
    this.show(work.steps, work.edits, dt, say);
    this.actor.go(moment, { side: (this.actor.x / this.size.width - 0.5) * 1.6, loud: 0.8 });
  }

  /** A balloon goes up for every step, and a pin into the map for every file. */
  private show(steps: number, edits: number, dt: number, say: Moment["say"]): void {
    if (this.steps === undefined) {
      this.steps = steps;
      this.edits = edits;
      this.due = Math.min(3, steps);
      for (let index = Math.min(5, edits); index > 0; index--) this.pins.push({ land: 0, at: hash(index, this.seed) * 0.2, dice: hash(index, this.seed + 1) });
    }
    if (steps > this.steps) {
      this.due = Math.min(6, this.due + steps - this.steps);
      this.steps = steps;
    }
    if (this.due > 0 && this.flyers.filter(({ kind, age }) => kind === "balloon" && age < 1.2).length === 0) {
      this.due--;
      const count = Math.floor(this.t * 10);
      const [far, side] = [115 + hash(count, 1) * 95, (hash(count, 2) - 0.5) * 120];
      const [x, y] = this.ahead(far, side);
      this.flyers.push({ kind: "balloon", seed: this.up++ % 8, x, y, h: this.ground.at(x, y) + 9, age: 0 });
      say("sprout", { loud: 0.5, side: side / 90, step: count % 4 });
    }
    if (edits > this.edits) {
      this.edits = edits;
      this.pins.push({ land: this.lands.length - 1, at: wrap(this.y / LAND, 1), dice: hash(edits, this.seed + 2) });
      if (this.pins.length > 40) this.pins.shift();
      this.pinned = 0;
      say("tap", { loud: 0.7, side: 0.4 });
    }
    this.pinned = Math.min(1, this.pinned + dt * 2.4);
  }

  /** A place so far ahead, and so far to the right of that. */
  private ahead(far: number, side: number): readonly [number, number] {
    const [cos, sin] = [Math.cos(this.lean), Math.sin(this.lean)];
    return [this.x + sin * far + cos * side, this.y + cos * far - sin * side];
  }

  /** Where the plane will be when it has got on so far. */
  private along(far: number): readonly [number, number, number] {
    let [x, y, way] = [this.x, this.y, this.way];
    for (const to = way + far; way < to; way += 2) {
      const lean = headingAt(way, this.seed);
      x += Math.sin(lean) * 2;
      y += Math.cos(lean) * 2;
    }
    return [x, y, way];
  }

  /** Who else is up here. One after the other, with room between them. */
  private meet(dt: number, say: Moment["say"]): void {
    for (const one of this.flyers) {
      one.age += dt;
      if (one.kind === "balloon") {
        // Its flame, as one goes past.
        const past = (one.y - this.y) * Math.cos(this.lean) + (one.x - this.x) * Math.sin(this.lean);
        if (past < 30 && !one.done) {
          one.done = true;
          const side = (one.x - this.x) * Math.cos(this.lean) - (one.y - this.y) * Math.sin(this.lean);
          if (Math.abs(side) < 32) say("steam", { loud: 0.4, side: side / 32 });
        }
        const top = 74 + one.seed * 7 + this.ground.at(one.x, one.y) * 0.3;
        one.h += clamp((top - one.h) * 0.3, -1, 7) * dt;
        one.x += Math.sin(this.t * 0.3 + one.seed) * dt;
      } else if (one.kind === "lantern") {
        one.h += (2 + (one.seed % 3)) * dt;
        one.x += Math.sin(this.t * 0.5 + one.seed) * dt * 2;
      } else if (one.kind === "cloud") {
        if (this.hold) one.h = this.hold.high;
      } else if (one.kind === "ring") {
        if (this.hold) one.h = this.hold.high + Math.sin(one.seed / 2.4) * 2.5;
        const [dx, dy] = [one.x - this.x, one.y - this.y];
        if (!one.done && dx * Math.sin(this.lean) + dy * Math.cos(this.lean) < 7) {
          one.done = true;
          say("chime", { loud: 0.8, step: this.rung++ % 8 });
        }
      } else {
        // These come along for a while: where they are is where they are beside the plane.
        const { age } = one;
        const side = one.seed % 2 ? 1 : -1;
        const spot = {
          geese: [lerp(118, 46, ease(age, 0, 9)) + ease(age, 21, 32) * 190, side * lerp(110, 17, ease(age, 1, 11)) - side * ease(age, 20, 32) * 120, 5 + Math.sin(age * 0.5) * 3 + ease(age, 20, 32) * 24],
          friend: [lerp(16, 58, ease(age, 0, 7)) + ease(age, 26, 36) * 300, side * (lerp(60, 21, ease(age, 0, 8)) + ease(age, 26, 36) * 90), lerp(24, 4, ease(age, 0, 8)) + Math.sin(age * 0.8) * 3 + ease(age, 26, 36) * 34],
          darts: [lerp(9, 330, ease(age, 0, 11) ** 1.5), side * lerp(26, -34, ease(age, 0, 11)) + Math.sin(age * 1.1) * 9, 3 + Math.sin(age * 1.7) * 7 + age * 1.6],
          whale: [175, side * lerp(210, -210, age / 46), 34 + Math.sin(age * 0.3) * 6],
        }[one.kind];
        [one.x, one.y] = this.ahead(spot[0]!, spot[1]!);
        one.h = this.high + spot[2]!;
      }
    }
    const long = { geese: 32, friend: 36, darts: 11, whale: 46, balloon: 999, ring: 999, lantern: 999, cloud: 999 };
    this.flyers = this.flyers.filter((one) => one.age < long[one.kind] && (one.x - this.x) * Math.sin(this.lean) + (one.y - this.y) * Math.cos(this.lean) > (one.kind === "cloud" ? -60 : 2) && one.h < 240);

    this.next -= dt;
    if (this.next > 0) return;
    const round = this.met++;
    const night = hourAt(this.at).night > 0.6;
    const [turn, place] = [Math.floor(round / MEETINGS.length), round % MEETINGS.length];
    const drawn = MEETINGS[(place + Math.floor(hash(turn, this.seed + 60) * MEETINGS.length)) % MEETINGS.length]!;
    const what: Meeting = night && (drawn === "geese" || drawn === "balloons") ? "lanterns" : drawn;
    this.next = 19 + hash(round, this.seed + 61) * 22;
    const seed = Math.floor(hash(round, this.seed + 62) * 64);
    const [x, y] = this.ahead(60, 0);
    if (what === "rings") {
      // They stand where the way goes, as far apart as two beats are.
      const first = Math.ceil((this.way + 190) / RINGS) * RINGS;
      const last = first + RINGS * 9;
      const high = this.wish(true) + 12;
      this.rung = 0;
      for (let one = 0; first + one * RINGS < last; one++) {
        const [rx, ry] = this.along(first + one * RINGS - this.way);
        this.flyers.push({ kind: "ring", seed: one, x: rx, y: ry, h: high, age: 0 });
      }
      this.hold = { until: last, high };
      this.next += 12;
    } else if (what === "cloud") {
      // It stands right in the way, so there is nothing for it but to go through.
      const [cx, cy, way] = this.along(FAR * 0.96);
      const high = this.wish(true) + 26;
      this.flyers.push({ kind: "cloud", seed, x: cx, y: cy, h: high, age: 0 });
      this.hold = { until: way + 24, high };
    } else if (what === "balloons" || what === "lanterns") {
      const many = what === "balloons" ? 7 : 22;
      for (let one = 0; one < many; one++) {
        const [bx, by] = this.ahead(220 + hash(one, seed) * 230, (hash(one, seed + 1) - 0.5) * 230);
        this.flyers.push({ kind: what === "balloons" ? "balloon" : "lantern", seed: one, x: bx, y: by, h: this.ground.at(bx, by) + 10 + hash(one, seed + 2) * 46, age: 2 });
      }
    } else {
      this.flyers.push({ kind: what, seed, x, y, h: this.high, age: 0 });
      say(what === "geese" ? "gull" : what === "whale" ? "whale" : what === "friend" ? "plane" : "throw", { loud: 0.55, side: seed % 2 ? 0.6 : -0.6 });
      if (what === "friend" || what === "whale") this.actor.act("hello", 2);
    }
  }

  paint(field: Field, away: boolean): void {
    const hour = hourAt(this.at);
    const land = this.ground.land(this.y + 90);
    const { cockpit, mist } = this;
    const drop = this.drop;
    const climb = this.rise / 60;
    const now: Flight = {
      ground: this.ground, x: this.x, y: this.y, high: this.high, lean: this.lean, roll: this.roll, climb, t: this.t, day: this.at, hour, seed: this.seed, land,
      falls: clamp(noise(this.t / 26, this.seed + 7) * 2 - 0.55), flyers: this.flyers,
    };
    // On a tall screen the board is as wide as that: there is nothing to be seen beside it.
    this.view.paint(field, now, field.width > field.height ? field.height : Math.min(field.height, Math.round(cockpit.sill + drop + field.height * 0.09)));
    // In a cloud there is nothing but cloud, thicker and thinner.
    if (mist > 0) {
      const pale = mix(mix(hour.sky[2], 0xffffffff, 0.55), hour.wash, hour.share * 0.85);
      for (let y = 0, index = 0; y < field.height; y++) {
        const thick = mist * (0.72 + noise(y / 23 + this.t * 2.6, 3) * 0.5);
        for (let x = 0; x < field.width; x++, index++) if (dither(x, y) < thick) field.cells[index] = mix(field.cells[index]!, pale, 0.8);
      }
    }
    const lands = this.lands.slice(-5);
    const gone = this.lands.length - lands.length;
    const aboard: Aboard = {
      t: this.t, beat: this.beat, hour, day: this.at, roll: this.roll, climb, high: this.high, speed: 0.8 - climb * 1.4, lands, into: wrap(this.y / LAND, 1),
      pins: this.pins.filter((pin) => pin.land >= gone).map((pin) => ({ ...pin, land: pin.land - gone })), pinned: this.pinned, mist,
    };
    cockpit.whirl(field, aboard, drop);
    cockpit.paint(field, aboard, drop);
    if (!away) this.actor.paint(field, cockpit.stand(this.actor.x) + drop, { wash: hour.wash, share: hour.share * 0.5 });
  }
}

export const FLIGHT: Scene<"flight"> = {
  id: "flight",
  name: "Above it all",
  about: "Out in the open in an old airplane, over islands, alps, a sea of cloud and a land that somebody sewed.",
  work: "A balloon goes up for every step, and a pin into the map for every file that changes.",
  begin: (size, glove, seed, day) => new Aviator(size, glove, seed, day),
};
