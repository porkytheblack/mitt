import type { AppCall } from "mitt-daemon";
import type { McpServerState } from "mitt-daemon/plugins/mcp";
import { hash } from "../project/trust.js";
import { hooksTrustItem, loadHooks, type HookSet } from "../project/hooks.js";
import { mcpServerDecision, mcpToolDecision, type McpDecision } from "../project/mcp-permissions.js";
import { catalogueOf, hookSources, invocableSkills, mcpAllowed, serverSecrets, serverSpec, type Origin } from "../project/plugins.js";
import { maskedArgs, maskedLine, maskedUrl } from "../project/masked.js";
import { makeRedactor } from "../project/redact.js";
import { itemsOf, type AnyItem, type Item } from "./items.js";
import { mcpPlaces, type Scope } from "./scope.js";
import type { AgentView, CommandView, HookView, Placed, PluginView, ServerState, ServerView, Setup, SkillView, ToolView } from "./types.js";

/** Everything a scope holds, as clients see it. No server is started for it: what is known of one is what it last said. */
export async function setupOf(call: AppCall, scope: Scope): Promise<Setup> {
  const { inventory, projectId, root } = scope;
  const hooks = await loadHooks(root, hookSources(catalogueOf(inventory)));
  const servers = itemsOf(inventory, "server");
  const known = await knownServers(call, servers);
  return {
    ...(projectId === undefined ? {} : { projectId }),
    ...(root === undefined ? {} : { root }),
    skills: skillViews(scope),
    commands: itemsOf(inventory, "command").map((item): CommandView => ({ ...placed(item), ...argumentHint(item.part) })),
    agents: itemsOf(inventory, "agent").map((item): AgentView => ({
      ...placed(item),
      ...(item.part.tools ? { tools: item.part.tools } : {}),
      ...(item.part.builtIn ? { builtIn: true } : {}),
    })),
    plugins: pluginViews(scope, hooks),
    hooks: hookViews(hooks, scope.trusted),
    servers: servers.map((item) => serverView(scope, item, known.get(serverSpec(item.part).key))),
    problems: [...new Set([...inventory.problems, ...hooks.problems])],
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
    const count = (found: ReadonlyArray<{ readonly part: { readonly origin: Origin; readonly plugin?: string } }>) =>
      found.filter(({ part }) => part.origin === origin && part.plugin === name).length;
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

/** One server: how it starts with its secrets left out, how it stands, and what happens when its tools are called. */
export function serverView(scope: Scope, item: Item<"server">, known: Partial<McpServerState> = {}): ServerView {
  const server = item.part;
  const { stdio, http } = server;
  const places = mcpPlaces(scope);
  const allowed = mcpAllowed(server, scope.trusted);
  const whole = mcpServerDecision(places, server.name);
  // A server can quote what it was given back, in a failure or in what it says of a tool.
  const redact = makeRedactor(serverSecrets(server));
  // One can run and still not say what it offers: that is a failure too, until it does.
  const state: ServerState = item.offIn ? "off" : !allowed ? "waiting" : known.problem ? "failed" : known.connected ? "connected" : "idle";
  return {
    ...placed(item),
    ...(stdio
      ? { transport: "stdio", command: maskedLine(stdio.command), args: maskedArgs(stdio.args), ...(stdio.cwd ? { cwd: stdio.cwd } : {}), env: Object.keys(stdio.env) }
      : { transport: "http", url: maskedUrl(http!.url), headers: Object.keys(http!.headers) }),
    allowed,
    ...(allowed ? {} : { trustKey: server.key }),
    state,
    ...(state === "failed" ? { problem: redact(known.problem!) } : {}),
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
