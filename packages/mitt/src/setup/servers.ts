import { InvalidRequestError, NotFoundError, type AppCall } from "mitt-daemon";
import type { McpServerSpec } from "mitt-daemon/plugins/mcp";
import { z } from "zod";
import { editUserConfig } from "../project/config-file.js";
import type { Decision, MittConfig, McpRules } from "../project/config.js";
import { unmaskedArgs, unmaskedLine, unmaskedUrl } from "../project/masked.js";
import { mcpRulesOf, mcpServerDecision, mcpToolDecision, withMcpDecision, withServerRenamed, type McpRulePlaces } from "../project/mcp-permissions.js";
import { renamed, switched } from "../project/off.js";
import { serverName } from "../project/plugins/servers.js";
import { expandHome } from "../project/paths.js";
import { configuredPath } from "../project/plugins/sources.js";
import { mcpAllowed, serverSpec, type McpServer, type Origin } from "../project/plugins.js";
import { accountSpec } from "../project/plugins/accounts.js";
import { MCP_PERMISSIONS_SETTING } from "../protocol.js";
import { standingsOf } from "./accounts.js";
import { itemsOf, type Item } from "./items.js";
import { changeSetting, mcpPlaces, openScope, originOf, type Scope } from "./scope.js";
import { editOff } from "./switches.js";
import type { ServerView } from "./types.js";
import { serverView } from "./view.js";

/*
 * MCP servers a person adds, changes, checks and decides about. The ones they
 * add are in their own config, under "mcpServers" for every project or under
 * "projects" for one: they may carry keys, and a project is shared.
 */

/** Values that may be keys. `true` keeps the one there is: a client is never told what it is. */
const Values = z.record(z.string().trim().min(1).max(200), z.union([z.string(), z.literal(true)]));

/** A server as a client writes it. */
export const ServerDefinition = z.union([
  z.object({
    command: z.string().trim().min(1),
    args: z.array(z.string()).max(200).optional(),
    env: Values.optional(),
    cwd: z.string().trim().min(1).optional(),
  }).strict(),
  z.object({ url: z.string().trim().min(1), headers: Values.optional() }).strict(),
], { error: "A server is { command, args?, env?, cwd? }, or { url, headers? }." });
export type ServerDefinition = z.infer<typeof ServerDefinition>;

export interface ServerChange {
  readonly name: string;
  readonly server: ServerDefinition;
  /** The name of the one it takes the place of. */
  readonly replace?: string;
}

/** One of the person's tables of servers, by their names as written. */
type Table = Record<string, Record<string, unknown>>;

const serversOf = (scope: Scope): Item<"server">[] => itemsOf(scope.inventory, "server");

/** The server of this name that is used, else the first there is. */
export function serverNamed(scope: Scope, name: string): Item<"server"> {
  const named = serversOf(scope).filter(({ part }) => part.name === name);
  const found = named.find((item) => !item.shadowed) ?? named[0];
  if (!found) throw new NotFoundError(`There is no MCP server called ${JSON.stringify(name)} here (any more).`);
  return found;
}

/** The person's own server of this name: the one for this project before the one for every project. */
function ownServer(scope: Scope, name: string): McpServer {
  const own = serversOf(scope).find(({ part }) => part.name === name && part.editable);
  if (own) return own.part;
  const { plugin, kit, source } = serverNamed(scope, name).part;
  const from = plugin ? `the plugin ${plugin}` : kit ? `the kit ${kit}` : undefined;
  throw new InvalidRequestError(from ? `${name} comes with ${from}, so it can't be changed here.` : `${name} is defined in ${source}. Change it there.`);
}

/** Adds a server to the person's config, for every project or for the scope's, or changes the one `replace` names where it is. */
export async function saveServer(call: AppCall, scope: Scope, { name, server, replace }: ServerChange): Promise<void> {
  if (name.length > 64 || name !== serverName(name)) {
    throw new InvalidRequestError(`${JSON.stringify(name)} can't be a server's name: use letters, digits, - and _, with no __ in it and no _ at either end.`);
  }
  const replaced = replace === undefined ? undefined : ownServer(scope, replace);
  const origin = replaced?.origin ?? originOf(scope);
  if (name !== replace && serversOf(scope).some(({ part }) => part.editable && part.origin === origin && part.name === name)) {
    throw new InvalidRequestError(`You already have an MCP server called ${name}${origin === "project" ? " in this project" : ""}.`);
  }
  const definition = definitionOf(server, replaced);
  await editTable(scope, origin, (table) =>
    replaced
      ? Object.fromEntries(Object.entries(table).map(([written, entry]) => (serverName(written) === replace ? [name, definition] : [written, entry])))
      : { ...table, [name]: definition });
  if (replaced) await moveChoices(call, scope, origin, replaced.name, name);
  // A new one starts on.
  else await editOff(call, scope, origin, (lists) => switched(lists, "servers", name, true));
  await settle(call, scope, origin, replaced);
}

/** Takes one of the person's servers out of their config, and what they had decided about it with it. */
export async function removeServer(call: AppCall, scope: Scope, name: string): Promise<void> {
  const removed = ownServer(scope, name);
  await editTable(scope, removed.origin, (table) => Object.fromEntries(Object.entries(table).filter(([written]) => serverName(written) !== name)));
  await moveChoices(call, scope, removed.origin, name, undefined);
  await settle(call, scope, removed.origin, removed);
}

/** Closes a server as it was, so nothing the person took away keeps running, and has clients told. */
async function settle(call: AppCall, scope: Scope, origin: Origin, old: McpServer | undefined): Promise<void> {
  if (old) await Promise.all((await specsOf(call, old)).map(({ key }) => call.plugin("mcp.close", { key })));
  await call.refreshSummary(origin === "project" ? scope.projectId : undefined);
}

/** Changes one of the person's tables of servers: the one for every project, or the one for the scope's. */
async function editTable(scope: Scope, origin: Origin, edit: (table: Table) => Table): Promise<void> {
  await editUserConfig((config) => {
    if (origin === "user") {
      config.mcpServers = filled(edit(config.mcpServers ?? {}));
      return;
    }
    const projects = { ...config.projects };
    // The person may have written the folder with `~`.
    const key = Object.keys(projects).find((path) => configuredPath(path) === scope.root) ?? scope.root!;
    const mcpServers = filled(edit(projects[key]?.mcpServers ?? {}));
    if (mcpServers) projects[key] = { ...projects[key], mcpServers };
    else delete projects[key];
    config.projects = filled(projects);
  });
}

const filled = <T extends object>(table: T): T | undefined => (Object.keys(table).length ? table : undefined);

/** What is written in the config: paths from home written out, and the values the client left alone as they were. */
function definitionOf(server: ServerDefinition, kept: McpServer | undefined): Record<string, unknown> {
  if ("url" in server) {
    const url = unmaskedUrl(server.url, kept?.http?.url);
    if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) throw new InvalidRequestError("A server's url is its whole address, starting with http:// or https://.");
    return { url, ...valuesOf("headers", server.headers, kept?.http?.headers) };
  }
  const { command, args, env, cwd } = server;
  return {
    command: expandHome(unmaskedLine(command, kept?.stdio?.command)),
    ...(args?.length ? { args: unmaskedArgs(args, kept?.stdio?.args) } : {}),
    ...valuesOf("env", env, kept?.stdio?.env),
    ...(cwd ? { cwd: expandHome(cwd) } : {}),
  };
}

function valuesOf(field: "env" | "headers", given: z.infer<typeof Values> | undefined, kept: Readonly<Record<string, string>> = {}): Record<string, Record<string, string>> {
  const entries = Object.entries(given ?? {}).map(([name, value]): [string, string] => {
    if (value !== true) return [name, value];
    if (!Object.hasOwn(kept, name)) throw new InvalidRequestError(`${name} has no value yet. Give it one.`);
    return [name, kept[name]!];
  });
  return entries.length ? { [field]: Object.fromEntries(entries) } : {};
}

/** Takes what the person decided about a server along to its new name, or drops it with the server (`to` undefined). */
async function moveChoices(call: AppCall, scope: Scope, origin: Origin, from: string, to: string | undefined): Promise<void> {
  if (from === to) return;
  const move = (rules: McpRules | undefined) => withServerRenamed(rules, from, to);
  // In both places it was decided for a server of everywhere; for one project's, only in that project.
  for (const place of origin === "user" && scope.projectId !== undefined ? (["user", "project"] as const) : [origin]) {
    await editOff(call, scope, place, (lists) => (to === undefined ? switched(lists, "servers", from, true) : renamed(lists, "servers", from, to)));
    if (place === "user") await editUserConfig((config) => setMcpRules(config, move(config.permission?.mcp)));
    else await changeSetting(call, scope.projectId!, MCP_PERMISSIONS_SETTING, (value) => move(mcpRulesOf(value)));
  }
}

function setMcpRules(config: MittConfig, mcp: McpRules | undefined): void {
  const permission = { ...config.permission, mcp };
  config.permission = Object.values(permission).some((value) => value !== undefined) ? permission : undefined;
}

/** A server as it is used: as each of those signed in to it, or as nobody in particular. */
async function specsOf(call: AppCall, server: McpServer): Promise<McpServerSpec[]> {
  const { accounts } = (await standingsOf(call, [])).of(server);
  return accounts.length ? accounts.map(({ account }) => accountSpec(server, account)) : [serverSpec(server)];
}

/**
 * Connects a server now, to see whether it works and what it offers. One that
 * is switched off, or waits for the person, isn't started: its state says so.
 * One with accounts is asked as each of them.
 */
export async function checkServer(call: AppCall, scope: Scope, name: string): Promise<ServerView> {
  const item = serverNamed(scope, name);
  if (!item.offIn && !item.shadowed && mcpAllowed(item.part, scope.trusted)) {
    await Promise.all((await specsOf(call, item.part)).map((server) => call.plugin("mcp.check", { server })));
  }
  return standingView(call, scope, item);
}

/** One server as it stands now. */
export async function standingView(call: AppCall, scope: Scope, item: Item<"server">): Promise<ServerView> {
  return serverView(scope, item, (await standingsOf(call, [item])).of(item.part));
}

export interface Permit {
  readonly server: string;
  /** Without one, the decision is for the server as a whole. */
  readonly tool?: string;
  readonly decision: Decision | null;
}

/**
 * Decides what a tool, or a whole server, does when the agent calls it: with
 * a project only there, else everywhere. `null` takes the decision away
 * again. A change that would make no difference, because another place
 * decides, is refused and says which.
 */
export async function permit(call: AppCall, scope: Scope, asked: Permit): Promise<ServerView> {
  const { server, tool, decision } = asked;
  serverNamed(scope, server);
  const { projectId } = scope;
  const place = projectId === undefined ? "user" : "here";
  const change = (rules: McpRules | undefined) => withMcpDecision(rules, server, tool, decision);
  const before = mcpPlaces(scope);
  requireEffect(scope, asked, before, { ...before, [place]: change(before[place]) });
  if (projectId === undefined) await editUserConfig((config) => setMcpRules(config, change(config.permission?.mcp)));
  else await changeSetting(call, projectId, MCP_PERMISSIONS_SETTING, (value) => change(mcpRulesOf(value)));
  const after = await openScope(call, projectId);
  return standingView(call, after, serverNamed(after, server));
}

function requireEffect({ projectId }: Scope, { server, tool, decision }: Permit, before: McpRulePlaces, after: McpRulePlaces): void {
  // Only rules count here, not how the server marks the tool.
  const result = tool === undefined ? mcpServerDecision(after, server) : mcpToolDecision(after, server, { name: tool, readOnly: false });
  const where =
    result?.from === "project" ? "this project's mitt.json"
    : result?.from === "user" && projectId !== undefined ? "your own config, for every project"
    : `what you decided for all of ${server}`;
  const what = tool ?? server;
  if (decision !== null && result?.decision !== decision) throw new InvalidRequestError(`${what} is refused by ${where}, and that holds here too. Change it there.`);
  if (decision === null && result?.from && result.from !== "kit" && JSON.stringify(after) === JSON.stringify(before)) throw new InvalidRequestError(`${what} follows ${where}. Change it there.`);
}
