import { join } from "node:path";
import type { MittConfig } from "../config.js";
import { ownerIn } from "../kits/owner.js";
import type { Kit } from "../kits/types.js";
import { offIn, type OffKind, type OffLists } from "../off.js";
import { EXPLORER } from "./explorer.js";
import { readAgents, readCommands, readSkills } from "./parts.js";
import { personalServers, readBroughtServers, readMcpFile } from "./servers.js";
import { sources } from "./sources.js";
import type { AgentFile, Command, McpServer, Origin, PlacedKit, PluginFolder, Skill } from "./types.js";

/** Something found, and whether it is used. */
export interface Found<T> {
  readonly part: T;
  /** Where it is switched off, or the plugin it came with: everywhere, or only in this project. */
  readonly offIn?: Origin;
  /** Another of its name is used instead. */
  readonly shadowed: boolean;
}

/** Everything the kit in use and the person's and the project's folders and configs hold, used or not. */
export interface Inventory {
  /** The kit it was read with. */
  readonly kit?: PlacedKit;
  readonly plugins: ReadonlyArray<Found<PluginFolder>>;
  readonly skills: ReadonlyArray<Found<Skill>>;
  readonly commands: ReadonlyArray<Found<Command>>;
  readonly agents: ReadonlyArray<Found<AgentFile>>;
  readonly servers: ReadonlyArray<Found<McpServer>>;
  /** Files Mitt could not use, and why. */
  readonly problems: ReadonlyArray<string>;
}

export interface InventoryOptions {
  /** What is switched off in this project only: its settings' lists. The person's own are in the config. */
  readonly off?: OffLists;
  /** The project itself, when `root` is a copy of it (a thread's worktree): what the person set up for it is filed under this. */
  readonly project?: string;
  /** The kit in use: what it brings is there too. */
  readonly kit?: Pick<Kit, "id" | "root" | "off">;
}

/** Each part with whether it is used. The first or the last of a name wins; one that is off stands in nobody's way. */
function settled<T extends { readonly name: string }>(parts: ReadonlyArray<T>, wins: "first" | "last", offOf: (part: T) => Origin | undefined): Found<T>[] {
  const found = parts.map((part) => ({ part, offIn: offOf(part) }));
  const winners = new Map<string, T>();
  for (const { part, offIn } of wins === "last" ? found : [...found].reverse()) if (!offIn) winners.set(part.name, part);
  return found.map(({ part, offIn }) => ({ part, ...(offIn ? { offIn } : {}), shadowed: !offIn && winners.get(part.name) !== part }));
}

/** Whose a server is, for a clash of names: the person's, the kit's they use, then the project's. */
const claim = ({ origin, kit }: Pick<McpServer, "origin" | "kit">): number => (origin === "project" ? 2 : kit === undefined ? 0 : 1);

/**
 * Reads everything: the kit's, the person's own, and the project's when there
 * is one. The project's skills, commands and agents win a clash, and the
 * kit's give way to any other. A server of the person's, or of the kit they
 * use, wins over one the project brings, which is someone else's program.
 */
export async function takeInventory(root: string | undefined, config: MittConfig, { off, project = root, kit }: InventoryOptions = {}): Promise<Inventory> {
  const problems: string[] = [];
  const inUse = kit && { id: kit.id, root: kit.root, origin: ownerIn(root, kit) };
  const found = await sources(root, config, problems, inUse);
  const read = async <T>(reader: (source: (typeof found)[number]) => Promise<T[]>) => (await Promise.all(found.map(reader))).flat();
  const [skills, commands, agents, brought, own] = await Promise.all([
    read((source) => readSkills(source, problems)),
    read((source) => readCommands(source, problems)),
    read((source) => readAgents(source, problems)),
    read((source) => readBroughtServers(source, problems)),
    root === undefined ? [] : readMcpFile(join(root, ".mcp.json"), "project", root, problems),
  ]);

  const places = { ...(config.off ? { user: config.off } : {}), ...(off ? { project: off } : {}) };
  const offOf = (kind: OffKind) => (part: { readonly name: string; readonly plugin?: string }): Origin | undefined => {
    const where = [offIn(places, kind, part.name), part.plugin === undefined ? undefined : offIn(places, "plugins", part.plugin)];
    return where.includes("user") ? "user" : where.find((origin) => origin !== undefined);
  };
  const servers = settled([...personalServers(config, project, problems), ...brought.sort((a, b) => claim(a) - claim(b)), ...own], "first", offOf("servers"));
  for (const { part, shadowed } of servers) {
    // Setting one up for this project in place of the one for every project is no problem.
    if (shadowed && !part.editable) problems.push(`${part.source}: another MCP server is already named "${part.name}"; this one is skipped`);
  }
  return {
    ...(inUse ? { kit: inUse } : {}),
    // Two plugins of one name both bring what they have, so neither hides the other.
    plugins: found.flatMap(({ plugin }) => {
      if (!plugin) return [];
      const where = offIn(places, "plugins", plugin.name);
      return [{ part: plugin, ...(where ? { offIn: where } : {}), shadowed: false }];
    }),
    skills: settled(skills, "last", offOf("skills")),
    commands: settled(commands, "last", offOf("commands")),
    agents: settled([...agents, ...(kit?.off.includes("explorer") ? [] : [EXPLORER])], "last", offOf("agents")),
    servers,
    problems,
  };
}

/** The parts in use: on, and not hidden by another. */
export const used = <T>(found: ReadonlyArray<Found<T>>): T[] => found.filter(({ offIn: off, shadowed }) => !off && !shadowed).map(({ part }) => part);
