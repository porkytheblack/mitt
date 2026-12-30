import type { Glove } from "../mitt/gloves";
import type { Field } from "./field";
import type { Say } from "./noises";

/** What the work has come to, for a scene to show in its own way. All of it since the message that began it. */
export interface Work {
  /** How long it has gone on, in seconds. */
  readonly seconds: number;
  /** Calls that are done. */
  readonly steps: number;
  /** Files changed. */
  readonly edits: number;
}

export const NO_WORK: Work = { seconds: 0, steps: 0, edits: 0 };

export interface Moment {
  /** Seconds since the scene began, and since it last moved. */
  readonly t: number;
  readonly dt: number;
  readonly work: Work;
  /** Beats since the music began, and how many there are in a second. They go on without any music. */
  readonly beat: number;
  readonly pace: number;
  /** Tells what is to be heard. */
  readonly say: Say;
}

/** A scene that is on: it keeps what is where in it. */
export interface Show {
  /** Lets time pass. */
  go(moment: Moment): void;
  /** Paints every cell of the field. `away`: the glove is needed elsewhere, and isn't in the picture. */
  paint(field: Field, away: boolean): void;
  /** What time of the day it is: 0 is dawn, a little over a half dusk. */
  readonly day: number;
  /** Where the glove stands, in cells. */
  readonly glove: { readonly x: number; readonly y: number };
  /** The person pressed the glove. */
  poke(): void;
  /** Where one sits in something: how much of one's seat there is, 0 to 1. One gets out of it to go elsewhere. */
  seat?(share: number): void;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Scene<Id extends string = string> {
  readonly id: Id;
  readonly name: string;
  /** What is to be seen. */
  readonly about: string;
  /** What the work does in it. */
  readonly work: string;
  /** `day`: what time it is there. Its own time, unless one comes from somewhere. */
  begin(size: Size, glove: Glove, seed: number, day?: number): Show;
}
