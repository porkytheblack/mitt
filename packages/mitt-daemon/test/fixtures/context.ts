import { thisComputer } from "../../src/computer/index.js";
import type { PluginContext } from "../../src/plugin.js";

/** What a daemon gives a plugin as it starts, where nothing is trusted and every workspace is on this computer. */
export function pluginContext(home: string, more: Partial<Omit<PluginContext, "home">> = {}): PluginContext {
  return { home, log: () => undefined, isTrusted: async () => false, computerOf: async () => thisComputer, emit: () => undefined, ...more };
}
