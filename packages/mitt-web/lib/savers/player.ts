import { gloveOf, type GloveId } from "../mitt/gloves";
import { MANNERS, soundFor, type Sound } from "../sound/sound";
import { clamp, Field } from "./field";
import { hourAt } from "./light";
import type { Heard, Noise } from "./noises";
import { dotFor, Reel, SAVERS, type Saver, type SaverChoice, type SaverId } from "./savers";
import { NO_WORK, type Work } from "./scene";

// A saver on a canvas, for as long as it is on: it moves the scene, paints
// it, and keeps it and the music on one clock.

/** How much time may pass in one go, in seconds, however long nothing was painted. */
const STEP = 0.2;
/** What a picture may cost, in milliseconds, for there to be this many of them a second. */
const RATES = [
  { cost: 6, every: 33 },
  { cost: 14, every: 50 },
  { cost: Infinity, every: 80 },
] as const;
/** A scene that stands still shows itself this far in, in seconds, when there is something to see. */
const STILL_AT = 24;
/** As many steps as this in a minute and everybody plays. */
const BUSY = 14;
/** How near a press must be to be the glove's, in cells round its middle. */
const NEAR = { up: 20, x: 22, y: 26 } as const;

export interface PlayerOptions {
  readonly glove: GloveId;
  readonly choice: SaverChoice;
  readonly first?: SaverId;
  readonly seed: number;
  /** Nothing moves: one picture of each scene. */
  readonly still: boolean;
  /** Another scene is on. */
  readonly onScene: (saver: Saver) => void;
}

export class Player {
  /** What the work has come to. */
  work: Work = NO_WORK;
  private reel!: Reel;
  private field!: Field;
  private image!: ImageData;
  private dot = 1;
  private sizes = 0;
  private frame: number | undefined;
  private last: number | undefined;
  private cost = 6;
  private gone = false;
  private beat = 0;
  private sound: Sound | undefined;
  private wanted = false;
  private away = false;
  private asks = false;
  private readonly steps: { readonly at: number; readonly steps: number }[] = [];

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly options: PlayerOptions,
  ) {
    this.resize();
    document.addEventListener("visibilitychange", this.wake);
    this.wake();
  }

  get saver(): Saver {
    return this.reel.saver;
  }

  /** The screen has another size, and the scene is laid out for it anew. */
  resize(): void {
    const { innerWidth, innerHeight, devicePixelRatio } = window;
    // Whole pixels of the screen, or the dots come out uneven.
    this.dot = Math.max(1, Math.round(dotFor(innerWidth, innerHeight) * devicePixelRatio)) / devicePixelRatio;
    const size = { width: Math.ceil(innerWidth / this.dot), height: Math.ceil(innerHeight / this.dot) };
    if (this.field?.width === size.width && this.field.height === size.height) return;
    const { glove, choice, seed } = this.options;
    this.reel = new Reel(size, gloveOf(glove), choice, seed + this.sizes++, this.reel?.saver.id ?? this.options.first, this.reel?.day);
    this.field = new Field(size.width, size.height);
    this.image = new ImageData(new Uint8ClampedArray(this.field.cells.buffer as ArrayBuffer), size.width, size.height);
    Object.assign(this.canvas, size);
    Object.assign(this.canvas.style, { width: `${size.width * this.dot}px`, height: `${size.height * this.dot}px` });
    if (this.options.still) this.stand();
  }

  private readonly wake = (): void => {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = this.last = undefined;
    if (!document.hidden && !this.gone && !this.options.still) this.frame = requestAnimationFrame(this.run);
  };

  private readonly run = (now: number): void => {
    this.frame = requestAnimationFrame(this.run);
    const every = RATES.find(({ cost }) => this.cost < cost)!.every;
    // The screen's own frames don't come to the millisecond.
    if (this.last !== undefined && now - this.last < every - 3) return;
    const dt = Math.min(STEP, (now - (this.last ?? now)) / 1_000);
    this.last = now;
    const began = performance.now();
    this.go(dt);
    this.show();
    this.cost += (performance.now() - began - this.cost) * 0.05;
  };

  private go(dt: number): void {
    const pace = this.sound?.pace ?? MANNERS[this.saver.id].tempo / 60;
    // Never back, when what is heard is a little behind.
    this.beat = this.sound ? Math.max(this.beat, this.sound.beat) : this.beat + dt * pace;
    const { saver } = this;
    const { bound } = this.reel;
    this.reel.go({ t: 0, dt, work: this.work, beat: this.beat, pace, say: this.say });
    this.follow(saver, bound);
    this.listenToWork();
  }

  /** The music sets out with the scene, and gets there with it. */
  private follow(saver: Saver, bound: Saver | undefined): void {
    const { sound, reel } = this;
    if (this.saver !== saver) {
      if (bound) sound?.near(this.saver.id);
      else sound?.goTo(this.saver.id);
      this.options.onScene(this.saver);
    }
    if (reel.bound !== bound) {
      if (reel.bound) sound?.travel(reel.bound.id);
      else sound?.goTo(this.saver.id);
    }
  }

  private readonly say = (noise: Noise, how?: Heard): void => {
    // With the glove gone to ask something, what it did last isn't news.
    if (!this.away) this.sound?.say(noise, how);
  };

  private show(): void {
    this.reel.paint(this.field, this.away);
    this.canvas.getContext("2d")?.putImageData(this.image, 0, 0);
  }

  /** One picture, from some way into the scene. */
  private stand(): void {
    for (let t = 0; t < STILL_AT; t += 0.1) this.go(0.1);
    this.show();
  }

  /** The more is being done, the more of the band plays. */
  private listenToWork(): void {
    const now = performance.now();
    const latest = this.steps[this.steps.length - 1];
    if (latest && now - latest.at < 2_000) return;
    this.steps.push({ at: now, steps: this.work.steps });
    while (this.steps.length > 1 && now - this.steps[0]!.at > 60_000) this.steps.shift();
    if (!this.sound) return;
    this.sound.energy = clamp((this.work.steps - this.steps[0]!.steps) / BUSY);
    this.sound.night = hourAt(this.reel.day).night;
  }

  /** On to another scene, or back to the one before: the glove goes there. */
  turn(by: number): void {
    const { still } = this.options;
    const { saver } = this;
    const { bound } = this.reel;
    this.reel.turn(by, still);
    this.follow(saver, bound);
    if (still) this.stand();
  }

  /** Presses the glove, if it is there. Coordinates of the screen. */
  press(x: number, y: number): boolean {
    const { at } = this.reel;
    if (this.away || Math.abs(x / this.dot - at.x) > NEAR.x || Math.abs(y / this.dot - (at.y - NEAR.up)) > NEAR.y) return false;
    this.reel.poke();
    return true;
  }

  /** Music on or off. Answers whether there is any now. */
  async listen(on: boolean): Promise<boolean> {
    this.wanted = on;
    if (!on) {
      void this.sound?.stop("left");
      this.sound = undefined;
      return false;
    }
    if (this.sound) return true;
    const sound = await soundFor(this.saver.id, () => this.beat, this.options.seed + Math.floor(performance.now()));
    // Meanwhile it was turned off again, or on a second time.
    if (sound && (!this.wanted || this.gone || this.sound)) void sound.stop("left");
    else if (sound) {
      this.sound = sound;
      if (this.reel.bound) sound.travel(this.reel.bound.id);
      if (this.asks) sound.ask(true);
    }
    return this.sound !== undefined;
  }

  /** The glove leaves the scene to ask the person something, or to hand something over, and comes back. */
  call(what: "question" | "letter" | undefined): void {
    const asks = what === "question";
    if (what === "letter") this.sound?.say("hello");
    if (this.asks !== asks) this.sound?.ask(asks);
    this.asks = asks;
    this.away = what !== undefined;
    if (this.options.still) this.show();
  }

  /** The work is over: the last chord, and the glove goes to say so. */
  end(well: boolean): void {
    this.away = true;
    this.wanted = false;
    void this.sound?.stop(well ? "done" : "failed");
    this.sound = undefined;
    if (this.options.still) this.show();
  }

  close(): void {
    this.gone = true;
    void this.sound?.stop("left");
    this.sound = undefined;
    document.removeEventListener("visibilitychange", this.wake);
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
  }
}

const LAST = "mitt:last-scene";

/** Where a journey begins: anywhere but where the last one was when it ended. */
export function nextScene(): SaverId {
  const open = SAVERS.filter(({ id }) => id !== localStorage.getItem(LAST));
  return open[Math.floor(Math.random() * open.length)]!.id;
}
export const keepScene = (id: SaverId): void => localStorage.setItem(LAST, id);
