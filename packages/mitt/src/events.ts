import { defaultEventFormatter, type AgentEvent, type ContentPart, type EventFormatter, type Message } from "glove-core";
import { DaemonError, type DaemonClient } from "mitt-daemon/client";
import { AGAIN_SOURCE, PERSON_SOURCE, modeOf, type Mode } from "./protocol.js";

/** A message the person sent, not something that happened. */
export const isPerson = (event: AgentEvent): boolean => event.source === PERSON_SOURCE;
/** That the person asked to try again (see again.ts). */
export const isAgain = (event: AgentEvent): boolean => event.source === AGAIN_SOURCE;

/** What Foundry is told of a message that the person took back before it was read. */
export const TAKEN_BACK = { suppress: "the person took it back" } as const;

/** Whether a turn may read a message now. A daemon that doesn't know the conversation has nothing to say against it. */
export const readsOf = (daemon: Pick<DaemonClient, "reads">, threadId: string, eventId: string): Promise<boolean> =>
  daemon.reads(threadId, eventId).catch((error: unknown) => {
    if (error instanceof DaemonError && error.status === 404) return true;
    throw error;
  });

const isPlain = (event: AgentEvent): boolean => isPerson(event) || isAgain(event);

const partsOf = (event: AgentEvent): ContentPart[] =>
  typeof event.content === "string" ? [{ type: "text", text: event.content }] : event.content;

/**
 * Messages the person sent while Mitt worked read as their own words,
 * not as an `<events>` delivery from someone else: they join the turn at its
 * next step, or start one if the turn has just ended. Mitt's note for when
 * they ask to try again stands as it is too. Anything else keeps Glove's
 * wrapper, after these.
 */
export const mittEventFormatter: EventFormatter = (events, phase) => {
  const [plain, others] = [events.filter(isPlain), events.filter((event) => !isPlain(event))];
  if (plain.length === 0) return defaultEventFormatter(events, phase);
  const parts = plain.flatMap(partsOf);
  if (others.length) {
    const wrapped = defaultEventFormatter(others, phase);
    parts.push(...(wrapped.content ?? [{ type: "text" as const, text: wrapped.text }]));
  }
  const text = parts.flatMap((part) => (part.type === "text" && part.text ? [part.text] : [])).join("\n\n");
  const media = parts.some((part) => part.type !== "text");
  const message: Message = { sender: "user", text, ...(media ? { content: parts } : {}), ...(plain.some(isPerson) ? {} : { framework_context: "host" as const }) };
  return message;
};

type Content = string | ReadonlyArray<ContentPart>;

const textOf = (content: Content): string =>
  typeof content === "string" ? content : content.flatMap((part) => (part.type === "text" && part.text ? [part.text] : [])).join("\n");

/** What an agent's turns are about to read, by the event it came in: Foundry itself passes on only text, and a message may hold pictures. */
export class Readings {
  private readonly ready = new Map<string, AgentEvent["content"]>();

  /** What an event is to say, for Foundry's `prepareEvent` to answer with. */
  say({ id }: AgentEvent, content: Content): { readonly say: string } {
    this.ready.set(id, typeof content === "string" ? content : [...content]);
    return { say: textOf(content) };
  }

  /** How the turn reads them: whole, and the person's as their own words. */
  readonly formatter: EventFormatter = (events, phase) => {
    const read = events.map((event) => ({ ...event, content: this.ready.get(event.id) ?? event.content }));
    for (const { id } of events) this.ready.delete(id);
    return mittEventFormatter(read, phase);
  };
}

/** The mode a run started by the person's message works in: the one they sent it in. */
export function personMode(events: ReadonlyArray<AgentEvent> | undefined): Mode | undefined {
  return modeOf(events?.filter(isPerson).map((event) => event.metadata?.mode).at(-1));
}
