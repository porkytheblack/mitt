import type { Glove } from "../mitt/gloves";
import { runOf } from "../mitt/cues";
import type { Item } from "../timeline";
import { tileOf } from "../work";
import { clamp, dissolve, Field } from "./field";
import type { Moment, Scene, Show, Size, Work } from "./scene";
import { DEEP } from "./scenes/deep";
import { RAIN } from "./scenes/rain";
import { TOWER } from "./scenes/tower";
import { TRAIN } from "./scenes/train";
import { WORKS } from "./scenes/works";
import { WORLDS } from "./scenes/worlds";

// Agent savers: what is on the screen while the agent works for hours. Each
// is a small world the glove is about in, and the work itself changes it:
// every step lights a window or lets a marble go. Nothing here knows of the
// page, so all of it can be painted and tested without one.

export const SAVERS = [TRAIN, RAIN, DEEP, TOWER, WORLDS, WORKS] as const satisfies ReadonlyArray<Scene>;
export type Saver = (typeof SAVERS)[number];
export type SaverId = Saver["id"];
/** One of them, or one after the other. */
export type SaverChoice = SaverId | "any";

export const saverOf = (id: string | null | undefined): Saver | undefined => SAVERS.find((saver) => saver.id === id);

/** How long one is on when they take turns, and how long two are seen at once, in seconds. */
const TURN = 11 * 60;
const CHANGE = 2.4;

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

/** The scene that is on, and how one turns into the next. */
export class Reel {
  saver: Saver;
  private show: Show;
  private old: { readonly show: Show; t: number } | undefined;
  private since = 0;
  private readonly under: Field;

  constructor(
    private readonly size: Size,
    private readonly glove: Glove,
    private readonly choice: SaverChoice,
    private seed: number,
    first?: SaverId,
  ) {
    this.saver = saverOf(first ?? choice) ?? SAVERS[Math.floor(seed) % SAVERS.length]!;
    this.show = this.saver.begin(size, glove, seed);
    this.under = new Field(size.width, size.height);
  }

  /** Goes on to another, `by` places further. */
  turn(by: number): void {
    const at = SAVERS.indexOf(this.saver);
    this.saver = SAVERS[(at + by + SAVERS.length) % SAVERS.length]!;
    this.old = { show: this.show, t: this.since };
    this.show = this.saver.begin(this.size, this.glove, ++this.seed);
    this.since = 0;
  }

  go(moment: Moment): void {
    this.since += moment.dt;
    if (this.old) {
      this.old.t += moment.dt;
      this.old.show.go({ ...moment, t: this.old.t, say: () => undefined });
      if (this.since > CHANGE) this.old = undefined;
    }
    this.show.go({ ...moment, t: this.since });
    if (this.choice === "any" && this.since > TURN) this.turn(1);
  }

  paint(field: Field, away: boolean): void {
    this.show.paint(field, away);
    if (!this.old) return;
    // The one before goes dot by dot.
    this.old.show.paint(this.under, true);
    dissolve(field, this.under, clamp(this.since / CHANGE));
  }

  get at(): { readonly x: number; readonly y: number } {
    return this.show.glove;
  }
  poke(): void {
    this.show.poke();
  }
}
