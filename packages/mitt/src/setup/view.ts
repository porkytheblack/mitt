import type { AppCall } from "mitt-daemon";
import type { McpServerState } from "mitt-daemon/plugins/mcp";
import { hash } from "../project/trust.js";
import { hooksTrustItem, loadHooks, type HookSet } from "../project/hooks.js";
import { mcpServerDecision, mcpToolDecision, type McpDecision } from "../project/mcp-permissions.js";
import { catalogueOf, hookSources, invocableSkills, mcpAllowed, serverSecrets, type McpServer, type Origin } from "../project/plugins.js";
import { takesAccounts } from "../project/plugins/accounts.js";
import { maskedArgs, maskedLine, maskedUrl } from "../project/masked.js";
import { makeRedactor } from "../project/redact.js";
import type { Inventory } from "../project/plugins/inventory.js";
import { readProvenance } from "../project/plugins/provenance.js";
import { standingsOf, type Standing } from "./accounts.js";
import { sourceOf } from "./additions/incoming.js";
import { itemsOf, type AnyItem, type Item } from "./items.js";
import { mcpPlaces, type Scope } from "./scope.js";
import type { AccountView, AgentView, CommandView, HookView, Placed, PluginView, ServerState, ServerView, Setup, SkillView, ToolView } from "./types.js";

/** Everything a scope holds, as clients see it. No server is started for it: what is known of one is what it last said. */
export async function setupOf(call: AppCall, scope: Scope): Promise<Setup> {
  const { inventory, projectId, root } = scope;
  const hooks = await loadHooks(root, hookSources(catalogueOf(inventory)));
  const servers = itemsOf(inventory, "server");
  const [standings, sources] = await Promise.all([standingsOf(call, servers), sourcesOf(inventory)]);
  const views = servers.map((item) => serverView(scope, item, standings.of(item.part)));
  const used = new Set(views.flatMap(({ accounts = [] }) => accounts.map(({ id }) => id)));
  return {
    ...(projectId === undefined ? {} : { projectId }),
    ...(root === undefined ? {} : { root }),
    skills: skillViews(scope).map(sources),
    commands: itemsOf(inventory, "command").map((item): CommandView => ({ ...placed(item), ...argumentHint(item.part) })),
    agents: itemsOf(inventory, "agent").map((item): AgentView => ({
      ...placed(item),
      ...(item.part.tools ? { tools: item.part.tools } : {}),
      ...(item.part.builtIn ? { builtIn: true } : {}),
    })),
    plugins: pluginViews(scope, hooks).map(sources),
    hooks: hookViews(hooks, scope.trusted),
    servers: views,
    unusedAccounts: standings.accounts.filter(({ id }) => !used.has(id)).map(({ id, name, url }) => ({ id, name, url: maskedUrl(url) })),
    problems: [...new Set([...inventory.problems, ...hooks.problems])],
  };
}

/** Says of a skill or a plugin where it was brought from, when it was. */
async function sourcesOf({ skills, plugins }: Inventory): Promise<<V extends Placed>(view: V) => V> {
  const folders = [...skills.filter(({ part }) => !part.plugin).map(({ part }) => [part.file, part.path] as const), ...plugins.map(({ part }) => [part.root, part.root] as const)];
  const found = new Map(await Promise.all(folders.map(async ([path, folder]) => [path, await readProvenance(folder)] as const)));
  return (view) => {
    const provenance = found.get(view.path);
    return provenance ? { ...view, source: sourceOf(provenance) } : view;
  };
}

const argumentHint = ({ argumentHint: hint }: { readonly argumentHint?: string }) => (hint ? { argumentHint: hint } : {});

function placed({ kind, id, part, offIn, shadowed }: AnyItem): Placed {
  const path = kind === "skill" ? part.file : kind === "server" ? part.source : kind === "plugin" ? part.root : part.path;
  return {
    id,
    name: part.name,
    description: ("description" in part ? part.description : undefined) ?? "",
    origin: part.origin,
    ...("plugin" in part && part.plugin ? { plugin: part.plugin } : {}),
    ...("kit" in part && part.kit ? { kit: part.kit } : {}),
    path,
    on: offIn === undefined,
    ...(offIn ? { offIn } : {}),
    editable: "editable" in part && part.editable === true,
    ...(shadowed ? { shadowed: true } : {}),
  };
}

function skillViews({ inventory }: Scope): SkillView[] {
  // A command of the same name is what `/name` runs.
  const called = new Set(invocableSkills(catalogueOf(inventory)));
  return itemsOf(inventory, "skill").map((item) => {
    const used = !item.offIn && !item.shadowed;
    return { ...placed(item), ...argumentHint(item.part), byPerson: used ? called.has(item.part) : item.part.byPerson, byAgent: item.part.byAgent };
  });
}

function pluginViews({ inventory }: Scope, hooks: HookSet): PluginView[] {
  const all = [...hooks.hooks, ...(hooks.off ?? [])];
  return itemsOf(inventory, "plugin").map((item) => {
    const { name, origin, root, version, author } = item.part;
    type Brought = { readonly part: { readonly origin: Origin; readonly plugin?: string } };
    const count = (found: ReadonlyArray<Brought & { readonly copies?: ReadonlyArray<Brought> }>) =>
      found.filter((one) => [one, ...(one.copies ?? [])].some(({ part }) => part.origin === origin && part.plugin === name)).length;
    return {
      ...placed(item),
      ...(version ? { version } : {}),
      ...(author ? { author } : {}),
      has: {
        skills: count(inventory.skills),
        commands: count(inventory.commands),
        agents: count(inventory.agents),
        hooks: all.filter((hook) => hook.pluginRoot === root).length,
        servers: count(inventory.servers),
      },
      removable: origin === "user",
    };
  });
}

function hookViews(set: HookSet, trusted: ReadonlySet<string>): HookView[] {
  const key = hooksTrustItem(set, trusted)?.key;
  const projectAllowed = key !== undefined && trusted.has(key);
  const counts = new Map<string, number>();
  return set.hooks.map(({ event, matcher, command, origin, plugin, kit, source }) => {
    const id = `hook/${origin}/${hash([event, matcher, command, source])}`;
    const count = (counts.get(id) ?? 0) + 1;
    counts.set(id, count);
    return {
      id: count === 1 ? id : `${id}~${count}`,
      event,
      ...(matcher === undefined ? {} : { matcher }),
      // As it runs in what the person is asked to allow (see hooksTrustItem), with any key in it left out here.
      command: maskedLine(command),
      origin,
      ...(plugin ? { plugin } : {}),
      ...(kit ? { kit } : {}),
      path: source,
      allowed: origin === "user" || projectAllowed,
    };
  });
}

/** A decision, and whose it is: what the person chose in a project is the project's, like its mitt.json. The kit's are part of the default. */
const decided = ({ decision, from }: McpDecision): Pick<ToolView, "decision" | "set"> => ({
  decision,
  ...(from && from !== "kit" ? { set: from === "user" ? "user" : "project" } : {}),
});

/** Why a server that turned Mitt away can't be used, in words that say what to do. */
const signInProblem = ({ http }: McpServer): string =>
  Object.keys(http?.headers ?? {}).length > 0 ? "It didn't take the key it was given. Look at the headers in its definition." : "It wants you to sign in.";

/** How a server that may be used stands, by what is known of it. */
const stateOf = (known: Partial<McpServerState>): AccountView["state"] => (known.signInAt !== undefined ? "sign-in" : known.problem ? "failed" : known.connected ? "connected" : "idle");

/** One for all of a server's accounts: it works when one of them does. */
const together = (states: ReadonlyArray<AccountView["state"]>): AccountView["state"] =>
  (["connected", "idle", "failed", "sign-in"] as const).find((state) => states.includes(state))!;

/** One server: how it starts with its secrets left out, how it stands, and what happens when its tools are called. */
export function serverView(scope: Scope, item: Item<"server">, standing: Standing): ServerView {
  const server = item.part;
  const { stdio, http } = server;
  const places = mcpPlaces(scope);
  const allowed = mcpAllowed(server, scope.trusted);
  const whole = mcpServerDecision(places, server.name);
  // A server can quote what it was given back, in a failure or in what it says of a tool.
  const redact = makeRedactor(serverSecrets(server));
  const accounts = standing.accounts.map(({ account: { id, name, signedInAt }, state: known }): AccountView => {
    const state = stateOf(known);
    return { id, name, signedInAt, state, ...(state === "sign-in" ? { problem: "Its sign-in has run out." } : state === "failed" ? { problem: redact(known.problem!) } : {}) };
  });
  // With accounts it is used as them, and what it said to nobody in particular no longer counts.
  const known = standing.accounts.length ? standing.accounts.map(({ state }) => state) : [standing.server];
  const tools = toolsOf(known);
  // One says of itself that it wants a sign-in; most only say so when they are asked.
  const works = accounts.length ? together(accounts.map(({ state }) => state)) : server.signsIn && !tools ? "sign-in" : stateOf(standing.server);
  // A plugin that is off doesn't bring one that is on.
  const alsoFrom = [...new Set(item.copies.flatMap(({ part: { plugin }, offIn }) => (plugin && plugin !== server.plugin && (item.offIn || !offIn) ? [plugin] : [])))];
  const state: ServerState = item.offIn ? "off" : server.lacks ? "lacking" : !allowed ? "waiting" : works;
  // One can run and still not say what it offers: that is a failure too, until it does.
  const problem =
    state === "lacking" ? `Its definition leaves out ${server.lacks}.`
    : state === "sign-in" ? (accounts.length ? "You have to sign in again." : signInProblem(server))
    : state === "failed" ? redact(known.find(({ problem }) => problem)!.problem!)
    : undefined;
  return {
    ...placed(item),
    ...(stdio
      ? { transport: "stdio", command: maskedLine(stdio.command), args: maskedArgs(stdio.args), ...(stdio.cwd ? { cwd: stdio.cwd } : {}), env: Object.keys(stdio.env) }
      : { transport: "http", url: maskedUrl(http!.url), headers: Object.keys(http!.headers) }),
    ...(alsoFrom.length ? { alsoFrom } : {}),
    allowed,
    ...(allowed ? {} : { trustKey: server.key }),
    state,
    ...(problem === undefined ? {} : { problem }),
    ...(takesAccounts(server) ? { takesAccounts: true, accounts } : {}),
    ...(whole ? { decision: whole.decision } : {}),
    ...(tools
      ? {
          tools: tools.map(({ name, description, annotations }): ToolView => {
            const readOnly = annotations?.readOnlyHint === true;
            return {
              name,
              description: redact(description ?? ""),
              readOnly,
              ...(!readOnly && annotations?.destructiveHint === true ? { destructive: true } : {}),
              ...decided(mcpToolDecision(places, server.name, { name, readOnly })),
            };
          }),
        }
      : {}),
  };
}

/** The tools a server has for any of its accounts, each once; undefined while none has said. */
function toolsOf(known: ReadonlyArray<Partial<McpServerState>>): McpServerState["tools"] {
  const listed = known.flatMap(({ tools }) => (tools ? [tools] : []));
  if (!listed.length) return undefined;
  const byName = new Map<string, (typeof listed)[number][number]>();
  for (const tool of listed.flat()) if (!byName.has(tool.name)) byName.set(tool.name, tool);
  return [...byName.values()];
}
