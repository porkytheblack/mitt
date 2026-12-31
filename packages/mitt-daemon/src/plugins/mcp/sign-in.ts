import { discoverOAuthServerInfo, exchangeAuthorization, extractWWWAuthenticateParams, registerClient, startAuthorization, type OAuthServerInfo } from "@modelcontextprotocol/sdk/client/auth.js";
import { InvalidClientError, OAuthError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { checkResourceAllowed, resourceUrlFromServerUrl } from "@modelcontextprotocol/sdk/shared/auth-utils.js";
import type { OAuthClientInformationMixed } from "@modelcontextprotocol/sdk/shared/auth.js";
import { LATEST_PROTOCOL_VERSION } from "@modelcontextprotocol/sdk/types.js";
import { InvalidRequestError } from "../../errors.js";
import { BrowserSignIns, codeIn, wordsOf, type SignInNow } from "../../sign-in/index.js";
import type { Accounts, Grant, McpAccount } from "./accounts.js";
import { isSafe, oauthFetch } from "./oauth-fetch.js";

/** An app of the person's own that a service knows, for one that lets no other sign in. */
export interface McpClient {
  readonly clientId: string;
  readonly clientSecret?: string;
}

export interface SignInRequest {
  /** What the server is called, for whoever signs in. */
  readonly name: string;
  readonly url: string;
  /** What to call the account. */
  readonly as?: string;
  /** The account that signs in again. */
  readonly account?: string;
  readonly client?: McpClient;
  /** The page they come from, where the browser goes once the service has answered. */
  readonly returnTo?: string;
}

/** The page to sign in at, or that the service first has to know an app of the person's, which it sends back to `redirectUrl`. */
export type SignInStart =
  | { readonly id: string; readonly url: string }
  | { readonly needsClient: true; readonly redirectUrl: string; readonly problem: string };

/** How a sign-in stands. */
export type SignInState = SignInNow<{ readonly account: McpAccount }>;

export interface SignInOptions {
  readonly accounts: Accounts;
  /** What services are told is asking. */
  readonly clientName: string;
  /** The port services send the browser back to. */
  readonly port: number;
  /** How long somebody has to sign in. */
  readonly openMs: number;
  /** Told once an account has signed in. */
  readonly onSignedIn: (account: McpAccount) => Promise<void>;
}

/** The service takes no app it doesn't know, and this one it doesn't. */
class UnknownAppError extends Error {}

/**
 * Signs people in to MCP servers in their browser, as the MCP specification
 * has it: OAuth with PKCE, where the server says who gives out its tokens.
 */
export class SignIns {
  private readonly browser: BrowserSignIns<{ readonly account: McpAccount }>;

  constructor(private readonly options: SignInOptions) {
    const { clientName: appName, port, openMs } = options;
    this.browser = new BrowserSignIns({ appName, landing: { port }, openMs });
  }

  /** Finds out how the server wants it done, and where the person signs in. */
  async start(request: SignInRequest, signal: AbortSignal): Promise<SignInStart> {
    const { accounts, clientName } = this.options;
    const { name, url, client: own, returnTo } = request;
    accounts.nameFor(url, request.as, request.account);
    if (request.account !== undefined && accounts.get(request.account).url !== new URL(url).href) throw new InvalidRequestError("That account is for another server.");

    const ask = oauthFetch(url);
    const challenge = await challengeOf(url, signal);
    const info = await discoverOAuthServerInfo(url, { ...(challenge.resourceMetadataUrl ? { resourceMetadataUrl: challenge.resourceMetadataUrl } : {}), fetchFn: ask });
    const { authorizationServerUrl: issuer, authorizationServerMetadata: metadata } = info;
    if (!metadata) throw new InvalidRequestError(`${name} doesn't say how to sign in to it. If it takes a key, that goes with its address.`);
    const scope = scopeOf(info, challenge.scope);
    const resource = resourceOf(url, info);

    if (!own && !metadata.registration_endpoint) return this.needsClient(`${name} only lets apps sign in that it knows.`);
    try {
      return await this.browser.begin({ name, returnTo, exact: own !== undefined }, async ({ redirectUrl, secret }) => {
        const client: OAuthClientInformationMixed = own
          ? { client_id: own.clientId, ...(own.clientSecret ? { client_secret: own.clientSecret } : {}) }
          : await registerClient(issuer, {
              metadata,
              clientMetadata: { client_name: clientName, redirect_uris: [redirectUrl], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: authMethod(metadata) },
              scope,
              fetchFn: ask,
            }).catch((error: unknown) => {
              // One that is down can't be told from one that refuses, so its own words go along.
              throw new UnknownAppError(`${name} wouldn't take this app: ${wordsOf(error)}`);
            });
        const { authorizationUrl, codeVerifier } = await startAuthorization(issuer, { metadata, clientInformation: client, redirectUrl, scope, state: secret, resource });
        if (!isSafe(authorizationUrl, url)) throw new Error(`${name} names a page to sign in at that isn't safe to open.`);
        const grant = { issuer, metadata, client, ...(resource ? { resource: resource.href } : {}) };
        return { url: authorizationUrl.href, take: async (answer) => ({ account: await this.exchange(request, grant, { verifier: codeVerifier, redirectUrl }, answer) }) };
      });
    } catch (error) {
      if (error instanceof UnknownAppError) return this.needsClient(error.message);
      throw error;
    }
  }

  state(id: string, waitMs: number, signal: AbortSignal): Promise<SignInState> {
    return this.browser.state(id, waitMs, signal);
  }

  finish(id: string, address: string): Promise<SignInState> {
    return this.browser.finish(id, address);
  }

  cancel(id: string): Promise<void> {
    return this.browser.cancel(id);
  }

  stop(): Promise<void> {
    return this.browser.stop();
  }

  private needsClient(problem: string): SignInStart {
    return { needsClient: true, redirectUrl: this.browser.usualRedirect, problem };
  }

  /** Has the code in a service's answer changed for tokens, and keeps who they are for. */
  private async exchange(request: SignInRequest, grant: Omit<Grant, "tokens">, { verifier, redirectUrl }: { readonly verifier: string; readonly redirectUrl: string }, answer: URLSearchParams): Promise<McpAccount> {
    const { accounts, onSignedIn } = this.options;
    const { issuer, metadata, client, resource } = grant;
    const { url, account, name } = request;
    const tokens = await exchangeAuthorization(issuer, {
      metadata,
      clientInformation: client,
      authorizationCode: codeIn(answer, metadata?.issuer),
      codeVerifier: verifier,
      redirectUri: redirectUrl,
      ...(resource ? { resource: new URL(resource) } : {}),
      fetchFn: oauthFetch(url),
    }).catch((error: unknown) => {
      throw error instanceof InvalidClientError ? new Error(`${name} doesn't know this app, or its secret isn't right.`) : error instanceof OAuthError ? new Error(`${name} refused: ${wordsOf(error)}`) : error;
    });
    // Another sign-in may have taken the name since.
    const called = accounts.nameFor(url, request.as, account);
    const signedIn = account === undefined ? await accounts.add(url, called, { ...grant, tokens }) : await accounts.signedInAgain(account, called, { ...grant, tokens });
    await onSignedIn(signedIn);
    return signedIn;
  }
}

/** What the server says to somebody it doesn't know: where to read who gives out its tokens, and what to ask for. */
async function challengeOf(url: string, signal: AbortSignal): Promise<{ resourceMetadataUrl?: URL; scope?: string }> {
  const answer = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "sign-in", version: "1" } } }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
  });
  await answer.body?.cancel();
  if (answer.status === 404 || answer.status === 410) throw new InvalidRequestError(`There is no MCP server at ${url}${answer.status === 410 ? " any more" : ""}.`);
  return answer.status === 401 ? extractWWWAuthenticateParams(answer) : {};
}

/** How this app shows who it is when it asks for tokens. It has no secret to keep, unless the service insists on giving it one. */
function authMethod(metadata: OAuthServerInfo["authorizationServerMetadata"]): string {
  const taken = metadata?.token_endpoint_auth_methods_supported;
  return !taken || taken.includes("none") ? "none" : (["client_secret_basic", "client_secret_post"].find((method) => taken.includes(method)) ?? "none");
}

/** What the server asks for, else all it knows of; with leave to renew it, where that has to be asked for. */
function scopeOf({ resourceMetadata, authorizationServerMetadata }: OAuthServerInfo, asked: string | undefined): string | undefined {
  const scope = asked ?? resourceMetadata?.scopes_supported?.join(" ");
  const offline = authorizationServerMetadata?.scopes_supported?.includes("offline_access") && !scope?.split(" ").includes("offline_access");
  return offline ? [scope, "offline_access"].filter(Boolean).join(" ") : scope || undefined;
}

/** What the tokens are to be for, by the name the server gives itself, which must be its own. */
function resourceOf(url: string, { resourceMetadata }: OAuthServerInfo): URL | undefined {
  if (!resourceMetadata) return undefined;
  const { resource } = resourceMetadata;
  if (!checkResourceAllowed({ requestedResource: resourceUrlFromServerUrl(url), configuredResource: resource })) throw new Error(`${new URL(url).host} says it is ${resource}, which it isn't.`);
  return new URL(resource);
}
