import type { Call } from "./call";
import type { PastCall } from "./calls";

// A call in words: for those who don't see the scene, and for everybody who
// wants to be sure of what they see.

const TOOLS: Readonly<Record<string, string>> = { web_search: "Searching the web", background_work: "Looking at what is under way" };

/** What the voice is at. */
export function statusOf({ talk, muted, asleep, playing }: Pick<Call, "talk" | "muted" | "asleep" | "playing">): string {
  if (talk.stage === "over") return "The call is over";
  if (talk.stage === "calling") return "Calling…";
  if (talk.stage === "away") return "The line broke. Trying again…";
  if (asleep) return "Press anywhere to hear it";
  const tool = talk.tools.findLast((name) => TOOLS[name]);
  if (tool) return TOOLS[tool]!;
  if (playing || talk.state === "speaking") return muted ? "Speaking, and you are muted" : "Speaking";
  if (talk.state === "thinking") return "Thinking";
  return muted ? "You are muted" : "Listening";
}

/** How a call that is over ended, where that is worth a word. */
export function endOf({ endedBecause }: PastCall): string | undefined {
  if (endedBecause === "idle") return "It ended after a while without a word.";
  if (endedBecause === "time") return "It had gone on for as long as a call can.";
  if (endedBecause === "failed" || endedBecause === "lost") return "It broke off.";
  return undefined;
}
