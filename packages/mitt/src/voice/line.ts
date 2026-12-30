/*
 * What the page and a call say to each other over their line, besides sound:
 * binary, 16-bit PCM with 16,000 samples a second, both ways.
 */

/** Why a call is over: the person ended it or was gone, the agent hung up, nobody said anything for long, it took as long as one may, or something broke. */
export type EndedBecause = "ended" | "hung-up" | "idle" | "time" | "failed";

export type FromPage =
  | { readonly t: "say"; readonly text: string }
  /** Stop talking. */
  | { readonly t: "barge_in" }
  | { readonly t: "end" };

export type ToPage =
  | { readonly t: "ready"; readonly sessionId: string; readonly agent: string; readonly model: string; readonly tools: ReadonlyArray<string> }
  | { readonly t: "state"; readonly state: "listening" | "thinking" | "speaking" }
  /** What it has heard so far of what is being said. */
  | { readonly t: "hearing"; readonly text: string }
  | { readonly t: "utterance"; readonly text: string }
  | { readonly t: "speech"; readonly turnId: number; readonly text: string }
  | { readonly t: "speech_end"; readonly turnId: number }
  | { readonly t: "tool"; readonly name: string; readonly phase: "start" | "done" | "error" }
  /** Something was passed on to the person's own agent, or word that came from it was told. */
  | { readonly t: "mitt"; readonly phase: "asked" | "told"; readonly text: string }
  /** Stop playing at once. */
  | { readonly t: "clear" }
  | { readonly t: "error"; readonly message: string };

/** Another line to the same call took over. */
export const TAKEN_OVER = 4_400;

/** With this header the daemon shows a call that it is the one that asks. */
export const SECRET_HEADER = "x-mitt-call";
/** What the daemon asks a call for, at its own port. */
export const LINE_PATH = "/line";
export const END_PATH = "/end";
