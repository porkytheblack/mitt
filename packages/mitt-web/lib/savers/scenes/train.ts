import { Actor } from "../actor";
import { mouth, rockOf, tunnel, type Stretch } from "../between";
import { clamp, dither, ease, Field, hash, lerp, mix, noise, paint, paints, picture, rough, wrap, type Paint } from "../field";
import { betweenHours, cloud, hourAt, stars, stopsOf, sunAndMoon, type Hour } from "../light";
import { kindAt, Pieces } from "../pieces";
import type { Moment, Scene, Show, Size } from "../scene";
import type { Glove } from "../../mitt/gloves";

import { bridged, hillPiece, HILLS, PIECE, Route, STRETCH, TALL, WINDOW, type Piece } from "./lands";
import { WAYSIDES, WONDERS, type By, type Wayside } from "./wayside";

// The long way round: a train on a line that has no end. The land comes by in
// pieces, made as they come into sight, each after the country the train is in
// by then; there is always something along the way. The glove has the roof to
// itself, and the engine when it likes.

/** How far it is from one thing along the line to the next, and from one weather to another. */
const BETWEEN = 1_450;
const FRONT = 2_300;
/** How long a piece of the rock over a tunnel is, and how long the clouds are before they come round. */
const ROCK = 128;
const LOFT = 512;

/** The tops of clouds seen from above: a strip that can be laid end to end. */
const loft = (seed: number): Field =>
  picture(LOFT, 54, (field) => {
    for (let x = 0; x < LOFT; x++) {
      let high = 0;
      for (const every of [64, 32, 16]) for (let near = -1; near < 2; near++) {
        const cell = Math.floor(x / every) + near;
        const r = every * (0.42 + hash(wrap(cell, LOFT / every), seed + every) * 0.34);
        const dx = x - (cell + 0.5) * every;
        if (Math.abs(dx) < r) high = Math.max(high, Math.sqrt(r * r - dx * dx) * 0.62);
      }
      const top = Math.round(28 - high);
      for (let y = Math.max(0, top); y < 54; y++) field.put(x, y, y - top < 2 ? paint("#ffffff") : dither(x, y) < (y - top) / 26 ? paint("#c4c2e0") : paint("#ecebf8"));
    }
  });

const GREY = paint("#7f8aa0");
const WATER = paints("#2f79b8", "#4b97cf", "#7cc0e4", "#1f5c98");

const FLOWERS = paints("#e8483c", "#ffd23c", "#ff8ab4", "#fff4e6", "#9a5ad0", "#ff8a2c");

const COACH = { long: 118, tall: 34 };
const LIVERY = [paints("#b8402f", "#d9614a", "#8c2c26", "#f2d9a4"), paints("#2f6b5c", "#458c78", "#214d45", "#f2d9a4"), paints("#2f5597", "#4a78bf", "#223d70", "#f5e2b0"), paints("#8a5a2b", "#ad7a42", "#66401f", "#fbe6b8")];
const [STEEL, STEEL_LIGHT, STEEL_DARK, TYRE] = paints("#4c5260", "#8a93a5", "#2f3340", "#20232c") as [Paint, Paint, Paint, Paint];

/** A coach without its wheels: what goes on inside is painted into its windows. */
const coach = (seed: number): Field =>
  picture(COACH.long, COACH.tall, (field) => {
    const [body, light, shade, trim] = LIVERY[seed % LIVERY.length]! as [Paint, Paint, Paint, Paint];
    field.rect(2, 0, COACH.long - 4, 3, STEEL_LIGHT);
    field.rect(0, 3, COACH.long, 2, STEEL);
    field.rect(0, 5, COACH.long, 25, body);
    field.run(0, COACH.long - 1, 5, light);
    field.rect(0, 22, COACH.long, 1, trim);
    field.rect(0, 23, COACH.long, 7, shade);
    field.rect(0, 24, COACH.long, 1, body);
    field.rect(0, 30, COACH.long, 2, STEEL_DARK);
    for (let x = 6; x < COACH.long - 6; x += 5) field.put(x, 28, trim);
    // Vents on the roof, a door at each end.
    for (const x of [22, 54, 86]) field.rect(x, -1, 8, 2, STEEL);
    for (const x of [3, COACH.long - 11]) {
      field.rect(x, 8, 8, 21, shade);
      field.rect(x + 1, 9, 6, 9, WINDOW);
      field.put(x + 6, 20, trim);
    }
  });
/** Where its windows are. */
const PANES = [16, 34, 52, 70, 88] as const;

/** The lowest row of a piece, for the ground between it and the track. */
const FEET = new WeakMap<Piece, Field>();
function footOf(piece: Piece): Field {
  let foot = FEET.get(piece);
  if (!foot) FEET.set(piece, (foot = picture(PIECE, 1, (field) => field.stamp(piece.field, 0, 1 - TALL))));
  return foot;
}

const PEOPLE = paints("#e8b48c", "#8a5a3c", "#f3cba6", "#5d3b2a", "#d39a70");
const CLOTHES = paints("#d9574a", "#4a78bf", "#e8b84a", "#5a9c6c", "#8a63b0", "#ececec");

/** Somebody at a window: reads, sleeps, drinks, or looks out. */
function passenger(field: Field, x: number, y: number, seed: number, t: number): void {
  const kind = hash(seed, 3);
  if (kind < 0.16) return;
  const skin = PEOPLE[Math.floor(hash(seed, 4) * PEOPLE.length)]!;
  const shirt = CLOTHES[Math.floor(hash(seed, 5) * CLOTHES.length)]!;
  const hair = mix(paint("#2c1f1a"), paint("#d9a14a"), hash(seed, 6));
  const nod = kind > 0.75 ? Math.round(Math.sin(t * 0.8 + seed)) : 0;
  field.rect(x + 3, y + 8, 7, 4, shirt);
  field.rect(x + 4, y + 3 + nod, 5, 5, skin);
  field.rect(x + 4, y + 2 + nod, 5, 2, hair);
  field.put(x + 4, y + 4 + nod, hair);
  if (kind < 0.4) {
    field.rect(x + 8, y + 8, 5, 4, paint("#f7f2e4"));
    field.rect(x + 10, y + 8, 1, 4, paint("#c9bfa8"));
  } else if (kind < 0.55) {
    field.rect(x + 10, y + 8, 2, 3, paint("#ffffff"));
    if (Math.sin(t * 2 + seed) > 0) field.put(x + 11, y + 6, paint("#fff4d8"));
  } else field.put(x + 7, y + 5 + nod, paint("#2b1a14"));
}

const ENGINE = 112;
/** The engine, on its way to the right, but for its wheels. */
const engine = picture(ENGINE, 52, (field) => {
  const [body, light, shade, trim] = paints("#25425c", "#3f6b8f", "#172c40", "#e8b84a") as [Paint, Paint, Paint, Paint];
  // The boiler, round in the light.
  for (let row = 0; row < 20; row++) field.run(38, 100, 18 + row, row < 2 ? light : row < 5 ? mix(light, body, 0.5) : row < 14 ? body : shade);
  for (const x of [50, 66, 82]) field.rect(x, 18, 2, 20, trim);
  field.rect(98, 17, 5, 22, STEEL_DARK);
  field.disc(103, 28, 9, STEEL_DARK);
  field.disc(103, 28, 7, STEEL);
  field.disc(104, 28, 3, trim);
  // Chimney, dome, whistle, lamp.
  field.rect(88, 5, 7, 13, STEEL_DARK);
  field.rect(86, 2, 11, 4, STEEL);
  field.rect(86, 2, 11, 1, STEEL_LIGHT);
  field.oval(73, 17, 6, 6, trim);
  field.oval(72, 16, 3, 4, paint("#ffe08a"));
  field.rect(56, 12, 2, 6, trim);
  field.rect(55, 10, 4, 2, paint("#ffe08a"));
  field.rect(99, 10, 6, 7, STEEL);
  field.rect(104, 11, 2, 5, paint("#fff3c0"));
  // The cab, open at the side: that is where the glove goes.
  field.rect(2, 6, 34, 4, trim);
  field.rect(0, 3, 38, 4, body);
  field.rect(0, 3, 38, 1, light);
  field.rect(4, 10, 3, 28, body);
  field.rect(33, 10, 5, 28, body);
  field.rect(4, 28, 34, 12, body);
  field.rect(6, 30, 28, 1, trim);
  field.rect(6, 37, 28, 1, trim);
  field.rect(2, 40, 104, 3, STEEL_DARK);
  // The cowcatcher.
  field.shape([[104, 40], [112, 51], [96, 51], [96, 40]], paint("#b8402f"));
  for (let index = 0; index < 4; index++) field.line(99 + index * 3, 41, 98 + index * 4, 50, paint("#7a2820"));
});

function wheel(field: Field, x: number, y: number, r: number, turn: number, rim: Paint): void {
  field.disc(x, y, r, TYRE);
  field.disc(x, y, r - 1.4, rim);
  field.disc(x, y, r - 2.6, STEEL_DARK);
  for (let spoke = 0; spoke < 3; spoke++) {
    const angle = turn + (spoke * Math.PI) / 3;
    const [dx, dy] = [Math.cos(angle) * (r - 2), Math.sin(angle) * (r - 2)];
    field.line(x - dx, y - dy, x + dx, y + dy, rim);
  }
  field.disc(x, y, 1, STEEL_LIGHT);
}

interface Puff {
  x: number;
  y: number;
  r: number;
  age: number;
  readonly white: boolean;
}
interface Bird {
  readonly x: number;
  readonly y: number;
  readonly from: number;
}

class Train implements Show {
  private t = 0;
  private way: number;
  private speed = 30;
  day: number;
  private readonly route: Route;
  private readonly pieces: Pieces<Piece>;
  private readonly rocks = new Map<string, Field>();
  private readonly lofts: ReadonlyArray<Field>;
  private beat = 0;
  private wet = 0;
  private nextSay = 4;
  private readonly coaches = [0, 1, 2, 3, 4, 5].map(coach);
  private readonly actor: Actor;
  private readonly puffs: Puff[] = [];
  private nextPuff = 0;
  private steps: number | undefined;
  private whistle = 0;
  private birds: Bird | undefined;
  private balloon = 40;
  private nextJoint = 0;
  /** Where the front of the engine is. */
  private readonly nose: number;
  private readonly rail: number;
  private readonly horizon: number;

  constructor(
    private readonly size: Size,
    glove: Glove,
    private readonly seed: number,
    day?: number,
  ) {
    const { width, height } = size;
    this.nose = Math.round(width > 330 ? width * 0.86 : width + 26);
    this.rail = height - 30;
    this.horizon = Math.round(height * 0.6);
    this.day = day ?? 0.5 + hash(seed, 1) * 0.12;
    this.way = (3 + Math.floor(hash(seed, 2) * 200) + 0.3) * STRETCH;
    this.route = new Route(seed);
    // Each is of the land the train is in when it comes into sight.
    const land = (index: number) => this.route.at((index * PIECE - width * 0.5) / 0.3);
    this.pieces = new Pieces((index) => hillPiece(index, land(index), land(index - 1), land(index + 1)), Math.ceil(width / PIECE) + 6);
    this.lofts = [0, 1, 2].map((one) => loft(seed + one));
    const [from, to] = [24, Math.max(60, this.nose - ENGINE - 20)];
    const along = () => from + hash(seed, Math.floor(this.t)) * (to - from);
    const night = () => hourAt(this.day).night > 0.6;
    this.actor = new Actor(
      glove,
      [
        { mood: "drive", for: 5.9, at: this.nose - ENGINE + 21, odds: width > 330 ? 1.6 : 0 },
        { mood: "perch", for: 5.8, at: along, turn: 1, odds: 1.4 },
        { mood: "habit", for: 1, at: along },
        { mood: "glance", for: 2, at: along, odds: 1.5 },
        { mood: "yoyo", for: 5.6, at: along },
        { mood: "wiggle", for: 2, at: along },
        { mood: "read", for: 12, at: along },
        { mood: "sleep", for: 26, at: along, odds: 1.6, when: night },
        { mood: "stretch", for: 1.7, when: () => !night(), odds: 0.7 },
      ],
      { x: width * 0.42, seed },
    );
  }

  get glove() {
    return { x: this.actor.x, y: this.roofAt(this.actor.x) };
  }

  poke(): void {
    this.actor.act("five");
    this.whistle = 1.4;
  }

  private get driving(): boolean {
    return this.actor.x > this.nose - ENGINE + 4;
  }

  /** What it stands on there: the roof of a coach, or the floor of the cab. */
  private roofAt(x: number): number {
    const into = ease(x, this.nose - ENGINE - 6, this.nose - ENGINE + 14);
    return Math.round(lerp(this.rail - COACH.tall - 7, this.rail - 17, into) + this.sway(x));
  }

  private sway(x: number): number {
    return Math.round(Math.sin(this.t * 5 + Math.floor((x - this.nose + ENGINE) / (COACH.long + 6)) * 1.7) * 0.6);
  }

  go(moment: Moment): void {
    const { dt, work, say } = moment;
    this.t = moment.t;
    this.beat = moment.beat;
    this.day += dt / 420;
    this.speed += ((this.driving && this.actor.mood === "drive" ? 52 : 34) - this.speed) * dt * 0.4;
    this.way += this.speed * dt;
    this.actor.go(moment, { side: (this.actor.x / this.size.width) * 1.4 - 0.7 });
    // Every step it finishes, the engine says so.
    if (this.steps !== undefined && work.steps > this.steps && this.whistle < -3) {
      this.whistle = 1.4;
      say("whistle", { loud: 0.5, side: 0.5, step: work.steps % 3 });
    }
    this.steps = work.steps;
    this.whistle -= dt;
    // The wheels over the joints in the rails: two and two, as they go.
    if (moment.beat > this.nextJoint) {
      this.nextJoint = Math.ceil(moment.beat * 2 + 0.01) / 2;
      const at = Math.round(this.nextJoint * 2) % 4;
      if (at < 2) say("joint", { loud: at ? 0.5 : 0.8, side: at ? 0.2 : -0.2 });
    }
    this.nextPuff -= dt;
    if (this.nextPuff < 0) {
      this.nextPuff = 11 / this.speed;
      this.puffs.push({ x: this.nose - 20, y: this.rail - 52, r: 3, age: 0, white: false });
    }
    if (this.whistle > 0 && Math.floor(this.whistle * 14) % 2 === 0) this.puffs.push({ x: this.nose - 55, y: this.rail - 42, r: 1.6, age: 0, white: true });
    for (const puff of this.puffs) {
      puff.age += dt;
      puff.x -= this.speed * dt * (puff.white ? 0.9 : 1.15);
      puff.y -= dt * (puff.white ? 26 : 13 / (1 + puff.age * 0.5));
      puff.r += dt * (puff.white ? 5 : 3.4);
    }
    // The ground is wet a while after, and the sun comes out over it.
    this.wet = this.falling === "rain" && this.front > 0.7 ? 1 : Math.max(0, this.wet - dt / 34);
    this.nextSay -= dt;
    if (this.nextSay < 0) {
      this.nextSay = 5 + hash(this.seed, Math.floor(this.t)) * 6;
      const one = this.along().find(([{ long }, x]) => x < this.size.width * 0.7 && x + long > this.size.width * 0.2);
      if (one) say(one[0].noise, { loud: 0.4, side: clamp((one[1] + one[0].long / 2) / this.size.width - 0.5, -0.6, 0.6), step: Math.floor(this.t) % 5 });
    }
    while (this.puffs.length && this.puffs[0]!.age > 6) this.puffs.shift();
    if (!this.birds && hash(this.seed, Math.floor(this.t / 3)) > 0.93) {
      this.birds = { x: this.size.width + 20, y: 30 + hash(this.seed, Math.floor(this.t)) * 50, from: this.t };
      if (hourAt(this.day).night < 0.4) say("bird", { loud: 0.4, side: 0.7 });
    }
    if (this.birds && this.t - this.birds.from > this.size.width / 26 + 4) this.birds = undefined;
    this.balloon -= dt * 3.2;
    if (this.balloon < -this.size.width * 2.4) this.balloon = this.size.width * 0.6;
  }

  /** What is along the line in sight: which, where it begins on the screen, and its number. */
  private along(): Array<readonly [wayside: Wayside, x: number, index: number]> {
    const found: Array<readonly [Wayside, number, number]> = [];
    const { width } = this.size;
    for (let index = Math.floor((this.way - 1_600) / BETWEEN); index * BETWEEN < this.way + width; index++) {
      const from = index * BETWEEN + 260;
      const land = [0.1, 0.5, 0.9];
      const first = bridged(this.route.at(from + 450)) && hash(index, this.seed + 8) > 0.4 ? WAYSIDES.findIndex(({ id }) => id === "whale") : kindAt(index, WAYSIDES.length, this.seed + 7);
      // What doesn't suit the country is left out, and the next that does comes in its place.
      const wayside = WAYSIDES.map((_, step) => WAYSIDES[(first + step) % WAYSIDES.length]!).find((one) => land.every((share) => one.suits(this.route.at(from + one.long * share - width / 2))));
      if (wayside && from - this.way < width && from + wayside.long + width > this.way) found.push([wayside, Math.round(from - this.way), index]);
    }
    return found;
  }

  /** How hard it rains or snows, or leaves come down. */
  private get front(): number {
    const at = this.way / FRONT;
    const round = Math.floor(at);
    const much = Math.min(1, Math.sin((at - round) * Math.PI) * 2.6);
    const land = this.route.at(this.way);
    const often = land === "snow" || land === "blossom" || land === "autumn" || land === "mushrooms" ? 1 : land === "jungle" ? 0.7 : land === "desert" || land === "clouds" ? 0 : 0.34;
    // It is over by the end of a country, whichever it is.
    const edge = clamp(Math.min(wrap(this.way, STRETCH), STRETCH - wrap(this.way, STRETCH)) / 260);
    return often === 1 ? edge : hash(round, this.seed + 50) < often ? much * edge : 0;
  }

  paint(field: Field, away: boolean): void {
    const { width, height } = field;
    const { t, way, horizon, rail } = this;
    const rain = this.falling === "rain" ? this.front : 0;
    const clear = hourAt(this.day);
    const hour = rain ? betweenHours(clear, { ...clear, sky: clear.sky.map((colour) => mix(colour, GREY, 0.7 * (1 - clear.night * 0.6))) as [Paint, Paint, Paint], air: mix(clear.air, GREY, 0.6), wash: mix(clear.wash, GREY, 0.5), share: Math.max(clear.share, 0.2) }, rain) : clear;
    const by: By = { t, seed: 0, hour, rail, speed: this.speed, beat: this.beat, wash: (colour) => mix(colour, hour.wash, hour.share * 0.8) };
    const along = this.along();
    const under = along.find(([{ id }, x]) => id === "tunnel" && x <= 0 && x + 1_000 >= width);
    if (!under) {
      field.sky(stopsOf(hour), 0, horizon + 6);
      stars(field, t, hour.night, { bottom: horizon, seed: this.seed });
      const light = sunAndMoon(field, this.day, horizon);
      if (this.wet > 0.05 && rain < 0.6 && hour.night < 0.3) this.rainbow(field, this.wet * (1 - rain / 0.6) * (1 - hour.night * 3));
      // Clouds, far ones slower.
      for (let index = 0; index < 7; index++) {
        const deep = 0.3 + (index / 7) * 0.7;
        const span = width + 190;
        const gone = hash(index, 40) * span - way * 0.022 * (0.5 + deep);
        const round = Math.floor(gone / span);
        const x = wrap(gone, span) - 95;
        const [top, body, shade] = [mix(paint("#ffffff"), hour.sky[2], 0.16 + hour.night * 0.6), mix(paint("#ffffff"), hour.sky[1], 0.42 + hour.night * 0.36), mix(hour.sky[1], hour.sky[0], 0.3)];
        cloud(field, x, 24 + hash(index, 41 + round) * horizon * 0.45, 20 + deep * 26, index + this.seed + round * 9, top, body, shade);
      }
      this.air(field, hour.night);
      this.mountains(field, hour);
      this.water(field, light, hour);
      // The hills, piece by piece, and what is lit on them.
      const drift = way * 0.3;
      const far = { wash: mix(hour.air, hour.wash, 0.55), share: clamp(0.14 + hour.share) };
      const y = rail - 12 - TALL + 16;
      const seen = [...this.pieces.between(drift, width, PIECE)];
      for (const [piece, at, index] of seen) {
        const x = Math.round(at);
        if (!bridged(this.route.at((index * PIECE - width * 0.5) / 0.3))) for (let row = 0; row < 16; row++) field.stamp(footOf(piece), x, y + TALL + row, far);
        field.stamp(piece.field, x, y, far);
        for (const { x: tx, y: ty, r, blades, colour } of piece.turns) for (let blade = 0; blade < blades; blade++) {
          const angle = t * (blades === 3 ? 1.1 : 0.6) + index + (blade / blades) * Math.PI * 2;
          const [dx, dy] = [Math.cos(angle), Math.sin(angle)];
          const shade = mix(colour, far.wash, far.share);
          field.line(x + tx, y + ty, x + tx + dx * r, y + ty + dy * r, shade);
          if (blades === 4) for (let step = 5; step < r; step++) field.rect(x + tx + dx * step - dy * 2, y + ty + dy * step + dx * 2, 2, 2, step % 3 ? shade : mix(shade, paint("#7a6a5a"), 0.5));
        }
        if (hour.night > 0.25) for (const [lx, ly, colour] of piece.lamps) if (hash(lx + index, ly >> 2) < hour.night * 1.1) field.put(x + lx, y + ly, colour);
      }
      for (let index = Math.floor((drift - 120) / (PIECE * 4)); index * PIECE * 4 < drift + width + 120; index++) {
        const at = index * PIECE * 4 + 80;
        const land = this.route.at((at - width * 0.5) / 0.3);
        if (bridged(land) || land === "city" || land === "village" || at - drift > width + 120) continue;
        WONDERS[kindAt(index, WONDERS.length, this.seed + 3)]!(field, Math.round(at - drift), y + this.pieces.at(index * 4).top(80) + 3, { t, seed: index, hour });
      }
      for (const [{ behind }, x, index] of along) if (behind && ["balloons", "walkers", "airship", "whale"].includes(WAYSIDES.find((one) => one.behind === behind)!.id)) behind(field, x, { ...by, seed: index });
      this.nearby(field, hour);
      for (const [{ id, behind }, x, index] of along) if (id === "station" || id === "viaduct" || id === "crossing") behind?.(field, x, { ...by, seed: index });
    }
    for (const [{ id, long }, x, index] of along) if (id === "tunnel") this.under(field, x, long, index, hour);
    this.track(field, hour);
    this.train(field, under ? { ...hour, wash: paint("#241c30"), share: 0.24, night: 1 } : hour, away);
    if (under) return;
    for (const [{ before }, x, index] of along) before?.(field, x, { ...by, seed: index });
    if (!along.some(([{ before, id }]) => before || id === "tunnel")) this.close(field, hour);
    const hill = along.find(([{ id }]) => id === "tunnel");
    this.falls(field, height, hill ? [hill[1], hill[1] + hill[0].long] : [0, 0]);
  }

  /** Through the hill: cut open, so that one sees what is in it. */
  private under(field: Field, x: number, long: number, index: number, hour: Hour): void {
    if (x > field.width + 40 || x + long < -40) return;
    const view: Stretch = { from: x, to: x + long, before: undefined, after: undefined, t: this.t, seed: this.seed + index, hour };
    tunnel(field, view, this.rail);
    for (let part = 0; part * ROCK < long; part++) {
      const at = x + part * ROCK;
      if (at > field.width || at + ROCK < 0) continue;
      const key = `${index} ${part}`;
      let rock = this.rocks.get(key);
      if (!rock) {
        rock = picture(ROCK, field.height, (into) => rockOf(into, { ...view, from: -part * ROCK, to: long - part * ROCK }, this.rail));
        this.rocks.set(key, rock);
        if (this.rocks.size > Math.ceil(this.size.width / ROCK) + 4) this.rocks.delete(this.rocks.keys().next().value!);
      }
      field.stamp(rock, at, 0);
    }
    mouth(field, x, this.seed + index, 1);
    mouth(field, x + long, this.seed + index + 1, -1);
  }

  private rainbow(field: Field, much: number): void {
    const inks = paints("#ff6a6a", "#ffb04a", "#ffe86a", "#7ae08a", "#6ab8ff", "#a88aff");
    const [cx, cy, r] = [field.width * 0.62, this.horizon + 30, Math.min(field.width * 0.42, this.horizon * 0.96)];
    for (let y = 0; y < this.horizon + 8; y++) for (const side of [-1, 1]) for (let ring = 0; ring < 12; ring++) {
      const out = r - ring;
      if (Math.abs(cy - y) >= out) continue;
      const x = Math.round(cx + side * Math.sqrt(out * out - (cy - y) ** 2));
      if (dither(x, y) < 0.8) field.tint(x, y, inks[ring >> 1]!, 0.42 * clamp(much));
    }
  }

  /** A balloon, and birds on their way south. */
  private air(field: Field, night: number): void {
    const [x, y] = [this.balloon + field.width * 0.5, 52 + Math.sin(this.t * 0.24) * 7];
    const [red, cream, shade] = paints("#e8604a", "#fff0cf", "#b8402f") as [Paint, Paint, Paint];
    if (x > -20 && x < field.width + 20) {
      for (let row = -12; row <= 11; row++) {
        const half = row < 4 ? 12 * Math.sqrt(1 - (row * row) / 150) : 12 * Math.sqrt(1 - 16 / 150) * (1 - (row - 4) / 9.5);
        for (let dx = -Math.floor(half); dx <= half; dx++) {
          const gore = Math.floor(((dx / (half + 0.5)) * 0.5 + 0.5) * 6);
          const colour = gore % 2 ? cream : dx > half * 0.4 ? shade : red;
          field.put(x + dx, y + row, mix(colour, paint("#1a2150"), night * 0.45));
        }
      }
      field.line(x - 3, y + 11, x - 2, y + 17, paint("#6b4a34"));
      field.line(x + 3, y + 11, x + 2, y + 17, paint("#6b4a34"));
      field.rect(x - 3, y + 17, 7, 4, paint("#a06a3c"));
      if (Math.sin(this.t * 3) > 0.4) field.glow(x, y + 10, 16, paint("#ffcf6a"), 0.7);
    }
    if (this.birds) {
      const from = this.birds.x - (this.t - this.birds.from) * 26;
      for (let index = 0; index < 9; index++) {
        const arm = index === 0 ? 0 : Math.ceil(index / 2);
        const [bx, by] = [from + arm * 8, this.birds.y + arm * (index % 2 ? 4 : -3) + Math.sin(this.t + index) * 1.5];
        const up = Math.sin(this.t * 9 + index) > 0 ? -1 : 1;
        const colour = paint("#3a3350");
        field.put(bx, by, colour);
        field.put(bx - 1, by + up, colour);
        field.put(bx + 1, by + up, colour);
        field.put(bx + 2, by + up, colour);
      }
    }
  }

  private mountains(field: Field, hour: Hour): void {
    for (const [layer, deep] of [[0.035, 0.68], [0.08, 0.46]] as const) {
      const drift = this.way * layer;
      const here = this.way / STRETCH;
      const [a, b] = [HILLS[this.route.at(this.way - STRETCH / 2)], HILLS[this.route.at(this.way + STRETCH / 2)]];
      const share = ease(wrap(here + 0.5, 1), 0.2, 0.8);
      const far = lerp(a.far, b.far, share) * (layer < 0.05 ? 1.25 : 0.8);
      const [bright, body, shade] = [mix(a.light, b.light, share), mix(a.body, b.body, share), mix(a.shade, b.shade, share)].map((colour) => mix(mix(colour, hour.wash, hour.share * 0.8), hour.air, deep)) as [Paint, Paint, Paint];
      const snow = mix(mix(paint("#ffffff"), hour.wash, hour.share * 0.7), hour.air, deep * 0.6);
      const height = (x: number) => 6 + far * (1 - Math.abs(((x / 63 + noise(x / 90, 5) * 1.4) % 1) * 2 - 1) * 0.55) * (0.5 + rough(x / 58, layer * 100) * 0.95);
      for (let x = 0; x < field.width; x++) {
        const at = x + drift;
        const top = height(at);
        const slope = height(at + 2) - height(at - 2);
        const from = Math.round(this.horizon + 8 - top);
        for (let y = from; y < this.horizon + 26; y++) {
          const down = y - from;
          const crag = noise(at / 5 + down / 7, 11);
          const white = far > 44 && down < (top - 38) * 0.6 + crag * 11;
          field.put(x, y, white ? (slope > 0 ? snow : mix(snow, shade, 0.42)) : slope + crag * 1.6 - 0.8 > 0.4 ? (down < 3 ? bright : body) : shade);
        }
      }
    }
  }

  /** How far the clouds have come up under the line, 0 to 1: it climbs to them, and down again. */
  private get above(): number {
    const [here, next] = [this.route.at(this.way), this.route.at(this.way + 400)];
    const into = wrap(this.way, STRETCH);
    if (here === "clouds") return next === "clouds" ? 1 : ease(STRETCH - into, 0, 400);
    return next === "clouds" ? ease(into, STRETCH - 400, STRETCH) : 0;
  }

  /** The sea, or a lake in the valley: the light lies on it. */
  private water(field: Field, light: { x: number }, hour: Hour): void {
    const top = this.horizon + 6;
    const over = this.above;
    const tint = (colour: Paint) => mix(mix(colour, hour.sky[1], 0.35), hour.wash, hour.share * 0.75);
    const [body, bright, glint, deep] = WATER.map(tint) as [Paint, Paint, Paint, Paint];
    field.sky([{ at: 0, paint: mix(bright, hour.sky[2], 0.4) }, { at: 0.35, paint: body }, { at: 1, paint: deep }], top, field.height, 14);
    for (let y = top; y < field.height; y += 2) {
      const near = (y - top) / (field.height - top);
      for (let index = 0; index < 11; index++) {
        const long = 3 + near * 13;
        const x = wrap(hash(index, y) * (field.width + 60) - this.way * (0.05 + near * 0.4), field.width + 60) - 30;
        if (Math.sin(this.t * 1.4 + index * 2 + y) > 0) field.run(x, x + long, y, index % 4 ? bright : glint);
      }
      const wide = 4 + near * 17;
      for (let index = 0; index < 4; index++) if (hash(index + Math.floor(this.t * 5), y) > 0.42) {
        const x = light.x + (hash(index, y + Math.floor(this.t * 5)) - 0.5) * wide * 2;
        field.run(x, x + 1 + near * 5, y, mix(paint("#fff3cf"), glint, 0.2 + hour.night * 0.2));
      }
    }
    if (over) {
      const pale = { wash: mix(hour.sky[1], hour.wash, 0.5), share: 0.1 + hour.night * 0.6 + hour.share * 0.5 };
      for (let layer = 0; layer < 5; layer++) {
        const y = top - 20 + layer * 21 + (1 - over) * 130;
        const strip = this.lofts[layer % 3]!;
        for (let x = -wrap(this.way * (0.06 + layer * 0.1) + layer * 170 + this.t * 2, LOFT); x < field.width; x += LOFT) field.stamp(strip, x, y, { ...pale, share: pale.share * (1 - layer * 0.1) });
      }
      if (over > 0.9) field.rect(0, top + 118, field.width, field.height, mix(paint("#dcdaf0"), pale.wash, pale.share));
    }
    // Sails, and a lighthouse that looks round at night.
    if (this.route.at(this.way) !== "sea" && this.route.at(this.way + 200) !== "sea") return;
    for (let index = 0; index < 4; index++) {
      const x = wrap(hash(index, 60) * 700 - this.way * (0.1 + index * 0.03), field.width + 80) - 40;
      const y = top + 8 + index * 9;
      const big = 5 + index * 3;
      field.shape([[x, y - big * 2.1], [x + big, y - 2], [x, y - 2]], tint(paint("#fffaf0")));
      field.shape([[x - 1, y - big * 1.7], [x - 1, y - 2], [x - big * 0.7, y - 2]], tint(paint("#f2b5a0")));
      field.shape([[x - big, y - 1], [x + big * 1.1, y - 1], [x + big * 0.7, y + big * 0.35], [x - big * 0.7, y + big * 0.35]], tint(paint("#7a4a34")));
    }
    const x = wrap(field.width * 0.9 - this.way * 0.12, field.width * 3) - 30;
    for (let row = 0; row < 12; row++) field.run(x - 16 - row * 1.3 + hash(row, 3) * 4, x + 16 + row * 1.2, top + 6 + row, tint(row < 3 ? paint("#9c948a") : paint("#6d6866")));
    for (let row = 0; row < 34; row++) field.run(x - 3 - row / 12, x + 3 + row / 12, top - 28 + row, tint(Math.floor(row / 7) % 2 ? paint("#d8483a") : paint("#fbf4e6")));
    field.rect(x - 4, top - 35, 9, 7, tint(paint("#3b4254")));
    field.rect(x - 2, top - 34, 5, 5, paint("#ffeeb0"));
    field.shape([[x - 5, top - 35], [x + 6, top - 35], [x + 0.5, top - 41]], tint(paint("#b8402f")));
    if (hour.night > 0.2) {
      const angle = this.t * 0.9;
      const reach = Math.cos(angle) * field.width * 0.7;
      const half = 2 + Math.abs(Math.sin(angle)) * 3;
      for (let step = 0; step < Math.abs(reach); step++) for (let row = -half - step * 0.05; row <= half + step * 0.05; row++) if ((step + Math.round(row)) % 2 === 0) field.tint(x + Math.sign(reach) * step, top - 32 + row, paint("#fff3c0"), 0.42 * hour.night * (1 - step / Math.abs(reach)));
      field.glow(x, top - 32, 16, paint("#fff3c0"), 0.7);
    }
  }

  /** Bank, fences and poles beside the track; over the water, a bridge. */
  private nearby(field: Field, hour: Hour): void {
    const drift = Math.floor(this.way);
    const wash = (colour: Paint) => mix(colour, hour.wash, hour.share * 0.9);
    const { rail } = this;
    const stone = paints("#a99c8e", "#c8bba9", "#7e7369").map(wash) as [Paint, Paint, Paint];
    for (let x = 0; x < field.width; x++) {
      const at = x + drift;
      const here = this.route.at(at - field.width / 2);
      const ragged = this.route.at(at - field.width / 2 + (hash(at, 90) - 0.5) * 22);
      const land = bridged(here) || bridged(ragged) ? here : ragged;
      if (bridged(land)) {
        // Arch after arch, with the water showing through.
        const across = wrap(at, 58);
        const arch = Math.sqrt(Math.max(0, 1 - ((across - 29) / 23) ** 2)) * 17;
        const under = rail + 9 + (17 - arch);
        for (let y = rail + 2; y < field.height; y++) if (across < 6 || across > 52 || y < under) field.put(x, y, y < rail + 4 ? stone[1] : (y + (Math.floor(at / 7) % 2) * 2) % 5 === 0 || (across + Math.floor(y / 5) * 4) % 9 === 0 ? stone[2] : y > under - 2 && across >= 6 && across <= 52 ? stone[1] : stone[0]);
        continue;
      }
      const style = HILLS[land];
      const top = Math.round(rail - 3 + rough(at / 23, 31) * 6);
      const [ground, tuft, bright] = [wash(style.ground), wash(style.tuft), wash(style.light)];
      for (let y = top; y < field.height; y++) field.put(x, y, y - top < 1 ? bright : hash(at, y) > 0.8 ? tuft : ground);
      if (hash(at, 8) > 0.72) field.rect(x, top - 1 - Math.floor(hash(at, 9) * 3), 1, 3, hash(at, 10) > 0.5 ? bright : tuft);
      // What grows right by the line.
      if (land === "tulips" && hash(at, 12) > 0.6) field.rect(x, top - 4 - hash(at, 14) * 3, 2, 3, wash(FLOWERS[Math.floor(at / 31 + hash(Math.floor(at / 31), 3) * 5) % 6]!));
      if (land === "mushrooms" && hash(at, 12) > 0.95) {
        field.rect(x, top - 4, 1, 5, wash(paint("#f0e4d0")));
        field.run(x - 2, x + 2, top - 5, wash(FLOWERS[at % 6]!));
        field.run(x - 1, x + 1, top - 6, wash(FLOWERS[at % 6]!));
        if (hour.night > 0.3) field.glow(x, top - 5, 8, FLOWERS[at % 6]!, 0.5);
      }
      if (land === "jungle" && hash(at, 12) > 0.9) for (const lean of [-6, -3, 0, 3, 6]) field.line(x, top + 1, x + lean, top - 9 + Math.abs(lean), wash(lean % 2 ? paint("#3f9a52") : paint("#6ac060")));
      if (land === "autumn" && hash(at, 12) > 0.982) field.oval(x, top - 1, 3, 2, wash(paint("#f08a2c")));
      if (land === "desert" && hash(at, 12) > 0.988) {
        field.rect(x, top - 12, 3, 13, wash(paint("#5c8a4c")));
        field.rect(x - 3, top - 8, 3, 2, wash(paint("#5c8a4c")));
        field.rect(x - 3, top - 11, 2, 4, wash(paint("#5c8a4c")));
      }
      if ((land === "meadow" || land === "blossom") && hash(at, 12) > 0.965) field.rect(x, top - 3, 2, 2, wash([paint("#fff4f0"), paint("#ffd34d"), paint("#e8604a"), paint("#b48af0")][Math.floor(hash(at, 13) * 4)]!));
      if ((land === "meadow" || land === "village") && wrap(at, 12) < 2) field.rect(x, top - 7, 1, 8, wash(paint("#d9c4a0")));
      if ((land === "meadow" || land === "village") && wrap(at, 200) < 150) {
        field.put(x, top - 5, wash(paint("#c3ab86")));
        field.put(x, top - 2, wash(paint("#c3ab86")));
      }
    }
    // The poles, and the wire that hangs from one to the next.
    const pole = wash(paint("#5d4636"));
    for (let index = Math.floor(drift / 118); index * 118 < drift + field.width + 118; index++) {
      const x = index * 118 - drift;
      field.rect(x, rail - 70, 2, 72, pole);
      field.rect(x - 7, rail - 66, 16, 2, pole);
      for (const dx of [-6, 1, 8]) field.put(x + dx, rail - 67, wash(paint("#cfe5ea")));
      for (let step = 0; step < 118; step++) {
        const sag = Math.sin((step / 118) * Math.PI) * 9;
        field.tint(x + 1 + step, rail - 67 + sag, pole, 0.75);
        field.tint(x + 8 + step, rail - 64 + sag * 1.05, pole, 0.55);
      }
      // Somebody sits on it.
      if (hash(index, 4) > 0.6) for (let bird = 0; bird < 3; bird++) {
        const step = 34 + bird * 9 + Math.floor(hash(index, bird) * 5);
        const y = Math.round(rail - 67 + Math.sin((step / 118) * Math.PI) * 9);
        field.rect(x + step, y - 3, 3, 2, wash(paint("#33304a")));
        field.put(x + step + 2, y - 4, wash(paint("#33304a")));
      }
    }
  }

  private track(field: Field, hour: Hour): void {
    const { rail } = this;
    const wash = (colour: Paint) => mix(colour, hour.wash, hour.share * 0.85);
    const drift = Math.floor(this.way);
    for (let x = 0; x < field.width; x++) {
      for (let y = rail + 1; y < rail + 7; y++) field.put(x, y, wash(hash(x + drift, y) > 0.5 ? paint("#8d8378") : paint("#6d655f")));
      if (wrap(x + drift, 9) < 5) field.rect(x, rail + 1, 1, 3, wash(paint("#5a4032")));
    }
    field.run(0, field.width, rail, wash(paint("#d9dee6")));
    field.run(0, field.width, rail + 1, wash(paint("#6b7180")));
  }

  private train(field: Field, hour: Hour, away: boolean): void {
    const { rail, nose, t, actor } = this;
    const turn = this.way / 5;
    const wash = { wash: hour.wash, share: hour.share * 0.62 };
    const dark = (colour: Paint) => mix(colour, hour.wash, hour.share * 0.62);
    for (const puff of this.puffs) {
      if (puff.white) continue;
      const share = clamp(1 - puff.age / 6);
      const colour = mix(mix(paint("#f7f3ee"), hour.sky[2], 0.3), hour.wash, hour.share * 0.75);
      for (let row = -Math.floor(puff.r); row <= puff.r; row++) {
        const half = Math.sqrt(puff.r * puff.r - row * row);
        const bright = row < -puff.r * 0.2 ? mix(colour, paint("#ffffff"), 0.4) : colour;
        for (let x = Math.floor(puff.x - half); x <= puff.x + half; x++) if (dither(x, Math.round(puff.y) + row) < share * 1.3 - 0.1) field.tint(x, puff.y + row, bright, 0.2 + share * 0.5);
      }
    }
    const lit = clamp(hour.night * 1.4);
    let index = 0;
    for (let x = nose - ENGINE - COACH.long - 5; x > -COACH.long; x -= COACH.long + 6, index++) {
      const y = rail - COACH.tall - 7 + this.sway(x + 10);
      field.rect(x + COACH.long, rail - 12, 6, 3, dark(STEEL_DARK));
      field.stamp(this.coaches[(index + this.seed) % this.coaches.length]!, x, y, wash);
      for (const [pane, at] of PANES.entries()) {
        const seed = index * 10 + pane + this.seed;
        const inside = mix(mix(paint("#6d86a4"), paint("#b9d4e8"), 0.3), hour.wash, hour.share * 0.5);
        field.rect(x + at - 1, y + 7, 16, 14, dark(paint("#f2d9a4")));
        field.rect(x + at, y + 8, 14, 12, mix(inside, paint("#ffdc8a"), lit));
        field.rect(x + at, y + 8, 14, 2, mix(inside, paint("#fff0c0"), lit));
        passenger(field, x + at, y + 8, seed, t);
        if (hash(seed, 9) > 0.7) field.rect(x + at, y + 8, 4, 12, dark(paint("#b04a44")));
        if (lit > 0.3) field.glow(x + at + 7, rail + 7, 13, paint("#ffcf6a"), 0.32 * lit, 0.45);
      }
      for (const bogie of [18, COACH.long - 30]) {
        field.rect(x + bogie - 4, rail - 9, 24, 4, dark(STEEL_DARK));
        wheel(field, x + bogie, rail - 5, 5, turn, dark(STEEL_LIGHT));
        wheel(field, x + bogie + 14, rail - 5, 5, turn + 0.5, dark(STEEL_LIGHT));
      }
    }
    // The engine, with the glove at the wheel of it or not.
    const [ex, ey] = [nose - ENGINE, rail - 51 + this.sway(nose)];
    field.rect(ex + 6, ey + 9, 28, 20, dark(paint("#1c2733")));
    if (lit > 0.1) field.glow(ex + 20, ey + 24, 24, paint("#ff9d4c"), 0.55 * lit);
    if (!away && this.driving) actor.paint(field, this.roofAt(actor.x), { ...wash, share: hour.share * 0.2 });
    field.stamp(engine, ex, ey, wash);
    for (const [at, r] of [[16, 6], [44, 9], [64, 9], [84, 9]] as const) wheel(field, ex + at, rail - r, r, turn * (5 / r), dark(paint("#c0392f")));
    const [rx, ry] = [Math.cos(turn * 0.55) * 5, Math.sin(turn * 0.55) * 5];
    field.line(ex + 44 + rx, rail - 9 + ry, ex + 84 + rx, rail - 9 + ry, dark(STEEL_LIGHT), 2);
    field.line(ex + 84 + rx, rail - 9 + ry, ex + 100, rail - 9, dark(STEEL_LIGHT));
    field.rect(ex + 94, rail - 12, 11, 6, dark(STEEL));
    if (hour.night > 0.15) {
      field.glow(ex + 106, ey + 13, 15, paint("#fff3c0"), 0.8 * hour.night);
      for (let step = 0; step < field.width - ex - 106; step++) for (let row = -2 - step * 0.16; row <= 2 + step * 0.3; row++) if ((step + Math.round(row)) % 2 === 0) field.tint(ex + 106 + step, ey + 13 + row, paint("#fff0b8"), 0.34 * hour.night);
    }
    for (const puff of this.puffs) if (puff.white) field.glow(puff.x, puff.y, puff.r + 2, paint("#ffffff"), clamp(1.1 - puff.age));
    if (!away && !this.driving) actor.paint(field, this.roofAt(actor.x), { wash: hour.wash, share: hour.share * 0.42 });
  }

  /** What goes by right in front of you, too fast to see. */
  private close(field: Field, hour: Hour): void {
    const drift = this.way * 1.9;
    const land = this.route.at(this.way);
    if (bridged(land) || land === "city") return;
    const [body, bright] = [mix(HILLS[land].shade, hour.wash, clamp(hour.share + 0.25)), mix(HILLS[land].body, hour.wash, clamp(hour.share + 0.15))];
    for (let index = Math.floor(drift / 96); index * 96 < drift + field.width + 60; index++) {
      if (hash(index, 50) < 0.35) continue;
      const x = index * 96 - drift + hash(index, 51) * 50;
      for (let blade = 0; blade < 15; blade++) {
        const [at, tall] = [x + blade * 3 + hash(index, blade) * 4, 7 + hash(index + 9, blade) * 14 * Math.sin(((blade + 1) / 16) * Math.PI)];
        field.line(at, field.height, at + 3 + hash(blade, index) * 3, field.height - tall, blade % 3 ? body : bright, 2);
      }
    }
  }

  /** What comes down here when something does. */
  private get falling(): "snow" | "rain" | "petals" | "leaves" | "lights" {
    const land = this.route.at(this.way);
    return land === "snow" ? "snow" : land === "blossom" ? "petals" : land === "autumn" ? "leaves" : land === "mushrooms" ? "lights" : "rain";
  }
  private falls(field: Field, height: number, [from, to]: readonly [number, number]): void {
    const { falling, front, t, way } = this;
    if (front <= 0) return;
    const many = Math.round((({ snow: 150, rain: 170, petals: 70, leaves: 54, lights: 46 }[falling] * field.width) / 480) * front);
    const inks = { snow: paints("#ffffff"), rain: paints("#d6e6ff"), petals: paints("#ffc4d8", "#ffe2ec", "#ff9abc"), leaves: paints("#f08a3c", "#d8503a", "#f0c04a"), lights: paints("#a5ffd0", "#ffe27a", "#8ae4ff") }[falling];
    for (let index = 0; index < many; index++) {
      const deep = 0.4 + hash(index, 70) * 0.6;
      const colour = inks[index % inks.length]!;
      if (falling === "rain") {
        const y = wrap(hash(index, 72) * height + t * 260 * deep, height + 20) - 10;
        const x = wrap(hash(index, 71) * field.width - way * deep * 0.7 - y * 0.3, field.width);
        if (x < from || x > to) for (let step = 0; step < 4 + deep * 5; step++) field.tint(x - step * 0.34, y + step, colour, 0.2 + deep * 0.22);
        continue;
      }
      const down = { snow: 17, petals: 15, leaves: 24, lights: -7 }[falling];
      const x = wrap(hash(index, 71) * field.width - way * deep * 0.9 + Math.sin(t * (falling === "snow" ? 1 : 1.7) + index) * (falling === "snow" ? 5 : 11), field.width);
      const y = wrap(hash(index, 72) * height + t * down * deep, height);
      if (x > from && x < to) continue;
      if (falling === "lights") {
        if (Math.sin(t * 1.3 + index * 2) < -0.3) continue;
        field.put(x, y, colour);
        field.glow(x, y, 6, colour, 0.5);
      } else {
        field.tint(x, y, colour, 0.4 + deep * 0.5);
        if (deep > (falling === "snow" ? 0.86 : 0.6)) field.tint(x + 1, y + (falling !== "snow" && Math.sin(t * 5 + index) > 0 ? 1 : 0), colour, 0.75);
      }
    }
  }
}

export const TRAIN: Scene<"train"> = {
  id: "train",
  name: "The long way round",
  about: "A steam train through country after country, over the sea and over the clouds, on a line nobody has reached the end of.",
  work: "The whistle goes for every step that is done.",
  begin: (size, glove, seed, day) => new Train(size, glove, seed, day),
};
