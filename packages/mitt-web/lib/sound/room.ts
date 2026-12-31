import { clamp, dice } from "../savers/field";
import type { Handiwork, Heard, Noise } from "../savers/noises";
import { roomOf } from "./drums";
import { FOLEY, foleyOf, kindsOf, type Foley } from "./foley";
import { FOLEY_RATE, type Making } from "./making";
import { speechOf, VOICE_RATE, type Speech } from "./talk";

// A place that is heard for itself, with no music in it: those who are there
// talk at their tables, one after the other, and what is done with one's hands
// sounds as near as it is. Nobody says the same thing twice in the same way,
// so it goes on for as long as one stays.

/** How each comes out next to the others, and how much of the room there is in it. */
const LOUD: Readonly<Record<Foley, readonly [loud: number, room: number]>> = {
  door: [0.15, 0.7], grind: [0.17, 0.3], tamp: [0.34, 0.2], lock: [0.24, 0.25], pump: [0.16, 0.25], pour: [0.13, 0.2], froth: [0.16, 0.35], knock: [0.26, 0.3],
  cup: [0.17, 0.3], clink: [0.12, 0.35], ice: [0.2, 0.25], coin: [0.11, 0.3], whisk: [0.13, 0.2], cream: [0.13, 0.25], shake: [0.1, 0.2], wipe: [0.09, 0.15],
  chair: [0.13, 0.6], tram: [0.24, 0.5], sip: [0.05, 0.3], switch: [0.3, 0.4], purr: [0.24, 0.1], shower: [0.085, 0],
  breath: [0.13, 0.05], quindar: [0.035, 0], drill: [0.16, 0.05], latch: [0.3, 0.15], tape: [0.12, 0.05], crunch: [0.3, 0], thud: [0.42, 0.2],
  blip: [0.05, 0.5], swoosh: [0.12, 0.5], alarm: [0.07, 0.6], warp: [0.36, 0.3], engine: [0.13, 0],
  slice: [0.12, 0.2], chop: [0.24, 0.3], pat: [0.22, 0.1], torch: [0.17, 0.2], bowl: [0.09, 0.6],
  type: [0.2, 0.25], ding: [0.07, 0.4], zip: [0.17, 0.25], crumple: [0.17, 0.2], scratch: [0.08, 0.1], feed: [0.12, 0.2], fire: [0.12, 0], tock: [0.05, 0.4],
  keys: [0.14, 0.15], click: [0.1, 0.1], ping: [0.07, 0.3], squeak: [0.12, 0.25], plug: [0.24, 0.2],
};
const IS_FOLEY = new Set<Noise>(FOLEY);
const HANDIWORK = new Set<Noise>([...FOLEY, "order", "thanks", "laugh", "murmur", "radio"]);
export const isHandiwork = (noise: Noise): noise is Handiwork => HANDIWORK.has(noise);

/** What goes on by itself, round and round: there is more or less of it. */
const BEDS = ["shower", "engine", "fire"] as const satisfies ReadonlyArray<Foley>;
type Bed = (typeof BEDS)[number];
const isBed = (noise: Noise): noise is Bed => (BEDS as ReadonlyArray<Noise>).includes(noise);

/** What a place is like to be in. */
export interface Place {
  /** For how many seconds it rings, and how much of that there is. */
  readonly rings: number;
  readonly walls: number;
  /** Whether people sit there and talk. */
  readonly tables?: true;
  /** What is always to be heard, and how much. */
  readonly beds?: Readonly<Partial<Record<Bed, number>>>;
  /** What will be needed there, what is heard first before the rest. */
  readonly needs: ReadonlyArray<Foley>;
  /** What is heard by itself while nobody looks, every so many seconds and up to so many more. */
  readonly small: ReadonlyArray<Foley | "radio">;
  readonly every: readonly [least: number, more: number];
  /** Where there is no air, one hears things only through one's own hands: nothing over so many hertz, but for these. */
  readonly dull?: { readonly over: number; readonly but: ReadonlyArray<Foley> };
}
export type PlaceId = "cafe" | "space" | "moon" | "bridge" | "sushi" | "writer" | "coder";
export const PLACES: Readonly<Record<PlaceId, Place>> = {
  // Wood, glass and people: it doesn't ring for long.
  cafe: {
    rings: 0.95, walls: 0.9, tables: true,
    needs: ["door", "cup", "clink", "coin", "chair", "sip", "shower", "grind", "tamp", "lock", "pump", "froth", "knock", "pour", "wipe", "ice", "whisk", "cream", "shake", "tram", "switch", "purr"],
    small: ["cup", "clink", "chair", "cup", "sip", "coin", "door"], every: [2, 6],
  },
  // A helmet is a very small room.
  space: {
    rings: 0.22, walls: 0.25, dull: { over: 620, but: ["breath", "quindar", "blip"] },
    needs: ["breath", "quindar", "latch", "drill", "blip", "knock", "lock", "tape", "thud", "wipe", "plug", "switch"],
    small: ["breath", "breath", "breath", "radio"], every: [1.4, 2.2],
  },
  moon: {
    rings: 0.22, walls: 0.25, dull: { over: 760, but: ["breath", "quindar", "blip"] },
    needs: ["breath", "crunch", "quindar", "thud", "knock", "blip", "latch", "drill", "lock", "chop", "switch"],
    small: ["breath", "crunch", "breath", "crunch", "radio"], every: [1, 1.8],
  },
  bridge: {
    rings: 0.8, walls: 0.6, beds: { engine: 0.55 },
    needs: ["engine", "blip", "swoosh", "cup", "sip", "thud", "warp", "alarm", "quindar", "clink", "switch", "scratch", "purr"],
    small: ["blip", "blip", "blip", "swoosh", "blip"], every: [1.2, 4],
  },
  sushi: {
    rings: 0.6, walls: 0.7, tables: true,
    needs: ["door", "chop", "slice", "pat", "cup", "clink", "pour", "wipe", "torch", "bowl", "shake", "chair", "sip", "shower", "coin", "switch", "scratch"],
    small: ["cup", "chop", "chop", "clink", "sip", "pour", "slice"], every: [1.6, 5],
  },
  writer: {
    rings: 0.45, walls: 0.55, beds: { fire: 1 },
    needs: ["fire", "type", "ding", "zip", "tock", "feed", "scratch", "crumple", "cup", "sip", "shower", "purr", "chair", "switch", "pour"],
    small: ["type", "type", "tock", "type", "scratch", "ding"], every: [0.3, 2.4],
  },
  coder: {
    rings: 0.35, walls: 0.4,
    needs: ["keys", "click", "ping", "sip", "cup", "squeak", "shower", "plug", "switch", "chair", "tram", "purr", "scratch", "blip", "crumple"],
    small: ["keys", "keys", "keys", "click", "tram", "ping"], every: [0.25, 1.8],
  },
};

/** Those at the tables: where they sit, how far off, and how high the two of them speak. */
const TABLES = [
  { side: -0.62, far: 0.55, voices: [0.86, 1.28] },
  { side: 0.3, far: 0.7, voices: [1.18, 1.32] },
  { side: -0.2, far: 0.85, voices: [0.8, 0.94] },
  { side: 0.72, far: 0.6, voices: [1.22, 0.9] },
  { side: 0.05, far: 1, voices: [1.05, 1.3] },
  { side: -0.8, far: 0.9, voices: [0.88, 1.12] },
] as const;
/** How many different things are said, before each is said again by somebody else. */
const SAID = 40;
/** How many values are worked out in one go. */
const PORTION = 14_000;

interface Table {
  readonly side: number;
  readonly far: number;
  readonly voices: readonly [number, number];
  /** When somebody says the next thing, and who. */
  next: number;
  who: 0 | 1;
}

/** All that was made to be heard, wherever it is needed again. */
export class Stock {
  readonly said: AudioBuffer[] = [];
  private readonly made = new Map<string, AudioBuffer>();
  private making: { readonly name: string; readonly it: Making } | undefined;

  keep(rate: number, ...channels: ReadonlyArray<Float32Array<ArrayBuffer>>): AudioBuffer {
    const buffer = new AudioBuffer({ length: channels[0]!.length, numberOfChannels: channels.length, sampleRate: rate });
    channels.forEach((channel, index) => buffer.copyToChannel(channel, index));
    return buffer;
  }
  foley(noise: Foley, kind = 0): AudioBuffer {
    const name = `${noise} ${kind}`;
    let buffer = this.made.get(name);
    if (!buffer) {
      const making = this.making?.name === name ? this.making.it : foleyOf(noise, kind);
      if (this.making?.name === name) this.making = undefined;
      this.made.set(name, (buffer = this.keep(FOLEY_RATE, making.more()!)));
    }
    return buffer;
  }
  speech(seed: number, high: number, kind: Speech): AudioBuffer {
    const name = `${kind} ${Math.round(high * 12)} ${seed % 5}`;
    let buffer = this.made.get(name);
    if (!buffer) this.made.set(name, (buffer = this.keep(VOICE_RATE, speechOf(seed % 5 + Math.round(high * 12) * 5, high, kind))));
    return buffer;
  }

  /** Works on one of them for a while. True once it is there. */
  ready(noise: Foley, kind: number): boolean {
    const name = `${noise} ${kind}`;
    if (this.made.has(name)) return true;
    // Somebody went elsewhere in the middle of another: that one can wait.
    if (this.making?.name !== name) {
      this.making = { name, it: foleyOf(noise, kind) };
      return false;
    }
    const sample = this.making.it.more(PORTION);
    if (!sample) return false;
    this.made.set(name, this.keep(FOLEY_RATE, sample));
    this.making = undefined;
    return true;
  }
  learn(): void {
    const count = this.said.length;
    const high = TABLES[count % TABLES.length]!.voices[count % 2]!;
    this.said.push(this.keep(VOICE_RATE, speechOf(count * 31 + 5, high, count % 9 === 8 ? "laugh" : count % 4 === 3 ? "ask" : "chat")));
  }
}

export class Room {
  /** All of it: shut while one is elsewhere. */
  private readonly open: GainNode;
  private readonly walls: ConvolverNode;
  private readonly talk: GainNode;
  private readonly beds = new Map<Bed, { readonly gain: GainNode; source: AudioBufferSourceNode | undefined; loud: number }>();
  private isOpen = false;
  private hushed = false;
  /** How many there are, from none to a full house. */
  private crowd = 0;
  private readonly tables: Table[];
  private readonly random: () => number;
  private readonly turns = new Map<Foley, number>();
  private small = 0;
  /** Which of what is needed is made ready next. */
  private needed = 0;
  private readonly needs: ReadonlyArray<readonly [noise: Foley, kind: number]>;

  constructor(
    private readonly context: BaseAudioContext,
    out: AudioNode,
    seed: number,
    private readonly place: Place,
    private readonly stock: Stock,
  ) {
    this.random = dice(seed + 77);
    const gain = (value: number) => new GainNode(context, { gain: value });
    this.open = gain(0);
    this.open.connect(out);
    const { rings, walls, beds = {}, needs } = place;
    this.walls = new ConvolverNode(context, { buffer: stock.keep(context.sampleRate, roomOf(context.sampleRate, rings, 11), roomOf(context.sampleRate, rings, 12)) });
    this.walls.connect(gain(walls)).connect(this.open);
    this.talk = gain(0);
    this.talk.connect(this.open);
    this.talk.connect(gain(1.1)).connect(this.walls);
    for (const bed of BEDS) {
      const loud = gain(0);
      loud.connect(this.open);
      this.beds.set(bed, { gain: loud, source: undefined, loud: beds[bed] ?? 0 });
    }
    this.needs = needs.flatMap((noise) => Array.from({ length: kindsOf(noise) }, (_, kind) => [noise, kind] as const));
    this.tables = TABLES.map((table, index) => ({ ...table, next: index * 1.3, who: 0 }));
  }

  /** Makes a little more of it ready. There is a lot, and all at once would hold everything up. False when there is nothing left to do. */
  prepare(): boolean {
    const { stock, place } = this;
    if (place.tables && stock.said.length < 10) {
      stock.learn();
      return true;
    }
    const next = this.needs[this.needed];
    if (next) {
      if (stock.ready(...next)) this.needed++;
      return true;
    }
    if (!place.tables || stock.said.length >= SAID) return false;
    stock.learn();
    return true;
  }

  /** One goes in, or out. */
  enter(on: boolean, over: number): void {
    if (this.isOpen === on) return;
    this.isOpen = on;
    this.level(over);
    for (const [bed, it] of this.beds) {
      if (on) this.spread(bed, it.loud, 1);
      else {
        it.source?.stop(this.context.currentTime + over + 0.3);
        it.source = undefined;
      }
    }
  }
  /** They lower their voices, as somebody is asked something. */
  hush(on: boolean): void {
    this.hushed = on;
    if (this.isOpen) this.level(0.8);
  }
  private level(over: number): void {
    glide(this.open.gain, this.isOpen ? (this.hushed ? 0.5 : 1.5) : 0, this.context.currentTime, over);
  }
  /** So much of it there is from now on. */
  private spread(bed: Bed, loud: number, over: number): void {
    const { context } = this;
    const it = this.beds.get(bed)!;
    it.loud = loud;
    if (loud > 0 && !it.source && this.isOpen) {
      it.source = new AudioBufferSourceNode(context, { buffer: this.stock.foley(bed), loop: true });
      it.source.connect(new BiquadFilterNode(context, { type: "lowpass", frequency: 4_200 })).connect(it.gain);
      it.source.start();
    }
    glide(it.gain.gain, loud * LOUD[bed][0], context.currentTime, over);
  }
  get heard(): boolean {
    return this.isOpen;
  }

  /** What is said until then, and what else is heard from the tables if nobody looks. */
  ahead(until: number, unseen: boolean): void {
    if (!this.isOpen) return;
    const now = this.context.currentTime;
    const { said } = this.stock;
    // With few there, only one or two of the tables talk.
    const talking = this.crowd * this.tables.length;
    if (this.place.tables) for (const [index, table] of this.tables.entries()) {
      if (table.next < now - 1) table.next = now + this.random() * 1.5;
      while (table.next < until && said.length) {
        const share = clamp(talking - index);
        const buffer = said[Math.floor(this.random() * said.length)]!;
        // One person's words in another's mouth: a little higher or lower, and it is somebody else's.
        const high = table.voices[table.who];
        const rate = clamp(high * (0.93 + this.random() * 0.12), 0.8, 1.3);
        const long = buffer.duration / rate;
        if (share > 0.05) this.utter(buffer, table, rate, table.next, share);
        // The other answers, now and then before the first is done.
        const pause = this.random() > 0.75 ? 1.2 + this.random() * 3.5 : this.random() * 0.75 - 0.22;
        table.next += Math.max(0.4, long + pause);
        if (this.random() > 0.28) table.who = table.who ? 0 : 1;
      }
    }
    if (!unseen) this.small = now + 2;
    else if (this.small < until) {
      const { small, every } = this.place;
      const noise = small[Math.floor(this.random() * small.length)]!;
      this.play(noise, { loud: 0.25 + this.random() * 0.25, side: this.random() * 1.4 - 0.7, step: Math.floor(this.random() * 40) }, Math.max(now, this.small));
      this.small = Math.max(now, this.small) + every[0] + this.random() * every[1];
    }
  }
  private utter(buffer: AudioBuffer, { side, far }: Table, rate: number, time: number, share: number): void {
    const { context } = this;
    const source = new AudioBufferSourceNode(context, { buffer, playbackRate: rate });
    // Further off there is less of the hiss in it, and it is softer.
    const dull = new BiquadFilterNode(context, { type: "lowpass", frequency: 3_100 - far * 1_700, Q: 0.3 });
    const loud = new GainNode(context, { gain: (0.6 + this.random() * 0.6) * (1.25 - far * 0.65) * share });
    source.connect(dull).connect(loud).connect(new StereoPannerNode(context, { pan: side })).connect(this.talk);
    source.start(Math.max(time, context.currentTime));
  }

  play(noise: Handiwork, { loud = 1, side = 0, step = 0, long, high = 1, kind }: Heard, time: number): void {
    const { context } = this;
    if (noise === "murmur") {
      this.crowd = loud;
      return glide(this.talk.gain, loud > 0 ? 0.075 + 0.045 * loud : 0, context.currentTime, 1.4);
    }
    if (isBed(noise)) return this.spread(noise, loud, 1.4);
    if (noise === "radio") return this.radio(step, high, loud, time, long);
    const pan = new StereoPannerNode(context, { pan: clamp(side, -0.85, 0.85) });
    if (!IS_FOLEY.has(noise)) {
      const kind = noise === "order" ? "chat" : noise === "thanks" ? "thanks" : "laugh";
      const buffer = noise === "order" ? this.stock.speech(step, high, step % 3 ? "ask" : "chat") : this.stock.speech(step, high, kind);
      return this.sound(buffer, pan, time, { much: (noise === "laugh" ? 0.12 : 0.2) * loud, room: 0.45, rate: 0.97 + (step % 7) * 0.01, ...(long ? { long } : {}), under: noise === "laugh" ? 2_600 : 6_500 });
    }
    const which = noise as Foley;
    const turn = (this.turns.get(which) ?? -1) + 1;
    this.turns.set(which, turn);
    const [much, room] = LOUD[which];
    // From the tables it comes softer, duller, and by way of the walls.
    const near = loud > 0.6;
    const { dull } = this.place;
    const under = dull && !dull.but.includes(which) ? dull.over : near ? 14_000 : 3_800;
    this.sound(this.stock.foley(which, (kind ?? turn) % kindsOf(which)), pan, time, { much: much * loud, room: near ? room : 0.8, rate: long ? 1 : 0.95 + this.random() * 0.1, ...(long ? { long } : {}), under });
  }
  /** By way of a small loudspeaker at one's ear, with a tone before it and one after. */
  private radio(step: number, high: number, loud: number, time: number, long = 9): void {
    const { context, stock } = this;
    const start = Math.max(time, context.currentTime);
    const buffer = stock.speech(step, high, step % 3 === 1 ? "ask" : "chat");
    const lasts = Math.min(long, buffer.duration);
    const curve = Float32Array.from({ length: 129 }, (_, index) => Math.tanh((index / 64 - 1) * 3.4));
    const out = new GainNode(context, { gain: 0.1 * loud });
    out.connect(this.open);
    const source = new AudioBufferSourceNode(context, { buffer });
    source.connect(new BiquadFilterNode(context, { type: "highpass", frequency: 480, Q: 0.8 })).connect(new WaveShaperNode(context, { curve })).connect(new BiquadFilterNode(context, { type: "lowpass", frequency: 2_500, Q: 1 })).connect(out);
    source.start(start + 0.3);
    source.stop(start + 0.3 + lasts);
    for (const [kind, at] of [[0, 0], [1, 0.36 + lasts]] as const) {
      const tone = new AudioBufferSourceNode(context, { buffer: stock.foley("quindar", kind) });
      tone.connect(new GainNode(context, { gain: LOUD.quindar[0] * loud })).connect(this.open);
      tone.start(start + at);
    }
  }
  private sound(buffer: AudioBuffer, pan: StereoPannerNode, time: number, { much, room, rate, long, under }: { much: number; room: number; rate: number; long?: number; under: number }): void {
    const { context } = this;
    const start = Math.max(time, context.currentTime);
    const source = new AudioBufferSourceNode(context, { buffer, playbackRate: rate });
    const gain = new GainNode(context, { gain: much });
    let last: AudioNode = source;
    if (under < 12_000) last = last.connect(new BiquadFilterNode(context, { type: "lowpass", frequency: under, Q: 0.2 }));
    last.connect(gain).connect(pan).connect(this.open);
    pan.connect(new GainNode(context, { gain: room })).connect(this.walls);
    source.start(start);
    if (long && long < buffer.duration) {
      gain.gain.setValueAtTime(much, start + long - 0.12);
      gain.gain.linearRampToValueAtTime(0, start + long + 0.06);
      source.stop(start + long + 0.1);
    }
  }

  close(): void {
    for (const it of this.beds.values()) {
      it.source?.stop();
      it.source = undefined;
    }
  }
}

function glide(param: AudioParam, to: number, time: number, over: number): void {
  if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(time);
  else param.cancelScheduledValues(time);
  param.setValueAtTime(param.value, time);
  param.linearRampToValueAtTime(to, time + over);
}
