import type { IGloveRunnable } from "glove-core";
import type { AgentHandlerContext } from "glove-foundry";
import { voiceCall, type VoiceCallResult } from "glove-foundry/voice";
import { WORD_SOURCE } from "../../src/protocol.js";
import { speechFor } from "../../src/voice/speech/index.js";
import type { EndedBecause } from "../../src/voice/line.js";
import { callContext, forgetCall, type CallContext } from "./context.js";
import { GREETING } from "./prompt.js";
import { promisedOnly } from "./promises.js";
import { CallRoom } from "./room.js";
import { SETTLED } from "./tools/index.js";
import { meterCall } from "./meter.js";
import { LONGEST_MS, WAITS_MS } from "./watch.js";

/** What Foundry calls it when it ends a call by itself: nobody was there for a while, or it went on too long. */
const BECAUSE: Readonly<Record<string, EndedBecause>> = { idle: "ended", "time limit": "time" };

/** What Glove gives every agent whose store has room for it. On a call there is nothing to plan or to post. */
const OF_NO_USE = ["glove_update_tasks", "glove_post_to_inbox"];

/**
 * One call, from the moment the person asks for it until it is over and the
 * daemon knows. A run that is begun again, since its first one was cut off
 * with the daemon, finds that the call was open and only sees to its end: the
 * person hears no greeting out of nowhere.
 */
export async function callRun(agent: IGloveRunnable, ctx: AgentHandlerContext): Promise<unknown> {
  const context = await callContext(ctx);
  const { log, call, daemon } = context;
  try {
    if (!call.endedAt) await (call.opened ? log.end("failed", { problem: "The call broke off as Mitt was stopped." }) : hold(agent, ctx, context));
    // The daemon tells the page and the person's own agent, whom this may be told twice: it knows a call by its id.
    await daemon.callApp("voice.over", { id: call.id });
    return { endedBecause: (await log.read()).endedBecause };
  } finally {
    forgetCall(ctx.runId);
  }
}

async function hold(agent: IGloveRunnable, ctx: AgentHandlerContext, context: CallContext): Promise<void> {
  const { log, config, language, preferences, redact } = context;
  let room: CallRoom | undefined;
  let because: EndedBecause = "failed";
  let problem: string | undefined;
  try {
    const { session, model } = speechFor(config, { language, settled: SETTLED, amiss: promisedOnly, spent: meterCall(agent.store, ctx.conversationId) });
    room = new CallRoom(context, { agent: preferences.name, model });
    const here = room;
    await here.listen();
    const result = (await voiceCall({
      room: here,
      greeting: GREETING,
      idleMs: WAITS_MS,
      maxDurationMs: LONGEST_MS + 60_000,
      // The goodbye may begin a while after the call for it, where the service speaks only once it has the answer.
      realtime: { adapter: session, deferredToolReplyMs: 2_500, excludeTools: OF_NO_USE },
      events: {
        accept: ({ source }) => source === WORD_SOURCE,
        prepare: ({ content }) => {
          const text = String(content);
          here.expect(text);
          return { say: `<word-from-mitt>\n${text}\n</word-from-mitt>\nIt is for your user, and stands in the chat already. Tell them what matters of it now, in a sentence or two, in your own words.` };
        },
        // It stands in the chat, where they see it.
        afterCall: async () => undefined,
      },
    })(agent, ctx)) as VoiceCallResult;
    because = here.endedBecause ?? BECAUSE[result.endedBecause] ?? "failed";
  } catch (error) {
    problem = redact(error instanceof Error ? error.message : String(error));
  }
  // What is said to the page comes after what is written down: it asks for that next.
  await log.end(because, { ...(problem ? { problem } : {}), untold: room?.untold ?? [] });
  await room?.leave(because, problem);
}
