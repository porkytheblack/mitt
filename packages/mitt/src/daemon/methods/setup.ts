import type { AppCall, AppMethod } from "mitt-daemon";
import { z } from "zod";
import { readGiven } from "../../setup/additions/given.js";
import { addPluginFrom, lookForPlugins, openPlugin } from "../../setup/additions/plugins.js";
import { addSkills, lookForSkills, openSkill } from "../../setup/additions/skills.js";
import { changesOf, lookForUpdates, update } from "../../setup/additions/updates.js";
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

/** Where a client looked, as it was told: the commit is what it was shown. */
const Repository = z.object({ repository: z.string(), path: z.string(), ref: z.string().optional(), commit: z.string() }).strict();
const LookedAt = z.union([Repository, z.object({ folder: z.string() }).strict()]);
/** What a person pasted, and names of what they want of it, where a client asks for those apart. */
const Pasted = { text: z.string().max(4_000), names: z.array(z.string()).max(500).optional() };
const Looked = scoped(Pasted);
const Added = scoped({ from: LookedAt, names: z.array(z.string()).max(500) });
const OfSkill = z.object({ from: LookedAt, name: z.string() }).strict();
const Updated = scoped({ id: z.string(), at: z.object({ commit: z.string(), marketplace: z.string().optional() }).strict() });
/** A folder that stays where it is, or a plugin of a repository. */
const AddedPlugin = z.union([z.object({ path: z.string() }).strict(), z.object({ from: Repository, name: z.string(), commit: z.string() }).strict()]);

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
  /** The skills at a place, from what a person pasted: `{ projectId?, text, names? }`. Nothing is added. */
  "skills.look": async (params, call) => {
    const { projectId, text, names = [] } = paramsOf(Looked, params);
    const given = readGiven(text, "skill");
    return lookForSkills(await scopeOf(call, projectId), { ...given, names: [...given.names, ...names] }, call.signal);
  },
  /** What one of them says: `{ from, name }`, with `from` as `skills.look` answered it. */
  "skills.open": async (params, call) => {
    const { from, name } = paramsOf(OfSkill, params);
    return openSkill(from, name, call.signal);
  },
  /** Adds some of them, to a project when one is named: `{ projectId?, from, names }`. */
  "skills.add": async (params, call) => {
    const { projectId, from, names } = paramsOf(Added, params);
    const added = await addSkills(call, await scopeOf(call, projectId), from, names);
    return { setup: await setupNow(call, projectId), added };
  },
  /** The plugins at a place, from what a person pasted: `{ text, names? }`. For a folder of theirs, that folder: `{ folder }`. */
  "plugins.look": async (params, call) => {
    const { text, names = [] } = paramsOf(z.object(Pasted).strict(), params);
    const { names: said, ...given } = readGiven(text, "plugin");
    return "folder" in given ? given : lookForPlugins(given, [...said, ...names], call.signal);
  },
  /** All that one of them would bring, and what would run: `{ from, name }`. */
  "plugins.open": async (params, call) => {
    const { from, name } = paramsOf(z.object({ from: Repository, name: z.string() }).strict(), params);
    return openPlugin(await openScope(call, undefined), from, name, call.signal);
  },
  /**
   * Adds a plugin to the person's own: one of a repository, at the commit
   * `plugins.open` answered (`{ from, name, commit }`), or a folder that is
   * listed in their config and stays where it is (`{ path }`).
   */
  "plugins.add": async (params, call) => {
    const added = paramsOf(AddedPlugin, params);
    const scope = await openScope(call, undefined);
    if ("path" in added) await addPlugin(call, scope, added.path);
    else await addPluginFrom(call, scope, added.from, added.name, added.commit);
    return setupNow(call, undefined);
  },
  /** Which skills and plugins have something newer where they came from: `{ projectId? }`. */
  "updates.look": async (params, call) => lookForUpdates(await scopeOf(call, paramsOf(Everywhere, params).projectId), call.signal),
  /** What taking it would change, and what would run then that doesn't now: `{ projectId?, id }`. */
  "updates.open": async (params, call) => {
    const { projectId, id } = paramsOf(Named, params);
    return changesOf(await scopeOf(call, projectId), id, call.signal);
  },
  /** Takes it, at the commits `updates.open` answered: `{ projectId?, id, at }`. */
  "updates.take": async (params, call) => {
    const { projectId, id, at } = paramsOf(Updated, params);
    const movedTo = await update(call, await scopeOf(call, projectId), id, at);
    return { setup: await setupNow(call, projectId), movedTo };
  },
  /** Takes one of the person's plugins away: `{ id }`. */
  "plugins.remove": async (params, call) => {
    const { id } = paramsOf(z.object({ id: z.string() }).strict(), params);
    const movedTo = await removePlugin(call, await openScope(call, undefined), id);
    return { setup: await setupNow(call, undefined), ...(movedTo ? { movedTo } : {}) };
  },
};
