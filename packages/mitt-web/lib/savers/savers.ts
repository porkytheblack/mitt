import type { Glove } from "../mitt/gloves";
import { runOf } from "../mitt/cues";
import type { Item } from "../timeline";
import { tileOf } from "../work";
import { hash, type Field } from "./field";
import { Passage } from "./passage";
import type { Moment, Scene, Show, Size, Work } from "./scene";
import { BRIDGE } from "./scenes/bridge";
import { CAFE } from "./scenes/cafe";
import { CODER } from "./scenes/coder";
import { DEEP } from "./scenes/deep";
import { DRIVE } from "./scenes/drive";
import { FLIGHT } from "./scenes/flight";
import { MOON } from "./scenes/moon";
import { RAIN } from "./scenes/rain";
import { SPACE } from "./scenes/space";
import { SUSHI } from "./scenes/sushi";
import { TOWER } from "./scenes/tower";
import { TRAIN } from "./scenes/train";
import { WORKS } from "./scenes/works";
import { WORLDS } from "./scenes/worlds";
import { WRITER } from "./scenes/writer";

// Agent savers: what is on the screen while the agent works for hours. Each
// is a small world the glove is about in, and the work itself changes it:
// every step lights a window or lets a marble go. Nothing here knows of the
// page, so all of it can be painted and tested without one.

export const SAVERS = [TRAIN, DRIVE, FLIGHT, SPACE, MOON, BRIDGE, CAFE, SUSHI, WRITER, CODER, RAIN, DEEP, TOWER, WORLDS, WORKS] as const satisfies ReadonlyArray<Scene>;
export type Saver = (typeof SAVERS)[number];
export type SaverId = Saver["id"];
/** One of them, or on and on from one to another. */
export type SaverChoice = SaverId | "any";

export const saverOf = (id: string | null | undefined): Saver | undefined => SAVERS.find((saver) => saver.id === id);

/** How long it stays somewhere before it goes on, in seconds: this, and up to so much more. */
const STAY = [230, 200] as const;
/** It goes to one of so many: those it hasn't been to for the longest time. */
const OPEN = 4;

/** What the work in a conversation has come to, for the scenes. */
export function workOf(items: ReadonlyArray<Item>): Omit<Work, "seconds"> {
  let [steps, edits] = [0, 0];
  for (const item of runOf(items)) {
    if (item.kind !== "tool" || !item.result) continue;
    steps++;
    if (item.result.status === "success" && tileOf(item.name).kind === "edit") edits++;
  }
  return { steps, edits };
}

/** About this many dots on the screen, whatever its size: how large one is, in CSS pixels. */
const DOTS = 130_000;
export const dotFor = (width: number, height: number): number => Math.max(1, Math.round(Math.sqrt((width * height) / DOTS)));

/** The scene that is on, and the way from it to the next. */
export class Reel {
  /** Where it is, or, past the middle of the way, where it will be. */
  saver: Saver;
  private show: Show;
  private passage: { readonly way: Passage; readonly to: Saver; readonly show: Show } | undefined;
  private since = 0;
  private stay = 0;
  /** Where it has been, and which of them it is at: the person may go back. */
  private readonly trail: SaverId[];
  private place = 0;
  private wanted = 0;

  constructor(
    private readonly size: Size,
    private readonly glove: Glove,
    private readonly choice: SaverChoice,
    private seed: number,
    first?: SaverId,
    day?: number,
  ) {
    this.saver = saverOf(first ?? choice) ?? SAVERS[Math.floor(seed) % SAVERS.length]!;
    this.show = this.saver.begin(size, glove, seed, day);
    this.trail = [this.saver.id];
    this.settle();
  }

  private settle(): void {
    this.since = 0;
    this.stay = STAY[0] + hash(this.seed, 31) * STAY[1];
  }

  /** Where to, if so. */
  get bound(): Saver | undefined {
    return this.passage?.to;
  }
  /** What time it is there. */
  get day(): number {
    return this.show.day;
  }

  /**
   * Goes on to another, or, below zero, back to where it was. Pressed for, it
   * makes haste. `atOnce`: without the way there.
   */
  turn(by: number, atOnce = false): void {
    if (this.passage) {
      // It gets to where it is going first.
      this.wanted = by;
      return;
    }
    this.wanted = 0;
    const place = this.place + (by < 0 ? -1 : 1);
    if (place < 0) this.trail.unshift(this.another());
    else if (place >= this.trail.length) this.trail.push(this.another());
    this.place = Math.max(0, place);
    const to = saverOf(this.trail[this.place])!;
    const show = to.begin(this.size, this.glove, ++this.seed, this.show.day);
    if (atOnce) return this.arrive(to, show, 0);
    this.passage = { way: new Passage(this.size, this.glove, this.seed, { id: this.saver.id, show: this.show }, { id: to.id, show }, by !== 0), to, show };
  }

  /** One it hasn't been to, or not for a long time; which, nobody knows. */
  private another(): SaverId {
    const last = new Map(this.trail.map((id, index) => [id, index] as const));
    const ago = SAVERS.map(({ id }) => id).filter((id) => id !== this.saver.id).sort((a, b) => (last.get(a) ?? -1) - (last.get(b) ?? -1));
    const open = ago.slice(0, Math.max(OPEN, ago.filter((id) => !last.has(id)).length));
    return open[Math.floor(hash(this.seed, 13 + this.trail.length) * open.length)]!;
  }

  private arrive(to: Saver, show: Show, since: number): void {
    this.passage = undefined;
    this.saver = to;
    this.show = show;
    this.settle();
    this.since = since;
    this.stay += since;
  }

  go(moment: Moment): void {
    this.since += moment.dt;
    const { passage } = this;
    if (!passage) {
      this.show.go({ ...moment, t: this.since });
      if (this.choice === "any" && this.since > this.stay) this.turn(0);
      return;
    }
    const { way, to, show } = passage;
    const quiet = { ...moment, say: () => undefined };
    if (way.share < 0.5) this.show.go({ ...quiet, t: this.since });
    way.go(moment);
    show.go({ ...quiet, t: way.age });
    if (way.share > 0.5) this.saver = to;
    if (!way.over) return;
    this.arrive(to, show, way.age);
    moment.say("land", { loud: 0.6 });
    if (this.wanted) this.turn(this.wanted);
  }

  paint(field: Field, away: boolean): void {
    (this.passage?.way ?? this.show).paint(field, away);
  }

  get at(): { readonly x: number; readonly y: number } {
    return (this.passage?.way ?? this.show).glove;
  }
  poke(): void {
    (this.passage?.way ?? this.show).poke();
  }
}
