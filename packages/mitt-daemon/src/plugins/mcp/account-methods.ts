import { InvalidRequestError } from "../../errors.js";
import type { DaemonPlugin } from "../../plugin.js";
import type { Accounts, McpAccount } from "./accounts.js";
import type { McpClient, SignIns } from "./sign-in.js";

/** Less than what stands between a client and the daemon waits for an answer. */
const LONGEST_WAIT_MS = 25_000;

/** What clients can do with the accounts of servers on the web. None of it ever answers with a token. */
export function accountMethods(accounts: () => Accounts, signIns: () => SignIns, close: (account: string) => Promise<unknown>): NonNullable<DaemonPlugin["methods"]> {
  return {
    /** Who is signed in, at one server's address or at all of them: `{ url? }`. */
    async accounts(params): Promise<{ accounts: McpAccount[] }> {
      const { url } = fields(params);
      return { accounts: accounts().list(url === undefined ? undefined : webAddress(url)) };
    },
    /**
     * Begins a sign-in to a server on the web: `{ name, url, as?, account?, client?, returnTo? }`, where `as`
     * names the account, `account` is one that signs in again, `client` an app that the service knows, and
     * `returnTo` the page to take the browser back to. Answers with the page to open, and the id `signInState`
     * tells of. Nothing is kept until the person has signed in.
     */
    async signIn(params, { signal }) {
      const { name, url, as, account, client, returnTo } = fields(params);
      return signIns().start(
        { name: needed("name", name), url: webAddress(url), as: optional("as", as), account: optional("account", account), client: clientFrom(client), returnTo: returnTo === undefined ? undefined : pageAddress(returnTo) },
        signal,
      );
    },
    /** How a sign-in stands, at once or when that changes: `{ id, waitMs? }`. */
    async signInState(params, { signal }) {
      const { id, waitMs = 0 } = fields(params);
      if (typeof waitMs !== "number" || !(waitMs >= 0)) throw new InvalidRequestError("waitMs is how long to wait, in milliseconds.");
      return signIns().state(needed("id", id), Math.min(waitMs, LONGEST_WAIT_MS), signal);
    },
    /** Finishes a sign-in with the address the browser ended at, for one that can't reach this computer: `{ id, url }`. */
    async finishSignIn(params) {
      const { id, url } = fields(params);
      return signIns().finish(needed("id", id), needed("url", url));
    },
    /** Gives a sign-in up: `{ id }`. */
    async cancelSignIn(params) {
      await signIns().cancel(needed("id", fields(params).id));
      return { cancelled: true };
    },
    /** Gives an account another name: `{ account, name }`. */
    async renameAccount(params): Promise<McpAccount> {
      const { account, name } = fields(params);
      return accounts().rename(needed("account", account), needed("name", name));
    },
    /** Forgets an account, and closes what is open as it: `{ account }`. */
    async signOut(params): Promise<McpAccount> {
      const id = needed("account", fields(params).account);
      const removed = await accounts().remove(id);
      await close(id);
      return removed;
    },
  };
}

const fields = (params: unknown): Record<string, unknown> => (params ?? {}) as Record<string, unknown>;

function needed(field: string, value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new InvalidRequestError(`${field} is missing.`);
  return value;
}

const optional = (field: string, value: unknown): string | undefined => (value === undefined ? undefined : needed(field, value));

const isOnWeb = (value: unknown): value is string => typeof value === "string" && /^https?:\/\//i.test(value) && URL.canParse(value);

function webAddress(value: unknown): string {
  if (!isOnWeb(value)) throw new InvalidRequestError("url is the server's whole address, starting with https://.");
  return value;
}

/** As the browser writes it, so that nothing in it means something else in the page that leads there. */
function pageAddress(value: unknown): string {
  if (!isOnWeb(value)) throw new InvalidRequestError("returnTo is the whole address of a page, starting with http:// or https://.");
  return new URL(value).href;
}

function clientFrom(value: unknown): McpClient | undefined {
  if (value === undefined) return undefined;
  const { clientId, clientSecret } = fields(value);
  return { clientId: needed("client.clientId", clientId), ...(clientSecret === undefined ? {} : { clientSecret: needed("client.clientSecret", clientSecret) }) };
}
