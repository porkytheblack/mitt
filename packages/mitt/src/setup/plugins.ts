import { dirname } from "node:path";
import { InvalidRequestError, type AppCall } from "mitt-daemon";
import { editUserConfig } from "../project/config-file.js";
import { loadHooks } from "../project/hooks.js";
import { switched, type OffLists } from "../project/off.js";
import { takeInventory } from "../project/plugins/inventory.js";
import { configuredPath, pluginSource, userPluginsDir } from "../project/plugins/sources.js";
import { userConfigDir } from "../project/plugins.js";
import { asWritten, folderGiven, putAway } from "./folders.js";
import { itemOf, itemsOf } from "./items.js";
import type { Scope } from "./scope.js";

/** Lists a plugin's folder in the person's config, where it stays: Mitt reads it from there. */
export async function addPlugin(call: AppCall, scope: Scope, given: string): Promise<void> {
  const root = folderGiven(given, "plugin");
  const problems: string[] = [];
  const source = await pluginSource(root, "user", problems);
  if (!source?.plugin) throw new InvalidRequestError(problems.join("\n") || `${root} isn't a plugin's folder.`);
  const { name } = source.plugin;
  const same = itemsOf(scope.inventory, "plugin").find(({ part }) => part.root === root || part.name === name);
  if (same) throw new InvalidRequestError(same.part.root === root ? `${root} is already one of your plugins.` : `You already have a plugin called ${name}, in ${same.part.root}.`);
  if (!(await bringsSomething(root))) {
    throw new InvalidRequestError(`${root} doesn't look like a plugin: it has no skills, commands, agents, hooks or MCP servers. Give the folder that has "skills/", "commands/" or ".claude-plugin/" in it.`);
  }
  await editUserConfig((config) => void (config.plugins = [...(config.plugins ?? []), asWritten(root)]));
  await call.refreshSummary();
}

/** Whether there is anything in a folder that Mitt would use as a plugin. */
async function bringsSomething(root: string): Promise<boolean> {
  const { plugins, skills, commands, agents, servers } = await takeInventory(undefined, { plugins: [root] });
  const parts = [...skills, ...commands, ...agents, ...servers].some(({ part }) => part.plugin !== undefined && plugins.some((plugin) => plugin.part.root === root && plugin.part.name === part.plugin));
  if (parts) return true;
  const { hooks } = await loadHooks(undefined, { userDir: userConfigDir(), plugins: [{ root, origin: "user" }] });
  return hooks.some((hook) => hook.pluginRoot === root);
}

/**
 * Takes one of the person's plugins away: off the list in their config, or
 * out of their plugins folder and into `removed/`. Answers where it went, if
 * it moved.
 */
export async function removePlugin(call: AppCall, scope: Scope, id: string): Promise<string | undefined> {
  const item = itemOf(scope.inventory, id);
  if (item.kind !== "plugin") throw new InvalidRequestError(`${JSON.stringify(id)} isn't a plugin.`);
  const { root, name } = item.part;
  const movedTo = dirname(root) === userPluginsDir() ? await putAway(root) : undefined;
  await editUserConfig((config) => {
    const kept = (config.plugins ?? []).filter((path) => configuredPath(path) !== root);
    config.plugins = kept.length ? kept : undefined;
    config.off = withoutPlugin(config.off, name);
  });
  await call.refreshSummary();
  return movedTo;
}

/** What is switched off without a plugin that is gone, and its parts: brought back, it starts on. */
function withoutPlugin(off: OffLists | undefined, plugin: string): OffLists | undefined {
  const parts = [...(off?.skills ?? []).map((name) => ["skills", name] as const), ...(off?.commands ?? []).map((name) => ["commands", name] as const)]
    .filter(([, name]) => name.startsWith(`${plugin}:`));
  return [["plugins", plugin] as const, ...parts].reduce<OffLists | undefined>((lists, [kind, name]) => switched(lists, kind, name, true), off);
}
