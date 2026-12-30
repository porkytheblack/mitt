import { settingsOf, type ProjectInstance, type DaemonApp, type TrustItem } from "mitt-daemon";
import { modelInfo } from "../models/catalogue.js";
import { demoContext } from "../models/demo.js";
import { DEFAULT_COMPACT_AT, chooseModel, contextBudget } from "../models/index.js";
import { noticeOf } from "../notices.js";
import { readProjectConfig, type MittConfig } from "../project/config.js";
import { hooksTrustItem, loadHooks } from "../project/hooks.js";
import { loadProject, type LoadedProject } from "../project/load.js";
import { hookSources, mcpTrustItems, summarise } from "../project/plugins.js";
import { settingsTrustItem, trustedKeys } from "../project/trust.js";
import { APP_NAME, MODE_SETTING, PARTNER, VOICE, asPerson, modeOf } from "../protocol.js";
import { kitSummary } from "../setup/kits.js";
import { suggestionsDir } from "../setup/suggestions.js";
import type { ProjectSummary } from "../setup/types.js";
import { transcriptFiles } from "../state/file-store.js";
import { imagesDir } from "../state/images.js";
import { packageDir, scratchDir } from "../state/paths.js";
import { callsDir } from "../voice/calls.js";
import { aboutApproval } from "./approvals.js";
import { mittMethods } from "./methods/index.js";
import { mittMigrations } from "./migrations.js";
import { voiceLine } from "./voice-line.js";

/** The definition every project is an instance of: `agents/coder/agent.ts`. */
export const CODER_ROUTE = "coder";

/**
 * Mitt as the daemon hosts it. The daemon runs the Foundry project in this
 * package; this tells it what clients should see about a project and what in
 * a project waits for the person.
 */
export const mittApp: DaemonApp = {
  name: APP_NAME,
  foundry: { rootDir: packageDir },
  route: CODER_ROUTE,
  standing: [
    { route: PARTNER, id: PARTNER, name: APP_NAME },
    { route: VOICE, id: VOICE, name: "Voice" },
  ],
  migrations: mittMigrations,
  /**
   * What clients show about a project: the model its sessions use and the
   * models of auto mode's reviewer (or why none can be used), the window and
   * where a session compacts, the kit sessions begin with, and the commands
   * and MCP servers that one and its plugins bring.
   */
  async describe(instance): Promise<ProjectSummary> {
    const { config, kit, catalogue } = await projectOf(instance);
    const budget = demoContext().demo ? { compactAt: DEFAULT_COMPACT_AT } : contextBudget(config, undefined, await configuredInfo(config));
    return { ...modelsOf(config), ...budget, kit: kitSummary(kit.kit), catalogue: summarise(catalogue) };
  },
  /** A session's transcript, the images its agent looked at, what it suggested, its scratch folder on this computer, and the calls begun from a conversation. */
  keeps: (conversationId) => [...transcriptFiles(conversationId), imagesDir(conversationId), suggestionsDir(conversationId), scratchDir(conversationId), callsDir(conversationId)],
  /** A message that joins a turn is the person's own words, whoever sent it for them. */
  joining: ({ settings, context }) => asPerson(modeOf(context?.mode) ?? modeOf(settings[MODE_SETTING]) ?? "build"),
  aboutApproval,
  aboutTurn: (events) => events.flatMap((event) => noticeOf(event) ?? []),
  /** The project's MCP servers and hooks, and the parts of its mitt.json that widen permissions. What is switched off isn't asked about. */
  async trustItems(instance) {
    const { root, agent } = instance;
    const [{ catalogue }, project] = await Promise.all([projectOf(instance), readProjectConfig(root)]);
    const hooks = hooksTrustItem(await loadHooks(root, hookSources(catalogue)), trustedKeys(agent.context));
    const settings = settingsTrustItem(project);
    const items: TrustItem[] = [...mcpTrustItems(catalogue), ...(hooks ? [hooks] : []), ...(settings ? [settings] : [])];
    return items;
  },
  methods: mittMethods,
  line: voiceLine,
};

/** What a project is worked on with, as the person has it set up: what a new session there begins with. */
function projectOf({ root, agent }: ProjectInstance): Promise<LoadedProject> {
  return loadProject(root, { trusted: trustedKeys(agent.context), settings: settingsOf(agent.context) });
}

/** What the model list says of the config's model, if there is one. */
async function configuredInfo(config: MittConfig) {
  try {
    const { provider, model } = chooseModel(config);
    return await modelInfo(config, provider, model);
  } catch {
    return undefined;
  }
}

/** The models a project's sessions run on and auto mode reviews with, or why there are none. */
function modelsOf(config: MittConfig): Pick<ProjectSummary, "model" | "modelProblem" | "reviewer" | "reviewerProblem"> {
  // Mitt's tests: every message runs on the scripted model, whatever the config says.
  const { demo } = demoContext();
  if (demo) return { model: `demo/${demo}`, reviewer: "the demo's reviewer" };
  const { classifier = config.model, decider = classifier } = config.auto ?? {};
  const [model, modelProblem] = chosen(config, [config.model]);
  const [reviewer, reviewerProblem] = chosen(config, [classifier, decider]);
  return { ...(model ? { model } : { modelProblem }), ...(reviewer ? { reviewer } : { reviewerProblem }) };
}

/** The models these name (without a name, the config's pick), or what keeps one from being used. */
function chosen(config: MittConfig, named: ReadonlyArray<string | undefined>): [models?: string, problem?: string] {
  try {
    const ids = named.map((name) => chooseModel(config, name)).map(({ provider, model }) => `${provider}/${model}`);
    return [[...new Set(ids)].join(", then ")];
  } catch (error) {
    return [undefined, error instanceof Error ? error.message : String(error)];
  }
}
