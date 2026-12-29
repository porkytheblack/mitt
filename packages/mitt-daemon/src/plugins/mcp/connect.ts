import { UnauthorizedError, connectMcpEntry, type ConnectedMcpServerConnection, type McpAdapter, type McpCatalogueEntry } from "glove-mcp";
import { InvalidRequestError } from "../../errors.js";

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

/** Connects one server: starts its process, or opens its HTTP session. */
export function connectMcpServer(spec: McpServerSpec): Promise<ConnectedMcpServerConnection> {
  return connectMcpEntry({ adapter: adapterFor(spec), entry: entryFor(spec), clientInfo: CLIENT });
}

function entryFor(spec: McpServerSpec): McpCatalogueEntry {
  const base = {
    id: spec.name,
    name: spec.name,
    description: `MCP server ${spec.name}`,
    // npx and uvx fetch a server the first time it starts.
    connectTimeoutMs: 30_000,
    requestTimeoutMs: 5 * 60_000,
    // Resource and prompt helpers would add tools the model rarely needs.
    resources: false,
    prompts: false,
  };
  if (spec.stdio) {
    const { command, args, cwd } = spec.stdio;
    return { ...base, transport: { kind: "stdio", command, args: [...args], ...(cwd ? { cwd } : {}) } };
  }
  if (spec.http) return { ...base, url: spec.http.url };
  throw new Error(`MCP server ${spec.name} has neither a command nor a URL.`);
}

/** Hands the server the values its definition gives it. */
function adapterFor(spec: McpServerSpec): McpAdapter {
  return {
    identifier: spec.name,
    getActive: async () => [spec.name],
    activate: async () => undefined,
    deactivate: async () => undefined,
    getStdioEnvironment: async () => ({ ...spec.stdio?.env }),
    getAuthHeaders: async () => ({ ...spec.http?.headers }),
  };
}

/** Values shorter than this ("1", "true") are too common to look for in a message. */
const SECRET_CHARS = 6;

/** Why a server failed, without the values its definition gives it: an error can quote a header or a variable back. */
export function failureOf(error: unknown, spec: McpServerSpec): string {
  const values = [...Object.values(spec.stdio?.env ?? {}), ...Object.values(spec.http?.headers ?? {})];
  // `Bearer <token>` can come back as the token alone.
  const secrets = values.flatMap((value) => [value, ...value.split(/\s+/)]).filter((value) => value.length >= SECRET_CHARS);
  return secrets
    .sort((a, b) => b.length - a.length)
    .reduce((text, secret) => text.replaceAll(secret, "[redacted]"), error instanceof Error ? error.message : String(error));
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
  if (spec.stdio) {
    const { command, args, env } = spec.stdio;
    if (typeof command !== "string" || !Array.isArray(args) || !args.every((arg) => typeof arg === "string") || !strings(env)) {
      throw new InvalidRequestError(`MCP server ${spec.name}: stdio needs a command, a list of args and an env of strings.`);
    }
  } else if (spec.http) {
    if (typeof spec.http.url !== "string" || !strings(spec.http.headers)) throw new InvalidRequestError(`MCP server ${spec.name}: http needs a url and headers of strings.`);
  } else {
    throw new InvalidRequestError(`MCP server ${spec.name} has neither a command nor a URL.`);
  }
  return spec as McpServerSpec;
}
