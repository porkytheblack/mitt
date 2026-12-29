import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import type { McpServerSpec } from "mitt-daemon/plugins/mcp";
import { globalConfigPath, type MittConfig } from "../config.js";
import { parseJson } from "../json.js";
import { maskedArgs, maskedLine, maskedUrl, secretsIn } from "../masked.js";
import { fillRoot } from "./roots.js";
import { configuredPath, readText, strings, userConfigDir, type Source } from "./sources.js";
import type { McpServer } from "./types.js";

/*
 * MCP servers, as an `.mcp.json`, a plugin's manifest and the person's config
 * define them.
 */

function stringRecord(value: unknown, fill: (text: string) => string): Record<string, string> {
  if (!value || typeof value !== "object") return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter((entry): entry is [string, string] => typeof entry[1] === "string")
      .map(([key, text]) => [key, fill(text)]),
  );
}

/** A server's name as its tools carry it, `mcp__server__tool`: no `__` in it, nor `_` at either end, so the two always come apart the same way. */
export const serverName = (written: string): string => written.replace(/[^A-Za-z0-9_-]/g, "_").replace(/_{2,}/g, "_").replace(/^_+|_+$/g, "") || "server";

type Extra = Pick<McpServer, "plugin" | "kit" | "personal" | "editable">;

/** The servers in an `.mcp.json` (`{ "mcpServers": { … } }`) or a manifest's inline `mcpServers`. */
export function parseMcpServers(raw: unknown, file: string, origin: McpServer["origin"], root: string, problems: string[], extra: Extra = {}): McpServer[] {
  const table = raw && typeof raw === "object" && "mcpServers" in raw ? (raw as { mcpServers: unknown }).mcpServers : raw;
  if (!table || typeof table !== "object") {
    problems.push(`${file}: no "mcpServers" object`);
    return [];
  }
  const fill = (text: string) => fillRoot(text, { root, kit: extra.kit });
  const servers: McpServer[] = [];
  for (const [rawName, spec] of Object.entries(table as Record<string, unknown>)) {
    const name = serverName(rawName);
    if (!spec || typeof spec !== "object") {
      problems.push(`${file}: server "${rawName}" is not an object`);
      continue;
    }
    const entry = spec as Record<string, unknown>;
    const type = typeof entry.type === "string" ? entry.type : undefined;
    let definition: Pick<McpServer, "stdio" | "http">;
    if (typeof entry.command === "string" && (type === undefined || type === "stdio")) {
      definition = {
        stdio: {
          command: fill(entry.command),
          args: strings(entry.args).map(fill),
          env: stringRecord(entry.env, fill),
          ...(typeof entry.cwd === "string" ? { cwd: resolve(root, fill(entry.cwd)) } : {}),
        },
      };
    } else if (typeof entry.url === "string" && (type === undefined || type === "http" || type === "sse" || type === "streamable-http")) {
      definition = { http: { url: fill(entry.url), headers: stringRecord(entry.headers, fill) } };
    } else {
      problems.push(`${file}: server "${rawName}" needs a "command" (stdio) or a "url" (http)`);
      continue;
    }
    // The trust key: a project's server waits for the person again whenever
    // its definition changes, but not when the same project sits somewhere
    // else (a thread's worktree), so paths count relative to the root.
    const identity = JSON.stringify({ name, source: file, ...definition }).split(root).join("<root>");
    const lacks = lackOf(definition);
    const signsIn = definition.http !== undefined && typeof entry.oauth === "object" && entry.oauth !== null;
    servers.push({ name, origin, root, source: file, ...definition, ...(lacks ? { lacks } : {}), ...(signsIn ? { signsIn } : {}), key: `mcp:${digest(identity)}`, ...extra });
  }
  return servers;
}

/**
 * What a definition leaves for someone to fill in: an address, or values that
 * stand as `${NAME}`. A program may do something with one in its arguments;
 * in an address or a header it can't be meant, and `${user_config.…}` nowhere.
 */
function lackOf({ stdio, http }: Pick<McpServer, "stdio" | "http">): string | undefined {
  if (http && !http.url.trim()) return "an address";
  const written = http ? [http.url, ...Object.values(http.headers)] : [stdio!.command, ...stdio!.args, ...Object.values(stdio!.env)];
  const open = written.flatMap((text) => [...text.matchAll(http ? /\$\{([^}]+)\}/g : /\$\{(user_config\.[^}]+)\}/g)].map(([, name]) => name!.replace(/^user_config\.|:-.*$/g, "")));
  return open.length ? `a value for ${[...new Set(open)].join(", ")}` : undefined;
}

const digest = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 24);

/** A project's own `.mcp.json`, or a plugin's. */
export async function readMcpFile(file: string, origin: McpServer["origin"], root: string, problems: string[], extra: Extra = {}): Promise<McpServer[]> {
  const text = await readText(file);
  if (text === undefined) return [];
  try {
    return parseMcpServers(parseJson(text, file), file, origin, root, problems, extra);
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error));
    return [];
  }
}

/** The servers a plugin or the kit in use brings: in its `.mcp.json`, and for a plugin in its manifest or the files that names, where a later one of a name stands in for an earlier one. */
export async function readBroughtServers({ plugin, kit, manifest, root, origin }: Source, problems: string[]): Promise<McpServer[]> {
  if (kit !== undefined) return readMcpFile(join(root, ".mcp.json"), origin, root, problems, { kit });
  if (!plugin) return [];
  const from = { plugin: plugin.name };
  const read = await Promise.all([
    readMcpFile(join(root, ".mcp.json"), origin, root, problems, from),
    ...(manifest?.mcpServers ?? []).map(async (at) =>
      "file" in at ? readMcpFile(at.file, origin, root, problems, from) : parseMcpServers(at.table, at.writtenIn, origin, root, problems, from)),
  ]);
  return [...new Map(read.flat().map((server) => [server.name, server])).values()];
}

/** The servers in the person's config: the ones for one project (its root as they wrote it, or with `~`), then the ones for every project. */
export function personalServers(config: MittConfig, project: string | undefined, problems: string[]): McpServer[] {
  const file = globalConfigPath();
  const here = project === undefined ? [] : Object.entries(config.projects ?? {}).filter(([root]) => configuredPath(root) === project);
  return [
    ...here.flatMap(([, { mcpServers }]) => (mcpServers ? parseMcpServers({ mcpServers }, file, "project", project!, problems, { personal: true, editable: true }) : [])),
    ...(config.mcpServers ? parseMcpServers({ mcpServers: config.mcpServers }, file, "user", userConfigDir(), problems, { editable: true }) : []),
  ];
}

/** The person's own servers always start; the project's once allowed (see trust.ts). */
export function mcpAllowed(server: McpServer, keys: ReadonlySet<string>): boolean {
  return server.origin === "user" || server.personal === true || keys.has(server.key);
}

/**
 * A server as the daemon starts it: a project's in the project, unless it
 * names another folder. The daemon knows it by a hash of exactly this, paths
 * and values included, so the same server in two projects shares a process
 * only when it would be started the same way in both.
 */
export function serverSpec({ name, origin, plugin, kit, root, stdio, http }: McpServer): McpServerSpec {
  const inProject = origin === "project" && !plugin && kit === undefined ? { cwd: root } : {};
  const definition = { ...(stdio ? { stdio: { ...inProject, ...stdio } } : {}), ...(http ? { http } : {}) };
  return { key: `mcp:${digest(JSON.stringify([name, definition]))}`, name, ...definition };
}

/** How a server starts, in one line, for the person deciding whether to allow it. */
export function describeServer({ stdio, http }: Pick<McpServer, "stdio" | "http">): string {
  if (http) return http.url;
  return [stdio!.command, ...stdio!.args].map((part) => (/\s/.test(part) ? JSON.stringify(part) : part)).join(" ");
}

/** The same with any key in it masked, for whoever only wants to see which server it is. */
export function describeMasked({ stdio, http }: McpServer): string {
  return describeServer({ ...(http ? { http: { ...http, url: maskedUrl(http.url) } } : {}), ...(stdio ? { stdio: { ...stdio, command: maskedLine(stdio.command), args: maskedArgs(stdio.args) } } : {}) });
}

/** What a server is given that no one else should see: its environment and headers (the token in one too), and keys in its command line or address. */
export function serverSecrets({ stdio, http }: McpServer): string[] {
  return [
    ...Object.values(stdio?.env ?? {}),
    ...Object.values(http?.headers ?? {}).flatMap((value) => [value, value.split(/\s+/).at(-1) ?? ""]),
    ...secretsIn({ ...stdio, ...http }),
  ].filter(Boolean);
}
