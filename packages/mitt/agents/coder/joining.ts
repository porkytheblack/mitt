import type { AgentEvent, EventFormatter, StoreAdapter } from "glove-core";
import type { FoundryAgentDefinition, FoundryMessageInput } from "glove-foundry";
import { PROMPT_BLOCKED_EVENT, type PromptBlockedEvent } from "../../src/protocol.js";
import { admit } from "./admit.js";
import { isPerson, mittEventFormatter } from "../../src/events.js";
import { textOf } from "./message.js";
import type { RunContext } from "./run-context.js";

/*
 * Messages the person sends while the agent works, or just as it ends, reach
 * a run as events. Foundry has each made ready as the turn takes it, and the
 * agent gets it as it would the first message of a turn.
 */

/** What a run makes them ready with, and how many its agent got. */
interface Joining {
  readonly run: RunContext;
  readonly store: Pick<StoreAdapter, "appendMessages">;
  taken: number;
}

const joining = new Map<string, Joining>();

/** From here on the run takes what the person sends it. Answers with how many messages its agent got so far. */
export function takeMessages(runId: string, run: RunContext, store: Joining["store"]): Readonly<Pick<Joining, "taken">> {
  const taking: Joining = { run, store, taken: 0 };
  joining.set(runId, taking);
  return taking;
}

/** What the turn is about to read, by the event it came in: Foundry itself passes on only text, and a message may hold pictures. */
const ready = new Map<string, AgentEvent["content"]>();

const say = ({ id }: AgentEvent, content: FoundryMessageInput) => {
  ready.set(id, typeof content === "string" ? content : [...content]);
  return { say: textOf(content) };
};

export const prepareEvent: NonNullable<FoundryAgentDefinition["prepareEvent"]> = async (event, { runId, signal }) => {
  const taking = joining.get(runId);
  if (!taking || !isPerson(event)) return say(event, event.content);
  const message = await admit(event.content, taking.run, { signal });
  if ("refused" in message) {
    taking.run.emit({ type: PROMPT_BLOCKED_EVENT, data: { reason: message.refused, messageId: event.id } satisfies PromptBlockedEvent });
    return { suppress: "a hook refused it" };
  }
  if (message.before.length) await taking.store.appendMessages(message.before);
  taking.taken++;
  return say(event, message.input);
};

/** How the turn reads them: as the person's own words (see events.ts). */
export const eventFormatter: EventFormatter = (events, phase) => {
  const read = events.map((event) => ({ ...event, content: ready.get(event.id) ?? event.content }));
  for (const { id } of events) ready.delete(id);
  return mittEventFormatter(read, phase);
};
