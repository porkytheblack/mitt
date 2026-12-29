import { InvalidRequestError, type AppCall } from "mitt-daemon";
import { addressOf, type McpAccount, type McpClient, type McpServerState, type SignInStart, type SignInState } from "mitt-daemon/plugins/mcp";
import { editUserConfig } from "../project/config-file.js";
import { accountSpec, accountsOf, takesAccounts } from "../project/plugins/accounts.js";
import { mcpAllowed, serverSpec, type McpServer } from "../project/plugins.js";
import type { Item } from "./items.js";
import type { Scope } from "./scope.js";
import { serverNamed } from "./servers.js";
import { serviceAt, type OwnApp } from "./services.js";

/** What the daemon knows of a server without starting it: as nobody in particular, and as each of those signed in to it. */
export interface Standing {
  readonly server: Partial<McpServerState>;
  readonly accounts: ReadonlyArray<{ readonly account: McpAccount; readonly state: Partial<McpServerState> }>;
}

export interface Standings {
  of(server: McpServer): Standing;
  /** Everyone who is signed in, at any server. */
  readonly accounts: ReadonlyArray<McpAccount>;
}

/** How servers stand, by the keys the daemon knows each of them under. */
export async function standingsOf(call: AppCall, items: ReadonlyArray<Item<"server">>): Promise<Standings> {
  const { accounts } = await call.plugin<{ readonly accounts: ReadonlyArray<McpAccount> }>("mcp.accounts", {});
  const keys = items.flatMap(({ part }) => [serverSpec(part).key, ...accountsOf(part, accounts).map((account) => accountSpec(part, account).key)]);
  const { servers } = await call.plugin<{ readonly servers: ReadonlyArray<McpServerState> }>("mcp.known", { keys });
  const known = new Map(servers.map((state) => [state.key, state]));
  return {
    accounts,
    of: (server) => ({
      server: known.get(serverSpec(server).key) ?? {},
      accounts: accountsOf(server, accounts).map((account) => ({ account, state: known.get(accountSpec(server, account).key) ?? {} })),
    }),
  };
}

export interface SignInAsked {
  readonly name: string;
  /** What to call the account. */
  readonly as?: string;
  /** The account that signs in again. */
  readonly account?: string;
  /** An app of the person's own at the service, in place of the one they gave before; `null` to be asked for it anew. */
  readonly client?: McpClient | null;
  /** The page they come from, to be taken back to. */
  readonly returnTo?: string;
}

/** The page to sign in at. Or what the service wants first: an app of the person's own. */
export type SignInAnswer =
  | (Extract<SignInStart, { readonly id: string }> & { /** Through the person's own app there. */ readonly byOwnApp?: true })
  | (Extract<SignInStart, { readonly needsClient: true }> & { readonly own?: OwnApp });

/**
 * Begins a sign-in to one of the servers that are used here. An app of the
 * person's own is kept in their config, by the server's address, and goes for
 * every account they add there.
 */
export async function signIn(call: AppCall, scope: Scope, { name, as, account, client, returnTo }: SignInAsked): Promise<SignInAnswer> {
  const { part, offIn } = serverNamed(scope, name);
  if (offIn || !mcpAllowed(part, scope.trusted)) throw new InvalidRequestError(`${name} isn't in use here. ${offIn ? "Switch it on" : "Allow it"} first.`);
  if (!takesAccounts(part)) throw new InvalidRequestError(part.http ? `${name} is given a key, so nobody signs in to it.` : `${name} runs on this computer, so nobody signs in to it.`);
  const { url } = part.http!;
  const address = addressOf(url);
  const known = client === null ? undefined : (client ?? scope.layers.user.mcpClients?.[address]);
  const start = await call.plugin<SignInStart>("mcp.signIn", { name, url, as, account, client: known, returnTo });
  if ("id" in start) {
    if (client) await editUserConfig((config) => void (config.mcpClients = { ...config.mcpClients, [address]: client }));
    return { ...start, ...(known ? { byOwnApp: true } : {}) };
  }
  const service = serviceAt(url);
  if (service && "closed" in service) throw new InvalidRequestError(service.closed);
  return { ...start, ...(service ? { own: service } : {}) };
}

/** An account of a server's by its id: the person names both, and nobody signs out of something else by mistake. */
export async function accountAt(call: AppCall, scope: Scope, name: string, id: string): Promise<McpAccount> {
  const { part } = serverNamed(scope, name);
  const { accounts } = await call.plugin<{ readonly accounts: ReadonlyArray<McpAccount> }>("mcp.accounts", {});
  const found = accountsOf(part, accounts).find((account) => account.id === id);
  if (!found) throw new InvalidRequestError(`${name} has no such account (any more).`);
  return found;
}

export type { SignInState };
