import type { Handiwork, Heard, Noise } from "../savers/noises";
import { clamp } from "../savers/field";
import { crackleOf, drumsOf, noiseOfAir, roomOf, stringOf } from "./drums";
import { isHandiwork, PLACES, Room, Stock, type PlaceId } from "./room";
import type { Bar, Chord, Drum, Note, Tone as Played } from "./tunes";

// Plays the notes, and makes the noises. What the glove does is played in the
// same room and in the same key as the music: a hammer rings on a note of the
// chord there is just then, and the music makes a little room for it.

const hertz = (pitch: number): number => 440 * 2 ** ((pitch - 69) / 12);

/** What is heard of the place itself, under everything. */
export type Air = "suit" | "ship" | "study" | "desk" | "cafe" | "rain" | "sea" | "rails" | "space" | "wind" | "room" | "road" | "aloft";
const AIRS: Readonly<Record<Air, { readonly low: number; readonly high: number; readonly loud: number; readonly sway: number; readonly every: number }>> = {
  cafe: { low: 60, high: 420, loud: 0.05, sway: 0.12, every: 17 },
  suit: { low: 240, high: 1_500, loud: 0.028, sway: 0.08, every: 13 },
  ship: { low: 40, high: 300, loud: 0.08, sway: 0.15, every: 19 },
  study: { low: 60, high: 300, loud: 0.03, sway: 0.2, every: 15 },
  desk: { low: 110, high: 900, loud: 0.034, sway: 0.05, every: 23 },
  rain: { low: 1_100, high: 7_000, loud: 0.072, sway: 0.18, every: 23 },
  sea: { low: 80, high: 520, loud: 0.09, sway: 0.4, every: 9 },
  rails: { low: 90, high: 420, loud: 0.11, sway: 0.16, every: 5 },
  space: { low: 120, high: 620, loud: 0.07, sway: 0.5, every: 19 },
  wind: { low: 260, high: 1_300, loud: 0.09, sway: 0.65, every: 13 },
  room: { low: 80, high: 700, loud: 0.09, sway: 0.2, every: 11 },
  road: { low: 70, high: 480, loud: 0.1, sway: 0.25, every: 7 },
  aloft: { low: 110, high: 900, loud: 0.095, sway: 0.5, every: 10 },
};

interface Tone {
  /** Hertz, and where it goes from there. */
  readonly from: number;
  readonly to?: number;
  /** How long it takes to get there; all of `long` unless said. */
  readonly glide?: number;
  readonly long: number;
  readonly loud: number;
  readonly attack?: number;
  readonly wave?: OscillatorType;
  /** Nothing above this. */
  readonly under?: number;
  /** Seconds after the rest. */
  readonly late?: number;
  /** Shakes: so many times a second, so many hertz. */
  readonly shake?: readonly [rate: number, wide: number];
}
interface Hiss {
  readonly from: number;
  readonly to?: number;
  readonly q?: number;
  readonly kind?: BiquadFilterType;
  readonly long: number;
  readonly loud: number;
  readonly attack?: number;
  readonly late?: number;
}

/** So that each is heard as well as any other: as the tune, and under it. */
const EVEN: Readonly<Record<Played, readonly [tune: number, under: number]>> = {
  bells: [1.45, 0.9],
  flute: [1.15, 0.8],
  kalimba: [1.05, 0.62],
  horn: [1.2, 0.7],
  glass: [1.05, 0.62],
  box: [1.9, 1.3],
  guitar: [1.8, 1.25],
  vibes: [0.9, 0.52],
};

const QUIET = 0.0001;

export class Band {
  private readonly out: GainNode;
  private readonly music: GainNode;
  private readonly duck: GainNode;
  /** Shut where the place is heard instead of any music. */
  private readonly gate: GainNode;
  private readonly tone: BiquadFilterNode;
  private readonly effects: GainNode;
  private readonly room: ConvolverNode;
  private readonly drums: Readonly<Record<Drum, AudioBuffer>>;
  private readonly grain: AudioBuffer;
  private readonly wide: AudioBuffer;
  private air: { readonly gain: GainNode; readonly nodes: ReadonlyArray<AudioScheduledSourceNode> } | undefined;
  private airIs: Air | undefined;
  private readonly always: AudioScheduledSourceNode[] = [];
  private readonly strung = new Map<number, AudioBuffer>();
  private bright = 5_400;

  constructor(
    private readonly context: BaseAudioContext,
    private readonly seed = 1,
  ) {
    const { sampleRate: rate } = context;
    const gain = (value: number) => new GainNode(context, { gain: value });
    // Out: held together, and never above what there is.
    this.out = gain(1);
    const press = new DynamicsCompressorNode(context, { threshold: -16, knee: 14, ratio: 3, attack: 0.012, release: 0.24 });
    const wall = new DynamicsCompressorNode(context, { threshold: -3, knee: 0, ratio: 20, attack: 0.002, release: 0.09 });
    this.out.connect(press).connect(wall).connect(context.destination);

    this.room = new ConvolverNode(context, { buffer: this.buffer(roomOf(rate, 2.3, 1), roomOf(rate, 2.3, 2)) });
    this.room.connect(gain(0.55)).connect(this.out);

    // The music goes through an old tape machine: not all of the top, and never quite steady.
    this.music = gain(1);
    this.duck = gain(1);
    this.tone = new BiquadFilterNode(context, { type: "lowpass", frequency: 5_400, Q: 0.4 });
    const tape = new DelayNode(context, { maxDelayTime: 0.05, delayTime: 0.012 });
    for (const [every, depth] of [[2.9, 0.0011], [0.17, 0.00012]] as const) {
      const sway = new OscillatorNode(context, { frequency: 1 / every });
      sway.connect(gain(depth)).connect(tape.delayTime);
      sway.start();
      this.always.push(sway);
    }
    this.gate = gain(1);
    this.music.connect(this.tone).connect(tape).connect(this.duck).connect(this.gate).connect(this.out);
    this.gate.connect(gain(0.24)).connect(this.room);

    this.effects = gain(1.35);
    this.effects.connect(this.out);
    this.effects.connect(gain(0.38)).connect(this.room);

    const drums = drumsOf(rate);
    this.drums = Object.fromEntries(Object.entries(drums).map(([name, sample]) => [name, this.buffer(sample)])) as Record<Drum, AudioBuffer>;
    this.grain = this.buffer(Float32Array.from({ length: rate * 2 }, () => Math.random() * 2 - 1));
    this.wide = this.buffer(noiseOfAir(rate, 9, 3), noiseOfAir(rate, 9, 4));
    const dust = new AudioBufferSourceNode(context, { buffer: this.buffer(crackleOf(rate)), loop: true });
    dust.connect(gain(0.18)).connect(this.duck);
    dust.start();
    this.always.push(dust);
  }

  private buffer(...channels: ReadonlyArray<Float32Array<ArrayBuffer>>): AudioBuffer {
    const buffer = new AudioBuffer({ length: channels[0]!.length, numberOfChannels: channels.length, sampleRate: this.context.sampleRate });
    channels.forEach((channel, index) => buffer.copyToChannel(channel, index));
    return buffer;
  }

  /** Louder or softer, over so many seconds. */
  level(to: number, over: number): void {
    slide(this.out.gain, to, this.context.currentTime, over);
  }

  /** The music steps back, as while somebody speaks. */
  hush(on: boolean): void {
    const now = this.context.currentTime;
    this.hushed = on;
    slide(this.tone.frequency, on ? 620 : this.bright, now, on ? 0.7 : 1.4);
    slide(this.music.gain, on ? 0.6 : 1, now, 0.8);
    this.inside?.hush(on);
  }

  /** Where there is no music, but the place itself to be heard; or on the way from one such place to another. */
  private where: PlaceId | "way" | undefined;
  private readonly rooms = new Map<PlaceId, Room>();
  private readonly stock = new Stock();
  /** The one that is made ready. */
  private next: PlaceId | undefined;
  /** Whether there is any music to be heard. */
  get plays(): boolean {
    return this.where === undefined;
  }
  private get inside(): Room | undefined {
    return this.where && this.where !== "way" ? this.rooms.get(this.where) : undefined;
  }
  /** It takes a while to furnish a room, so it is only there once somebody goes. */
  private roomAt(place: PlaceId): Room {
    let room = this.rooms.get(place);
    if (!room) this.rooms.set(place, (room = new Room(this.context, this.out, this.seed, PLACES[place], this.stock)));
    return room;
  }
  /** The music makes way for what is heard in a place, or comes back. */
  live(place: PlaceId | "way" | undefined, over: number): void {
    if (place === this.where) return;
    this.inside?.enter(false, over);
    this.where = place;
    slide(this.gate.gain, place ? 0 : 1, this.context.currentTime, over);
    if (!place || place === "way") return;
    this.next = place;
    this.roomAt(place).enter(true, over);
    this.roomAt(place).hush(this.hushed);
  }
  /** Goes on with it: what is said until then, and what has yet to be made ready. */
  ahead(until: number, unseen: boolean): void {
    if (this.next && !this.roomAt(this.next).prepare()) this.next = undefined;
    this.inside?.ahead(until, unseen);
  }
  /** Somebody will be there soon. */
  furnish(place: PlaceId): void {
    this.next = place;
    this.roomAt(place).prepare();
  }

  private hushed = false;
  /** By night there is less of the top. */
  set night(value: number) {
    const bright = Math.round(5_400 - 1_900 * value);
    if (Math.abs(bright - this.bright) < 90) return;
    this.bright = bright;
    if (!this.hushed) slide(this.tone.frequency, bright, this.context.currentTime, 4);
  }

  /** Lets go of all of it. */
  close(): void {
    for (const one of [...this.always, ...(this.air?.nodes ?? [])]) one.stop();
    for (const room of this.rooms.values()) room.close();
  }

  /** What is heard of the place goes over into that of another, in so many seconds. */
  place(air: Air, over = 4): void {
    if (air === this.airIs) return;
    this.airIs = air;
    const { context } = this;
    const now = context.currentTime;
    const old = this.air;
    if (old) {
      slide(old.gain.gain, 0, now, over);
      for (const node of old.nodes) node.stop(now + over + 0.2);
    }
    const { low, high, loud, sway, every } = AIRS[air];
    const source = new AudioBufferSourceNode(context, { buffer: this.wide, loop: true });
    const gain = new GainNode(context, { gain: 0 });
    const breath = new GainNode(context, { gain: 1 });
    const swell = new OscillatorNode(context, { frequency: 1 / every });
    swell.connect(new GainNode(context, { gain: sway })).connect(breath.gain);
    source.connect(new BiquadFilterNode(context, { type: "highpass", frequency: low })).connect(new BiquadFilterNode(context, { type: "lowpass", frequency: high })).connect(breath).connect(gain).connect(this.out);
    source.start(now, 1);
    swell.start(now);
    slide(gain.gain, loud, now, over);
    this.air = { gain, nodes: [source, swell] };
  }

  // ── The music ──────────────────────────────────────────────────────────

  /** Plays a bar. `when` says at what time a beat of it is. */
  play(bar: Bar, when: (at: number) => number): void {
    for (const { drum, at, loud } of bar.hits) this.strike(drum, when(at), loud);
    for (const note of bar.notes) {
      const time = when(note.at);
      const long = when(note.at + note.long) - time;
      if (note.voice === "keys") this.keys(note, time, long);
      else if (note.voice === "pad") this.pad(note, time, long);
      else if (note.voice === "strings") this.strings(note, time, long);
      else if (note.voice === "bass") this.bass(note, time, long);
      else this.sing(note, time, long);
    }
  }

  private strike(drum: Drum, time: number, loud: number): void {
    const source = new AudioBufferSourceNode(this.context, { buffer: this.drums[drum], playbackRate: 0.97 + Math.random() * 0.06 });
    const gain = new GainNode(this.context, { gain: loud * { kick: 0.62, snare: 0.36, rim: 0.32, hat: 0.3, open: 0.26, shaker: 0.3 }[drum] });
    const pan = new StereoPannerNode(this.context, { pan: { kick: 0, snare: 0.06, rim: -0.16, hat: 0.26, open: 0.26, shaker: -0.3 }[drum] });
    source.connect(gain).connect(pan).connect(this.music);
    source.start(Math.max(time, this.context.currentTime));
  }

  /** One sine that bends another: what bells and electric pianos are made of. */
  private bent(pitch: number, time: number, { ratio, bend, fade, long, loud, attack = 0.004, pan = 0, to = this.music, let: letGo = 0.12 }: { ratio: number; bend: number; fade: number; long: number; loud: number; attack?: number; pan?: number; to?: AudioNode; let?: number }): void {
    const { context } = this;
    const start = Math.max(time, context.currentTime);
    const base = hertz(pitch);
    const carrier = new OscillatorNode(context, { frequency: base, detune: (Math.random() - 0.5) * 5 });
    const other = new OscillatorNode(context, { frequency: base * ratio });
    const depth = new GainNode(context, { gain: base * bend });
    depth.gain.setValueAtTime(base * bend, start);
    depth.gain.exponentialRampToValueAtTime(Math.max(0.01, base * bend * 0.04), start + fade * 0.6);
    const gain = new GainNode(context, { gain: 0 });
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(loud, start + attack);
    gain.gain.setTargetAtTime(0, start + attack, fade);
    const end = Math.max(start + attack + 0.02, start + long);
    gain.gain.setTargetAtTime(0, end, letGo);
    other.connect(depth).connect(carrier.frequency);
    carrier.connect(gain).connect(new StereoPannerNode(context, { pan })).connect(to);
    for (const node of [carrier, other]) {
      node.start(start);
      node.stop(Math.min(end + letGo * 6, start + fade * 7));
    }
  }

  private keys({ pitch, loud }: Note, time: number, long: number): void {
    const pan = clamp((pitch - 62) / 30, -0.4, 0.4);
    this.bent(pitch, time, { ratio: 1, bend: 0.9 + loud, fade: 0.85, long, loud: loud * 0.165, pan });
    // The little hammer in it.
    this.bent(pitch, time, { ratio: 14, bend: 0.5, fade: 0.09, long: 0.2, loud: loud * 0.04, pan });
  }

  private pad({ pitch, loud }: Note, time: number, long: number): void {
    const { context } = this;
    const start = Math.max(time, context.currentTime);
    const filter = new BiquadFilterNode(context, { type: "lowpass", frequency: 420, Q: 0.3 });
    filter.frequency.setValueAtTime(420, start);
    filter.frequency.linearRampToValueAtTime(980, start + long * 0.5);
    filter.frequency.linearRampToValueAtTime(420, start + long);
    const gain = new GainNode(context, { gain: 0 });
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(loud * 0.07, start + long * 0.32);
    gain.gain.setValueAtTime(loud * 0.07, start + long * 0.8);
    gain.gain.linearRampToValueAtTime(0, start + long * 1.18);
    for (const [detune, pan] of [[-7, -0.55], [6, 0.55]] as const) {
      const voice = new OscillatorNode(context, { type: "sawtooth", frequency: hertz(pitch), detune });
      voice.connect(new StereoPannerNode(context, { pan })).connect(filter);
      voice.start(start);
      voice.stop(start + long * 1.2);
    }
    filter.connect(gain).connect(this.music);
  }

  /** Many who play the same note, or nearly. */
  private strings({ pitch, loud }: Note, time: number, long: number): void {
    const { context } = this;
    const start = Math.max(time, context.currentTime);
    const filter = new BiquadFilterNode(context, { type: "lowpass", frequency: 1_250, Q: 0.4 });
    const gain = new GainNode(context, { gain: 0 });
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(loud * 0.085, start + long * 0.4);
    gain.gain.setValueAtTime(loud * 0.085, start + long * 0.75);
    gain.gain.linearRampToValueAtTime(0, start + long * 1.25);
    const sway = new OscillatorNode(context, { frequency: 4.3 + Math.random() });
    const wide = new GainNode(context, { gain: 7 });
    sway.connect(wide);
    for (const [detune, pan] of [[-9, -0.6], [1, 0.1], [10, 0.6]] as const) {
      const voice = new OscillatorNode(context, { type: "sawtooth", frequency: hertz(pitch), detune });
      wide.connect(voice.detune);
      voice.connect(new StereoPannerNode(context, { pan })).connect(filter);
      voice.start(start);
      voice.stop(start + long * 1.27);
    }
    sway.start(start);
    sway.stop(start + long * 1.27);
    filter.connect(gain).connect(this.music);
  }

  private pluck(pitch: number, time: number, loud: number, pan: number): void {
    // One string for three notes will do.
    const whole = Math.round(pitch / 3) * 3;
    let buffer = this.strung.get(whole);
    if (!buffer) this.strung.set(whole, (buffer = this.buffer(stringOf(this.context.sampleRate, hertz(whole)))));
    const source = new AudioBufferSourceNode(this.context, { buffer, playbackRate: 2 ** ((pitch - whole) / 12) });
    source.connect(new GainNode(this.context, { gain: loud })).connect(new StereoPannerNode(this.context, { pan })).connect(this.music);
    source.start(Math.max(time, this.context.currentTime));
  }

  private bass({ pitch, loud }: Note, time: number, long: number): void {
    const { context } = this;
    const start = Math.max(time, context.currentTime);
    const gain = new GainNode(context, { gain: 0 });
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(loud * 0.13, start + 0.014);
    gain.gain.setTargetAtTime(loud * 0.085, start + 0.014, 0.4);
    gain.gain.setTargetAtTime(0, start + long * 0.92, 0.05);
    const filter = new BiquadFilterNode(context, { type: "lowpass", frequency: 640 });
    for (const [type, share] of [["sine", 1], ["sawtooth", 0.34]] as const) {
      const voice = new OscillatorNode(context, { type, frequency: hertz(pitch) });
      voice.connect(new GainNode(context, { gain: share })).connect(filter);
      voice.start(start);
      voice.stop(start + long + 0.4);
    }
    filter.connect(gain).connect(this.music);
  }

  private sing({ voice: part, by: lead = "bells", pitch, loud: full }: Note, time: number, long: number): void {
    const { context } = this;
    // Whoever goes up and down stays under the tune, and at the other side of it.
    const loud = full * EVEN[lead][part === "arp" ? 1 : 0];
    if (lead === "guitar") return this.pluck(part === "arp" ? pitch : pitch - 12, time, loud * 0.42, part === "arp" ? -0.34 : 0.12);
    if (lead === "box") return this.bent(pitch + 12, time, { ratio: 5.4, bend: 0.35, fade: 0.42, long: long + 0.5, loud: loud * 0.12, pan: part === "arp" ? 0.36 : -0.14, let: 0.35 });
    if (lead === "vibes") return this.bent(pitch, time, { ratio: 4, bend: 0.32, fade: 1.05, long: long + 0.5, loud: loud * 0.19, attack: 0.007, pan: part === "arp" ? -0.36 : 0.16, let: 0.4 });
    if (lead === "bells") return this.bent(pitch + 12, time, { ratio: 3.5, bend: 0.8, fade: 0.7, long: long + 0.6, loud: loud * 0.13, pan: 0.18, let: 0.4 });
    if (lead === "kalimba") {
      this.bent(pitch, time, { ratio: 2.76, bend: 0.5, fade: 0.34, long: long + 0.3, loud: loud * 0.28, pan: -0.16, let: 0.3 });
      return;
    }
    if (lead === "glass") return this.bent(pitch + 12, time, { ratio: 2, bend: 0.25, fade: 1.5, long: long + 0.8, loud: loud * 0.13, attack: 0.05, pan: -0.1, let: 0.5 });
    const start = Math.max(time, context.currentTime);
    const horn = lead === "horn";
    const voice = new OscillatorNode(context, { type: horn ? "sawtooth" : "triangle", frequency: hertz(horn ? pitch - 12 : pitch) });
    const sway = new OscillatorNode(context, { frequency: 4.8 });
    const wide = new GainNode(context, { gain: 0 });
    // It only starts to sway once it has been on the note for a while.
    wide.gain.setValueAtTime(0, start);
    wide.gain.linearRampToValueAtTime(hertz(pitch) * 0.007, start + Math.min(0.5, long * 0.7) + 0.05);
    sway.connect(wide).connect(voice.frequency);
    const filter = new BiquadFilterNode(context, { type: "lowpass", frequency: horn ? 780 : 2_600, Q: horn ? 1.2 : 0.2 });
    if (horn) {
      filter.frequency.setValueAtTime(340, start);
      filter.frequency.linearRampToValueAtTime(980, start + 0.09);
      filter.frequency.setTargetAtTime(560, start + 0.09, 0.3);
    }
    const gain = new GainNode(context, { gain: 0 });
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(loud * (horn ? 0.2 : 0.16), start + (horn ? 0.05 : 0.06));
    gain.gain.setTargetAtTime(loud * 0.12, start + 0.07, 0.25);
    gain.gain.setTargetAtTime(0, start + Math.max(0.1, long * 0.9), 0.08);
    voice.connect(filter).connect(gain).connect(new StereoPannerNode(context, { pan: horn ? -0.2 : 0.14 })).connect(this.music);
    for (const node of [voice, sway]) {
      node.start(start);
      node.stop(start + long + 0.6);
    }
  }

  // ── The noises ─────────────────────────────────────────────────────────

  /** Makes room for something, for a moment. */
  private lean(time: number, to: number, long: number): void {
    const { gain } = this.duck;
    hold(gain, time);
    gain.linearRampToValueAtTime(to, time + 0.02);
    gain.setTargetAtTime(1, time + long, 0.18);
  }

  private ring(time: number, to: AudioNode, { from, to: end, glide, long, loud, attack = 0.004, wave = "sine", under, late = 0, shake }: Tone): void {
    const { context } = this;
    const start = time + late;
    const voice = new OscillatorNode(context, { type: wave, frequency: from });
    voice.frequency.setValueAtTime(from, start);
    if (end) voice.frequency.exponentialRampToValueAtTime(end, start + (glide ?? long));
    const gain = new GainNode(context, { gain: QUIET });
    gain.gain.setValueAtTime(QUIET, start);
    gain.gain.exponentialRampToValueAtTime(loud, start + attack);
    gain.gain.exponentialRampToValueAtTime(QUIET, start + Math.max(long, attack + 0.01));
    let last: AudioNode = voice;
    if (under) last = last.connect(new BiquadFilterNode(context, { type: "lowpass", frequency: under }));
    last.connect(gain).connect(to);
    if (shake) {
      const sway = new OscillatorNode(context, { frequency: shake[0] });
      sway.connect(new GainNode(context, { gain: shake[1] })).connect(voice.frequency);
      sway.start(start);
      sway.stop(start + long + 0.05);
    }
    voice.start(start);
    voice.stop(start + long + 0.05);
  }

  private hiss(time: number, to: AudioNode, { from, to: end, q = 0.8, kind = "bandpass", long, loud, attack = 0.004, late = 0 }: Hiss): void {
    const { context } = this;
    const start = time + late;
    const source = new AudioBufferSourceNode(context, { buffer: this.grain, loop: true });
    const filter = new BiquadFilterNode(context, { type: kind, frequency: from, Q: q });
    filter.frequency.setValueAtTime(from, start);
    if (end) filter.frequency.exponentialRampToValueAtTime(end, start + long);
    const gain = new GainNode(context, { gain: QUIET });
    gain.gain.setValueAtTime(QUIET, start);
    gain.gain.exponentialRampToValueAtTime(loud, start + attack);
    gain.gain.exponentialRampToValueAtTime(QUIET, start + Math.max(long, attack + 0.01));
    source.connect(filter).connect(gain).connect(to);
    source.start(start, Math.random() * 1.5);
    source.stop(start + long + 0.05);
  }

  /** Makes a noise that goes with the chord there is. `beat` is how long one lasts. */
  noise(noise: Noise, how: Heard, chord: Chord, time: number, beat: number): void {
    if (isHandiwork(noise)) return this.inside?.play(noise, how, time);
    this.ringing(noise, how, chord, time, beat);
  }
  private ringing(noise: Exclude<Noise, Handiwork>, { loud = 1, side = 0, step = 0 }: Heard, chord: Chord, time: number, beat: number): void {
    const gain = new GainNode(this.context, { gain: loud });
    const to = gain;
    gain.connect(new StereoPannerNode(this.context, { pan: clamp(side, -0.85, 0.85) })).connect(this.effects);
    /** A step of the chord from so high up: 0 is its root, and past the last it goes on an octave higher. */
    const note = (one: number, low: number): number => {
      const rungs = Array.from({ length: 36 }, (_, index) => low + index).filter((pitch) => chord.tones.includes(((pitch % 12) + 12) % 12));
      const root = rungs.findIndex((pitch) => ((pitch % 12) + 12) % 12 === chord.root);
      return hertz(rungs[Math.max(0, root) + one] ?? rungs[rungs.length - 1]!);
    };
    const ring = (tone: Tone) => this.ring(time, to, tone);
    const hiss = (what: Hiss) => this.hiss(time, to, what);
    const bell = (pitch: number, long: number, much: number, late = 0) => {
      for (const [ratio, share] of [[1, 1], [2.01, 0.45], [2.98, 0.28], [4.2, 0.12]] as const) ring({ from: pitch * ratio, long: long / ratio ** 0.6, loud: much * share, late });
    };
    switch (noise) {
      case "step":
        hiss({ from: 620 + Math.random() * 260, q: 1.4, long: 0.05, loud: 0.13 });
        return;
      case "hammer": {
        const pitch = note(1 + Math.floor(loud * 2), 72);
        bell(pitch, 0.5, 0.11);
        ring({ from: 190, to: 70, long: 0.12, loud: 0.34 });
        hiss({ from: 3_400, q: 0.6, long: 0.045, loud: 0.26 });
        return this.lean(time, 0.78, 0.1);
      }
      case "tap":
        ring({ from: note(2, 76), long: 0.06, loud: 0.07 });
        return hiss({ from: 1_800, q: 2, long: 0.03, loud: 0.09 });
      case "buzz":
        ring({ from: note(0, 45), long: 1, loud: 0.05, attack: 0.2, wave: "sawtooth", under: 1_500, shake: [23, 26] });
        return;
      case "squash":
        ring({ from: 330, to: 58, long: 0.17, loud: 0.42 });
        hiss({ from: 2_600, to: 240, q: 0.8, long: 0.2, loud: 0.4 });
        hiss({ from: 900, to: 1_700, q: 5, long: 0.12, loud: 0.14, late: 0.1 });
        return this.lean(time, 0.7, 0.14);
      case "yoyo":
        ring({ from: note(2, 64), to: note(0, 64), long: beat * 0.42, loud: 0.09, attack: 0.03, wave: "triangle" });
        return ring({ from: note(0, 64), to: note(3, 64), long: beat * 0.46, loud: 0.09, attack: 0.03, wave: "triangle", late: beat * 0.46 });
      case "spin":
        ring({ from: note(0, 60), to: note(4, 60), long: beat * 0.9, loud: 0.08, attack: 0.1, wave: "triangle", shake: [17, 14] });
        return hiss({ from: 700, to: 2_600, q: 3, long: beat * 0.8, loud: 0.07, attack: 0.15 });
      case "motor":
        ring({ from: note(0, 36), to: note(0, 36) * 1.06, long: beat * 5, loud: 0.12, attack: 0.5, wave: "sawtooth", under: 260, shake: [13, 5] });
        return;
      case "rev": {
        const low = note(0, 40);
        for (const [late, high, long] of [[0, 2.4, 0.55], [0.5, 3.2, 0.95]] as const) {
          ring({ from: low, to: low * high, long, loud: 0.13, attack: 0.09, wave: "sawtooth", under: 900, late, shake: [31, 9] });
          ring({ from: low / 2, to: (low * high) / 2, long, loud: 0.11, attack: 0.09, wave: "square", under: 420, late });
        }
        return this.lean(time, 0.68, 0.9);
      }
      case "ride": {
        const low = note(0, 43);
        ring({ from: low * 2, to: low * 1.2, long: 2.2, loud: 0.17, attack: 0.7, wave: "sawtooth", under: 800, shake: [27, 8] });
        hiss({ from: 1_400, to: 300, q: 0.7, long: 2.2, loud: 0.12, attack: 0.8 });
        return this.lean(time, 0.72, 1.4);
      }
      case "plane": {
        const low = note(0, 45);
        for (const share of [1, 1.5]) ring({ from: low * share, to: low * share * 0.94, long: 4.4, loud: 0.09, attack: 1.4, wave: "sawtooth", under: 640, shake: [19, 5] });
        return this.lean(time, 0.82, 2.6);
      }
      case "throw":
        return hiss({ from: 500, to: 2_800, q: 1.4, long: 0.3, loud: 0.2, attack: 0.14 });
      case "climb":
        ring({ from: note(Math.floor(Math.random() * 3), 64), long: 0.13, loud: 0.09, wave: "triangle" });
        return hiss({ from: 1_050, to: 760, q: 6, long: 0.09, loud: 0.12 });
      case "land":
      case "set":
        ring({ from: noise === "set" ? 120 : 160, to: 48, long: noise === "set" ? 0.34 : 0.16, loud: 0.32 });
        hiss({ from: 700, to: 200, q: 0.5, long: noise === "set" ? 0.5 : 0.16, loud: 0.2 });
        return noise === "set" ? this.lean(time, 0.74, 0.2) : undefined;
      case "hello":
        ring({ from: note(2, 67), long: 0.18, loud: 0.13, wave: "triangle" });
        return ring({ from: note(4, 67), long: 0.32, loud: 0.13, wave: "triangle", late: beat / 4 });
      case "glad":
        for (const one of [0, 1, 2, 4]) bell(note(one, 72), 0.7, 0.06, (one * beat) / 8);
        return;
      case "giggle":
        for (let one = 0; one < 5; one++) ring({ from: note(one % 2 ? 3 : 2, 74), to: note(one % 2 ? 3 : 2, 74) * 1.06, long: 0.08, loud: 0.1, wave: "triangle", late: one * 0.085 });
        return;
      case "key":
        return hiss({ from: 2_600 + Math.random() * 900, q: 3, long: 0.022, loud: 0.13 });
      case "page":
        return hiss({ from: 2_200, to: 5_200, q: 0.9, long: 0.24, loud: 0.07, attack: 0.09 });
      case "snore":
        hiss({ from: 260, to: 420, q: 2.4, long: 1.1, loud: 0.22, attack: 0.5 });
        return ring({ from: note(0, 57), to: note(0, 57) * 0.9, long: 0.9, loud: 0.03, attack: 0.4, late: 1.1 });
      case "flag":
        for (let one = 0; one < 5; one++) hiss({ from: 900, to: 500, q: 1.2, long: 0.09, loud: 0.13, late: one * 0.12 });
        return;
      case "code":
        return ring({ from: note(step, 79), long: 0.07, loud: 0.045, wave: "square", under: 3_000 });
      case "leap":
        ring({ from: note(0, 57), to: note(5, 57), long: 0.9, loud: 0.14, attack: 0.05, wave: "triangle" });
        for (let one = 0; one < 7; one++) bell(note(one + 1, 72), 0.8, 0.035, 0.5 + one * (beat / 8));
        return;
      case "whistle":
        for (const one of [0, 1, 2]) for (const [late, long] of [[0, 0.5], [beat, 1.5]] as const) ring({ from: note(one, 67), to: note(one, 67) * 0.985, long, loud: 0.05, attack: 0.07, wave: "triangle", late, shake: [6, 4] });
        return hiss({ from: 2_800, q: 0.8, long: 1.5, loud: 0.05, attack: 0.1, late: beat });
      case "joint":
        for (const late of [0, 0.11]) {
          ring({ from: 105, to: 62, long: 0.09, loud: 0.16, late });
          hiss({ from: 1_500, q: 1.6, long: 0.03, loud: 0.06, late });
        }
        return;
      case "bubble":
        ring({ from: note(step, 64), to: note(step, 64) * 1.9, long: 0.13, loud: 0.13 });
        return ring({ from: note(step + 1, 64), to: note(step + 1, 64) * 2, long: 0.11, loud: 0.08, late: 0.11 });
      case "whale": {
        const low = note(0, 45);
        ring({ from: low, to: low * 1.5, long: 2.4, loud: 0.11, attack: 0.8, shake: [4.4, 4] });
        ring({ from: low * 1.5, to: low * 0.8, long: 3, loud: 0.1, attack: 0.6, late: 2.1, shake: [3.4, 4] });
        return ring({ from: low * 3, to: low * 3.4, long: 1.8, loud: 0.03, attack: 0.7, late: 0.5, shake: [5, 9] });
      }
      case "chime":
        return bell(note(step, 74), 1.5, 0.075);
      case "bell":
        bell(note(step, 69), 1.9, 0.085);
        return;
      case "marble":
        ring({ from: note(step, 67), long: 0.42, loud: 0.17 });
        ring({ from: note(step, 67) * 3.93, long: 0.09, loud: 0.05 });
        return hiss({ from: 2_200, q: 1.4, long: 0.018, loud: 0.07 });
      case "clank":
        ring({ from: note(step + 2, 76) * 1.01, long: 0.14, loud: 0.05, wave: "triangle" });
        return hiss({ from: 5_400, q: 5, long: 0.05, loud: 0.07 });
      case "drop": {
        const pitch = note(step, 43);
        ring({ from: pitch * 1.7, to: pitch, glide: 0.06, long: 0.32, loud: 0.3 });
        return hiss({ from: 1_100, q: 0.8, long: 0.03, loud: 0.12 });
      }
      case "thunder":
        for (const [late, long, much] of [[0, 1.3, 0.55], [0.35, 3.6, 0.5]] as const) hiss({ from: 260, to: 60, q: 0.4, kind: "lowpass", long, loud: much, attack: 0.05 + late, late });
        return this.lean(time, 0.62, 1.6);
      case "neon":
        for (const late of [0, 0.09, 0.3]) ring({ from: 118, long: late ? 0.16 : 0.05, loud: 0.08, wave: "sawtooth", under: 1_900, late });
        return;
      case "bird":
        for (let one = 0; one < 4; one++) ring({ from: note(one % 3, 93), to: note((one % 3) + 1, 93), long: 0.07, loud: 0.045, late: one * 0.12 });
        return;
      case "gull":
        for (let one = 0; one < 3; one++) ring({ from: note(2, 81), to: note(0, 81), long: 0.24, loud: 0.04, attack: 0.04, wave: "triangle", late: one * 0.32 });
        return;
      case "owl":
        for (const [late, long] of [[0, 0.22], [0.34, 0.5]] as const) ring({ from: note(0, 62), to: note(0, 62) * 0.96, long, loud: 0.08, attack: 0.05, late });
        return;
      case "sprout":
        for (let one = 0; one < 3; one++) ring({ from: note(step + one, 72), long: 0.3, loud: 0.09, late: (one * beat) / 8 });
        return;
      case "crane":
        ring({ from: note(0, 43), to: note(1, 43), long: beat * 5, loud: 0.045, attack: 0.8, wave: "sawtooth", under: 520, shake: [9, 3] });
        return hiss({ from: 1_300, to: 1_750, q: 11, long: beat * 2, loud: 0.07, attack: 0.5 });
      case "comet":
        for (let one = 0; one < 9; one++) ring({ from: note(8 - one, 81), long: 0.5, loud: 0.03, late: one * (beat / 8) });
        return hiss({ from: 5_000, to: 1_300, q: 1.2, long: 1.6, loud: 0.04, attack: 0.3 });
      case "cat":
        ring({ from: 560, to: 790, long: 0.2, loud: 0.05, attack: 0.05, wave: "sawtooth", under: 1_500 });
        return ring({ from: 790, to: 470, long: 0.4, loud: 0.05, attack: 0.02, wave: "sawtooth", under: 1_200, late: 0.17 });
      case "horn":
        for (const one of [0, 2]) ring({ from: note(one, 57), long: 0.55, loud: 0.05, attack: 0.05, wave: "sawtooth", under: 700 });
        return;
      case "splash":
        return hiss({ from: 1_900, to: 600, q: 0.6, long: 0.4, loud: 0.2, attack: 0.02 });
      case "steam":
        return hiss({ from: 3_600, to: 2_400, q: 0.6, long: 0.7, loud: 0.09, attack: 0.05 });
      case "whoosh":
        hiss({ from: 300, to: 900, q: 0.5, kind: "lowpass", long: 1.1, loud: 0.26, attack: 0.3 });
        return ring({ from: note(0, 38), long: 0.9, loud: 0.08, attack: 0.2 });
      case "pass":
        // It comes, and as it goes it is lower.
        ring({ from: note(step % 3, 50), to: note(step % 3, 50) * 0.84, glide: 0.24, long: 0.7, loud: 0.05, attack: 0.16, wave: "sawtooth", under: 620 });
        return hiss({ from: 1_500, to: 420, q: 0.6, long: 0.8, loud: 0.2, attack: 0.16 });
      case "lamp":
        ring({ from: note(0, 43), long: 0.24, loud: 0.09, attack: 0.03 });
        return hiss({ from: 700, to: 300, q: 0.8, long: 0.2, loud: 0.12, attack: 0.05 });
      case "wiper":
        hiss({ from: 900, to: 1_500, q: 1.6, long: 0.42, loud: 0.13, attack: 0.12 });
        return ring({ from: 150, to: 96, long: 0.07, loud: 0.12, late: 0.4 });
      case "tick":
        return ring({ from: note(step ? 2 : 0, 84), long: 0.03, loud: 0.08, wave: "triangle" });
    }
  }

  /** It has a question: two notes that go up and wait, clear of everything else. */
  ask(chord: Chord): void {
    const now = this.context.currentTime + 0.02;
    const top = [2, 4].map((index) => 72 + ((((chord.tones[index % chord.tones.length]! - 72) % 12) + 12) % 12));
    top.sort((a, b) => a - b);
    for (const [index, pitch] of top.entries()) for (const share of [0, 0.62]) this.bent(pitch, now + index * 0.2 + share, { ratio: 3, bend: 0.4, fade: 0.8, long: 1, loud: share ? 0.06 : 0.17, to: this.effects, let: 0.4 });
  }

  /** The work is done: home, by way of the whole chord. */
  end(chord: Chord, well: boolean): void {
    const now = this.context.currentTime + 0.03;
    const { root, tones } = chord;
    const third = tones[1]!;
    const hand = well ? [root, third, tones[2]!, tones[3]!, tones[4] ?? root, third, tones[2]!] : [tones[2]!, third, root];
    let pitch = 59;
    hand.forEach((tone, index) => {
      if (well) while ((pitch = pitch + 1) % 12 !== tone);
      else pitch = 60 + ((((tone - 60) % 12) + 12) % 12);
      this.bent(pitch, now + index * (well ? 0.09 : 0.26), { ratio: well ? 3.5 : 1, bend: 0.6, fade: 1.3, long: 2.4, loud: 0.13, to: this.effects, let: 0.8 });
    });
  }
}

/** Wherever it was on its way to, it stays where it is now. */
function hold(param: AudioParam, time: number): void {
  if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(time);
  else {
    param.cancelScheduledValues(time);
    param.setValueAtTime(param.value, time);
  }
}
function slide(param: AudioParam, to: number, time: number, over: number): void {
  hold(param, time);
  // Firefox can't hold: it starts from what there is.
  param.setValueAtTime(param.value, time);
  param.linearRampToValueAtTime(to, time + over);
}
