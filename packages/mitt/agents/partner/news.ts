import type { EventFormatter } from "glove-core";
import type { FoundryAgentDefinition } from "glove-foundry";
import { DaemonError, THREAD_NEWS, type DaemonClient, type ThreadNews } from "mitt-daemon/client";
import { GO_ON } from "../../src/again.js";
import { Readings, TAKEN_BACK, isAgain, isPerson, readsOf } from "../../src/events.js";
import { tellState, type Listener } from "../../src/mcp/say.js";
import { heardAs, type HeardFrom } from "../../src/partner/others.js";
import { AGENT_SOURCE, CALL_SOURCE, PREFERENCES_SOURCE } from "../../src/protocol.js";
import { fromCallIn, isAskedOnCall, readAs } from "../../src/voice/report.js";
import { contextOf, heardMore, hostDaemon, listenerOf, preferencesNow } from "./run-context.js";
import { isTap } from "./terminals.js";

/*
 * What reaches the agent besides the message that began its turn: how the
 * sessions it gave work get on, what the agents of the person's other profiles
 * write to it, what the person says meanwhile, here or on a call, and that they changed what it
 * goes by. Foundry has each made ready as the turn takes it.
 */

/** How a session stands now, which is what counts by the time its news is read; undefined when that is no news any more. */
export async function sessionNews({ threadId, state: then, approvals }: ThreadNews, daemon: Pick<DaemonClient, "state">, listener: Listener): Promise<string | undefined> {
  const now = await daemon.state(threadId).catch((error: unknown) => {
    if (error instanceof DaemonError && error.status === 404) return undefined;
    throw error;
  });
  const asks = then === "waiting" || then === "working";
  const open = now && [...now.approvals.map(({ id }) => id), ...(now.untrusted ?? []).map(({ key }) => key)];
  // The person has answered meanwhile, or deleted it.
  if (!open || (asks && !open.some((id) => approvals.includes(id)))) return undefined;
  const told = tellState(now, listener);
  return !asks && now.state === "working" ? `${told}\n\nThe turn you gave it is over: this is another one, begun since.` : told;
}

const readings = new Readings();

export const prepareEvent: NonNullable<FoundryAgentDefinition["prepareEvent"]> = async (event, { runId, conversationId }) => {
  if (event.source === PREFERENCES_SOURCE) {
    // A run that begins now has its schedules from the new ones already.
    const run = await contextOf(runId);
    if (run) await run.schedules.moveBrief(await run.preferences());
    return { suppress: "it is done without the model" };
  }
  if (event.source === THREAD_NEWS) {
    const daemon = await hostDaemon();
    const say = await sessionNews(event.metadata as unknown as ThreadNews, daemon, listenerOf(await preferencesNow(daemon)));
    if (say === undefined) return { suppress: "it is settled" };
    await heardMore(false);
    return { say };
  }
  if (event.source === AGENT_SOURCE) {
    const from = event.metadata as unknown as HeardFrom;
    await heardMore(false, from.count);
    return { say: heardAs(from, String(event.content)) };
  }
  if (event.source === CALL_SOURCE) {
    await heardMore(isAskedOnCall(event));
    return { say: readAs(fromCallIn(event.metadata), String(event.content)) };
  }
  if (isPerson(event) && !(await readsOf(await hostDaemon(), conversationId, event.id))) return TAKEN_BACK;
  await heardMore(isPerson(event) || isAgain(event));
  return readings.say(event, isAgain(event) ? GO_ON : event.content);
};

/**
 * The person's messages read as their own words; anything else as something
 * that happened. What they do on a terminal comes this way alone: Foundry
 * makes that ready itself.
 */
export const eventFormatter: EventFormatter = (events, phase) => {
  if (events.some(isTap)) void heardMore(true);
  return readings.formatter(events, phase);
};
