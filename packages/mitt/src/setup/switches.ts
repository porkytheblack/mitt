import { InvalidRequestError, type AppCall } from "mitt-daemon";
import { editUserConfig } from "../project/config-file.js";
import { offIn, offListsOf, switched, type OffLists, type OffPlaces } from "../project/off.js";
import type { Origin } from "../project/plugins.js";
import { OFF_SETTING } from "../protocol.js";
import { LISTS, itemOf } from "./items.js";
import { changeSetting, originOf, type Scope } from "./scope.js";

type Edit = (lists: OffLists | undefined) => OffLists | undefined;

/** Changes the lists of what is switched off, everywhere or in the scope's project, when `edit` makes a difference. */
export async function editOff(call: AppCall, scope: Scope, origin: Origin, edit: Edit): Promise<void> {
  const before = origin === "user" ? scope.layers.user.off : offListsOf(scope.settings[OFF_SETTING]);
  if (JSON.stringify(edit(before) ?? {}) === JSON.stringify(before ?? {})) return;
  if (origin === "user") await editUserConfig((config) => void (config.off = edit(config.off)));
  else await changeSetting(call, scope.projectId!, OFF_SETTING, (value) => edit(offListsOf(value)));
}

/**
 * Switches something off or on again: with a project only there, else
 * everywhere. What is off everywhere can't be on in one project, nor a part
 * without its plugin.
 */
export async function toggle(call: AppCall, scope: Scope, id: string, on: boolean): Promise<void> {
  const item = itemOf(scope.inventory, id);
  const { name } = item.part;
  const list = LISTS[item.kind];
  const plugin = "plugin" in item.part ? item.part.plugin : undefined;
  const places: OffPlaces = { ...(scope.layers.user.off ? { user: scope.layers.user.off } : {}), project: offListsOf(scope.settings[OFF_SETTING]) };
  if (on && plugin !== undefined && offIn(places, "plugins", plugin)) {
    throw new InvalidRequestError(`${name} comes with the plugin ${plugin}, which is switched off. Switch the plugin on.`);
  }
  if (on && scope.projectId !== undefined && offIn(places, list, name) === "user") {
    throw new InvalidRequestError(`${name} is switched off for every project. Switch it on there.`);
  }
  await editOff(call, scope, originOf(scope), (lists) => switched(lists, list, name, on));
  if (scope.projectId === undefined) await call.refreshSummary();
}
