import { frameworkBlock } from "glove-core";
import { composeAgent, defineAgent } from "glove-foundry";
import { patienceOf } from "../../src/again.js";
import { agentModel } from "../../src/models/agent-model.js";
import { useClaudeCode } from "../../src/models/claude-code/model.js";
import { partnerDemo } from "../../src/models/demo.js";
import { mittModel } from "../../src/models/index.js";
import { withEyes } from "../../src/models/media/sight.js";
import { PatientModel } from "../../src/models/patience.js";
import { cachedInInput, sessionModel } from "../../src/models/session.js";
import { shownIn } from "../../src/partner/clock.js";
import { preferencesIn } from "../../src/partner/preferences.js";
import { readUserConfig } from "../../src/project/config.js";
import { languageOf } from "../../src/project/language.js";
import { FileStore, meterConversation } from "../../src/state/file-store.js";
import { abilityGuide } from "../../src/tools/abilities.js";
import { helpers } from "./helpers.js";
import { eventFormatter, prepareEvent } from "./news.js";
import personal from "./personal.memory.js";
import { partnerPrompt } from "./prompt.js";
import { partnerContext } from "./run-context.js";
import { partnerRun } from "./run.js";
import { SCHEDULE_TOOLS, partnerSchedules } from "./schedules.js";
import { TERMINAL_TOOLS } from "./terminals.js";
import { partnerTools } from "./tools/index.js";
import { othersNow } from "./tools/others.js";

/** Its conversations may go on for months, and every message carries what came before: that is summed up sooner than a session's. */
const COMPACT_AT = 60_000;

const NOT_FOR_THE_MODEL: ReadonlySet<string> = new Set([...SCHEDULE_TOOLS, "glove_post_to_inbox"]);

/**
 * The person's own agent. There is one instance, which the daemon keeps
 * without a project, and as many conversations as the person begins. It
 * speaks to them with `send_message`, the terminals it opens and, when a turn
 * had neither, its last words. It gives work on files to sessions of the coder, and hears from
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
    const patience = patienceOf(ctx.runId, ctx.controls.emit);
    if (demo) return new PatientModel(mittModel(config, demo), patience);
    const session = await sessionModel(config, preferencesIn(ctx.agentInstance), ctx.controls.signal);
    meterConversation(ctx.conversationId, { model: session.id, cachedInInput: cachedInInput(session.provider) });
    const model = await agentModel(config, session, { conversationId: ctx.conversationId, patience });
    const { eyes } = (await partnerContext(ctx)).studio;
    return eyes ? withEyes(model, eyes) : model;
  },
  systemPrompt: async (_agent, ctx) => {
    const { config, kits, skills, services, tiers, studio, others } = await partnerContext(ctx);
    return partnerPrompt(preferencesIn(ctx.agentInstance), { web: config.web, kits, skills, services, tiers, abilities: abilityGuide(studio), others: others.length > 0, language: (await languageOf(config)).name });
  },
  tools: async (_agent, ctx) => partnerTools(await partnerContext(ctx), ctx),
  subagents: async (_agent, ctx) => helpers(await partnerContext(ctx), ctx),
  // A run may only do what it has the tools for. For schedules the model gets its own in their place, which reach this agent alone.
  builtins: [...SCHEDULE_TOOLS, ...TERMINAL_TOOLS],
  filterTools: (tools) => tools.filter(({ name }) => !NOT_FOR_THE_MODEL.has(name)),
  // Its replies are seldom seen, so it opens them with the tool.
  terminals: { inReplies: false },
  schedules: (_agent, { agentInstance }) => partnerSchedules(preferencesIn(agentInstance)),
  configure: (agent) => useClaudeCode(agent),
  run: partnerRun,
  prepareEvent,
  eventFormatter,
  contextProviders: async (_agent, ctx) => {
    const { timeZone } = preferencesIn(ctx.agentInstance);
    const { others } = await partnerContext(ctx);
    return [
      { provider: () => frameworkBlock("now", shownIn(timeZone, new Date()), { "time-zone": timeZone }), delivery: "request" as const, key: "now" },
      ...(others.length ? [{ provider: () => frameworkBlock("other-agents", othersNow(others)), delivery: "request" as const, key: "other-agents" }] : []),
    ];
  },
  // It hands long work over. What takes long is copying a large repository, and
  // above all having no network: a turn waits for that, and is to be there when it is back.
  runTimeoutMs: 4 * 60 * 60_000,
  compactionLimit: COMPACT_AT,
  compactionInstructions: [
    "Summarise the conversation so it can go on from the summary alone.",
    "Keep: what the user asked for and hasn't got yet, what they decided and how they want things done, the sessions at work or waiting with their ids, the ids of research started and not yet read, and what you promised to do.",
    "Drop: work that is finished and was told, and small talk.",
  ].join("\n"),
});
