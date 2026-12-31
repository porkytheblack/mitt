import { useReadSkill } from "glove-core";
import { defineAgent } from "glove-foundry";
import { patienceOf } from "../../src/again.js";
import { demoOf } from "../../src/models/demo.js";
import { agentModel } from "../../src/models/agent-model.js";
import { inItsOwnClaudeCode, useClaudeCode } from "../../src/models/claude-code/model.js";
import { DEFAULT_COMPACT_AT, contextBudget, mittModel } from "../../src/models/index.js";
import { withEyes } from "../../src/models/media/sight.js";
import { PatientModel } from "../../src/models/patience.js";
import { cachedInInput, sessionModel } from "../../src/models/session.js";
import { agentsComputer } from "../../src/project/computer.js";
import { lookForNeeds } from "../../src/project/kits/needs.js";
import { languageOf } from "../../src/project/language.js";
import { mcpAllowed } from "../../src/project/plugins.js";
import { FileStore, meterConversation } from "../../src/state/file-store.js";
import { observing } from "./changes.js";
import { explorer } from "./explorer.js";
import { guardedTools } from "./gate.js";
import { gitStatus } from "./git-status.js";
import { eventFormatter, prepareEvent, takeServers } from "./joining.js";
import { hasExplorer, pluginSubagents, readableSkills } from "./plugins.js";
import { mittPrompt } from "./prompt.js";
import { runContext, type RunContext } from "./run-context.js";
import { mittRun } from "./run.js";
import { standingTasks } from "./task-list.js";
import { deliverTool } from "./tools/deliver.js";
import { earlierTool } from "./tools/earlier.js";
import { WRITE_TOOLS, mittTools, redacting } from "./tools/index.js";
import type { ImageViewer } from "./tools/vision.js";
import { abilityGuide } from "../../src/tools/abilities.js";
import { serverTools } from "../../src/tools/servers.js";

/** Mitt's own tools for a run, each saying what it changes. `current`: the config as the person's settings make it now. */
const ownTools = async (run: RunContext, viewer?: ImageViewer) => {
  const { places, config, kit, redact, live } = run;
  const [background, studio] = await Promise.all([run.background(), run.studio()]);
  return mittTools({ places, config, redact, viewer, background: background?.commands, studio, off: kit.kit.off, current: async () => (await live.get()).config })
    .map((tool) => observing(run.stoppable.tool(tool), run));
};

/**
 * Mitt. One instance per project (its context holds the root and what the
 * person allowed there), one conversation per thread (its context may hold a
 * worktree to work in), a fresh run per message assembled from the project's
 * current files, its mitt.json and the kit in use, which says what kind of
 * work it does. The daemon that hosts it hears of each turn through `run`;
 * the agent knows nothing of its plugins.
 */
export default defineAgent({
  description: "Works in one project's files, on what its kit is for",
  store: ({ conversationId }) => FileStore.open(conversationId),
  // The session's model and thinking level if the person chose them for it,
  // else the config's; what each request spends is filed under that model.
  model: async (_agent, ctx) => {
    const run = await runContext(ctx);
    const demo = demoOf(ctx.request.context);
    const patience = patienceOf(ctx.runId, ctx.controls.emit);
    if (demo) {
      meterConversation(ctx.conversationId, { model: `demo/${demo}`, cachedInInput: true });
      return new PatientModel(mittModel(run.config, demo), patience);
    }
    const session = await sessionModel(run.config, await run.live.get(), ctx.controls.signal);
    meterConversation(ctx.conversationId, { model: session.id, cachedInInput: cachedInInput(session.provider) });
    const model = await agentModel(run.config, session, { conversationId: ctx.conversationId, patience, folder: run.ws.computer === agentsComputer ? run.ws.root : undefined });
    const eyes = await run.eyes();
    return eyes ? withEyes(model, eyes) : model;
  },
  systemPrompt: async (_agent, ctx) => {
    const run = await runContext(ctx);
    const { ws, branch, config, mode, catalogue, trusted, scratch, kit: { kit } } = run;
    const waiting = catalogue.mcp.filter((server) => !mcpAllowed(server, trusted)).map((server) => server.name);
    const { signIns, accounts } = await run.mcp();
    return mittPrompt(ws, config, mode, {
      kit: { role: kit.role, off: kit.off, needs: await lookForNeeds(kit.needs, ws.computer) },
      waiting,
      signIns,
      accounts,
      scratch,
      branch,
      browser: Boolean(await run.browser()),
      suggests: Boolean(run.host.servers),
      explorer: hasExplorer(catalogue),
      delivers: Boolean(await run.results()),
      abilities: abilityGuide(await run.studio(), { makes: mode !== "plan" }),
      eyes: Boolean(await run.eyes()),
      language: (await languageOf(config)).name,
    });
  },
  tools: async (_agent, ctx) => {
    const run = await runContext(ctx);
    const own = await ownTools(run, run.viewer);
    const results = await run.results();
    const earlier = results && run.host.earlier(ctx.conversationId);
    const handing = [
      ...(results ? [redacting(deliverTool({ places: run.places, project: run.project, redact: run.redact, messages: async () => (await ctx.store?.getMessages()) ?? [] }, results), run.redact)] : []),
      ...(earlier ? [redacting(earlierTool({ results: earlier, project: run.project, bringUploads: run.bringUploads }), run.redact)] : []),
    ];
    const servers = run.host.servers ? serverTools({ desk: run.host.servers, threadId: ctx.conversationId, projectId: ctx.agentId }).map((tool) => redacting(tool, run.redact)) : [];
    const tools = [...own, ...handing, ...servers, ...(await run.mcp()).tools, ...((await run.browser())?.tools ?? [])];
    return guardedTools(tools, run, ctx, ctx.controls.signal);
  },
  run: mittRun,
  // None of Foundry's built-in tools (schedules, spawn, transmissions, shared
  // workspace): a session is the person at the terminal and one project.
  builtins: [],
  // A message the person sends while Mitt works joins the turn at its next
  // step, as the one that began it would have come (see joining.ts).
  prepareEvent,
  eventFormatter,
  // Plan mode keeps every tool that only reads, and nothing that writes or
  // runs. Glove's inbox tool is for agents that wait on outside work; Mitt doesn't.
  filterTools: async (tools, _selection, run) => {
    const { mode } = await runContext(run);
    return tools.filter((tool) => tool.name !== "glove_post_to_inbox" && !(mode === "plan" && WRITE_TOOLS.has(tool.name)));
  },
  subagents: async (_agent, ctx) => {
    const run = await runContext(ctx);
    // A plugin's agents get the tools this run has, minus view_image (its images go to the agent that called it).
    const writes = run.mode === "plan" ? new Set<string>(WRITE_TOOLS) : new Set<string>();
    const own = (await ownTools(run)).filter((tool) => !writes.has(tool.name));
    const tools = guardedTools(own, run, ctx, ctx.controls.signal);
    const subagents = [...(hasExplorer(run.catalogue) ? [explorer(run.places, run.redact)] : []), ...pluginSubagents(run.catalogue, run.ws, tools)];
    return subagents.map((subagent) => run.stoppable.subagent(inItsOwnClaudeCode(subagent)));
  },
  contextProviders: async (_agent, ctx) => {
    const { ws, results, background } = await runContext(ctx);
    return [
      { provider: (signal?: AbortSignal) => gitStatus(ws, signal), delivery: "request" as const, key: "git-status" },
      { provider: async (signal?: AbortSignal) => (await background())?.standing(signal), delivery: "request" as const, key: "background-commands" },
      { provider: async (signal?: AbortSignal) => (await results())?.standing(signal), delivery: "request" as const, key: "expected-results" },
      // As it is at each step: it changes while the agent works.
      { provider: () => standingTasks(ctx.store), delivery: "iteration" as const, key: "task-list" },
    ];
  },
  // One message can be a long piece of work: a slow reasoning model takes most
  // of a minute a step, and a task can take a few hundred steps. An hour cut a
  // working run off as it checked its work. The limit is the run's process
  // lifetime, waits included: a wait on the person that would outlast it
  // suspends the run, but one they answer counts. The person can stop a run any time.
  runTimeoutMs: 4 * 60 * 60_000,
  // Earlier work is summarised as the session nears its model's window (85%
  // of it, the window from the config or the model list), or at 150k tokens
  // for a model whose window Mitt doesn't know.
  compactionLimit: async (_agent, ctx) => {
    if (demoOf(ctx.request.context)) return DEFAULT_COMPACT_AT;
    const run = await runContext(ctx);
    try {
      return (await sessionModel(run.config, await run.live.get(), ctx.controls.signal)).budget.compactAt;
    } catch {
      return contextBudget(run.config).compactAt;
    }
  },
  compactionInstructions: [
    "Summarise the session so the work can continue from the summary alone.",
    "Keep: the user's requests and constraints, every file changed and how, the task list and its state, the checks run and their last results, failing tests and errors still open, decisions made and why, the ids of research started and not yet read, and the addresses of sources the work rests on.",
    "Drop: file contents that can be read again, and resolved dead ends.",
  ].join("\n"),
  async configure(agent, ctx) {
    const run = await runContext(ctx);
    const { viewer, catalogue } = run;
    // MCP servers the run started itself stop with it; the daemon's keep running.
    ctx.onCleanup(() => run.close());
    // view_image's images reach the next model call through the viewer.
    viewer.mount(agent);
    useClaudeCode(agent);
    run.stoppable.watch(agent);
    // A server the person adds meanwhile brings its tools into the turn.
    const { signal, request } = ctx;
    const assembly = { store: agent.store, controls: { signal, emit: run.emit }, request };
    takeServers(ctx.runId, async (server) => {
      for (const tool of guardedTools(await run.arrived(server), run, assembly, signal)) agent.fold(tool);
    });
    // The kit's skills and those of the person's and the project's plugins, read on demand.
    if (catalogue.skills.length > 0) useReadSkill(agent, readableSkills(catalogue));
  },
});
