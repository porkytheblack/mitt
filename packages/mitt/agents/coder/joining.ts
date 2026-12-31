import type { StoreAdapter } from "glove-core";
import type { FoundryAgentDefinition } from "glove-foundry";
import { PROMPT_BLOCKED_EVENT, SERVER_SOURCE, type PromptBlockedEvent } from "../../src/protocol.js";
import { admit } from "./admit.js";
import { GO_ON } from "../../src/again.js";
import { Readings, TAKEN_BACK, isAgain, isPerson } from "../../src/events.js";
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

type TakeServer = (server: string) => Promise<void>;
const arriving = new Map<string, TakeServer>();

/** From here on the run hears of an MCP server that works since the person added it, or signed in to it. */
export const takeServers = (runId: string, take: TakeServer): void => void arriving.set(runId, take);

const readings = new Readings();

export const prepareEvent: NonNullable<FoundryAgentDefinition["prepareEvent"]> = async (event, { runId, conversationId, signal }) => {
  // Its tools are there by the time the agent reads of it.
  if (event.source === SERVER_SOURCE && typeof event.metadata?.server === "string") await arriving.get(runId)?.(event.metadata.server);
  if (isAgain(event)) return readings.say(event, GO_ON);
  const taking = joining.get(runId);
  if (!taking || !isPerson(event)) return readings.say(event, event.content);
  if (!(await taking.run.host.reads(conversationId, event.id))) return TAKEN_BACK;
  const message = await admit(event.content, taking.run, { signal });
  if ("refused" in message) {
    taking.run.emit({ type: PROMPT_BLOCKED_EVENT, data: { reason: message.refused, messageId: event.id } satisfies PromptBlockedEvent });
    return { suppress: "a hook refused it" };
  }
  if (message.before.length) await taking.store.appendMessages(message.before);
  taking.taken++;
  return readings.say(event, message.input);
};

export const eventFormatter = readings.formatter;
