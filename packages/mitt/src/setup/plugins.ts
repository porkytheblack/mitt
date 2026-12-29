import { dirname } from "node:path";
import { InvalidRequestError, type AppCall } from "mitt-daemon";
import { editUserConfig } from "../project/config-file.js";
import { switched, type OffLists } from "../project/off.js";
import { configuredPath, userPluginsDir } from "../project/plugins/sources.js";
import { isEmpty, pluginContents } from "./contents.js";
import { asWritten, folderGiven, putAway } from "./folders.js";
import { itemOf, itemsOf } from "./items.js";
import type { Scope } from "./scope.js";

/** Why no other plugin can have this name, if one of the person's has it. */
export function pluginTaken({ inventory }: Scope, name: string): string | undefined {
  const same = itemsOf(inventory, "plugin").find(({ part }) => part.origin === "user" && part.name === name);
  return same && `You already have a plugin called ${name}, in ${same.part.root}.`;
}

/** Lists a plugin's folder in the person's config, where it stays: Mitt reads it from there. */
export async function addPlugin(call: AppCall, scope: Scope, given: string): Promise<void> {
  const root = folderGiven(given, "plugin");
  const contents = await pluginContents(root);
  if (!contents.plugin) throw new InvalidRequestError(contents.problems.join("\n") || `${root} isn't a plugin's folder.`);
  if (itemsOf(scope.inventory, "plugin").some(({ part }) => part.root === root)) throw new InvalidRequestError(`${root} is already one of your plugins.`);
  const taken = pluginTaken(scope, contents.plugin.name);
  if (taken) throw new InvalidRequestError(taken);
  if (isEmpty(contents)) {
    throw new InvalidRequestError(`${root} doesn't look like a plugin: it has no skills, commands, agents, hooks or MCP servers. Give the folder that has "skills/", "commands/" or ".claude-plugin/" in it.`);
  }
  await editUserConfig((config) => void (config.plugins = [...(config.plugins ?? []), asWritten(root)]));
  await call.refreshSummary();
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
