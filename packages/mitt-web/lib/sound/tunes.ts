import { clamp, dice, lerp } from "../savers/field";

// Writes the music, bar by bar, for as long as somebody listens. It is one
// piece and has no parts: nothing in it ever changes all at once. Players come
// in and go out one at a time, softly, a chord of the round is exchanged for
// another, a tune is turned over, handed on and minutes later remembered. The
// key wanders, and every time there is a way that leads there. Notes only, no
// sound: see band.ts for who plays them.

export type Mode = "major" | "minor" | "dorian" | "lydian";
export type Tone = "bells" | "flute" | "kalimba" | "horn" | "glass" | "box" | "guitar" | "vibes";

/** How the music is for one of the scenes. */
export interface Manner {
  /** Where it begins; from there on it goes where it likes. */
  readonly key: number;
  readonly modes: ReadonlyArray<Mode>;
  /** Beats a minute. */
  readonly tempo: number;
  /** Who sings, and who goes up and down under that. */
  readonly leads: ReadonlyArray<Tone>;
  readonly arps: ReadonlyArray<Tone>;
  /** How much of it there is, 0 to 1. */
  readonly busy: number;
  /** How late the second of two short notes is: 0.5 is not at all. */
  readonly swing: number;
}

const SCALES: Readonly<Record<Mode, ReadonlyArray<number>>> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
};
/** From each step of the scale, where to next. Those that aren't there sound of nothing much. */
const GOES: Readonly<Record<Mode, Readonly<Record<number, ReadonlyArray<number>>>>> = {
  major: { 0: [5, 3, 1, 2], 1: [4, 4, 3, 2], 2: [5, 3, 5], 3: [4, 2, 0, 1], 4: [0, 5, 2, 0], 5: [1, 3, 4, 2] },
  minor: { 0: [3, 5, 6, 2], 2: [5, 3, 6], 3: [4, 6, 0, 2], 4: [0, 5], 5: [6, 2, 3, 0], 6: [0, 2, 5] },
  dorian: { 0: [3, 6, 2, 1], 1: [3, 0, 4], 2: [3, 6, 1], 3: [0, 0, 6, 1], 4: [0, 3], 6: [3, 0, 2] },
  lydian: { 0: [1, 4, 5, 2], 1: [0, 4, 6], 2: [5, 1], 4: [0, 1, 5], 5: [1, 0, 4], 6: [2, 4] },
};

export interface Chord {
  /** The lowest, 0 to 11. */
  readonly root: number;
  /** Root, third, fifth, seventh and mostly a ninth: 0 to 11 each. */
  readonly tones: ReadonlyArray<number>;
  /** What a tune may use over it: nothing that rubs. */
  readonly tune: ReadonlyArray<number>;
}

const mod = (value: number, by = 12): number => ((value % by) + by) % by;

export function chordOn(key: number, mode: Mode, step: number): Chord {
  const scale = SCALES[mode];
  const at = (index: number) => scale[mod(index, 7)]! + 12 * Math.floor(index / 7);
  const root = at(step);
  const stack = [0, 2, 4, 6, 8].map((third) => at(step + third) - root).filter((interval) => interval !== 13);
  const tones = stack.map((interval) => mod(key + root + interval));
  const all = scale.map((semitone) => mod(key + semitone));
  return { root: mod(key + root), tones, tune: all.filter((note) => tones.includes(note) || !tones.includes(mod(note - 1))) };
}

/** The one that wants to go home to `key`: on its fifth, with the note that leads there. */
function dominant(key: number, mode: Mode): Chord {
  const dark = mode === "minor" || mode === "dorian";
  const root = mod(key + 7);
  const tones = [0, 4, 7, 10, ...(dark ? [] : [14])].map((interval) => mod(root + interval));
  const scale = (dark ? [0, 2, 3, 5, 7, 8, 11] : SCALES.major).map((semitone) => mod(key + semitone));
  return { root, tones, tune: scale.filter((note) => tones.includes(note) || !tones.includes(mod(note - 1))) };
}
/** Out of another drawer: the fourth gone dark, or the step under home. Both go home. */
function borrowed(key: number, which: 0 | 1): Chord {
  const root = mod(key + (which ? 10 : 5));
  const tones = (which ? [0, 4, 7, 10, 14] : [0, 3, 7, 9, 14]).map((interval) => mod(root + interval));
  return { root, tones, tune: [...new Set([...tones, mod(root + (which ? 9 : 5))])].sort((a, b) => a - b) };
}

export type Voice = "keys" | "pad" | "strings" | "bass" | "arp" | "lead" | "answer";
export type Drum = "kick" | "snare" | "rim" | "hat" | "open" | "shaker";
export interface Note {
  readonly voice: Voice;
  /** What it is played on, where there is a choice. */
  readonly by?: Tone;
  /** Beats from the start of the bar, and how many it lasts. */
  readonly at: number;
  readonly long: number;
  /** 60 is the middle C. */
  readonly pitch: number;
  readonly loud: number;
}
export interface Hit {
  readonly drum: Drum;
  readonly at: number;
  readonly loud: number;
}
export interface Bar {
  readonly chord: Chord;
  readonly notes: ReadonlyArray<Note>;
  readonly hits: ReadonlyArray<Hit>;
}

interface Motif {
  /** When in the bar, and how long. */
  readonly when: ReadonlyArray<readonly [at: number, long: number]>;
  /** So many steps up or down from the one before. */
  readonly steps: ReadonlyArray<number>;
}
/** Somebody who sings, on something, about so high. */
interface Singer {
  readonly by: Tone;
  high: number;
  last: number;
}

export type Player = "keys" | "pad" | "strings" | "arp" | "bass" | "beat" | "hats" | "lead" | "answer";
interface Seat {
  on: boolean;
  /** How much of them is heard, 0 to 1: nobody just begins. */
  much: number;
  /** Bars since they came or went. */
  bars: number;
}
/** How much must be going on for each to want to join. */
const WANTS: Readonly<Record<Player, number>> = { pad: 0, keys: 0, strings: 0, arp: 0, lead: 0, bass: 0.18, hats: 0.3, beat: 0.36, answer: 0.32 };
/** Who plays while it is under way from one place to another. */
const TRAVELLERS: ReadonlyArray<Player> = ["pad", "strings", "arp"];
/** What becomes of four bars of a tune: itself, itself seen otherwise, what goes with it, the end of it, or nothing. */
const LINES: ReadonlyArray<ReadonlyArray<"a" | "other" | "b" | "end" | undefined>> = [
  ["a", "b", "other", undefined],
  ["a", undefined, "other", "end"],
  ["a", "other", "b", undefined],
  [undefined, "a", undefined, "b"],
  ["a", undefined, undefined, "end"],
  ["a", "other", "other", "end"],
  ["b", undefined, "a", undefined],
];
/** When the chords are struck, in a bar. */
const COMPS: ReadonlyArray<ReadonlyArray<readonly [at: number, long: number]>> = [
  [[0, 3.6]],
  [[0, 1.4], [1.5, 2.3]],
  [[0, 2.4], [2.5, 1.4]],
  [[0.5, 1], [2, 1.8]],
  [[0, 0.9], [1.5, 0.9], [3, 0.9]],
  [[0, 1.4], [2.75, 1.2]],
  [[0, 0.5], [0.75, 1.9], [3.5, 0.5]],
];
const BASSES: ReadonlyArray<ReadonlyArray<readonly [at: number, long: number, what: "root" | "fifth" | "octave" | "next"]>> = [
  [[0, 2.6, "root"], [3, 0.9, "fifth"]],
  [[0, 1.4, "root"], [1.5, 1.2, "root"], [3.5, 0.5, "next"]],
  [[0, 0.8, "root"], [1.75, 0.6, "octave"], [2.5, 1.3, "fifth"]],
  [[0, 3.4, "root"]],
  [[0, 1.8, "root"], [2, 1, "fifth"], [3, 0.9, "next"]],
  [[0, 0.7, "root"], [0.75, 1.6, "root"], [2.75, 1, "octave"]],
];
const KICKS: ReadonlyArray<ReadonlyArray<number>> = [[0, 2.5], [0, 0.75, 2.5], [0, 1.75, 2.5], [0, 2.25], [0, 2.75, 3.5], [0, 1.5, 2.5]];

/** The most the tempo changes from one bar to the next, in beats a minute. */
const GLIDE = 1.5;

export class Composer {
  private readonly random: () => number;
  private manner: Manner;
  private coming: Manner | undefined;
  /** What of a manner has no edges: it goes over from one into the next. */
  private pace: number;
  private late: number;
  private busy: number;
  private key: number;
  private mode: Mode;
  /** The chords there are for now, round and round, and those that are certain to come. */
  private road: number[];
  private readonly ahead: Chord[] = [];
  private stayed = 0;
  private stays = 24;
  private bars = 0;
  /** How much there is of everything goes up and down like a tide, over minutes. */
  private tide = { from: 0.25, to: 0.55, at: 0, long: 14 };
  private readonly seats: Record<Player, Seat>;
  private rested = 0;
  private motif: Motif;
  private other: Motif;
  private readonly known: Motif[] = [];
  private line = LINES[0]!;
  private singer: Singer;
  private second: Singer;
  /** Up and down through the chord, in rounds that are seldom as long as a bar. */
  private round: Array<number | undefined> = [];
  private step = 0;
  private plucks: Tone;
  private comp = COMPS[0]!;
  private bass = BASSES[0]!;
  private kick = KICKS[0]!;
  private rim = true;
  private hats = 0;
  private keysAt: ReadonlyArray<number> = [57, 60, 64, 67];
  private top = 76;
  /** How much the work itself is at, 0 to 1. */
  energy = 0.5;
  /** How much of the night there is in the picture, 0 to 1. */
  night = 0;

  constructor(manner: Manner, seed: number) {
    this.manner = manner;
    this.random = dice(seed);
    this.key = manner.key;
    this.mode = this.pick(manner.modes);
    [this.pace, this.late, this.busy] = [manner.tempo, manner.swing, manner.busy];
    this.road = this.roadFrom(0);
    const seat = (on: boolean): Seat => ({ on, much: on ? 0.6 : 0, bars: 9 });
    this.seats = { pad: seat(true), keys: seat(false), strings: seat(false), arp: seat(true), bass: seat(false), beat: seat(false), hats: seat(false), lead: seat(false), answer: seat(false) };
    this.motif = this.think();
    this.other = this.turn(this.motif);
    this.singer = this.somebody();
    this.second = this.somebody();
    this.plucks = this.pick(manner.arps);
    this.wind();
  }

  /**
   * Goes over to another manner, little by little. `under way`: it isn't there
   * yet, and until it has arrived only few play.
   */
  turnTo(manner: Manner, underWay = false): void {
    this.travels = underWay;
    if (manner === (this.coming ?? this.manner)) return;
    this.coming = manner;
    // What the bass is already on its way to stays; the rest is thought of anew.
    this.ahead.length = Math.min(this.ahead.length, 1);
  }
  private travels = false;

  /** Beats a minute, for the bar that was written last. */
  get tempo(): number {
    return this.pace;
  }
  /** Who is in, and how much of each is heard. */
  get playing(): ReadonlyArray<Player> {
    return (Object.keys(this.seats) as Player[]).filter((player) => this.seats[player].much > 0);
  }

  private pick<T>(of: ReadonlyArray<T>): T {
    return of[Math.floor(this.random() * of.length)]!;
  }
  private chance(share: number): boolean {
    return this.random() < share;
  }

  // ── The chords ─────────────────────────────────────────────────────────

  private roadFrom(step: number): number[] {
    const goes = GOES[this.mode];
    const road = [step];
    while (road.length < 4) road.push(this.pick(goes[road[road.length - 1]!]!));
    return road;
  }

  /** One of the chords is another now, and still goes with those beside it. */
  private exchange(): void {
    const goes = GOES[this.mode];
    const place = Math.floor(this.random() * 4);
    const [before, after] = [this.road[mod(place - 1, 4)]!, this.road[(place + 1) % 4]!];
    const open = Object.keys(goes).map(Number).filter((step) => step !== this.road[place] && goes[before]!.includes(step));
    const fits = open.filter((step) => goes[step]!.includes(after));
    if (open.length) this.road[place] = this.pick(fits.length ? fits : open);
  }

  /** The four bars after those that are known. */
  private plan(): void {
    const { key, mode } = this;
    this.stayed += 4;
    if (this.coming || this.stayed > this.stays) {
      // Off to another key, by way of the two chords that lead there. What the
      // next scene is like comes with it; the music itself goes on.
      const near = this.pick([5, 7, 5, 7, 3, 9, 10, 2]);
      if (this.coming) this.manner = this.coming;
      this.coming = undefined;
      this.mode = this.pick(this.manner.modes);
      this.key = mod(key + near);
      if (this.chance(0.5)) this.ahead.push(chordOn(key, mode, this.road[0]!), chordOn(key, mode, this.road[1]!));
      this.ahead.push(chordOn(this.key, this.mode === "lydian" ? "major" : this.mode, 1), dominant(this.key, this.mode));
      this.road = this.roadFrom(this.chance(0.8) ? 0 : 5 in GOES[this.mode] ? 5 : 0);
      this.stayed = 0;
      this.stays = 16 + Math.floor(this.random() * 28);
      return;
    }
    if (this.chance(0.6)) this.exchange();
    this.road.forEach((step, place) => {
      const home = this.road[(place + 1) % 4] === 0;
      const bright = mode === "major" || mode === "lydian";
      this.ahead.push(home && bright && (step === 3 || step === 4) && this.chance(0.3) ? borrowed(key, this.chance(0.5) ? 0 : 1) : home && step === 4 && this.chance(0.5) ? dominant(key, mode) : chordOn(key, mode, step));
    });
  }

  // ── The tunes ──────────────────────────────────────────────────────────

  private somebody(not?: Tone): Singer {
    const open = this.manner.leads.filter((tone) => tone !== not);
    const high = 71 + this.random() * 9;
    return { by: this.pick(open.length ? open : this.manner.leads), high, last: Math.round(high) };
  }

  /** A small tune, not yet on any note. */
  private think(): Motif {
    const when: Array<[number, number]> = [];
    const step = this.pick([0.5, 0.5, 0.75, 1]);
    let at = this.pick([0, 0, 0.5, 1, 1.5]);
    const count = 2 + Math.floor(this.random() * 4);
    while (when.length < count && at < 3.75) {
      const long = this.chance(0.3) ? step * 2 : this.chance(0.2) ? 0.25 : step;
      when.push([at, long]);
      at += long;
    }
    // The last is held.
    const end = when[when.length - 1]!;
    end[1] = Math.min(4 - end[0], end[1] + 1 + this.random());
    const way = this.chance(0.5) ? 1 : -1;
    const steps = when.map((_, index) => (index === 0 ? 0 : this.pick([way, way, -way, way * 2, 0, -way * 2, way * 3])));
    return { when, steps };
  }

  /** The same tune, seen otherwise. */
  private turn(motif: Motif): Motif {
    const how = Math.floor(this.random() * 6);
    if (how === 0) return { ...motif, steps: motif.steps.map((step) => -step) };
    if (how === 1) return { ...motif, steps: [0, ...motif.steps.slice(1).reverse()] };
    if (how === 2 && motif.when.length > 2) return { when: motif.when.slice(0, -1), steps: motif.steps.slice(0, -1) };
    if (how === 3 && motif.when[motif.when.length - 1]![0] < 3) return { ...motif, when: motif.when.map(([at, long]) => [at + 0.5, Math.min(long, 3.5 - at)] as const) };
    if (how === 4) {
      // One note more, just before another.
      const place = Math.floor(this.random() * motif.when.length);
      const [at] = motif.when[place]!;
      if (at < 0.25) return motif;
      return { when: [...motif.when.slice(0, place), [at - 0.25, 0.25], ...motif.when.slice(place)], steps: [...motif.steps.slice(0, place), motif.steps[place]! + 1, -1, ...motif.steps.slice(place + 1)] };
    }
    return motif;
  }

  /** A new round for whoever goes up and down. */
  private wind(): void {
    const long = this.pick([6, 7, 8, 8, 10, 12]);
    let rung = Math.floor(this.random() * 4);
    this.round = Array.from({ length: long }, () => {
      if (this.chance(0.24)) return undefined;
      rung = clamp(rung + this.pick([1, 1, 2, -1, -2, 3]), 0, 7);
      return rung;
    });
    this.step = 0;
  }

  // ── Who plays ──────────────────────────────────────────────────────────

  /** How much there should be just now, 0 to 1. */
  private get level(): number {
    const { from, to, at, long } = this.tide;
    const share = at / long;
    return clamp(lerp(from, to, share * share * (3 - 2 * share)) * 0.78 + this.busy * 0.28 + this.energy * 0.24 - 0.2 - this.night * 0.14);
  }

  /** Somebody comes in or somebody goes, or, mostly, neither. */
  private seated(): void {
    const { seats, level } = this;
    const all = Object.keys(seats) as Player[];
    if (++this.tide.at >= this.tide.long) {
      const from = this.tide.to;
      // High water comes after low, but not as high, nor as soon, as the last time.
      this.tide = { from, to: from > 0.45 ? this.random() * 0.36 : 0.5 + this.random() * 0.5, at: 0, long: 14 + Math.floor(this.random() * 30) };
    }
    for (const player of all) seats[player].bars++;
    this.rested++;
    const on = all.filter((player) => seats[player].on);
    const wish = this.travels ? 3 : clamp(2 + Math.round(level * 6), 2, 8);
    const go = (player: Player, comes: boolean) => {
      Object.assign(seats[player], { on: comes, bars: 0 });
      this.rested = 0;
    };
    // Under way the drums stay behind.
    const stranger = this.travels ? on.find((player) => !TRAVELLERS.includes(player)) : undefined;
    if (stranger) go(stranger, false);
    else if (this.rested >= (this.travels ? 1 : 2) && (on.length < wish || (on.length === wish && !this.travels && this.chance(0.32)))) {
      const free = all.filter((player) => !seats[player].on && seats[player].bars > 3 && level >= WANTS[player] && (!this.travels || TRAVELLERS.includes(player)) && (player !== "answer" || seats.lead.on) && (player !== "beat" || seats.bass.on || seats.keys.on));
      if (free.length) {
        // Whoever has waited longest is the likeliest.
        const player = free.map((one) => [one, this.random() * Math.min(40, seats[one].bars)] as const).reduce((best, one) => (one[1] > best[1] ? one : best))[0];
        go(player, true);
        if (player === "lead") this.singer = this.somebody(this.singer.by);
        if (player === "answer") this.second = this.somebody(this.singer.by);
        if (player === "arp") {
          this.plucks = this.pick(this.manner.arps);
          this.wind();
        }
      }
    } else if (this.rested >= 2 && on.length > wish) {
      const tired = on.filter((player) => seats[player].bars > 7 && !(player === "pad" && !seats.keys.on) && !(player === "keys" && !seats.pad.on));
      if (tired.length) go(tired.map((one) => [one, this.random() * seats[one].bars] as const).reduce((best, one) => (one[1] > best[1] ? one : best))[0], false);
    }
    // The second goes on with it, where the first leaves off.
    if (!seats.lead.on && seats.answer.on && seats.lead.much <= 0) {
      this.singer = this.second;
      seats.lead = { ...seats.answer };
      seats.answer = { on: false, much: 0, bars: 0 };
    }
    for (const player of all) {
      const seat = seats[player];
      seat.much = seat.on ? Math.min(1, seat.much + (player === "beat" || player === "bass" ? 0.5 : 0.34)) : Math.max(0, seat.much - (this.travels ? 0.5 : 0.34));
    }
  }

  /** Every four bars one thing or another is a little different. */
  private vary(): void {
    if (this.chance(0.35)) this.comp = this.pick(COMPS);
    if (this.chance(0.35)) this.bass = this.pick(BASSES);
    const what = Math.floor(this.random() * 6);
    if (what === 0) this.kick = this.pick(KICKS);
    else if (what === 1) this.rim = this.chance(0.4 + this.night * 0.4);
    else if (what === 2) this.hats = Math.floor(this.random() * 4);
    this.line = this.pick(LINES);
    if (this.chance(0.28)) {
      // Something new, or something from long ago that comes back.
      this.known.push(this.motif);
      if (this.known.length > 24) this.known.shift();
      this.motif = this.known.length > 5 && this.chance(0.4) ? this.turn(this.known[Math.floor(this.random() * (this.known.length - 4))]!) : this.think();
      this.other = this.chance(0.5) ? this.think() : this.turn(this.turn(this.motif));
    } else if (this.chance(0.5)) this.motif = this.turn(this.motif);
    for (const singer of [this.singer, this.second]) singer.high = clamp(singer.high + (this.random() - 0.5) * 5, 70, 81);
  }

  /** The bar that comes now. */
  next(): Bar {
    const { seats, manner } = this;
    const place = this.bars % 4;
    if (place === 0 && this.bars) this.vary();
    this.seated();
    while (this.ahead.length < 2) this.plan();
    const chord = this.ahead.shift()!;
    const after = this.ahead[0]!;
    const wants = (this.coming ?? manner).tempo * (0.975 + this.level * 0.05) * (1 - this.night * 0.035);
    this.pace += clamp(wants - this.pace, -GLIDE, GLIDE);
    this.late += (manner.swing - this.late) * 0.15;
    this.busy += (manner.busy - this.busy) * 0.15;

    const notes: Note[] = [];
    const hits: Hit[] = [];
    const human = (loud: number, much: number) => clamp(loud * (0.88 + this.random() * 0.24) * much, 0.01, 1);
    const swung = (at: number) => {
      // Of two eighths the second comes late, and so do sixteenths, by half as much.
      const half = at % 1;
      return half === 0.5 ? at + (this.late - 0.5) * 0.5 : half === 0.25 || half === 0.75 ? at + (this.late - 0.5) * 0.34 : at;
    };

    this.keysAt = voice(chord, this.keysAt);
    if (seats.pad.much) for (const pitch of this.keysAt) notes.push({ voice: "pad", at: 0, long: 4.2, pitch, loud: human(0.5, seats.pad.much) });
    if (seats.strings.much) {
      // One long line over it all, that moves as little as it can.
      const near = Array.from({ length: 17 }, (_, index) => 69 + index).filter((pitch) => chord.tones.slice(1).includes(mod(pitch)));
      this.top = near.reduce((best, pitch) => (Math.abs(pitch - this.top) + (pitch === this.top ? 1.2 : 0) < Math.abs(best - this.top) + (best === this.top ? 1.2 : 0) ? pitch : best));
      notes.push({ voice: "strings", at: 0, long: 4.3, pitch: this.top, loud: human(0.5, seats.strings.much) });
      if (this.chance(0.4)) notes.push({ voice: "strings", at: 0, long: 4.3, pitch: near.reduce((best, pitch) => (Math.abs(pitch - this.top + 7) < Math.abs(best - this.top + 7) ? pitch : best)) - 12, loud: human(0.4, seats.strings.much) });
    }
    if (seats.keys.much) {
      const comp = this.chance(0.75) ? this.comp : this.pick(COMPS);
      for (const [index, [at, long]] of comp.entries()) for (const [finger, pitch] of this.keysAt.entries()) {
        // Not always the whole hand.
        if (index > 0 && finger === 0 && this.chance(0.5)) continue;
        notes.push({ voice: "keys", at: swung(at) + finger * 0.018 + this.random() * 0.012, long, pitch, loud: human(index ? 0.44 : 0.56, seats.keys.much) });
      }
    }
    if (seats.bass.much) {
      const low = (note: number) => 33 + mod(note - 33);
      const root = low(chord.root);
      for (const [at, long, what] of this.chance(0.8) ? this.bass : this.pick(BASSES)) {
        const pitch = what === "root" ? root : what === "octave" ? root + 12 : what === "fifth" ? low(chord.tones[2]!) : low(after.root);
        notes.push({ voice: "bass", at: swung(at), long, pitch, loud: human(at ? 0.6 : 0.75, seats.bass.much) });
      }
    }
    if (seats.arp.much) {
      const rungs = Array.from({ length: 34 }, (_, index) => 57 + index).filter((pitch) => chord.tones.includes(mod(pitch)));
      if (this.chance(0.4)) this.round[Math.floor(this.random() * this.round.length)] = this.chance(0.25) ? undefined : Math.floor(this.random() * 8);
      for (let half = 0; half < 8; half++) {
        const rung = this.round[this.step++ % this.round.length];
        if (rung === undefined) continue;
        notes.push({ voice: "arp", by: this.plucks, at: swung(half / 2) + this.random() * 0.01, long: 0.9, pitch: rungs[rung]!, loud: human(half % 2 ? 0.34 : 0.44, seats.arp.much) });
      }
    }
    const says = this.line[place];
    if (seats.lead.much && says) this.sing("lead", this.singer, says === "a" ? this.motif : says === "b" ? this.other : says === "end" ? tailOf(this.motif) : this.turn(this.motif), chord, notes, (loud) => human(loud, seats.lead.much), swung);
    // The second speaks when the first is quiet: the end of what was said, and what it thinks of it.
    if (seats.answer.much && !says && this.chance(0.85)) this.sing("answer", this.second, this.turn(this.chance(0.6) ? tailOf(this.motif) : this.other), chord, notes, (loud) => human(loud * 0.86, seats.answer.much), swung);
    this.drum(hits, human, swung, this.bars % 8 === 7 && this.chance(0.6));
    this.bars++;
    return { chord, notes, hits };
  }

  private sing(voice: "lead" | "answer", singer: Singer, motif: Motif, chord: Chord, notes: Note[], human: (loud: number) => number, swung: (at: number) => number): void {
    const steps = ladder(chord.tune);
    const chordal = ladder(chord.tones);
    const near = (rungs: ReadonlyArray<number>, pitch: number) => rungs.reduce((best, one) => (Math.abs(one - pitch) < Math.abs(best - pitch) ? one : best));
    // It comes back to about where it is at home.
    let index = steps.indexOf(near(steps, near(chordal, singer.last * 0.5 + singer.high * 0.5)));
    motif.when.forEach(([at, long], one) => {
      if (at > 3.9) return;
      index = clamp(index + motif.steps[one]!, 0, steps.length - 1);
      let pitch = steps[index]!;
      if (long >= 1 || at % 2 === 0) pitch = near(chordal, pitch);
      index = steps.indexOf(near(steps, pitch));
      notes.push({ voice, by: singer.by, at: swung(at) + this.random() * 0.015, long, pitch, loud: human(at % 1 === 0 ? 0.62 : 0.5) });
      singer.last = pitch;
    });
  }

  private drum(hits: Hit[], human: (loud: number, much: number) => number, swung: (at: number) => number, fill: boolean): void {
    const { beat, hats } = this.seats;
    const add = (drum: Drum, at: number, loud: number, much: number) => hits.push({ drum, at: swung(at), loud: human(loud, much) });
    const back = this.rim ? "rim" : "snare";
    if (beat.much) {
      for (const at of this.kick) if (at === 0 || this.chance(0.9)) add("kick", at, at === 0 ? 0.9 : 0.68, beat.much);
      // Somewhat behind, as if it had been thinking of something else.
      for (const at of [1, 3]) hits.push({ drum: back, at: at + 0.02 + this.random() * 0.012, loud: human(0.62, beat.much) });
      if (this.chance(0.3)) add(back, this.pick([1.75, 2.25, 3.75]), 0.16, beat.much);
      if (fill) for (const at of this.pick([[3.25, 3.5, 3.75], [2.5, 3.5], [3.5]])) add("snare", at, 0.3 + at * 0.05, beat.much);
    }
    if (!hats.much) return;
    for (let half = 0; half < 8; half++) {
      const at = half / 2;
      if ((this.hats === 3 && half % 2) || this.chance(0.06)) continue;
      add(this.hats === 2 ? "shaker" : "hat", at, half % 2 ? 0.26 : 0.4, hats.much);
      if (this.hats === 1 && this.chance(0.16 + this.energy * 0.2)) add("hat", at + 0.25, 0.15, hats.much);
    }
    if (this.chance(0.16)) add("open", 3.5, 0.24, hats.much);
  }
}

/** The last of a tune, and a little longer. */
function tailOf({ when, steps }: Motif): Motif {
  const from = Math.max(0, when.length - 2);
  return { when: when.slice(from).map(([at, long], index, { length }) => [at, index === length - 1 ? Math.min(4 - at, long + 1) : long] as const), steps: [0, ...steps.slice(from + 1)] };
}

/** Every pitch of these where a tune is sung. */
const ladder = (notes: ReadonlyArray<number>): number[] => Array.from({ length: 20 }, (_, index) => 67 + index).filter((pitch) => notes.includes(mod(pitch)));

/** The chord under the right hand: whichever way is the least far from where that was. */
function voice(chord: Chord, was: ReadonlyArray<number>): ReadonlyArray<number> {
  // The bass has the root; without a ninth there are only four to choose from.
  const tones = chord.tones.length > 4 ? chord.tones.slice(1) : chord.tones;
  let best: ReadonlyArray<number> = was;
  let least = Infinity;
  for (let low = 0; low < tones.length; low++) for (let base = 52; base <= 63; base++) {
    if (mod(base) !== tones[low]) continue;
    const hand = [base];
    for (let next = 1; next < tones.length; next++) {
      const above = hand[hand.length - 1]!;
      hand.push(above + (mod(tones[(low + next) % tones.length]! - above) || 12));
    }
    // Two that are close together are mud down there.
    const mud = hand[1]! - hand[0]! < 3 && hand[0]! < 58 ? 9 : 0;
    const far = hand.reduce((sum, pitch, index) => sum + Math.abs(pitch - (was[index] ?? 62)), 0) + Math.abs(hand.reduce((sum, pitch) => sum + pitch, 0) / hand.length - 61) * 1.4 + mud;
    if (hand[hand.length - 1]! < 78 && far < least) [best, least] = [hand, far];
  }
  return best;
}
