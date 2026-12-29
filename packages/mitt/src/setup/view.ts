import type { AppCall } from "mitt-daemon";
import type { McpServerState } from "mitt-daemon/plugins/mcp";
import { hash } from "../project/trust.js";
import { hooksTrustItem, loadHooks, type HookSet } from "../project/hooks.js";
import { mcpServerDecision, mcpToolDecision, type McpDecision } from "../project/mcp-permissions.js";
import { catalogueOf, hookSources, invocableSkills, mcpAllowed, serverSecrets, serverSpec, type McpServer, type Origin } from "../project/plugins.js";
import { maskedArgs, maskedLine, maskedUrl } from "../project/masked.js";
import { makeRedactor } from "../project/redact.js";
import type { Inventory } from "../project/plugins/inventory.js";
import { readProvenance } from "../project/plugins/provenance.js";
import { sourceOf } from "./additions/incoming.js";
import { itemsOf, type AnyItem, type Item } from "./items.js";
import { mcpPlaces, type Scope } from "./scope.js";
import type { AgentView, CommandView, HookView, Placed, PluginView, ServerState, ServerView, Setup, SkillView, ToolView } from "./types.js";

/** Everything a scope holds, as clients see it. No server is started for it: what is known of one is what it last said. */
export async function setupOf(call: AppCall, scope: Scope): Promise<Setup> {
  const { inventory, projectId, root } = scope;
  const hooks = await loadHooks(root, hookSources(catalogueOf(inventory)));
  const servers = itemsOf(inventory, "server");
  const [known, sources] = await Promise.all([knownServers(call, servers), sourcesOf(inventory)]);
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
    servers: servers.map((item) => serverView(scope, item, known.get(serverSpec(item.part).key))),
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

/** What the daemon knows of these servers, by the key it knows each under. */
export async function knownServers(call: AppCall, items: ReadonlyArray<Item<"server">>): Promise<ReadonlyMap<string, McpServerState>> {
  const keys = items.map(({ part }) => serverSpec(part).key);
  const { servers } = await call.plugin<{ readonly servers: ReadonlyArray<McpServerState> }>("mcp.known", { keys });
  return new Map(servers.map((state) => [state.key, state]));
}

/** Why a server that turned Mitt away can't be used, in words that say what to do. */
const signInProblem = ({ http }: McpServer): string =>
  Object.keys(http?.headers ?? {}).length > 0
    ? "It didn't take the key it was given. Look at the headers in its definition."
    : "It wants you to sign in, which Mitt can't do yet. If the service gives out keys, a server of your own with that key in a header works.";

/** One server: how it starts with its secrets left out, how it stands, and what happens when its tools are called. */
export function serverView(scope: Scope, item: Item<"server">, known: Partial<McpServerState> = {}): ServerView {
  const server = item.part;
  const { stdio, http } = server;
  const places = mcpPlaces(scope);
  const allowed = mcpAllowed(server, scope.trusted);
  const whole = mcpServerDecision(places, server.name);
  // A server can quote what it was given back, in a failure or in what it says of a tool.
  const redact = makeRedactor(serverSecrets(server));
  // One says of itself that it wants a sign-in; most only say so when they are asked.
  const signIn = known.signInAt !== undefined || (server.signsIn === true && !known.tools);
  // One can run and still not say what it offers: that is a failure too, until it does.
  // A plugin that is off doesn't bring one that is on.
  const alsoFrom = [...new Set(item.copies.flatMap(({ part: { plugin }, offIn }) => (plugin && plugin !== server.plugin && (item.offIn || !offIn) ? [plugin] : [])))];
  const state: ServerState = item.offIn ? "off" : server.lacks ? "lacking" : !allowed ? "waiting" : signIn ? "sign-in" : known.problem ? "failed" : known.connected ? "connected" : "idle";
  return {
    ...placed(item),
    ...(stdio
      ? { transport: "stdio", command: maskedLine(stdio.command), args: maskedArgs(stdio.args), ...(stdio.cwd ? { cwd: stdio.cwd } : {}), env: Object.keys(stdio.env) }
      : { transport: "http", url: maskedUrl(http!.url), headers: Object.keys(http!.headers) }),
    ...(alsoFrom.length ? { alsoFrom } : {}),
    allowed,
    ...(allowed ? {} : { trustKey: server.key }),
    state,
    ...(state === "failed" ? { problem: redact(known.problem!) } : state === "sign-in" ? { problem: signInProblem(item.part) } : state === "lacking" ? { problem: `Its definition leaves out ${server.lacks}.` } : {}),
    ...(whole ? { decision: whole.decision } : {}),
    ...(known.tools
      ? {
          tools: known.tools.map(({ name, description, annotations }): ToolView => {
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
