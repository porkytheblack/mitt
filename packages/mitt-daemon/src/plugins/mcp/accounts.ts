import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { refreshAuthorization } from "@modelcontextprotocol/sdk/client/auth.js";
import { OAuthError, ServerError, TemporarilyUnavailableError, TooManyRequestsError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type { AuthorizationServerMetadata, OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { UnauthorizedError } from "glove-mcp";
import { InvalidRequestError, NotFoundError } from "../../errors.js";
import { replacePrivate } from "../../state.js";
import { oauthFetch } from "./oauth-fetch.js";

/** Somebody signed in to the server at an address, by the name the person knows them by. One address can have several. */
export interface McpAccount {
  readonly id: string;
  readonly url: string;
  readonly name: string;
  readonly signedInAt: string;
}

/** What a service gave for a sign-in, and what it takes to have it renewed. */
export interface Grant {
  /** Who gives out the tokens, and how it is asked. */
  readonly issuer: string;
  readonly metadata?: AuthorizationServerMetadata;
  /** What the tokens are for, as the server calls itself. */
  readonly resource?: string;
  /** What this daemon is to the service. */
  readonly client: OAuthClientInformationMixed;
  readonly tokens: OAuthTokens;
}

interface Kept extends McpAccount {
  /** When it first signed in, which is its place among the others. */
  readonly addedAt: string;
  readonly grant: Grant;
}

const NAME_CHARS = 40;
const REVOKE_MS = 5_000;

/** One address, however it is written. */
export const addressOf = (url: string): string => new URL(url).href;

const shown = ({ id, url, name, signedInAt }: Kept): McpAccount => ({ id, url, name, signedInAt });

/**
 * Who is signed in where: one file each in `<home>/accounts/`, which only its
 * owner can read. Tokens leave it only in requests to the server they are for.
 */
export class Accounts {
  private readonly kept = new Map<string, Kept>();
  /** Renewals under way. A refresh token may be good for one use, so nobody starts a second. */
  private readonly renewing = new Map<string, Promise<string>>();

  constructor(private readonly dir: string) {}

  async open(log: (message: string) => void): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    for (const file of (await readdir(this.dir)).filter((name) => name.endsWith(".json"))) {
      try {
        const account = JSON.parse(await readFile(join(this.dir, file), "utf8")) as Kept;
        if (typeof account.grant.tokens.access_token !== "string") throw new Error("it has no token");
        this.kept.set(account.id, account);
      } catch (error) {
        log(`the account in ${file} can't be read, so it has to sign in again: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  /** The accounts there are, or those at one address, the first that signed in first. */
  list(url?: string): McpAccount[] {
    const at = url === undefined ? undefined : addressOf(url);
    return [...this.kept.values()].filter((account) => at === undefined || account.url === at).sort((a, b) => a.addedAt.localeCompare(b.addedAt)).map(shown);
  }

  get(id: string): McpAccount {
    return shown(this.find(id));
  }

  /** A name for a new account at an address, or for the one that is there: the one that is asked for, if it is free. */
  nameFor(url: string, asked: string | undefined, id?: string): string {
    const others = this.list(url).filter((account) => account.id !== id);
    const taken = (name: string) => others.some((account) => account.name.toLowerCase() === name.toLowerCase());
    const name = asked?.replace(/\s+/g, " ").trim();
    if (name) {
      if (name.length > NAME_CHARS) throw new InvalidRequestError(`An account's name has at most ${NAME_CHARS} characters.`);
      if (taken(name)) throw new InvalidRequestError(`There is an account called ${name} already.`);
      return name;
    }
    if (id !== undefined) return this.find(id).name;
    if (!taken("main")) return "main";
    for (let count = 2; ; count++) if (!taken(`account ${count}`)) return `account ${count}`;
  }

  async add(url: string, name: string, grant: Grant): Promise<McpAccount> {
    const now = new Date().toISOString();
    return this.keep({ id: randomBytes(6).toString("hex"), url: addressOf(url), name, addedAt: now, signedInAt: now, grant });
  }

  /** The same account, signed in again. */
  async signedInAgain(id: string, name: string, grant: Grant): Promise<McpAccount> {
    return this.keep({ ...this.find(id), name, signedInAt: new Date().toISOString(), grant });
  }

  async rename(id: string, name: string): Promise<McpAccount> {
    const account = this.find(id);
    return this.keep({ ...account, name: this.nameFor(account.url, name, id) });
  }

  /** Forgets an account, and tells the service that its tokens are done with if it takes that. */
  async remove(id: string): Promise<McpAccount> {
    const account = this.find(id);
    this.kept.delete(id);
    await this.renewing.get(id)?.catch(() => undefined);
    await rm(this.file(id), { force: true });
    await revoke(account.grant).catch(() => undefined);
    return shown(account);
  }

  /** The token to ask with. Given the one that was turned away, another: UnauthorizedError when the person has to sign in again. */
  async token(id: string, refused?: string): Promise<string> {
    const { access_token } = this.find(id).grant.tokens;
    if (access_token !== refused) return access_token;
    let renewal = this.renewing.get(id);
    if (!renewal) {
      renewal = this.renew(id).finally(() => this.renewing.delete(id));
      this.renewing.set(id, renewal);
    }
    return renewal;
  }

  /** What must never be in a message. */
  secrets(id: string): string[] {
    const { tokens, client } = this.find(id).grant;
    return [tokens.access_token, tokens.refresh_token, tokens.id_token, client.client_secret].filter((value): value is string => !!value);
  }

  private async renew(id: string): Promise<string> {
    const { grant } = this.find(id);
    const { refresh_token: refreshToken } = grant.tokens;
    if (!refreshToken) throw new UnauthorizedError("The sign-in has run out.");
    let tokens: OAuthTokens;
    try {
      tokens = await refreshAuthorization(grant.issuer, {
        metadata: grant.metadata,
        clientInformation: grant.client,
        refreshToken,
        ...(grant.resource ? { resource: new URL(grant.resource) } : {}),
        fetchFn: oauthFetch(grant.issuer),
      });
    } catch (error) {
      // A service that is down says nothing of the sign-in.
      if (!(error instanceof OAuthError) || error instanceof ServerError || error instanceof TemporarilyUnavailableError || error instanceof TooManyRequestsError) throw error;
      throw new UnauthorizedError("The sign-in has run out.");
    }
    // Signed out meanwhile, or signed in again: what is there now counts.
    const now = this.kept.get(id);
    if (!now) throw new UnauthorizedError("It was signed out.");
    if (now.grant !== grant) return now.grant.tokens.access_token;
    await this.keep({ ...now, grant: { ...grant, tokens } });
    return tokens.access_token;
  }

  private find(id: string): Kept {
    const account = this.kept.get(id);
    if (!account) throw new NotFoundError("That account isn't signed in (any more).");
    return account;
  }

  private async keep(account: Kept): Promise<McpAccount> {
    this.kept.set(account.id, account);
    await replacePrivate(this.file(account.id), `${JSON.stringify(account, null, 2)}\n`);
    return shown(account);
  }

  private readonly file = (id: string): string => join(this.dir, `${id}.json`);
}

/** RFC 7009. The refresh token's end is the end of what came from it. */
async function revoke({ issuer, metadata, client, tokens }: Grant): Promise<void> {
  const endpoint = metadata && "revocation_endpoint" in metadata ? metadata.revocation_endpoint : undefined;
  if (typeof endpoint !== "string") return;
  const { client_id: id, client_secret: secret } = client;
  const token = tokens.refresh_token ? { token: tokens.refresh_token, token_type_hint: "refresh_token" } : { token: tokens.access_token, token_type_hint: "access_token" };
  await oauthFetch(issuer, REVOKE_MS)(endpoint, {
    method: "POST",
    headers: secret ? { authorization: `Basic ${Buffer.from(`${encodeURIComponent(id)}:${encodeURIComponent(secret)}`).toString("base64")}` } : {},
    body: new URLSearchParams({ ...token, ...(secret ? {} : { client_id: id }) }),
  });
}
