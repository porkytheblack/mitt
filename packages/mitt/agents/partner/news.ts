import type { AgentEvent, EventFormatter } from "glove-core";
import type { FoundryAgentDefinition } from "glove-foundry";
import { DaemonError, THREAD_NEWS, type DaemonClient, type ThreadNews } from "mitt-daemon/client";
import { isPerson, mittEventFormatter } from "../../src/events.js";
import { tellState } from "../../src/mcp/say.js";
import { PREFERENCES_SOURCE } from "../../src/protocol.js";
import { contextOf, hostDaemon } from "./run-context.js";

/*
 * What reaches the agent besides the message that began its turn: how the
 * sessions it gave work get on, what the person says meanwhile, and that they
 * changed what it goes by. Foundry has each made ready as the turn takes it.
 */

/** How a session stands now, which is what counts by the time its news is read; undefined when that is no news any more. */
export async function sessionNews({ threadId, state: then, approvals }: ThreadNews, daemon: Pick<DaemonClient, "state">): Promise<string | undefined> {
  const now = await daemon.state(threadId).catch((error: unknown) => {
    if (error instanceof DaemonError && error.status === 404) return undefined;
    throw error;
  });
  // The person has answered meanwhile, or deleted it.
  if (!now || (then === "waiting" && !now.approvals.some(({ id }) => approvals.includes(id)))) return undefined;
  const told = tellState(now, { approve: false });
  return then !== "waiting" && now.state === "working" ? `${told}\n\nThe turn you gave it is over: this is another one, begun since.` : told;
}

export const prepareEvent: NonNullable<FoundryAgentDefinition["prepareEvent"]> = async (event, { runId }) => {
  if (event.source === PREFERENCES_SOURCE) {
    // A run that begins now has its schedules from the new ones already.
    const run = await contextOf(runId);
    if (run) await run.schedules.moveBrief(await run.preferences());
    return { suppress: "it is done without the model" };
  }
  if (event.source === THREAD_NEWS) {
    const say = await sessionNews(event.metadata as unknown as ThreadNews, await hostDaemon());
    return say === undefined ? { suppress: "it is settled" } : { say };
  }
  if (isPerson(event)) {
    const run = await contextOf(runId);
    if (run) run.owes = true;
  }
  return { say: wordsOf(event) };
};

const wordsOf = ({ content }: AgentEvent): string =>
  typeof content === "string" ? content : content.flatMap(({ text }) => (text ? [text] : [])).join("\n");

/** The person's messages read as their own words; anything else as something that happened. */
export const eventFormatter: EventFormatter = mittEventFormatter;
