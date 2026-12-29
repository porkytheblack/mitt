import { createHash, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeServiceOptions {
  /** Whether any app may make itself known there. Default true. */
  readonly registers?: boolean;
  /** An app it knows already, with its secret. */
  readonly app?: { readonly id: string; readonly secret: string };
  /** It says no with a 200 and in words of its own, as Slack does. */
  readonly ownWords?: boolean;
  /** What it says its address is, in place of its own. */
  readonly resource?: string;
  /** What it adds to what it says of its sign-in. */
  readonly metadata?: Record<string, unknown>;
}

interface Code {
  readonly who: string;
  readonly challenge: string;
  readonly client: string;
  readonly redirect: string;
}

/** An MCP server on this computer that people sign in to: it lets anybody in as whoever they say they are. */
export async function fakeService({ registers = true, app, ownWords = false, resource, metadata = {} }: FakeServiceOptions = {}) {
  const clients = new Map<string, { secret?: string; redirects?: string[] }>(app ? [[app.id, { secret: app.secret }]] : []);
  const codes = new Map<string, Code>();
  const access = new Map<string, string>();
  const refresh = new Map<string, { who: string; client: string }>();
  const seen = { registrations: 0, renewals: 0, revoked: [] as string[], asked: [] as URLSearchParams[] };
  let down = false;
  const refuse = (response: ServerResponse, status: number, error: string, own: string) => json(response, ownWords ? 200 : status, ownWords ? { ok: false, error: own } : { error });

  const tokens = (who: string, client: string) => {
    const [token, renewal] = [`access-${who}-${randomUUID()}`, `refresh-${who}-${randomUUID()}`];
    access.set(token, who);
    refresh.set(renewal, { who, client });
    return { access_token: token, refresh_token: renewal, token_type: "Bearer", expires_in: 3600 };
  };

  const routes: Record<string, (request: IncomingMessage, response: ServerResponse, url: URL) => Promise<void> | void> = {
    "/.well-known/oauth-protected-resource/mcp": (_request, response) => json(response, 200, { resource: resource ?? `${origin}/mcp`, authorization_servers: [origin], scopes_supported: ["read", "write"] }),
    "/.well-known/oauth-authorization-server": (_request, response) =>
      json(response, 200, {
        issuer: origin,
        authorization_endpoint: `${origin}/authorize`,
        token_endpoint: `${origin}/token`,
        revocation_endpoint: `${origin}/revoke`,
        ...(registers ? { registration_endpoint: `${origin}/register` } : {}),
        response_types_supported: ["code"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: app ? ["client_secret_post"] : ["none"],
        ...metadata,
      }),
    "/register": async (request, response) => {
      const asked = JSON.parse(await bodyOf(request)) as { redirect_uris: string[] };
      const id = `client-${++seen.registrations}`;
      clients.set(id, { redirects: asked.redirect_uris });
      json(response, 201, { ...asked, client_id: id });
    },
    // `who` stands for what a person does on the page: they say who they are, or don't allow it.
    "/authorize": (_request, response, { searchParams }) => {
      seen.asked.push(searchParams);
      const [client, redirect, who] = [searchParams.get("client_id")!, searchParams.get("redirect_uri")!, searchParams.get("who")];
      const known = clients.get(client);
      if (!known || (known.redirects && !known.redirects.includes(redirect))) return json(response, 400, { error: "invalid_client" });
      const back = new URL(redirect);
      back.searchParams.set("state", searchParams.get("state")!);
      back.searchParams.set("iss", origin);
      if (who === null) back.searchParams.set("error", "access_denied");
      else {
        const code = randomUUID();
        codes.set(code, { who, challenge: searchParams.get("code_challenge")!, client, redirect });
        back.searchParams.set("code", code);
      }
      response.writeHead(302, { location: back.href }).end();
    },
    "/token": async (request, response) => {
      if (down) return json(response, 503, { error: "temporarily_unavailable" });
      const asked = new URLSearchParams(await bodyOf(request));
      const id = asked.get("client_id") ?? "";
      const client = clients.get(id);
      if (!client || (client.secret && client.secret !== asked.get("client_secret"))) return refuse(response, 401, "invalid_client", "bad_client_secret");
      if (asked.get("grant_type") === "refresh_token") {
        const renewal = refresh.get(asked.get("refresh_token")!);
        if (!renewal || renewal.client !== id) return refuse(response, 400, "invalid_grant", "invalid_refresh_token");
        seen.renewals++;
        refresh.delete(asked.get("refresh_token")!);
        return json(response, 200, tokens(renewal.who, id));
      }
      const code = codes.get(asked.get("code")!);
      codes.delete(asked.get("code")!);
      const proof = createHash("sha256").update(asked.get("code_verifier") ?? "").digest("base64url");
      if (!code || code.challenge !== proof || code.client !== id || code.redirect !== asked.get("redirect_uri")) return json(response, 400, { error: "invalid_grant" });
      json(response, 200, tokens(code.who, id));
    },
    "/revoke": async (request, response) => {
      seen.revoked.push(new URLSearchParams(await bodyOf(request)).get("token")!);
      response.writeHead(200).end();
    },
    "/mcp": async (request, response) => {
      const who = access.get(request.headers.authorization?.replace(/^Bearer /, "") ?? "");
      if (!who) return void response.writeHead(401, { "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="read"` }).end();
      if (request.method !== "POST") return void response.writeHead(405).end();
      const { id, method, params } = JSON.parse(await bodyOf(request)) as { id?: number; method: string; params?: { protocolVersion?: string; name?: string } };
      if (id === undefined) return void response.writeHead(202).end();
      const answers: Record<string, unknown> = {
        initialize: { protocolVersion: params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fake-service", version: "1" } },
        "tools/list": { tools: [{ name: "whoami", description: "Says who is signed in.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } }] },
        "tools/call": { content: [{ type: "text", text: `You are ${who}.` }] },
      };
      json(response, 200, { jsonrpc: "2.0", id, result: answers[method] ?? {} });
    },
  };

  const server = createServer((request, response) => {
    const url = new URL(request.url!, "http://fake");
    void Promise.resolve(routes[url.pathname] ? routes[url.pathname]!(request, response, url) : void response.writeHead(404).end());
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    url: `${origin}/mcp`,
    origin,
    seen,
    /** Does on the sign-in page what a person would, and gives what they end up reading. */
    signIn: async (page: string, who?: string) => (await fetch(who === undefined ? page : `${page}&who=${who}`)).text(),
    /** The same in a browser that is on another computer: the address it is sent back to, which it can't open. */
    signInElsewhere: async (page: string, who: string) => (await fetch(`${page}&who=${who}`, { redirect: "manual" })).headers.get("location")!,
    /** Every token it gave out so far runs out; those to renew them as well if it is told so. */
    expire: (renewals = false) => {
      access.clear();
      if (renewals) refresh.clear();
    },
    isDown: (value: boolean) => void (down = value),
    close: () => new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    }),
  };
}

function json(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
}

async function bodyOf(request: IncomingMessage): Promise<string> {
  let body = "";
  for await (const chunk of request) body += String(chunk);
  return body;
}

/** A port nothing listens on just now. */
export async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}
