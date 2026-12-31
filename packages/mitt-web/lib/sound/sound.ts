import type { Heard, Noise } from "../savers/noises";
import type { SaverId } from "../savers/savers";
import { Band, type Air } from "./band";
import type { PlaceId } from "./room";
import { Composer, type Bar, type Chord, type Manner } from "./tunes";

// The music that is on: it writes ahead by a bar or so, plays that on the
// dot, and tells the scene which beat it is, so that what is seen and what is
// heard are the same thing.

/** How it sounds in each of the scenes. Where it is `live`, one hears the place itself, and the music waits outside. */
export const MANNERS: Readonly<Record<SaverId, Manner & { readonly air: Air; readonly live?: PlaceId }>> = {
  train: { key: 7, modes: ["major", "lydian", "dorian"], tempo: 78, leads: ["horn", "kalimba", "flute", "guitar"], arps: ["guitar", "kalimba"], busy: 0.7, swing: 0.62, air: "rails" },
  drive: { key: 4, modes: ["major", "dorian", "lydian"], tempo: 84, leads: ["guitar", "vibes", "horn", "kalimba"], arps: ["guitar", "vibes"], busy: 0.8, swing: 0.6, air: "road" },
  flight: { key: 10, modes: ["lydian", "major"], tempo: 74, leads: ["flute", "glass", "horn", "bells"], arps: ["guitar", "glass", "box"], busy: 0.55, swing: 0.57, air: "aloft" },
  deep: { key: 2, modes: ["dorian", "minor", "lydian"], tempo: 66, leads: ["glass", "bells", "vibes"], arps: ["box", "glass", "vibes"], busy: 0.25, swing: 0.56, air: "sea" },
  tower: { key: 5, modes: ["major", "lydian"], tempo: 82, leads: ["kalimba", "bells", "horn", "guitar"], arps: ["kalimba", "guitar", "box"], busy: 0.8, swing: 0.6, air: "wind" },
  cafe: { key: 5, modes: ["major", "dorian"], tempo: 76, leads: ["vibes", "guitar", "horn"], arps: ["guitar", "vibes"], busy: 0.5, swing: 0.62, air: "cafe", live: "cafe" },
  sushi: { key: 8, modes: ["major", "dorian"], tempo: 78, leads: ["kalimba", "flute", "box"], arps: ["kalimba", "box"], busy: 0.45, swing: 0.58, air: "cafe", live: "sushi" },
  writer: { key: 5, modes: ["minor", "dorian"], tempo: 68, leads: ["guitar", "box", "vibes"], arps: ["guitar", "box"], busy: 0.35, swing: 0.6, air: "study", live: "writer" },
  coder: { key: 9, modes: ["dorian", "minor"], tempo: 82, leads: ["vibes", "box", "flute"], arps: ["box", "vibes"], busy: 0.55, swing: 0.58, air: "desk", live: "coder" },
  space: { key: 3, modes: ["lydian", "major"], tempo: 68, leads: ["glass", "bells", "horn"], arps: ["glass", "box"], busy: 0.25, swing: 0.55, air: "suit", live: "space" },
  moon: { key: 10, modes: ["lydian", "major"], tempo: 66, leads: ["glass", "bells", "box"], arps: ["box", "glass"], busy: 0.25, swing: 0.55, air: "suit", live: "moon" },
  bridge: { key: 1, modes: ["lydian", "major"], tempo: 74, leads: ["glass", "vibes", "bells"], arps: ["box", "glass"], busy: 0.4, swing: 0.55, air: "ship", live: "bridge" },
  rain: { key: 9, modes: ["minor", "dorian"], tempo: 70, leads: ["horn", "vibes", "flute", "guitar"], arps: ["vibes", "guitar"], busy: 0.65, swing: 0.63, air: "rain" },
  worlds: { key: 3, modes: ["lydian", "major"], tempo: 72, leads: ["glass", "bells", "flute", "box"], arps: ["box", "glass"], busy: 0.35, swing: 0.55, air: "space" },
  works: { key: 0, modes: ["major", "dorian"], tempo: 80, leads: ["kalimba", "flute", "box", "vibes"], arps: ["box", "kalimba"], busy: 0.6, swing: 0.6, air: "room" },
};

/** What isn't tied to anything seen to the moment falls in with the music. */
const LOOSE: ReadonlySet<Noise> = new Set<Noise>(["chime", "sprout", "bubble", "hello", "glad", "whistle", "comet", "horn", "neon", "leap", "giggle", "bird", "gull", "owl", "whale", "spin", "yoyo"]);
/** How far ahead it plays, in seconds: more while the page is out of sight, where timers only run once a second. */
const AHEAD = { seen: 0.35, unseen: 2.6 } as const;

interface Ahead {
  readonly bar: Bar;
  readonly from: number;
}

export class Sound {
  private readonly band: Band;
  private readonly composer: Composer;
  private readonly timer: ReturnType<typeof setInterval>;
  /** A beat, and when that was: what all other times are worked out from. */
  private anchor: { beat: number; time: number; pace: number };
  private next: number;
  private readonly bars: Ahead[] = [];
  private over = false;
  /** Until when music is still heard that is on its way out. */
  private fades = 0;
  private readonly lately = new Map<Noise, number>();

  /** `beat` is where the scene has got to. */
  constructor(
    private readonly context: AudioContext,
    scene: SaverId,
    beat: number,
    seed: number,
  ) {
    const manner = MANNERS[scene];
    this.composer = new Composer(manner, seed);
    this.band = new Band(context, seed);
    this.band.level(0, 0);
    this.anchor = { beat, time: context.currentTime + 0.12, pace: manner.tempo / 60 };
    // From the middle of a bar, rather than nothing until the next.
    this.next = Math.floor(beat / 4) * 4;
    this.band.place(manner.air);
    this.band.live(manner.live, 0.1);
    this.band.level(1, 2.4);
    this.timer = setInterval(() => this.write(), 90);
    this.write();
  }

  get pace(): number {
    return this.anchor.pace;
  }
  /** Which beat is heard just now. */
  get beat(): number {
    const late = this.context.outputLatency || this.context.baseLatency || 0;
    return this.beatAt(this.context.currentTime - late);
  }
  private beatAt(time: number): number {
    return this.anchor.beat + (time - this.anchor.time) * this.anchor.pace;
  }
  private timeOf(beat: number): number {
    return this.anchor.time + (beat - this.anchor.beat) / this.anchor.pace;
  }

  private write(): void {
    const ahead = document.hidden ? AHEAD.unseen : AHEAD.seen;
    while (!this.over && this.timeOf(this.next) < this.context.currentTime + ahead) {
      // The machine slept, or was busy: go on from here, not through all that was missed.
      if (this.timeOf(this.next) < this.context.currentTime - 1) this.next = Math.ceil(this.beat / 4) * 4;
      const bar = this.composer.next();
      const pace = this.composer.tempo / 60;
      if (pace !== this.anchor.pace) this.anchor = { beat: this.next, time: this.timeOf(this.next), pace };
      const from = this.next;
      this.bars.push({ bar, from });
      if (this.bars.length > 4) this.bars.shift();
      const gone = this.beatAt(this.context.currentTime) - from;
      const left = ({ at }: { readonly at: number }) => at >= gone;
      if (this.band.plays || this.fades > this.timeOf(from)) this.band.play({ ...bar, notes: bar.notes.filter(left), hits: bar.hits.filter(left) }, (at) => this.timeOf(from + at));
      this.next += 4;
    }
    if (!this.over) this.band.ahead(this.context.currentTime + ahead, document.hidden);
  }

  private get chord(): Chord {
    const { beat } = this;
    return (this.bars.findLast(({ from }) => from <= beat + 0.05) ?? this.bars[0]!).bar.chord;
  }

  /** Something happened in the scene. */
  say(noise: Noise, how: Heard = {}): void {
    const now = this.context.currentTime;
    if (this.over || document.hidden || now - (this.lately.get(noise) ?? -9) < 0.03) return;
    this.lately.set(noise, now);
    const { beat } = this;
    // On the next sixteenth, unless that is just gone.
    const at = LOOSE.has(noise) ? Math.max(now, this.timeOf(Math.ceil(beat * 4 - 0.25) / 4)) : now;
    this.band.noise(noise, how, this.chord, at + 0.004, 1 / this.anchor.pace);
  }

  /** The scene sets out for another: fewer play, and what they play begins to be like that of the other. */
  travel(scene: SaverId): void {
    this.composer.turnTo(MANNERS[scene], true);
    // Out in the street there is music again, unless one only goes from work to work; and before one gets there, a place is made ready.
    const { live } = MANNERS[scene];
    if (live) this.band.furnish(live);
    if (!live) this.band.live(undefined, 7);
    else if (!this.band.plays) this.band.live("way", 5);
  }
  /** It is in sight now, and to be heard. */
  near(scene: SaverId): void {
    this.band.place(MANNERS[scene].air, 9);
    const { live } = MANNERS[scene];
    if (live && this.band.plays) this.fades = this.context.currentTime + 7;
    this.band.live(live, 7);
  }
  /** It is there, on the way there or at once. */
  goTo(scene: SaverId): void {
    this.composer.turnTo(MANNERS[scene]);
    this.near(scene);
  }

  /** How much of the night there is in the picture, 0 to 1. */
  set night(value: number) {
    this.composer.night = value;
    this.band.night = value;
  }

  /** How much is being done, 0 to 1: more of it brings more players in. */
  set energy(value: number) {
    this.composer.energy = value;
  }

  /** There is a question: it sounds, and the music waits under it. */
  ask(on: boolean): void {
    this.band.hush(on);
    if (on) this.band.ask(this.chord);
  }

  /** Ends, with a last chord if the work did, and lets go of the sound card. */
  async stop(how: "done" | "failed" | "left"): Promise<void> {
    if (this.over) return;
    this.over = true;
    clearInterval(this.timer);
    if (how !== "left") this.band.end(this.chord, how === "done");
    const seconds = how === "left" ? 0.7 : 3.4;
    this.band.level(0, seconds);
    await new Promise((resolve) => setTimeout(resolve, seconds * 1_000 + 80));
    this.band.close();
    await this.context.close();
  }
}

/**
 * Starts it. Undefined where the browser won't have it: before the person has
 * pressed anything on the page, or without a sound card.
 */
export async function soundFor(scene: SaverId, beat: () => number, seed: number): Promise<Sound | undefined> {
  if (typeof AudioContext === "undefined") return undefined;
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return undefined;
  try {
    const context = new AudioContext({ latencyHint: "interactive" });
    // Refused, this never settles in some browsers.
    await Promise.race([context.resume(), new Promise((resolve) => setTimeout(resolve, 600))]);
    if (context.state === "running") return new Sound(context, scene, beat(), seed);
    await context.close();
  } catch {
    // Nothing to play it on.
  }
  return undefined;
}
