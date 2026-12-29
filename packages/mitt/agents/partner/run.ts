import type { IGloveRunnable } from "glove-core";
import type { AgentHandlerContext } from "glove-foundry";
import { shownIn } from "../../src/partner/clock.js";
import { DEAD_LINK_NOTE, NOTHING_TO_TELL, SEND_MESSAGE_TOOL, mittNote } from "../../src/protocol.js";
import { INSTEAD_OF_DEAD, deadAddresses } from "./addresses.js";
import { contextOf, forgetRun, type PartnerContext } from "./run-context.js";
import { countOpened } from "./terminals.js";

const BRIEF = [
  `It is time for the morning brief. Look at what there is: sessions that finished, failed or wait, what you were to follow up today, and what you know matters to your user.`,
  `If something in it is worth their time, send one short message with ${SEND_MESSAGE_TOOL}: what needs them first, then what is new. If nothing is, send nothing, and end with ${NOTHING_TO_TELL} alone.`,
].join(" ");

/**
 * One turn: begun by the person, by the clock, or by news of a session. What
 * it says last reaches the person when it sent and opened nothing for them:
 * it is sent back once if that has a link that leads nowhere.
 */
export async function partnerRun(agent: IGloveRunnable, ctx: AgentHandlerContext): Promise<unknown> {
  // The tools were made with it, so it is there.
  const run = (await contextOf(ctx.runId))!;
  countOpened(agent, run);
  try {
    const result = await begin(run, ctx);
    const dead = run.untold ? await deadAddresses(result ?? "") : [];
    return dead.length ? await ctx.defaultRun(mittNote(DEAD_LINK_NOTE, `Your user hasn't got what you said last: nothing answers at ${dead.join(" or ")}. ${INSTEAD_OF_DEAD} Then tell them.`), { from: "host" }) : result;
  } finally {
    forgetRun(ctx.runId);
  }
}

/** Runs the turn, and gives back what it said last. */
async function begin(run: PartnerContext, ctx: AgentHandlerContext): Promise<string | null> {
  const { timeZone, briefOn } = await run.preferences();
  switch (run.due) {
    case "brief":
      return briefOn ? lastWords(ctx.defaultRun(mittNote("brief", BRIEF), { from: "host" })) : null;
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
