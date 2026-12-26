import type { AppCall, AppMethod } from "mitt-daemon";
import { z } from "zod";
import { addPlugin, removePlugin } from "../../setup/plugins.js";
import { openScope } from "../../setup/scope.js";
import { toggle } from "../../setup/switches.js";
import type { Setup } from "../../setup/types.js";
import { setupOf } from "../../setup/view.js";
import { readWritten, removeWritten, saveWritten } from "../../setup/written.js";
import { paramsOf, scopeOf, scoped } from "./params.js";

const Everywhere = scoped({});
const Named = scoped({ id: z.string() });
const Saved = scoped({ kind: z.enum(["skill", "command", "agent"]), name: z.string(), text: z.string(), replace: z.string().optional() });
const Toggled = scoped({ id: z.string(), on: z.boolean() });

/** The setup as it is after a change. */
const setupNow = async (call: AppCall, projectId: string | null | undefined): Promise<Setup> => setupOf(call, await scopeOf(call, projectId));

/**
 * What extends Mitt: skills, commands, agents, plugins, hooks and MCP
 * servers. With a project, the person's own and the project's; without one,
 * the person's own, and nothing of any project is read (see src/setup/).
 */
export const setupMethods: Readonly<Record<string, AppMethod>> = {
  "setup.get": async (params, call) => setupNow(call, paramsOf(Everywhere, params).projectId),
  /** A skill, command or agent as it is written: `{ projectId?, id }` answers `{ path, text }`. */
  "setup.read": async (params, call) => {
    const { projectId, id } = paramsOf(Named, params);
    return readWritten(await scopeOf(call, projectId), id);
  },
  /** Writes one, or writes over the one `replace` names: `{ projectId?, kind, name, text, replace? }`. */
  "setup.save": async (params, call) => {
    const { projectId, ...change } = paramsOf(Saved, params);
    await saveWritten(call, await scopeOf(call, projectId), change);
    return setupNow(call, projectId);
  },
  /** Moves one to `removed/` in the person's Mitt folder: `{ projectId?, id }`. */
  "setup.remove": async (params, call) => {
    const { projectId, id } = paramsOf(Named, params);
    const movedTo = await removeWritten(call, await scopeOf(call, projectId), id);
    return { setup: await setupNow(call, projectId), movedTo };
  },
  /** Switches a skill, command, agent, plugin or server off or on, with a project only there: `{ projectId?, id, on }`. */
  "setup.toggle": async (params, call) => {
    const { projectId, id, on } = paramsOf(Toggled, params);
    await toggle(call, await scopeOf(call, projectId), id, on);
    return setupNow(call, projectId);
  },
  /** Lists a plugin's folder in the person's config: `{ path }`. */
  "plugins.add": async (params, call) => {
    const { path } = paramsOf(z.object({ path: z.string() }).strict(), params);
    await addPlugin(call, await openScope(call, undefined), path);
    return setupNow(call, undefined);
  },
  /** Takes one of the person's plugins away: `{ id }`. */
  "plugins.remove": async (params, call) => {
    const { id } = paramsOf(z.object({ id: z.string() }).strict(), params);
    const movedTo = await removePlugin(call, await openScope(call, undefined), id);
    return { setup: await setupNow(call, undefined), ...(movedTo ? { movedTo } : {}) };
  },
};
