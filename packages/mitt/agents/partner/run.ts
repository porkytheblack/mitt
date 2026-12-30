import type { IGloveRunnable } from "glove-core";
import type { AgentHandlerContext } from "glove-foundry";
import { takeAgain } from "../../src/again.js";
import { isAgain, isPerson } from "../../src/events.js";
import { shownIn } from "../../src/partner/clock.js";
import { DEAD_LINK_NOTE, UNANSWERED_NOTE, mittNote } from "../../src/protocol.js";
import { isAskedOnCall } from "../../src/voice/report.js";
import { INSTEAD_OF_DEAD, deadAddresses } from "./addresses.js";
import { BRIEF, isBriefHere } from "./brief.js";
import { contextOf, forgetRun, type PartnerContext } from "./run-context.js";
import { tellOnCall } from "./on-call.js";
import { isTap, showMore } from "./terminals.js";

/**
 * One turn: begun by the person, by the clock, or by news of a session. What
 * it says last reaches the person when it sent and opened nothing for them.
 * It is sent back once if that has a link that leads nowhere, and once if the
 * person said something and would see no answer.
 */
export async function partnerRun(agent: IGloveRunnable, ctx: AgentHandlerContext): Promise<unknown> {
  // The tools were made with it, so it is there.
  const run = (await contextOf(ctx.runId))!;
  const { word } = run;
  takeAgain(ctx);
  word.follow(agent);
  if (isFromPerson(ctx)) word.hear(true);
  const sendBack = (kind: string, why: string) => lastWords(ctx.defaultRun(mittNote(kind, why), { from: "host" }));
  showMore(agent, { run, runId: ctx.runId, conversationId: ctx.conversationId });
  const onCall = tellOnCall(agent, run, ctx);
  try {
    let result = await begin(run, ctx);
    const dead = word.untold ? await deadAddresses(result ?? "") : [];
    if (dead.length) {
      // It had something for them, which they don't get like this.
      word.hear(true);
      result = await sendBack(DEAD_LINK_NOTE, `Your user hasn't got what you said last: nothing answers at ${dead.join(" or ")}. ${INSTEAD_OF_DEAD} Then tell them.`);
    }
    if (word.owed) result = await sendBack(UNANSWERED_NOTE, "Your user wrote to you and sees no answer. Give them one, however short.");
    if (word.untold) onCall.say(result ?? "");
    return result;
  } finally {
    await onCall.done();
    forgetRun(ctx.runId);
  }
}

/** Whether the person began it: by a message, by one that came too late for the turn before, on a terminal, on a call, or by asking to try again. */
const isFromPerson = ({ eventTurn, events = [], request: { source } }: AgentHandlerContext): boolean =>
  eventTurn ? events.some((event) => isPerson(event) || isTap(event) || isAgain(event) || isAskedOnCall(event)) : (source?.kind ?? "direct") === "direct";

/** Runs the turn, and gives back what it said last. */
async function begin(run: PartnerContext, ctx: AgentHandlerContext): Promise<string | null> {
  const { timeZone, briefOn } = await run.preferences();
  switch (run.due) {
    case "brief":
      return briefOn && (await isBriefHere(run, ctx)) ? lastWords(ctx.defaultRun(mittNote("brief", BRIEF), { from: "host" })) : null;
    case "reminder": {
      const { scheduledFor } = ctx.request.source!;
      const when = scheduledFor ? `, due ${shownIn(timeZone, new Date(scheduledFor))}` : "";
      return lastWords(ctx.defaultRun(mittNote("reminder", `You put this on the clock${when}:\n${ctx.messageText}\n\nSee to it now.`), { from: "host" }));
    }
    default:
      return lastWords(ctx.defaultRun());
  }
}

/** Foundry's own loop gives back the text of its last reply. */
const lastWords = async (run: Promise<unknown>): Promise<string> => {
  const said = await run;
  return typeof said === "string" ? said : "";
};
