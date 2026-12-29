import { loadHooks, type Hook } from "../project/hooks.js";
import { readAgents, readCommands, readSkills } from "../project/plugins/parts.js";
import { readBroughtServers } from "../project/plugins/servers.js";
import { kitSource, pluginSource, userConfigDir, type Source } from "../project/plugins/sources.js";
import type { AgentFile, Command, McpServer, PlacedKit, PluginFolder, Skill } from "../project/plugins/types.js";
import type { KitContents } from "./types.js";

/** Everything in a plugin's or a kit's folder that Mitt would use, and what in it can't be. */
export interface Contents {
  readonly skills: ReadonlyArray<Skill>;
  readonly commands: ReadonlyArray<Command>;
  readonly agents: ReadonlyArray<AgentFile>;
  readonly servers: ReadonlyArray<McpServer>;
  readonly hooks: ReadonlyArray<Hook>;
  readonly problems: ReadonlyArray<string>;
}

/** Reads a kit's folder. Nothing in it is started. */
export const kitContents = ({ id, root }: Pick<PlacedKit, "id" | "root">): Promise<Contents> => {
  const kit = { id, root, origin: "user" as const };
  return contentsOf(kitSource(kit), { root, origin: "user", kit: id }, []);
};

/** Reads a folder as a plugin of the person's, whether it is one yet or not. Nothing in it is started. */
export async function pluginContents(root: string): Promise<Contents & { readonly plugin?: PluginFolder }> {
  const problems: string[] = [];
  const source = await pluginSource(root, "user", problems);
  if (!source?.plugin) return { skills: [], commands: [], agents: [], servers: [], hooks: [], problems };
  return { ...(await contentsOf(source, source.plugin, problems)), plugin: source.plugin };
}

async function contentsOf(source: Source, hooksOf: Parameters<typeof loadHooks>[1]["plugins"][number], problems: string[]): Promise<Contents> {
  const [skills, commands, agents, servers, found] = await Promise.all([
    readSkills(source, problems),
    readCommands(source, problems),
    readAgents(source, problems),
    readBroughtServers(source, problems),
    loadHooks(undefined, { userDir: userConfigDir(), plugins: [hooksOf] }),
  ]);
  return {
    skills, commands, agents, servers,
    // The person's own hooks are read along with it, and are no concern of its.
    hooks: found.hooks.filter((hook) => hook.pluginRoot === source.root),
    problems: [...problems, ...found.problems.filter((problem) => problem.startsWith(source.root))],
  };
}

/** How many of each there are. */
export const countsOf = ({ skills, commands, agents, hooks, servers }: Contents): KitContents =>
  ({ skills: skills.length, commands: commands.length, agents: agents.length, hooks: hooks.length, servers: servers.length });

export const isEmpty = (contents: Contents): boolean => Object.values(countsOf(contents)).every((count) => count === 0);
