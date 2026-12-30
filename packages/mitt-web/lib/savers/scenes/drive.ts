import type { Glove } from "../../mitt/gloves";
import { Actor } from "../actor";
import { clamp, ease, Field, hash, lerp, noise, wrap } from "../field";
import { hourAt } from "../light";
import type { Moment, Scene, Show, Size } from "../scene";
import { Cabin, type Inside } from "./cabin";
import { Lookout, saysOf, type Crossing, type Drive, type Sign, type Vehicle } from "./lookout";
import { BEAT, LANE, LONG, Road, type Country } from "./roads";

// Are we there yet: a road trip, seen from the driver's seat. The road goes on
// through country after country. The wheel turns by itself, for it is the agent
// who drives; the glove comes along on the dashboard, with the map.

/** Where the driver sits, to the left of the middle of the lane. */
const SEAT = -0.35;
/** So long a day is, in seconds. */
const DAY = 420;

/** Something that holds the car up for a while. */
const CROSSERS = ["ducks", "sheep", "hedgehog", "ducks"] as const;
const LONGEST: Readonly<Record<Crossing["kind"], number>> = { ducks: 14, sheep: 17, hedgehog: 11, weed: 9 };

class Trip implements Show {
  private readonly cabin: Cabin;
  private readonly road: Road;
  private readonly view: Lookout;
  private readonly back: Lookout;
  private readonly side: Lookout | undefined;
  private readonly seen: { readonly back: Field; readonly side: Field | undefined };
  private readonly actor: Actor;
  /** Whole beats of road that are behind, and how far into the next one it is. */
  private z: number;
  private speed = 1;
  private x = LANE + SEAT;
  private heading = 0;
  private steer = 0;
  private swing = 0;
  private swung = 0;
  private t = 0;
  private beat = 0;
  private pace = 1.4;
  private at: number;
  private wet = 0;
  private flash = 0;
  private vehicles: Vehicle[] = [];
  private nextCar = 3;
  private nextGoes = 14;
  private passing = 0;
  private signs: Sign[] = [];
  private signed = Number.NEGATIVE_INFINITY;
  private crossing: Crossing | undefined;
  private nextCross: number;
  private hooted = false;
  private train: { z: number; readonly side: -1 | 1 } | undefined;
  private nextTrain: number;
  private steps: number | undefined;
  private edits = 0;
  private miles = 0;
  private readonly cards: Country[] = [];
  private slid = 1;
  private inside = 1;
  private looked = 0;
  private wasBored = false;
  private wiped = 0;

  constructor(
    private readonly size: Size,
    glove: Glove,
    private readonly seed: number,
    day?: number,
  ) {
    const { width, height } = size;
    this.cabin = new Cabin(size);
    this.road = new Road(seed);
    const wide = width > height;
    this.view = new Lookout(0.55 * width + 0.25 * height, width * (wide ? 0.42 : 0.48), height * (wide ? 0.4 : 0.43));
    const { mirror, wing } = this.cabin;
    this.back = new Lookout(mirror.w * 0.86, mirror.w * 0.5, mirror.h * 0.42, 190, false);
    this.side = wing && new Lookout(wing.w * 1.1, wing.w * 0.66, wing.h * 0.42, 150, false);
    this.seen = { back: new Field(mirror.w, mirror.h), side: wing && new Field(wing.w, wing.h) };
    this.at = day ?? 0.36 + hash(seed, 1) * 0.16;
    this.z = LONG * (0.12 + hash(seed, 3) * 0.12);
    this.nextCross = 80 + hash(seed, 4) * 90;
    this.nextTrain = 45 + hash(seed, 6) * 60;
    this.wet = this.weather(this.z);
    const [from, to] = this.cabin.room;
    const place = (share: number) => Math.round(lerp(from, to, share));
    const calm = () => !this.crossing;
    this.actor = new Actor(
      glove,
      [
        { mood: "watch", for: 7, at: place(0.2), turn: -1, odds: 2.4 },
        { mood: "read", for: 8, at: place(0.4), odds: 1.8, when: calm },
        { mood: "drive", for: 7, at: place(0.08), turn: -1, odds: 1.5, when: calm },
        { mood: "wiggle", for: 6, at: place(0.5), odds: 2 },
        { mood: "yoyo", for: 6, at: place(0.66), odds: 1 },
        { mood: "sleep", for: 11, at: place(0.9), odds: 0.9, when: () => calm() && hourAt(this.at).night > 0.5 },
        { mood: "nap", for: 8, at: place(0.9), odds: 0.5, when: calm },
        { mood: "swat", for: 3, at: place(0.3), odds: 0.7, when: calm },
        { mood: "perch", for: 6, at: place(0.76), odds: 0.7, when: calm },
        { mood: "habit", for: 4, at: place(0.5), odds: 1 },
        { mood: "stretch", for: 3, odds: 0.8 },
        { mood: "think", for: 5, at: place(0.62), odds: 0.7 },
        { mood: "hammer", for: 4, at: place(0.05), odds: 0.45, when: calm },
      ],
      { x: place(0.35), seed: seed + 3 },
    );
  }

  get day(): number {
    return this.at;
  }
  get glove(): { readonly x: number; readonly y: number } {
    return { x: this.actor.x, y: this.cabin.stand(this.actor.x) + this.drop };
  }
  poke(): void {
    this.actor.act("five");
    this.hooted = false;
  }
  /** How much of the car one sits in: 0 is out on the road without it. */
  seat(share: number): void {
    this.inside = share;
  }
  private get drop(): number {
    return (1 - this.inside) * this.size.height * 0.62;
  }

  /** How much comes down here, 0 to 1. Some countries are wetter than others. */
  private weather(z: number): number {
    const number = this.road.number(z);
    const country = this.road.country(number);
    if (country.under) return 0;
    const odds = country.falls === "rain" ? 0.7 : country.falls === "snow" ? 0.75 : country.id === "desert" || country.id === "savanna" ? 0.06 : 0.26;
    if (hash(number, this.seed + 80) > odds) return 0;
    const into = (z - number * LONG) / LONG;
    const from = 0.08 + hash(number, this.seed + 81) * 0.25;
    return ease(into, from, from + 0.12) * (1 - ease(into, 0.84, 0.97)) * (0.55 + hash(number, this.seed + 82) * 0.45);
  }

  go(moment: Moment): void {
    const { dt, beat, pace, work, say } = moment;
    this.t += dt;
    this.at += dt / DAY;
    this.beat = beat;
    this.pace = pace;
    this.drive(moment);
    this.traffic(dt, say);
    this.meet(dt, say);
    this.tell();

    // Miles for the steps, and a card from here for every file.
    if (this.steps === undefined) {
      this.miles = this.steps = work.steps;
      this.edits = work.edits;
      const here = this.road.number(this.z);
      for (let index = Math.min(6, work.edits); index > 0; index--) this.cards.push(this.road.country(here - index));
    }
    if (work.steps > this.steps) {
      this.steps = work.steps;
      this.signs.push({ z: this.z + 95, text: `MILE ${work.steps}`, kind: "mile" });
      say("clank", { loud: 0.25, side: -0.3 });
    }
    this.miles = Math.min(this.steps, this.miles + Math.max(0.8, (this.steps - this.miles) * 0.7) * dt);
    if (work.edits > this.edits) {
      this.edits = work.edits;
      this.cards.push(this.road.at(this.z));
      if (this.cards.length > 12) this.cards.shift();
      this.slid = 0;
      say("page", { loud: 0.6, side: 0.4 });
    }
    this.slid = Math.min(1, this.slid + dt * 1.6);
    this.actor.go(moment, { side: this.actor.x / this.size.width - 0.4, loud: 0.8 });
  }

  private drive({ dt, beat, pace, say }: Moment): void {
    const { road } = this;
    // It stops for whoever wants to cross.
    const gap = this.crossing && this.crossing.kind !== "weed" ? this.crossing.z - this.z : Number.POSITIVE_INFINITY;
    const wish = gap < 60 && gap > 0 ? clamp((gap - 9) / 46) ** 0.6 : 1;
    this.speed += clamp(wish - this.speed, -dt * 0.7, dt * 0.34);
    if (this.speed < 0.02 && wish < 0.05) this.speed = 0;
    // A beat is so many metres; and it is on a whole one when the music is.
    const behind = wrap(beat - this.z / BEAT + 0.5, 1) - 0.5;
    const was = this.z;
    this.z += BEAT * pace * this.speed * dt * (1 + (this.speed > 0.97 ? clamp(behind, -0.25, 0.25) * 0.5 : 0));
    const moved = this.z - was;
    const bend = road.bend(this.z + 14);
    this.heading += road.bend(this.z) * moved;
    this.wet = this.weather(this.z);

    // Who is slower is overtaken, once there is nobody on the other side.
    const slow = this.vehicles.find((car) => !car.comes && car.z > this.z - 9 && car.z - this.z < 42);
    const free = !this.vehicles.some((car) => car.comes && car.z > this.z - 4 && car.z - this.z < 210);
    const beside = slow !== undefined && slow.z - this.z < 9;
    if (slow && (free || this.passing > 0.35 || beside)) this.passing = Math.min(1, this.passing + dt * 0.5);
    else this.passing = Math.max(0, this.passing - dt * 0.42);
    if (slow && !free && this.passing < 0.3 && slow.z - this.z < 24) this.speed = Math.min(this.speed, lerp(0.55, 1, clamp((slow.z - this.z - 12) / 12)));
    const x = lerp(LANE, -LANE, ease(this.passing)) + SEAT + (noise(this.t / 3.1, 5) - 0.5) * 0.16 * this.speed;
    const slide = dt > 0 ? (x - this.x) / dt : 0;
    this.x = x;
    const steer = clamp(bend * 95 + slide * 0.16 + (noise(this.t / 1.7, 6) - 0.5) * 0.1 * this.speed, -1.2, 1.2);
    this.steer += (steer - this.steer) * Math.min(1, dt * 4);

    // What hangs from the mirror goes the other way in a bend.
    const pull = -bend * 60 - slide * 0.05 + (this.speed < 0.9 && this.speed > 0.05 ? 0.12 : 0);
    this.swung += ((pull - this.swing) * 26 - this.swung * 1.5) * Math.min(dt, 0.1);
    this.swing = clamp(this.swing + this.swung * Math.min(dt, 0.1), -1, 1);

    // Lamps go over it, and joints under it, one with every beat.
    const inTunnel = this.bored(this.z);
    const beats = Math.floor(this.z / BEAT);
    const country = road.at(this.z);
    const hour = hourAt(this.at);
    if (beats !== Math.floor(was / BEAT)) {
      if (inTunnel) say("lamp", { loud: 0.35 });
      else if (country.id === "bridge" && road.ramp(this.z) > 0.5) say("joint", { loud: 0.3 });
    }
    if (inTunnel !== this.wasBored) say("whoosh", { loud: inTunnel ? 0.5 : 0.35 });
    this.wasBored = inTunnel;
    const near = wrap(this.z / BEAT, 1);
    const lit = country.rows.some((row) => row.things[0] === "lamp");
    const every = wrap(this.z / BEAT, 2);
    this.flash = inTunnel ? 0.25 + 0.75 * Math.exp(-near * 3.2) : lit ? hour.night * 0.75 * Math.exp(-every * 2.6) : 0;

    if (this.wet > 0.12) {
      const wipe = Math.floor(beat / 2);
      if (wipe !== this.wiped) say("wiper", { loud: 0.22 + this.wet * 0.15, side: wipe % 2 ? 0.3 : -0.3 });
      this.wiped = wipe;
    }
    if (this.blink && Math.floor(beat * 2) !== Math.floor((beat - dt * pace) * 2)) say("tick", { loud: 0.3, step: Math.floor(beat * 2) % 2, side: -0.3 });
  }

  private get blink(): -1 | 0 | 1 {
    if (this.passing <= 0.02 || this.passing >= 0.98) return 0;
    return this.vehicles.some((car) => !car.comes && car.z > this.z - 6 && car.z - this.z < 42) ? -1 : 1;
  }
  private bored(z: number): boolean {
    for (const [from, to] of this.road.tunnels(z - 1, z + 1)) if (z > from && z < to) return true;
    return false;
  }

  private traffic(dt: number, say: Moment["say"]): void {
    const own = BEAT * this.pace;
    for (const car of this.vehicles) {
      // Nobody drives through whoever is on their way over the road.
      const held = this.crossing && this.crossing.kind !== "weed" && (car.comes ? car.z > this.crossing.z + 5 && car.z < this.crossing.z + 45 : car.z < this.crossing.z - 4 && car.z > this.crossing.z - 30);
      if (!held) car.z += car.speed * dt;
      const past = car.z < this.z;
      if (past && !car.passed) say("pass", { loud: car.comes ? 0.65 : 0.35, side: car.comes ? -0.8 : 0.7, step: car.kind });
      car.passed = past;
    }
    this.vehicles = this.vehicles.filter(({ z }) => z > this.z - 180 && z < this.z + 460);
    this.nextCar -= dt;
    this.nextGoes -= dt;
    const roll = (which: number) => hash(Math.floor(this.t * 10), which + this.seed);
    if (this.nextCar < 0) {
      this.nextCar = (this.road.at(this.z + 400).town ? 3 : 7) + roll(1) * 13;
      if (!this.vehicles.some((car) => !car.comes && car.z - this.z < 60 && car.z > this.z)) this.vehicles.push({ comes: true, kind: Math.floor(roll(2) * 4), seed: Math.floor(roll(3) * 8), z: this.z + 420, speed: -own * (0.7 + roll(4) * 0.5), passed: false });
    }
    if (this.nextGoes < 0) {
      this.nextGoes = 34 + roll(5) * 45;
      const kind = Math.floor(roll(6) * 4);
      if (!this.vehicles.some((car) => !car.comes && car.z > this.z)) this.vehicles.push({ comes: false, kind, seed: Math.floor(roll(7) * 8), z: this.z + 300, speed: own * (kind === 3 ? 0.3 : 0.55), passed: false });
    }
  }

  /** Whoever comes over the road, and whoever goes along beside it. */
  private meet(dt: number, say: Moment["say"]): void {
    const { crossing, road } = this;
    this.nextCross -= dt * (this.crossing ? 0 : 1);
    this.nextTrain -= dt * (this.train ? 0 : 1);
    if (crossing) {
      const waiting = crossing.kind === "weed" || crossing.z - this.z < 34;
      if (waiting) crossing.far += dt * (crossing.kind === "weed" ? 1.7 : crossing.kind === "hedgehog" ? 0.85 : 1.1);
      if (crossing.kind !== "weed" && this.speed < 0.1 && !this.hooted) {
        this.hooted = true;
        this.actor.act("hello", 2);
        say(crossing.kind === "ducks" ? "bird" : "hello", { loud: 0.6 });
      }
      if (crossing.far > LONGEST[crossing.kind] || crossing.z < this.z) this.crossing = undefined;
    } else if (this.nextCross < 0) {
      const z = this.z + 125;
      const country = road.at(z);
      const quiet = !this.bored(z) && !this.bored(this.z) && !country.under && country.id !== "bridge" && !country.town && road.number(z) === road.number(this.z) && !this.vehicles.some((car) => !car.comes && car.z > this.z && car.z < z + 30);
      if (quiet) {
        this.hooted = false;
        const round = Math.floor(this.t);
        const kind = country.id === "desert" || country.id === "savanna" ? "weed" : country.id === "tulips" ? "sheep" : CROSSERS[Math.floor(hash(round, this.seed + 90) * CROSSERS.length)]!;
        this.crossing = { z: kind === "weed" ? z - 40 : z, kind, far: 0 };
        this.nextCross = (kind === "weed" ? 40 : 150) + hash(round, this.seed + 91) * 130;
      } else this.nextCross = 4;
    }
    if (this.train) {
      this.train.z += BEAT * this.pace * 1.16 * dt;
      if (this.train.z - this.z > 330 || !this.rails(this.train.z)) this.train = undefined;
    } else if (this.nextTrain < 0) {
      if (this.rails(this.z) && this.rails(this.z + 420)) {
        this.train = { z: this.z - 5, side: hash(Math.floor(this.t), 92) > 0.4 ? -1 : 1 };
        say("whistle", { loud: 0.5, side: this.train.side * 0.7 });
        this.nextTrain = 120 + hash(Math.floor(this.t), 93) * 150;
      } else this.nextTrain = 6;
    }
  }
  /** Whether there is room for a railway beside the road. */
  private rails(z: number): boolean {
    const { id, wall, sea, town, under } = this.road.at(z);
    return !wall && !sea && !town && !under && id !== "garden" && !this.bored(z);
  }

  /** Signs for what is to come. */
  private tell(): void {
    const { road } = this;
    this.signs = this.signs.filter(({ z }) => z > this.z);
    if (this.signed > this.z + 260) return;
    const from = Math.max(this.signed, this.z + 20);
    const to = this.z + 420;
    for (let number = road.number(from); number <= road.number(to); number++) {
      const country = road.country(number);
      const some: Sign[] = [{ z: number * LONG + (country.under ? 95 : 24), text: country.sign, kind: "welcome" }];
      for (const [index, id] of country.sights.entries()) {
        const says = saysOf(id);
        const z = number * LONG + LONG * (0.22 + (index + 0.5) * (0.7 / country.sights.length)) - 150;
        if (says) some.push({ z, text: says, kind: "sight" });
      }
      for (const sign of some) if (sign.z > from && sign.z <= to && !this.bored(sign.z)) this.signs.push(sign);
    }
    this.signed = to;
  }

  paint(field: Field, away: boolean): void {
    const hour = hourAt(this.at);
    const country = this.road.at(this.z);
    const now: Drive = {
      road: this.road, z: this.z, x: this.x, heading: this.heading, t: this.t, day: this.at, hour, seed: this.seed,
      wet: this.wet,
      falls: this.road.ramp(this.z, 120) * (country.falls === "none" ? 0 : 0.5 + noise(this.t / 21, 8) * 0.5),
      vehicles: this.vehicles, signs: this.signs, crossing: this.crossing, train: this.train,
    };
    const { cabin } = this;
    const drop = Math.round(this.drop);
    // No more of the road than there is to be seen over the dashboard.
    this.view.paint(field, now, 1, Math.min(field.height, cabin.ledge + drop + Math.ceil(field.height * 0.03)));
    // One mirror at a time, but both the first time.
    const look = this.looked++;
    if (look % 2 === 0) this.back.paint(this.seen.back, now, -1);
    if ((look % 2 === 1 || look === 0) && this.side && this.seen.side) this.side.paint(this.seen.side, now, -1);
    const inside: Inside = {
      t: this.t, beat: this.beat, hour, steer: this.steer, speed: this.speed, day: this.at, miles: this.miles, blink: this.blink, cards: this.cards, slid: this.slid,
      wet: this.bored(this.z) ? 0 : this.wet, road: this.road, z: this.z, flash: this.flash, away, swing: this.swing,
    };
    cabin.wipe(field, inside, drop);
    cabin.paint(field, inside, this.seen, drop);
    if (!away) {
      const share = hour.share * 0.5 * (1 - this.flash * 0.6);
      this.actor.paint(field, cabin.stand(this.actor.x) + drop, { wash: hour.wash, share });
    }
    cabin.steer(field, inside, drop);
  }
}

export const DRIVE: Scene<"drive"> = {
  id: "drive",
  name: "Are we there yet",
  about: "A road trip from the driver's seat: down to the sea and under it, over the pass, through the city in the rain and a giant's garden.",
  work: "Every step is a mile on the clock, and every file that changes a card behind the visor.",
  begin: (size, glove, seed, day) => new Trip(size, glove, seed, day),
};
