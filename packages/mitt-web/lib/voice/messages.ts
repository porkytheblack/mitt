// What is said over a call's line beside the sound itself.

/** What the voice is at, as its session has it. */
export type VoiceState = "listening" | "thinking" | "speaking";
export type ToolPhase = "start" | "done" | "error";

export type FromCall =
  | { readonly t: "ready" }
  | { readonly t: "state"; readonly state: VoiceState }
  /** What it has heard so far of what is still being said. */
  | { readonly t: "hearing"; readonly text: string }
  | { readonly t: "utterance"; readonly text: string }
  /** The next words of what it says. */
  | { readonly t: "speech"; readonly turnId: string; readonly text: string }
  | { readonly t: "speech_end"; readonly turnId: string }
  | { readonly t: "tool"; readonly name: string; readonly phase: ToolPhase }
  /** Passed on to the personal agent, or word from it. */
  | { readonly t: "mitt"; readonly phase: "asked" | "told"; readonly text: string }
  | { readonly t: "clear" }
  | { readonly t: "error"; readonly message: string };

export type ToCall = { readonly t: "say"; readonly text: string } | { readonly t: "barge_in" } | { readonly t: "end" };

/** What each must have, in words, to be believed. */
const WORDS: Readonly<Record<FromCall["t"], ReadonlyArray<string>>> = {
  ready: [],
  state: ["state"],
  hearing: ["text"],
  utterance: ["text"],
  speech: ["turnId", "text"],
  speech_end: ["turnId"],
  tool: ["name", "phase"],
  mitt: ["phase", "text"],
  clear: [],
  error: ["message"],
};

/** Undefined for what a page of this age doesn't know. */
export function readMessage(data: string): FromCall | undefined {
  let said: unknown;
  try {
    said = JSON.parse(data);
  } catch {
    return undefined;
  }
  if (!said || typeof said !== "object") return undefined;
  const message = said as Record<string, unknown>;
  const words = typeof message["t"] === "string" && Object.hasOwn(WORDS, message["t"]) ? WORDS[message["t"] as FromCall["t"]] : undefined;
  return words?.every((word) => typeof message[word] === "string") ? (message as unknown as FromCall) : undefined;
}
