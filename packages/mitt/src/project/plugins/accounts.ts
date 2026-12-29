import { addressOf, type McpAccount, type McpServerSpec } from "mitt-daemon/plugins/mcp";
import { serverSpec } from "./servers.js";
import type { McpServer } from "./types.js";

/*
 * Accounts of MCP servers: who the person signed in as at a server on the web,
 * as often as they like. They belong to its address, so a server that several
 * plugins and projects bring is signed in to once.
 */

/** Whether the person can sign in to a server: it is on the web, and isn't given a key that says who they are. */
export const takesAccounts = ({ http, lacks }: Pick<McpServer, "http" | "lacks">): boolean =>
  http !== undefined && lacks === undefined && URL.canParse(http.url) && !Object.keys(http.headers).some((name) => name.toLowerCase() === "authorization");

/** Those of the accounts that are a server's. */
export function accountsOf(server: McpServer, accounts: ReadonlyArray<McpAccount>): McpAccount[] {
  if (!takesAccounts(server)) return [];
  const address = addressOf(server.http!.url);
  return accounts.filter(({ url }) => url === address);
}

/** A server as one of those signed in to it. The daemon keeps a connection for each. */
export function accountSpec(server: McpServer, { id }: Pick<McpAccount, "id">): McpServerSpec {
  const spec = serverSpec(server);
  return { ...spec, key: `${spec.key}@${id}`, account: id };
}
