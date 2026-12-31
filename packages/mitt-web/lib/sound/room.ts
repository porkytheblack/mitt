import { clamp, dice } from "../savers/field";
import type { Handiwork, Heard, Noise } from "../savers/noises";
import { roomOf } from "./drums";
import { FOLEY, foleyOf, FOLEY_RATE, kindsOf, type Foley, type Making } from "./foley";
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
};
const IS_FOLEY = new Set<Noise>(FOLEY);
const HANDIWORK = new Set<Noise>([...FOLEY, "order", "thanks", "laugh", "murmur"]);
export const isHandiwork = (noise: Noise): noise is Handiwork => HANDIWORK.has(noise);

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

export class Room {
  /** All of it: shut while one is elsewhere. */
  private readonly open: GainNode;
  private readonly walls: ConvolverNode;
  private readonly talk: GainNode;
  private readonly rain: GainNode;
  private raining: AudioBufferSourceNode | undefined;
  private isOpen = false;
  private hushed = false;
  /** How many there are, from none to a full house. */
  private crowd = 0;
  private readonly tables: Table[];
  private readonly random: () => number;
  private readonly made = new Map<string, AudioBuffer>();
  private readonly said: AudioBuffer[] = [];
  private readonly turns = new Map<Foley, number>();
  private small = 0;

  constructor(
    private readonly context: BaseAudioContext,
    out: AudioNode,
    seed: number,
  ) {
    this.random = dice(seed + 77);
    const gain = (value: number) => new GainNode(context, { gain: value });
    this.open = gain(0);
    this.open.connect(out);
    // Wood, glass and people: it doesn't ring for long.
    this.walls = new ConvolverNode(context, { buffer: this.keep(context.sampleRate, roomOf(context.sampleRate, 0.95, 11), roomOf(context.sampleRate, 0.95, 12)) });
    this.walls.connect(gain(0.9)).connect(this.open);
    this.talk = gain(0);
    this.talk.connect(this.open);
    this.talk.connect(gain(1.1)).connect(this.walls);
    this.rain = gain(0);
    this.rain.connect(this.open);
    this.tables = TABLES.map((table, index) => ({ ...table, next: index * 1.3, who: 0 }));
  }

  private keep(rate: number, ...channels: ReadonlyArray<Float32Array<ArrayBuffer>>): AudioBuffer {
    const buffer = new AudioBuffer({ length: channels[0]!.length, numberOfChannels: channels.length, sampleRate: rate });
    channels.forEach((channel, index) => buffer.copyToChannel(channel, index));
    return buffer;
  }
  private foley(noise: Foley, kind = 0): AudioBuffer {
    const name = `${noise} ${kind}`;
    let buffer = this.made.get(name);
    if (!buffer) {
      const making = this.making?.name === name ? this.making.it : foleyOf(noise, kind);
      if (this.making?.name === name) this.making = undefined;
      this.made.set(name, (buffer = this.keep(FOLEY_RATE, making.more()!)));
    }
    return buffer;
  }
  private speech(seed: number, high: number, kind: Speech): AudioBuffer {
    const name = `${kind} ${Math.round(high * 12)} ${seed % 5}`;
    let buffer = this.made.get(name);
    if (!buffer) this.made.set(name, (buffer = this.keep(VOICE_RATE, speechOf(seed % 5 + Math.round(high * 12) * 5, high, kind))));
    return buffer;
  }

  /** Makes a little more of it ready. There is a lot, and all at once would hold everything up. False when there is nothing left to do. */
  prepare(): boolean {
    if (this.said.length < 10) return this.learn();
    if (!this.making) {
      const [name, noise, kind] = this.list.next().value ?? [];
      if (name === undefined || noise === undefined) return this.said.length < SAID && this.learn();
      if (this.made.has(name)) return true;
      this.making = { name, it: foleyOf(noise, kind) };
      return true;
    }
    const sample = this.making.it.more(PORTION);
    if (sample) {
      this.made.set(this.making.name, this.keep(FOLEY_RATE, sample));
      this.making = undefined;
    }
    return true;
  }
  private making: { readonly name: string; readonly it: Making } | undefined;
  private readonly list = (function* (): Generator<[string, Foley, number], undefined> {
    for (const noise of FOLEY) for (let kind = 0; kind < kindsOf(noise); kind++) yield [`${noise} ${kind}`, noise, kind];
  })();
  private learn(): true {
    const count = this.said.length;
    const high = TABLES[count % TABLES.length]!.voices[count % 2]!;
    this.said.push(this.keep(VOICE_RATE, speechOf(count * 31 + 5, high, count % 9 === 8 ? "laugh" : count % 4 === 3 ? "ask" : "chat")));
    return true;
  }

  /** One goes in, or out. */
  enter(on: boolean, over: number): void {
    if (this.isOpen === on) return;
    this.isOpen = on;
    this.level(over);
    if (on) return;
    this.raining?.stop(this.context.currentTime + over + 0.3);
    this.raining = undefined;
  }
  /** They lower their voices, as somebody is asked something. */
  hush(on: boolean): void {
    this.hushed = on;
    this.level(0.8);
  }
  private level(over: number): void {
    glide(this.open.gain, this.isOpen ? (this.hushed ? 0.5 : 1.5) : 0, this.context.currentTime, over);
  }
  get heard(): boolean {
    return this.isOpen;
  }

  /** What is said until then, and what else is heard from the tables if nobody looks. */
  ahead(until: number, unseen: boolean): void {
    if (!this.isOpen) return;
    const now = this.context.currentTime;
    // With few there, only one or two of the tables talk.
    const talking = this.crowd * this.tables.length;
    for (const [index, table] of this.tables.entries()) {
      if (table.next < now - 1) table.next = now + this.random() * 1.5;
      while (table.next < until && this.said.length) {
        const share = clamp(talking - index);
        const buffer = this.said[Math.floor(this.random() * this.said.length)]!;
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
      const noise = (["cup", "clink", "chair", "cup", "sip", "coin", "door"] as const)[Math.floor(this.random() * 7)]!;
      this.play(noise, { loud: 0.25 + this.random() * 0.25, side: this.random() * 1.4 - 0.7 }, Math.max(now, this.small));
      this.small = Math.max(now, this.small) + 2 + this.random() * 6;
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

  play(noise: Handiwork, { loud = 1, side = 0, step = 0, long, high = 1 }: Heard, time: number): void {
    const { context } = this;
    if (noise === "murmur") {
      this.crowd = loud;
      return glide(this.talk.gain, loud > 0 ? 0.075 + 0.045 * loud : 0, context.currentTime, 1.4);
    }
    if (noise === "shower") {
      if (loud > 0 && !this.raining && this.isOpen) {
        this.raining = new AudioBufferSourceNode(context, { buffer: this.foley("shower"), loop: true });
        this.raining.connect(new BiquadFilterNode(context, { type: "lowpass", frequency: 4_200 })).connect(this.rain);
        this.raining.start();
      }
      return glide(this.rain.gain, loud * LOUD.shower[0], context.currentTime, 1.4);
    }
    const pan = new StereoPannerNode(context, { pan: clamp(side, -0.85, 0.85) });
    if (!IS_FOLEY.has(noise)) {
      const kind = noise === "order" ? "chat" : noise === "thanks" ? "thanks" : "laugh";
      const buffer = noise === "order" ? this.speech(step, high, step % 3 ? "ask" : "chat") : this.speech(step, high, kind);
      return this.sound(buffer, pan, time, { much: (noise === "laugh" ? 0.12 : 0.2) * loud, room: 0.45, rate: 0.97 + (step % 7) * 0.01, ...(long ? { long } : {}), under: noise === "laugh" ? 2_600 : 6_500 });
    }
    const which = noise as Foley;
    const turn = (this.turns.get(which) ?? -1) + 1;
    this.turns.set(which, turn);
    const [much, room] = LOUD[which];
    // From the tables it comes softer, duller, and by way of the walls.
    const near = loud > 0.6;
    this.sound(this.foley(which, turn % kindsOf(which)), pan, time, { much: much * loud, room: near ? room : 0.8, rate: long ? 1 : 0.95 + this.random() * 0.1, ...(long ? { long } : {}), under: near ? 14_000 : 3_800 });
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
    this.raining?.stop();
    this.raining = undefined;
  }
}

function glide(param: AudioParam, to: number, time: number, over: number): void {
  if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(time);
  else param.cancelScheduledValues(time);
  param.setValueAtTime(param.value, time);
  param.linearRampToValueAtTime(to, time + over);
}
