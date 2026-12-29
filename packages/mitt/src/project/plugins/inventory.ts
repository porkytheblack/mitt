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

/** A server, and who else brings the very same one. */
export interface FoundServer extends Found<McpServer> {
  readonly copies: ReadonlyArray<Found<McpServer>>;
}

/** Everything the kit in use and the person's and the project's folders and configs hold, used or not. */
export interface Inventory {
  /** The kit it was read with. */
  readonly kit?: PlacedKit;
  readonly plugins: ReadonlyArray<Found<PluginFolder>>;
  readonly skills: ReadonlyArray<Found<Skill>>;
  readonly commands: ReadonlyArray<Found<Command>>;
  readonly agents: ReadonlyArray<Found<AgentFile>>;
  /** Of several under one name the others say themselves that they are hidden: that is no problem to report. */
  readonly servers: ReadonlyArray<FoundServer>;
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

/** Whose a server is, for a clash of names: the person's, the kit's they use, then the project's. Of one owner's, one that lacks something comes last. */
const claim = ({ origin, kit, lacks }: Pick<McpServer, "origin" | "kit" | "lacks">): number => (origin === "project" ? 4 : kit === undefined ? 0 : 2) + (lacks === undefined ? 0 : 1);

/** One server however many bring it, as plugins do with the services many of them use. The one in use stands for the rest, or else the first that is on. */
function together(servers: ReadonlyArray<Found<McpServer>>): FoundServer[] {
  const weight = ({ offIn, shadowed }: Found<McpServer>) => (offIn ? 2 : shadowed ? 1 : 0);
  const same = new Map<string, Found<McpServer>[]>();
  for (const server of servers) {
    const { name, stdio, http } = server.part;
    const key = JSON.stringify([name, stdio, http]);
    same.set(key, [...(same.get(key) ?? []), server]);
  }
  const kept = new Map([...same.values()].map((group) => {
    const one = group.reduce((best, server) => (weight(server) < weight(best) ? server : best));
    return [one, group.filter((server) => server !== one)] as const;
  }));
  return servers.flatMap((server) => (kept.has(server) ? [{ ...server, copies: kept.get(server)! }] : []));
}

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
  const servers = together(settled([...personalServers(config, project, problems), ...brought.sort((a, b) => claim(a) - claim(b)), ...own], "first", offOf("servers")));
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
