import { defaultEventFormatter, type AgentEvent, type ContentPart, type EventFormatter, type Message } from "glove-core";
import { PERSON_SOURCE, modeOf, type Mode } from "../../src/protocol.js";

/** A message the person sent, not something that happened. */
export const isPerson = (event: AgentEvent): boolean => event.source === PERSON_SOURCE;

const partsOf = (event: AgentEvent): ContentPart[] =>
  typeof event.content === "string" ? [{ type: "text", text: event.content }] : event.content;

/**
 * Messages the person sent while Mitt worked read as their own words,
 * not as an `<events>` delivery from someone else: they join the turn at its
 * next step, or start one if the turn has just ended. Anything else keeps
 * Glove's wrapper, after the person's words.
 */
export const mittEventFormatter: EventFormatter = (events, phase) => {
  const person = events.filter(isPerson);
  if (person.length === 0) return defaultEventFormatter(events, phase);
  const parts = person.flatMap(partsOf);
  const others = events.filter((event) => !isPerson(event));
  if (others.length) {
    const wrapped = defaultEventFormatter(others, phase);
    parts.push(...(wrapped.content ?? [{ type: "text" as const, text: wrapped.text }]));
  }
  const text = parts.flatMap((part) => (part.type === "text" && part.text ? [part.text] : [])).join("\n\n");
  const media = parts.some((part) => part.type !== "text");
  const message: Message = { sender: "user", text, ...(media ? { content: parts } : {}) };
  return message;
};

/** The mode a run started by the person's message works in: the one they sent it in. */
export function personMode(events: ReadonlyArray<AgentEvent> | undefined): Mode | undefined {
  return modeOf(events?.filter(isPerson).map((event) => event.metadata?.mode).at(-1));
}
