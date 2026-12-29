import { BRIEF_SOURCE, NOTHING_TO_TELL, PARTNER, SEND_MESSAGE_TOOL } from "../../src/protocol.js";
import type { PartnerContext } from "./run-context.js";

/** What it is asked for when the clock rings for the morning brief. */
export const BRIEF = [
  `It is time for the morning brief. Look at what there is: sessions that finished, failed or wait, what you were to follow up today, and what you know matters to your user.`,
  `If something in it is worth their time, send one short message with ${SEND_MESSAGE_TOOL}: what needs them first, then what is new. If nothing is, send nothing, and end with ${NOTHING_TO_TELL} alone.`,
].join(" ");

/**
 * The clock rings in the conversation the schedule was made in, and the brief
 * belongs in the one the person is in. Answers whether that is this one: if
 * not, the agent has been asked for it there.
 */
export async function isBriefHere({ conversation, daemon }: Pick<PartnerContext, "conversation"> & { readonly daemon: Pick<PartnerContext["daemon"], "foundry"> }, { conversationId, runId }: { readonly conversationId: string; readonly runId: string }): Promise<boolean> {
  const theirs = await conversation();
  if (theirs === conversationId) return true;
  await daemon.foundry.emitEvent({ agentId: PARTNER, conversationId: theirs }, { id: `${BRIEF_SOURCE}:${runId}`, source: BRIEF_SOURCE, content: BRIEF }, { whenIdle: "wake" });
  return false;
}
