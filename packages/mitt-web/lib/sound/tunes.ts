import { clamp, dice } from "../savers/field";

// Writes the music, bar by bar, for as long as somebody listens. There is no
// loop in it: chords go where chords like to go, a small tune is thought of
// for every part and then turned over, answered and left out, and which
// players are in changes from one part to the next. Notes only, no sound:
// see band.ts for who plays them.

export type Mode = "major" | "minor" | "dorian" | "lydian";
export type Lead = "bells" | "flute" | "kalimba" | "horn" | "glass";

/** How the music is for one of the scenes. */
export interface Manner {
  readonly key: number;
  readonly mode: Mode;
  /** Beats a minute. */
  readonly tempo: number;
  readonly leads: ReadonlyArray<Lead>;
  /** How much of it there is, 0 to 1: how many notes, how often the drums. */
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

export type Voice = "keys" | "pad" | "bass" | "lead";
export type Drum = "kick" | "snare" | "rim" | "hat" | "open" | "shaker";
export interface Note {
  readonly voice: Voice;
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
  readonly lead: Lead;
  /** The first of a part. */
  readonly opens: boolean;
}

interface Motif {
  /** When in the bar, and how long. */
  readonly when: ReadonlyArray<readonly [at: number, long: number]>;
  /** So many steps up or down from the one before. */
  readonly steps: ReadonlyArray<number>;
}
type Player = "keys" | "pad" | "bass" | "drums" | "lead";
/** Who is in, for a part. */
const CASTS: ReadonlyArray<ReadonlyArray<Player>> = [
  ["keys", "pad", "bass", "drums", "lead"],
  ["keys", "bass", "drums"],
  ["pad", "lead"],
  ["keys", "bass", "drums", "lead"],
  ["keys", "pad", "lead", "bass"],
  ["pad", "bass", "drums", "lead"],
  ["keys", "pad"],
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

export class Composer {
  private readonly random: () => number;
  private manner: Manner;
  private coming: Manner | undefined;
  private key: number;
  private mode: Mode;
  /** Of the part that is on. */
  private left = 0;
  private bars = 0;
  private parts = 0;
  private cast = CASTS[6]!;
  private castWas = -1;
  private road: number[] = [0];
  private at = 0;
  private motif: Motif;
  private readonly known: Motif[] = [];
  private lead: Lead;
  private comp = COMPS[0]!;
  private bass = BASSES[0]!;
  private kick = KICKS[0]!;
  private rim = false;
  private hats = 0;
  private keysAt: ReadonlyArray<number> = [57, 60, 64, 67];
  private last = 76;
  /** How much the work itself is at, 0 to 1. */
  energy = 0.5;

  constructor(manner: Manner, seed: number) {
    this.manner = manner;
    this.random = dice(seed);
    this.key = manner.key;
    this.mode = manner.mode;
    this.lead = manner.leads[0]!;
    this.motif = this.think();
  }

  /** Goes over to another manner, at the next part. */
  turnTo(manner: Manner): void {
    this.coming = manner;
    this.left = Math.min(this.left, 1);
  }

  get tempo(): number {
    return this.manner.tempo;
  }
  get swing(): number {
    return this.manner.swing;
  }

  private pick<T>(of: ReadonlyArray<T>): T {
    return of[Math.floor(this.random() * of.length)]!;
  }
  private chance(share: number): boolean {
    return this.random() < share;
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
    if (how === 3) return { ...motif, when: motif.when.map(([at, long]) => [Math.min(3.75, at + 0.5), long] as const) };
    if (how === 4) {
      // One note more, just before another.
      const place = Math.floor(this.random() * motif.when.length);
      const [at] = motif.when[place]!;
      if (at < 0.25) return motif;
      return { when: [...motif.when.slice(0, place), [at - 0.25, 0.25], ...motif.when.slice(place)], steps: [...motif.steps.slice(0, place), motif.steps[place]! + 1, -1, ...motif.steps.slice(place + 1)] };
    }
    return motif;
  }

  private open(): void {
    if (this.coming) {
      this.manner = this.coming;
      this.coming = undefined;
      this.key = this.manner.key;
      this.mode = this.manner.mode;
    } else if (this.parts > 1 && this.chance(0.24)) {
      // Next door: a fourth up or down, or what shares its notes.
      this.key = mod(this.key + this.pick([5, 7, 5, 2]));
    } else if (this.parts > 4 && this.chance(0.3)) this.key = this.manner.key;
    this.parts++;
    this.left = this.pick([8, 8, 8, 4, 12]);
    this.bars = 0;
    // Four chords, or three and a longer one.
    const goes = GOES[this.mode];
    const road = [this.chance(0.62) ? 0 : this.pick(Object.keys(goes).map(Number))];
    while (road.length < 4) {
      const was = road[road.length - 1]!;
      road.push(this.chance(0.14) ? was : this.pick(goes[was]!));
    }
    this.road = road;
    // Somebody comes in, somebody goes out.
    let cast = Math.floor(this.random() * CASTS.length);
    if (cast === this.castWas) cast = (cast + 1) % CASTS.length;
    if (this.parts === 1) cast = 6;
    if (this.parts === 2) cast = 3;
    // Much to do wants drums, a quiet hour none.
    if (CASTS[cast]!.includes("drums") && !this.chance(0.35 + this.manner.busy * 0.5 + this.energy * 0.4)) cast = this.pick([2, 4, 6]);
    this.castWas = cast;
    this.cast = CASTS[cast]!;
    this.lead = this.pick(this.manner.leads);
    this.comp = this.pick(COMPS);
    this.bass = this.pick(BASSES);
    this.kick = this.pick(KICKS);
    this.rim = this.chance(0.45);
    this.hats = Math.floor(this.random() * 4);
    // Something new, or something from before that is remembered.
    this.motif = this.known.length > 1 && this.chance(0.3) ? this.turn(this.pick(this.known)) : this.think();
    this.known.push(this.motif);
    if (this.known.length > 8) this.known.shift();
  }

  /** The bar that comes now. */
  next(): Bar {
    const opens = this.left <= 0;
    if (opens) this.open();
    const chordAt = (bar: number) => chordOn(this.key, this.mode, this.road[mod(bar, this.road.length)]!);
    // The way home may be another the second time round.
    if (this.bars === 4 && this.chance(0.55)) this.road = [...this.road.slice(0, 3), this.pick(GOES[this.mode][this.road[2]!]!)];
    const chord = chordAt(this.bars);
    const after = chordAt(this.bars + 1);
    const notes: Note[] = [];
    const hits: Hit[] = [];
    const human = (loud: number) => clamp(loud * (0.88 + this.random() * 0.24));
    const swung = (at: number) => {
      // Of two eighths the second comes late, and so do sixteenths, by half as much.
      const half = at % 1;
      return half === 0.5 ? at + (this.manner.swing - 0.5) * 0.5 : half === 0.25 || half === 0.75 ? at + (this.manner.swing - 0.5) * 0.34 : at;
    };
    const lastBar = this.left === 1;

    this.keysAt = voice(chord, this.keysAt);
    if (this.cast.includes("pad")) for (const pitch of this.keysAt) notes.push({ voice: "pad", at: 0, long: 4.2, pitch, loud: human(0.5) });
    if (this.cast.includes("keys")) {
      const comp = this.chance(0.75) ? this.comp : this.pick(COMPS);
      for (const [index, [at, long]] of comp.entries()) for (const [place, pitch] of this.keysAt.entries()) {
        // Not always the whole hand.
        if (index > 0 && place === 0 && this.chance(0.5)) continue;
        notes.push({ voice: "keys", at: swung(at) + place * 0.018 + this.random() * 0.012, long, pitch, loud: human(index ? 0.44 : 0.56) });
      }
    }
    if (this.cast.includes("bass")) {
      const low = (note: number) => 33 + mod(note - 33);
      const root = low(chord.root);
      const fifth = chord.tones[2]!;
      for (const [at, long, what] of this.chance(0.8) ? this.bass : this.pick(BASSES)) {
        const pitch = what === "root" ? root : what === "octave" ? root + 12 : what === "fifth" ? low(fifth) : low(after.root);
        notes.push({ voice: "bass", at: swung(at), long, pitch, loud: human(at ? 0.6 : 0.75) });
      }
    }
    if (this.cast.includes("lead")) this.sing(chord, notes, human, swung, lastBar);
    if (this.cast.includes("drums") && !(opens && this.chance(0.3))) this.drum(hits, human, swung, lastBar);
    this.bars++;
    this.left--;
    return { chord, notes, hits, lead: this.lead, opens };
  }

  private sing(chord: Chord, notes: Note[], human: (loud: number) => number, swung: (at: number) => number, last: boolean): void {
    // Says something, says it again a little otherwise, and is quiet.
    const place = this.bars % 4;
    if (place === 3 && !this.chance(0.3)) return;
    if (place === 1 && this.chance(0.45 - this.energy * 0.25)) return;
    const motif = place === 0 ? this.motif : this.turn(this.motif);
    const steps = ladder(chord.tune);
    const chordal = ladder(chord.tones);
    const near = (rungs: ReadonlyArray<number>, pitch: number) => rungs.reduce((best, one) => (Math.abs(one - pitch) < Math.abs(best - pitch) ? one : best));
    // It comes back to the middle of where it can sing.
    let index = steps.indexOf(near(chordal, this.last * 0.5 + 76 * 0.5));
    motif.when.forEach(([at, long], one) => {
      index = clamp(index + motif.steps[one]!, 0, steps.length - 1);
      let pitch = steps[index]!;
      if (long >= 1 || at % 2 === 0) pitch = near(chordal, pitch);
      index = steps.indexOf(pitch);
      if (at + (last ? 0.5 : 0) > 3.9) return;
      notes.push({ voice: "lead", at: swung(at) + this.random() * 0.015, long, pitch, loud: human(at % 1 === 0 ? 0.62 : 0.5) });
      this.last = pitch;
    });
  }

  private drum(hits: Hit[], human: (loud: number) => number, swung: (at: number) => number, last: boolean): void {
    const add = (drum: Drum, at: number, loud: number) => hits.push({ drum, at: swung(at), loud: human(loud) });
    for (const at of this.kick) if (at === 0 || this.chance(0.9)) add("kick", at, at === 0 ? 0.9 : 0.68);
    // Somewhat behind, as if it had been thinking of something else.
    for (const at of [1, 3]) hits.push({ drum: this.rim ? "rim" : "snare", at: at + 0.02 + this.random() * 0.012, loud: human(0.62) });
    if (this.chance(0.3)) add(this.rim ? "rim" : "snare", this.pick([1.75, 2.25, 3.75]), 0.16);
    const thin = this.hats === 3;
    for (let half = 0; half < 8; half++) {
      const at = half / 2;
      if (thin && half % 2) continue;
      if (this.chance(0.06)) continue;
      add(this.hats === 2 ? "shaker" : "hat", at, half % 2 ? 0.26 : 0.4);
      if (this.hats === 1 && this.chance(0.16 + this.energy * 0.2)) add("hat", at + 0.25, 0.15);
    }
    if (this.chance(0.16)) add("open", 3.5, 0.24);
    if (last) for (const at of this.pick([[3.25, 3.5, 3.75], [2.5, 3.5], [3.5]])) add("snare", at, 0.3 + at * 0.05);
  }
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
