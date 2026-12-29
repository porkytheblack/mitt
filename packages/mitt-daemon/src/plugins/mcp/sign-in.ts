import { randomBytes } from "node:crypto";
import { discoverOAuthServerInfo, exchangeAuthorization, extractWWWAuthenticateParams, registerClient, startAuthorization, type OAuthServerInfo } from "@modelcontextprotocol/sdk/client/auth.js";
import { InvalidClientError, OAuthError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { checkResourceAllowed, resourceUrlFromServerUrl } from "@modelcontextprotocol/sdk/shared/auth-utils.js";
import type { OAuthClientInformationMixed } from "@modelcontextprotocol/sdk/shared/auth.js";
import { LATEST_PROTOCOL_VERSION } from "@modelcontextprotocol/sdk/types.js";
import { InvalidRequestError, NotFoundError } from "../../errors.js";
import type { Accounts, Grant, McpAccount } from "./accounts.js";
import { Landing, type Landed } from "./landing.js";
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
export type SignInState =
  | { readonly state: "waiting" }
  | { readonly state: "done"; readonly account: McpAccount }
  | { readonly state: "failed"; readonly problem: string };

interface Pending {
  readonly id: string;
  /** What the service gives back with the browser, so that nobody else's answer is taken. */
  readonly secret: string;
  readonly request: SignInRequest;
  readonly redirectUrl: string;
  readonly verifier: string;
  readonly grant: Omit<Grant, "tokens">;
  now: SignInState;
  /** Set while its answer is being taken, which can be done once. */
  taking?: Promise<SignInState>;
  readonly settled: Promise<void>;
  readonly settle: () => void;
  readonly timer: NodeJS.Timeout;
}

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

/**
 * Signs people in to MCP servers in their browser, as the MCP specification
 * has it: OAuth with PKCE, where the server says who gives out its tokens.
 */
export class SignIns {
  private readonly pending = new Map<string, Pending>();
  private readonly landing: Landing;
  /** Sign-ins that are being begun, which the page must be there for. */
  private beginning = 0;

  constructor(private readonly options: SignInOptions) {
    this.landing = new Landing(options.port, this.landed);
  }

  /** Finds out how the server wants it done, and where the person signs in. */
  async start(request: SignInRequest, signal: AbortSignal): Promise<SignInStart> {
    const { accounts, clientName, openMs } = this.options;
    const { url, client: own } = request;
    accounts.nameFor(url, request.as, request.account);
    if (request.account !== undefined && accounts.get(request.account).url !== new URL(url).href) throw new InvalidRequestError("That account is for another server.");

    const ask = oauthFetch(url);
    const challenge = await challengeOf(url, signal);
    const info = await discoverOAuthServerInfo(url, { ...(challenge.resourceMetadataUrl ? { resourceMetadataUrl: challenge.resourceMetadataUrl } : {}), fetchFn: ask });
    const { authorizationServerUrl: issuer, authorizationServerMetadata: metadata } = info;
    if (!metadata) throw new InvalidRequestError(`${request.name} doesn't say how to sign in to it. If it takes a key, that goes with its address.`);
    const scope = scopeOf(info, challenge.scope);
    const resource = resourceOf(url, info);

    if (!own && !metadata.registration_endpoint) return this.needsClient(`${request.name} only lets apps sign in that it knows.`);
    this.beginning++;
    try {
      const redirectUrl = await this.landing.open(own !== undefined);
      let client: OAuthClientInformationMixed;
      try {
        client = own ? { client_id: own.clientId, ...(own.clientSecret ? { client_secret: own.clientSecret } : {}) } : await registerClient(issuer, {
          metadata,
          clientMetadata: { client_name: clientName, redirect_uris: [redirectUrl], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: authMethod(metadata) },
          scope,
          fetchFn: ask,
        });
      } catch (error) {
        // One that is down can't be told from one that refuses, so its own words go along.
        return this.needsClient(`${request.name} wouldn't take this app: ${wordsOf(error)}`);
      }
      const secret = randomBytes(32).toString("base64url");
      const { authorizationUrl, codeVerifier } = await startAuthorization(issuer, { metadata, clientInformation: client, redirectUrl, scope, state: secret, resource });
      if (!isSafe(authorizationUrl, url)) throw new Error(`${request.name} names a page to sign in at that isn't safe to open.`);

      const id = randomBytes(9).toString("base64url");
      let settle = () => {};
      const settled = new Promise<void>((resolve) => (settle = resolve));
      const timer = setTimeout(() => this.drop(id), openMs);
      timer.unref();
      this.pending.set(id, { id, secret, request, redirectUrl, verifier: codeVerifier, grant: { issuer, metadata, client, ...(resource ? { resource: resource.href } : {}) }, now: { state: "waiting" }, settled, settle, timer });
      return { id, url: authorizationUrl.href };
    } finally {
      this.beginning--;
      await this.rest();
    }
  }

  /** How it stands, once that has changed or `waitMs` have passed. */
  async state(id: string, waitMs: number, signal: AbortSignal): Promise<SignInState> {
    const pending = this.find(id);
    if (pending.now.state === "waiting" && waitMs > 0) {
      let timer: NodeJS.Timeout | undefined;
      const enough = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, waitMs);
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
      await Promise.race([pending.settled, enough]);
      clearTimeout(timer);
    }
    return pending.now;
  }

  /** For somebody whose browser is on another computer, where the page they are sent back to isn't: they give its address. */
  async finish(id: string, address: string): Promise<SignInState> {
    const pending = this.find(id);
    const answer = URL.canParse(address.trim()) ? new URL(address.trim()).searchParams : undefined;
    if (!answer?.has("state")) throw new InvalidRequestError("That isn't the address you were sent to at the end. It starts with http://localhost and has a code in it.");
    if (answer.get("state") !== pending.secret) throw new InvalidRequestError("That address is of another sign-in. Use the one you were sent to just now.");
    return this.take(pending, answer);
  }

  async cancel(id: string): Promise<void> {
    this.drop(id);
    await this.rest();
  }

  async stop(): Promise<void> {
    for (const id of [...this.pending.keys()]) this.drop(id);
    await this.landing.close();
  }

  private needsClient(problem: string): SignInStart {
    return { needsClient: true, redirectUrl: this.landing.usual, problem };
  }

  /** The browser came back from a service. */
  private readonly landed: Landed = async (answer) => {
    const pending = [...this.pending.values()].find(({ secret }) => secret === answer.get("state"));
    if (!pending) return { ok: false, title: "This sign-in is over", text: "It was finished, stopped or left for too long. Go back and start again." };
    const { name, returnTo: back } = pending.request;
    const now = await this.take(pending, answer);
    return now.state === "done"
      ? { ok: true, title: `You're signed in to ${name}`, text: back ? `Taking you back to ${this.options.clientName}…` : "You can close this page.", back }
      : { ok: false, title: `You aren't signed in to ${name}`, text: now.state === "failed" ? now.problem : "Go back and try again.", back };
  };

  /** Takes a service's answer: the code it gives is good for one use. */
  private take(pending: Pending, answer: URLSearchParams): Promise<SignInState> {
    return (pending.taking ??= (async () => {
      try {
        pending.now = { state: "done", account: await this.exchange(pending, answer) };
      } catch (error) {
        const { name } = pending.request;
        pending.now = { state: "failed", problem: error instanceof InvalidClientError ? `${name} doesn't know this app, or its secret isn't right.` : error instanceof OAuthError ? `${name} refused: ${wordsOf(error)}` : wordsOf(error) };
      }
      pending.settle();
      // Not before the page that this is the answer to has been sent.
      setImmediate(() => void this.rest());
      return pending.now;
    })());
  }

  private async exchange({ request, grant, verifier, redirectUrl }: Pending, answer: URLSearchParams): Promise<McpAccount> {
    const { accounts, onSignedIn } = this.options;
    const { issuer, metadata, client, resource } = grant;
    const from = answer.get("iss");
    // Who sent the browser back must be who it was sent to (RFC 9207).
    if (from !== null && metadata && from !== metadata.issuer) throw new Error("The answer came from somewhere else than you were sent to.");
    if (answer.has("error")) throw new Error(answer.get("error") === "access_denied" ? "You didn't allow it there." : `It was refused there: ${answer.get("error_description") ?? answer.get("error")}`);
    const code = answer.get("code");
    if (!code) throw new Error("The service sent no code back.");
    const tokens = await exchangeAuthorization(issuer, {
      metadata,
      clientInformation: client,
      authorizationCode: code,
      codeVerifier: verifier,
      redirectUri: redirectUrl,
      ...(resource ? { resource: new URL(resource) } : {}),
      fetchFn: oauthFetch(request.url),
    });
    const { url, account } = request;
    // Another sign-in may have taken the name since.
    const name = accounts.nameFor(url, request.as, account);
    const signedIn = account === undefined ? await accounts.add(url, name, { ...grant, tokens }) : await accounts.signedInAgain(account, name, { ...grant, tokens });
    await onSignedIn(signedIn);
    return signedIn;
  }

  private find(id: string): Pending {
    const pending = this.pending.get(id);
    if (!pending) throw new NotFoundError("That sign-in is over. Start it again.");
    return pending;
  }

  private drop(id: string): void {
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
    clearTimeout(pending.timer);
    pending.settle();
    void this.rest();
  }

  /** Closes the page on this computer when nobody is on the way to it. */
  private async rest(): Promise<void> {
    if (!this.beginning && ![...this.pending.values()].some(({ now }) => now.state === "waiting")) await this.landing.close();
  }
}

const wordsOf = (error: unknown): string => {
  const { message } = error instanceof Error ? error : new Error(String(error));
  const text = message.replace(/\s+/g, " ").trim() || (error as Error).name;
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
};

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
