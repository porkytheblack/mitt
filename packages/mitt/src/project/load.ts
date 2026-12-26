import { KIT_SETTING, OFF_SETTING } from "../protocol.js";
import { mergeConfigs, readConfigLayers, type ConfigLayers, type RunConfig } from "./config.js";
import { chooseKit, type KitChoice } from "./kits/find.js";
import { ownerIn } from "./kits/owner.js";
import type { Kit } from "./kits/types.js";
import { offListsOf } from "./off.js";
import { loadCatalogue, type Catalogue } from "./plugins.js";
import { withoutWidening } from "./trust.js";

type Settings = Readonly<Record<string, unknown>>;

/** What the person chose from a client, as the daemon keeps it. */
export interface Chosen {
  /** For the project. */
  readonly settings?: Settings;
  /** For the session, when it is for one. */
  readonly session?: Settings;
}

/** Both configs with the kit in use under them. */
export interface WithKit {
  readonly layers: ConfigLayers;
  readonly config: RunConfig;
  readonly kit: KitChoice;
}

/** Finds the kit in use and puts its settings under both configs. `root` is the folder the agent works in. */
export async function withKit({ user, project }: ConfigLayers, root: string | undefined, { settings = {}, session = {} }: Chosen = {}): Promise<WithKit> {
  const kit = await chooseKit(user, { session: session[KIT_SETTING], here: settings[KIT_SETTING], project: project.kit });
  const layers = { user, project, kit: settingsIn(root, kit.kit) };
  return { layers, config: mergeConfigs(layers), kit };
}

/** What of a kit's settings counts where the agent works: where it may change the kit's files, nothing that lets something run or be read unasked. */
function settingsIn(root: string | undefined, kit: Kit): Pick<Kit, "defaults" | "off"> {
  const { defaults, off } = kit;
  return { off, defaults: ownerIn(root, kit) === "user" ? defaults : { ...withoutWidening(defaults), web: undefined } };
}

export interface LoadOptions extends Chosen {
  /** The keys of what the person allowed in the project (see trust.ts). */
  readonly trusted?: ReadonlySet<string>;
  /** The project itself, when `root` is a copy of it (a thread's worktree). */
  readonly project?: string;
}

/** Everything a project is worked on with. */
export interface LoadedProject extends WithKit {
  readonly catalogue: Catalogue;
}

/**
 * Reads what a project is worked on with: its config over the person's, the
 * kit in use under both, and the skills, commands, agents and MCP servers all
 * three bring.
 */
export async function loadProject(root: string, { trusted, project, ...chosen }: LoadOptions = {}): Promise<LoadedProject> {
  const { layers, config, kit } = await withKit(await readConfigLayers(root, trusted), root, chosen);
  const catalogue = await loadCatalogue(root, config, { off: offListsOf(chosen.settings?.[OFF_SETTING]), project, kit: kit.kit });
  // The project's own are in the project, and read as any other of its files.
  const skillFolders = catalogue.skills.filter(({ origin }) => origin === "user").map(({ path }) => path);
  return { layers, config: { ...config, skillFolders }, kit, catalogue };
}
