import type { MittConfig } from "./config.js";
import type { HookSources } from "./hooks.js";
import { takeInventory, used, type Inventory, type InventoryOptions } from "./plugins/inventory.js";
import { describeMasked, describeServer } from "./plugins/servers.js";
import { userConfigDir } from "./plugins/sources.js";
import type { AgentFile, Command, McpServer, Origin, PlacedKit, PluginFolder, Skill } from "./plugins/types.js";
import type { TrustItem } from "./trust.js";

/**
 * Plugins in Claude Code's format, so an existing Claude Code plugin works
 * unchanged: a folder with `skills/<name>/SKILL.md`, `commands/<name>.md`,
 * `agents/<name>.md` and `.mcp.json`, its name in `.claude-plugin/plugin.json`.
 *
 * Where Mitt looks:
 * - yours, always loaded: `~/.config/mitt/{skills,commands,agents}`, each
 *   folder in `~/.config/mitt/plugins/`, the folders listed under
 *   `"plugins"` in your config, and `"mcpServers"` in your config (under
 *   `"projects"`, those for one project);
 * - the project's: `.mitt/` and `.claude/` (skills, commands, agents),
 *   each folder in `.mitt/plugins/`, and `.mcp.json` at the root;
 * - the kit in use (see kits/format.ts), which has the same folders. Its parts
 *   go by their own names, and give way to any other of theirs.
 *
 * Skills, commands and agents are text, so a project's load as they are. An
 * MCP server is a program Mitt would start, so a project's own start only
 * once the person allows them for that project (see trust.ts). What the
 * person switched off isn't in the catalogue at all (see off.ts).
 *
 * plugins/sources.ts says where from, plugins/parts.ts and plugins/servers.ts
 * read each kind, and plugins/inventory.ts settles which of them are used.
 */

export { frontmatter } from "./plugins/parts.js";
export { describeServer, mcpAllowed, parseMcpServers, serverSecrets, serverSpec } from "./plugins/servers.js";
export { userConfigDir } from "./plugins/sources.js";
export type { AgentFile, Command, McpServer, Origin, PluginFolder, Skill } from "./plugins/types.js";

/** What a run can use: everything found that is on, with name clashes settled. */
export interface Catalogue {
  readonly skills: ReadonlyArray<Skill>;
  readonly commands: ReadonlyArray<Command>;
  readonly agents: ReadonlyArray<AgentFile>;
  readonly mcp: ReadonlyArray<McpServer>;
  /** The plugin folders found, for what reads more from them (hooks): the ones switched off too, and marked so. */
  readonly plugins: ReadonlyArray<PluginFolder & { readonly off?: true }>;
  /** The kit in use, for the same. */
  readonly kit?: PlacedKit;
  /** Files Mitt could not use, and why. */
  readonly problems: ReadonlyArray<string>;
}

/** What a plugin's part is called within it: `name` of `plugin:name`. */
const plain = (name: string) => name.slice(name.indexOf(":") + 1);

/** The one of these that `/name` means: by its whole name, or by the short one when no other has that. */
export function commandNamed<T extends { readonly name: string }>(items: ReadonlyArray<T>, name: string): T | undefined {
  const short = items.filter((item) => plain(item.name) === name);
  return items.find((item) => item.name === name) ?? (short.length === 1 ? short[0] : undefined);
}

/** Plugins' commands under their short names, `/name` for `/plugin:name`, where nothing else has that name. */
function aliases(commands: ReadonlyArray<Command>, skills: ReadonlyArray<Skill>): Command[] {
  const taken = new Set([...commands, ...skills.filter((skill) => skill.byPerson)].map(({ name }) => name));
  const counts = new Map<string, number>();
  for (const { name } of commands) counts.set(plain(name), (counts.get(plain(name)) ?? 0) + 1);
  return commands.filter(({ name }) => !taken.has(plain(name)) && counts.get(plain(name)) === 1).map((command) => ({ ...command, name: plain(command.name) }));
}

/**
 * What of an inventory is used. A plugin's commands are `/plugin:name`, and
 * also `/name` when nothing else has that name.
 */
export function catalogueOf(inventory: Inventory): Catalogue {
  const commands = used(inventory.commands);
  const skills = used(inventory.skills);
  return {
    skills,
    commands: [...commands, ...aliases(commands, skills)],
    agents: used(inventory.agents),
    // One that still lacks something can't be started.
    mcp: used(inventory.servers).filter(({ lacks }) => lacks === undefined),
    plugins: inventory.plugins.map(({ part, offIn }) => (offIn ? { ...part, off: true } : part)),
    ...(inventory.kit ? { kit: inventory.kit } : {}),
    problems: inventory.problems,
  };
}

/** Where a catalogue's hooks are: beside the person's config, in the kit in use and in the plugins (see hooks.ts). */
export function hookSources({ plugins, kit }: Pick<Catalogue, "plugins" | "kit">): HookSources {
  return { userDir: userConfigDir(), plugins: [...(kit ? [{ root: kit.root, origin: kit.origin, kit: kit.id }] : []), ...plugins] };
}

/** Everything the kit in use and the person's plugins add, and the project's when there is one. */
export async function loadCatalogue(root: string | undefined, config: MittConfig, options?: InventoryOptions): Promise<Catalogue> {
  return catalogueOf(await takeInventory(root, config, options));
}

/** The project's MCP servers, as the trust list shows them. The ones the person added for it are theirs, and wait for nobody. A program is started on this computer or not at all. */
export function mcpTrustItems(catalogue: Catalogue): TrustItem[] {
  return catalogue.mcp
    .filter((server) => server.origin === "project" && !server.personal)
    .map((server) => ({ key: server.key, kind: "mcp", title: server.name, detail: describeServer(server), source: server.source, ...(server.stdio ? { onlyHere: true as const } : {}) }));
}

/** What clients show: commands to complete, and the MCP servers that wait on the person. Kept on the instance's context. */
export interface CatalogueSummary {
  /** What `/name` runs: plugins' commands, then skills. */
  readonly commands: ReadonlyArray<{ readonly name: string; readonly description: string; readonly argumentHint?: string; readonly kind: "command" | "skill" }>;
  readonly mcp: ReadonlyArray<{ readonly name: string; readonly origin: Origin; readonly runs: string; readonly source: string; readonly key: string }>;
}

/** Skills `/name` can put in front of the model: the ones for the person whose name isn't a command's. */
export function invocableSkills({ commands, skills }: Pick<Catalogue, "commands" | "skills">): Skill[] {
  const taken = new Set(commands.map((command) => command.name));
  return skills.filter((skill) => skill.byPerson && !taken.has(skill.name));
}

export function summarise(catalogue: Catalogue): CatalogueSummary {
  const shown = ({ name, description, argumentHint }: Command | Skill) => ({ name, description, ...(argumentHint ? { argumentHint } : {}) });
  return {
    commands: [
      ...catalogue.commands.map((command) => ({ ...shown(command), kind: "command" as const })),
      ...invocableSkills(catalogue).map((skill) => ({ ...shown(skill), kind: "skill" as const })),
    ],
    mcp: catalogue.mcp.map((server) => ({ name: server.name, origin: server.origin, runs: describeMasked(server), source: server.source, key: server.key })),
  };
}

/**
 * A command's instructions with its arguments filled in: `$ARGUMENTS` is all
 * of them, `$1`…`$9` one each. With neither in the file, the arguments follow it.
 */
export function expandCommand(body: string, args: string): string {
  const parts = args.split(/\s+/).filter(Boolean);
  let placed = false;
  const filled = body.replace(/\$ARGUMENTS|\$([1-9])/g, (_match, index: string | undefined) => {
    placed = true;
    return index ? (parts[Number(index) - 1] ?? "") : args;
  });
  return placed || !args ? filled : `${filled.trimEnd()}\n\nARGUMENTS: ${args}`;
}
