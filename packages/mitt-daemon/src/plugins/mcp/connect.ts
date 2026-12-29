import { UnauthorizedError, connectMcp, headers, type ConnectedMcpServerConnection, type McpFetch } from "glove-mcp";
import { InvalidRequestError } from "../../errors.js";
import { networkFailure } from "../../network-failure.js";

/**
 * An MCP server as the app defines it. The values a server needs (its
 * environment, its headers) come with the definition, from the person's own
 * config: the daemon reads no environment of its own for them.
 */
export interface McpServerSpec {
  /**
   * Changes whenever the definition does; connections are shared by key, so
   * two threads using the same server definition share one process.
   */
  readonly key: string;
  /** Who to be there, for a server with accounts: the id of one that signed in at this very address. */
  readonly account?: string;
  /** Its name, for the app to tell its tools apart by and for people to read. */
  readonly name: string;
  readonly stdio?: {
    readonly command: string;
    readonly args: ReadonlyArray<string>;
    readonly env: Readonly<Record<string, string>>;
    readonly cwd?: string;
  };
  readonly http?: {
    readonly url: string;
    readonly headers: Readonly<Record<string, string>>;
  };
}

const CLIENT = { name: "mitt", version: "1" };
// npx and uvx fetch a server the first time it starts.
const CONNECT_MS = 30_000;
const REQUEST_MS = 5 * 60_000;

/** The token of an account to ask with; given the one that was turned away, a new one. */
export type TokenSource = (refused?: string) => Promise<string>;

/** Connects one server: starts its process, or opens its HTTP session, as the account whose token it is given. */
export function connectMcpServer({ name, stdio, http }: McpServerSpec, token?: TokenSource): Promise<ConnectedMcpServerConnection> {
  const shared = { namespace: name, clientInfo: CLIENT, connectTimeoutMs: CONNECT_MS, requestTimeoutMs: REQUEST_MS };
  if (stdio) {
    const { command, args, env, cwd } = stdio;
    return connectMcp({ ...shared, transport: { kind: "stdio", command, args, environment: env, ...(cwd ? { cwd } : {}) } });
  }
  if (!http) throw new Error(`MCP server ${name} has neither a command nor a URL.`);
  return connectMcp({ ...shared, url: http.url, auth: headers({ ...http.headers }), ...(token ? { fetch: signedIn(token) } : {}) });
}

/** Requests as somebody who is signed in. When the server turns the token away, a new one is asked for, once. */
const signedIn = (token: TokenSource): McpFetch => async (url, init) => {
  const ask = (bearer: string) => {
    const headers = new Headers(init?.headers);
    headers.set("authorization", `Bearer ${bearer}`);
    return fetch(url, { ...init, headers });
  };
  const first = await token();
  const answer = await ask(first);
  if (answer.status !== 401) return answer;
  const next = await token(first).catch((error: unknown) => {
    if (error instanceof UnauthorizedError) return undefined;
    throw error;
  });
  // Without another, the server's own word that it doesn't know them stands.
  if (next === undefined) return answer;
  await answer.body?.cancel();
  return ask(next);
};

/** Values shorter than this ("1", "true") are too common to look for in a message. */
const SECRET_CHARS = 6;

/** Why a server failed, without the values its definition gives it: an error can quote a header or a variable back. */
export function failureOf(error: unknown, spec: McpServerSpec, more: ReadonlyArray<string> = []): string {
  const values = [...more, ...Object.values(spec.stdio?.env ?? {}), ...Object.values(spec.http?.headers ?? {})];
  // `Bearer <token>` can come back as the token alone.
  const secrets = values.flatMap((value) => [value, ...value.split(/\s+/)]).filter((value) => value.length >= SECRET_CHARS);
  return secrets
    .sort((a, b) => b.length - a.length)
    .reduce((text, secret) => text.replaceAll(secret, "[redacted]"), wordsOf(error));
}

/** `fetch` itself says only that it failed, and has the reason in its cause. */
function wordsOf(error: unknown): string {
  if (error instanceof TypeError && error.cause) return `Its address can't be reached: ${networkFailure(error).reason}.`;
  return error instanceof Error ? error.message : String(error);
}

/** Whether a server turned away whoever asked because it doesn't know them: they have to sign in, or its key isn't right. */
export const wantsSignIn = (error: unknown): boolean => error instanceof UnauthorizedError || (error as { readonly code?: unknown } | null)?.code === 401;

/** Checks a server definition that arrived over HTTP. */
export function parseSpec(value: unknown): McpServerSpec {
  const spec = value as Partial<McpServerSpec> | null;
  if (!spec || typeof spec !== "object" || typeof spec.key !== "string" || typeof spec.name !== "string") {
    throw new InvalidRequestError("An MCP server needs a key and a name.");
  }
  const strings = (record: unknown) =>
    !!record && typeof record === "object" && Object.values(record).every((item) => typeof item === "string");
  if (spec.account !== undefined && (typeof spec.account !== "string" || !spec.http)) throw new InvalidRequestError(`MCP server ${spec.name}: an account is the id of one, at a server with a url.`);
  if (spec.stdio) {
    const { command, args, env } = spec.stdio;
    if (typeof command !== "string" || !Array.isArray(args) || !args.every((arg) => typeof arg === "string") || !strings(env)) {
      throw new InvalidRequestError(`MCP server ${spec.name}: stdio needs a command, a list of args and an env of strings.`);
    }
  } else if (spec.http) {
    if (typeof spec.http.url !== "string" || !URL.canParse(spec.http.url) || !strings(spec.http.headers)) throw new InvalidRequestError(`MCP server ${spec.name}: http needs a url and headers of strings.`);
  } else {
    throw new InvalidRequestError(`MCP server ${spec.name} has neither a command nor a URL.`);
  }
  return spec as McpServerSpec;
}
