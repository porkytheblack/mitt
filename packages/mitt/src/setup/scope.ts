import { InvalidRequestError, settingsOf, type AppCall, type Settings } from "mitt-daemon";
import { readConfigLayers, readUserConfig, type ConfigLayers, type RunConfig } from "../project/config.js";
import type { KitChoice } from "../project/kits/find.js";
import { withKit } from "../project/load.js";
import { mcpRulePlaces, type McpRulePlaces } from "../project/mcp-permissions.js";
import { offListsOf } from "../project/off.js";
import { takeInventory, type Inventory } from "../project/plugins/inventory.js";
import type { Origin } from "../project/plugins.js";
import { trustedKeys } from "../project/trust.js";
import { MCP_PERMISSIONS_SETTING, OFF_SETTING } from "../protocol.js";

/**
 * What a setup method is about. Without a project, the person's own setup,
 * and nothing of any project is read; with one, the person's things as that
 * project uses them, and the project's own.
 */
export interface Scope {
  readonly projectId?: string;
  /** The project's folder. */
  readonly root?: string;
  /** The person's config, what counts of the project's mitt.json, and the settings of the kit in use. */
  readonly layers: ConfigLayers;
  readonly config: RunConfig;
  /** The kit sessions begin with there. */
  readonly kit: KitChoice;
  /** What the person allowed in the project. */
  readonly trusted: ReadonlySet<string>;
  /** What they chose for it, which the daemon keeps. */
  readonly settings: Settings;
  readonly inventory: Inventory;
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Reads a scope as it is now. A mitt.json that can't be used is one of the problems, and the rest is still answered. */
export async function openScope(call: AppCall, projectId: string | undefined): Promise<Scope> {
  const user = await readUserConfig().catch((error: unknown) => {
    throw new InvalidRequestError(messageOf(error));
  });
  if (projectId === undefined) {
    const found = await withKit({ user, project: {} }, undefined);
    return { ...found, trusted: new Set(), settings: {}, inventory: await takeInventory(undefined, found.config, { kit: found.kit.kit }) };
  }
  const { root, agent } = await call.instance(projectId);
  const trusted = trustedKeys(agent.context);
  const settings = settingsOf(agent.context);
  const problems: string[] = [];
  const written = await readConfigLayers(root, trusted).catch((error: unknown): ConfigLayers => {
    problems.push(messageOf(error));
    return { user, project: {} };
  });
  const found = await withKit(written, root, { settings });
  if (found.kit.problem) problems.push(found.kit.problem);
  const inventory = await takeInventory(root, found.config, { off: offListsOf(settings[OFF_SETTING]), kit: found.kit.kit });
  return { projectId, root, ...found, trusted, settings, inventory: { ...inventory, problems: [...problems, ...inventory.problems] } };
}

/** What was decided about MCP servers' tools, as it counts in a scope. */
export const mcpPlaces = ({ layers, settings }: Pick<Scope, "layers" | "settings">): McpRulePlaces => mcpRulePlaces(layers, settings[MCP_PERMISSIONS_SETTING]);

/** Changes one of a project's settings: `edit` is given its value and answers the new one, or undefined to drop it. */
export async function changeSetting(call: AppCall, projectId: string, key: string, edit: (value: unknown) => unknown): Promise<void> {
  await call.configure(projectId, (current) => ({ [key]: edit(current[key]) ?? null }));
}

/** Whose place a method writes to: the project's when it names one, else the person's. */
export const originOf = ({ projectId }: Pick<Scope, "projectId">): Origin => (projectId === undefined ? "user" : "project");
