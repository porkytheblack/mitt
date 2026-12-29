import { frameworkBlock } from "glove-core";
import { composeAgent, defineAgent } from "glove-foundry";
import { settingsOf } from "mitt-daemon/client";
import { partnerDemo } from "../../src/models/demo.js";
import { mittModel } from "../../src/models/index.js";
import { cachedInInput, sessionModel } from "../../src/models/session.js";
import { shownIn } from "../../src/partner/clock.js";
import { preferencesOf } from "../../src/partner/preferences.js";
import { readUserConfig } from "../../src/project/config.js";
import { APP_NAME } from "../../src/protocol.js";
import { FileStore, meterConversation } from "../../src/state/file-store.js";
import { eventFormatter, prepareEvent } from "./news.js";
import personal from "./personal.memory.js";
import { partnerPrompt } from "./prompt.js";
import { partnerContext } from "./run-context.js";
import { partnerRun } from "./run.js";
import { SCHEDULE_TOOLS, partnerSchedules } from "./schedules.js";
import { TERMINAL_TOOLS } from "./terminals.js";
import { partnerTools } from "./tools/index.js";

/** Its conversation never ends, and every message carries what came before: that is summed up sooner than a session's. */
const COMPACT_AT = 60_000;

const NOT_FOR_THE_MODEL: ReadonlySet<string> = new Set([...SCHEDULE_TOOLS, "glove_post_to_inbox"]);

/**
 * The person's own agent. There is one instance, which the daemon keeps
 * without a project, and one conversation. It speaks to the person only with
 * `send_message` and the terminals it opens, gives work on files to sessions of the coder, and hears from
 * the daemon how those get on. This file only assembles it.
 */
export default defineAgent({
  description: "Sees to what one person asks, gives projects their work, and comes back to them",
  components: composeAgent(personal),
  memory: [personal],
  store: ({ conversationId }) => FileStore.open(conversationId),
  model: async (_agent, ctx) => {
    const config = await readUserConfig();
    const demo = partnerDemo();
    if (demo) return mittModel(config, demo);
    const { id, provider, thinking, info } = await sessionModel(config, {}, ctx.controls.signal);
    meterConversation(ctx.conversationId, { model: id, cachedInInput: cachedInInput(provider) });
    return mittModel(config, undefined, { model: id, thinking, info });
  },
  systemPrompt: async (_agent, { agentInstance }) => partnerPrompt(preferencesIn(agentInstance), (await readUserConfig()).web),
  tools: async (_agent, ctx) => partnerTools(await partnerContext(ctx), ctx.runId),
  // A run may only do what it has the tools for. For schedules the model gets its own in their place, which reach this agent alone.
  builtins: [...SCHEDULE_TOOLS, ...TERMINAL_TOOLS],
  filterTools: (tools) => tools.filter(({ name }) => !NOT_FOR_THE_MODEL.has(name)),
  // Its replies are seen by nobody, so it opens them with the tool.
  terminals: { inReplies: false },
  schedules: (_agent, { agentInstance }) => partnerSchedules(preferencesIn(agentInstance)),
  run: partnerRun,
  prepareEvent,
  eventFormatter,
  contextProviders: (_agent, { agentInstance }) => {
    const { timeZone } = preferencesIn(agentInstance);
    return [{ provider: () => frameworkBlock("now", shownIn(timeZone, new Date()), { "time-zone": timeZone }), delivery: "request" as const, key: "now" }];
  },
  // It hands long work over, and copying a large repository is the longest it waits for.
  runTimeoutMs: 60 * 60_000,
  compactionLimit: COMPACT_AT,
  compactionInstructions: [
    "Summarise the conversation so it can go on from the summary alone.",
    "Keep: what the user asked for and hasn't got yet, what they decided and how they want things done, the sessions at work or waiting with their ids, the ids of research started and not yet read, and what you promised to do.",
    "Drop: work that is finished and was told, and small talk.",
  ].join("\n"),
});

const preferencesIn = ({ name, context }: { readonly name?: string; readonly context: Readonly<Record<string, unknown>> }) =>
  preferencesOf({ name: name ?? APP_NAME, settings: settingsOf(context) });
