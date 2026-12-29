import type { IGloveRunnable } from "glove-core";
import type { AgentHandlerContext } from "glove-foundry";
import { shownIn } from "../../src/partner/clock.js";
import { SEND_MESSAGE_TOOL, mittNote } from "../../src/protocol.js";
import { contextOf, forgetRun, type PartnerContext } from "./run-context.js";
import { countOpened } from "./terminals.js";

const BRIEF = [
  `It is time for the morning brief. Look at what there is: sessions that finished, failed or wait, what you were to follow up today, and what you know matters to your user.`,
  `If something in it is worth their time, send one short message with ${SEND_MESSAGE_TOOL}: what needs them first, then what is new. If nothing is, send nothing.`,
].join(" ");

const UNANSWERED = `Your user wrote to you, and has seen no answer: only ${SEND_MESSAGE_TOOL} reaches them. Send them one now, or end your turn if what they said needs none.`;

/**
 * One turn: begun by the person, by the clock, or by news of a session. Only
 * what it sends or opens for them reaches the person, so one that answered
 * them in its own words alone is sent back once to say it to them.
 */
export async function partnerRun(agent: IGloveRunnable, ctx: AgentHandlerContext): Promise<unknown> {
  // The tools were made with it, so it is there.
  const run = (await contextOf(ctx.runId))!;
  countOpened(agent, run);
  try {
    const result = await begin(run, ctx);
    return run.owes ? await ctx.defaultRun(mittNote("unanswered", UNANSWERED), { from: "host" }) : result;
  } finally {
    forgetRun(ctx.runId);
  }
}

async function begin(run: PartnerContext, ctx: AgentHandlerContext): Promise<unknown> {
  const { timeZone, briefOn } = await run.preferences();
  switch (run.due) {
    case "brief":
      return briefOn ? ctx.defaultRun(mittNote("brief", BRIEF), { from: "host" }) : null;
    case "reminder": {
      const { scheduledFor } = ctx.request.source!;
      const when = scheduledFor ? `, due ${shownIn(timeZone, new Date(scheduledFor))}` : "";
      return ctx.defaultRun(mittNote("reminder", `You put this on the clock${when}:\n${ctx.messageText}\n\nSee to it now.`), { from: "host" });
    }
    default:
      // What an event brings is looked at as the turn takes it (see news.ts).
      if (!ctx.eventTurn) run.owes = true;
      return ctx.defaultRun();
  }
}
