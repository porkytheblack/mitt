import type { Hook } from "../../project/hooks.js";
import { maskedLine } from "../../project/masked.js";
import { describeMasked } from "../../project/plugins/servers.js";
import type { McpServer } from "../../project/plugins/types.js";
import type { Runs } from "../types.js";
import type { TreeFile } from "./tree.js";

/*
 * What would run because of a plugin: said in full before anyone adds it.
 */

/** Where the plugin's own folder stands in what it runs: as its author wrote it, wherever the files are now. */
const OWN_FOLDER = "${CLAUDE_PLUGIN_ROOT}";

export function runsOf({ hooks, servers }: { readonly hooks: ReadonlyArray<Hook>; readonly servers: ReadonlyArray<McpServer> }, root: string): Runs {
  const own = (text: string): string => text.replaceAll(root, OWN_FOLDER);
  return {
    hooks: hooks.map(({ event, matcher, command }) => ({ event, ...(matcher === undefined ? {} : { matcher }), command: own(maskedLine(command)) })),
    servers: servers.map((server) => {
      const signsIn = signInOf(server);
      return {
        name: server.name,
        runs: own(describeMasked(server)),
        transport: server.stdio ? "stdio" : "http",
        ...(server.lacks ? { lacks: server.lacks } : {}),
        ...(signsIn ? { signsIn } : {}),
      };
    }),
  };
}

/** Whether a server wants whoever uses it to sign in. One on the web that is given no key may, and only says so when it is asked. */
export function signInOf({ http, signsIn, lacks }: Pick<McpServer, "http" | "signsIn" | "lacks">): "yes" | "maybe" | undefined {
  if (!http || lacks) return undefined;
  return signsIn ? "yes" : Object.keys(http.headers).length === 0 ? "maybe" : undefined;
}

/** What of `after` isn't in `before`. */
export function newIn(after: Runs, before: Runs): Runs {
  const without = <T>(items: ReadonlyArray<T>, known: ReadonlyArray<T>): T[] => {
    const seen = new Set(known.map((item) => JSON.stringify(item)));
    return items.filter((item) => !seen.has(JSON.stringify(item)));
  };
  return { hooks: without(after.hooks, before.hooks), servers: without(after.servers, before.servers) };
}

/** What Claude Code reads from a plugin and Mitt doesn't, by the file or the field that brings it. */
const UNUSED: ReadonlyArray<readonly [kind: string, file: RegExp, ...fields: string[]]> = [
  ["language servers", /^\.lsp\.json$/, "lspServers"],
  ["output styles", /^output-styles\//, "outputStyles"],
  ["themes", /^themes\//, "themes"],
  ["monitors", /^monitors\/monitors\.json$/, "monitors"],
  ["workflows", /^workflows\//, "workflows"],
  ["programs for the shell's PATH", /^bin\//],
];

/** The kinds of things a plugin has that Mitt makes no use of. */
export const unusedIn = (files: ReadonlyArray<TreeFile>, entry: Readonly<Record<string, unknown>> = {}): string[] =>
  UNUSED.filter(([, file, ...fields]) => files.some(({ path }) => file.test(path)) || fields.some((field) => entry[field] !== undefined)).map(([kind]) => kind);
