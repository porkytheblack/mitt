import { extname } from "node:path";
import { findExecutable } from "../../which.js";

/** A language server the plugin may run for a workspace. */
export interface LspServerConfig {
  /** Unique. A built-in's name replaces that built-in. */
  readonly name: string;
  /** A program name looked up on PATH, or a path to the program. */
  readonly command: string;
  readonly args?: ReadonlyArray<string>;
  /** Extensions of the files it checks: `.ts` (or `ts`). */
  readonly extensions: ReadonlyArray<string>;
  /** Files at a project's root that say the project is in its language: `tsconfig.json`. */
  readonly rootMarkers?: ReadonlyArray<string>;
  /** The LSP language id of its files: one for all, or one per extension. Unset, the extension without its dot. */
  readonly languageId?: string | Readonly<Record<string, string>>;
  readonly initializationOptions?: unknown;
}

export interface LspPluginOptions {
  /** Added to the built-in servers; one with a built-in's name replaces it. */
  readonly servers?: ReadonlyArray<LspServerConfig>;
  /** How long a server may sit unused before it's shut down. Default 10 minutes. */
  readonly idleMs?: number;
  /** How long to wait for a changed file's diagnostics. Default 4 seconds. */
  readonly diagnosticsWaitMs?: number;
}

export const DEFAULT_IDLE_MS = 10 * 60_000;
export const DEFAULT_DIAGNOSTICS_WAIT_MS = 4_000;

/** A server whose program was found on this computer. */
export interface ResolvedServer {
  readonly name: string;
  /** Absolute path of the program. */
  readonly path: string;
  readonly args: ReadonlyArray<string>;
  /** Lowercase, with the dot. */
  readonly extensions: ReadonlySet<string>;
  readonly rootMarkers: ReadonlyArray<string>;
  /** Extension to LSP language id, where the config names one. */
  readonly languageIds: ReadonlyMap<string, string>;
  readonly initializationOptions: unknown;
  /** Built in, rather than from the person's config. */
  readonly builtin: boolean;
}

interface BuiltinServer extends LspServerConfig {
  /** Programs tried in turn when `command` isn't installed. */
  readonly alternatives?: ReadonlyArray<string>;
}

const BUILTIN_SERVERS: ReadonlyArray<BuiltinServer> = [
  {
    name: "typescript-language-server",
    command: "typescript-language-server",
    args: ["--stdio"],
    extensions: [".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"],
    rootMarkers: ["tsconfig.json", "jsconfig.json", "package.json"],
    languageId: {
      ".ts": "typescript",
      ".mts": "typescript",
      ".cts": "typescript",
      ".tsx": "typescriptreact",
      ".js": "javascript",
      ".mjs": "javascript",
      ".cjs": "javascript",
      ".jsx": "javascriptreact",
    },
  },
  {
    name: "pyright",
    command: "pyright-langserver",
    alternatives: ["basedpyright-langserver"],
    args: ["--stdio"],
    extensions: [".py"],
    rootMarkers: ["pyproject.toml", "pyrightconfig.json", "setup.py", "setup.cfg", "requirements.txt"],
    languageId: "python",
  },
  { name: "gopls", command: "gopls", extensions: [".go"], rootMarkers: ["go.mod", "go.work"], languageId: "go" },
  { name: "rust-analyzer", command: "rust-analyzer", extensions: [".rs"], rootMarkers: ["Cargo.toml"], languageId: "rust" },
];

/**
 * The servers this computer can run: each built-in whose program is
 * installed, and the person's own, which replace a built-in of the same
 * name. A configured program that isn't found is logged and left out.
 */
export async function resolveServers(
  configured: ReadonlyArray<LspServerConfig>,
  log: (message: string) => void,
): Promise<ResolvedServer[]> {
  const mine = new Map(configured.map((server) => [server.name, server]));
  const builtins = BUILTIN_SERVERS.filter((server) => !mine.has(server.name));
  const found = await Promise.all([
    ...builtins.map(async (server) => {
      for (const command of [server.command, ...(server.alternatives ?? [])]) {
        const path = await findExecutable(command);
        if (path) return resolved(server, path, true);
      }
      return undefined;
    }),
    ...[...mine.values()].map(async (server) => {
      const path = await findExecutable(server.command);
      if (!path) log(`lsp: ${server.name} won't run: ${server.command} was not found`);
      return path ? resolved(server, path, false) : undefined;
    }),
  ]);
  return found.filter((server) => server !== undefined);
}

export function languageIdFor(server: ResolvedServer, path: string): string {
  const extension = extname(path).toLowerCase();
  return server.languageIds.get(extension) ?? extension.slice(1);
}

function resolved(server: LspServerConfig, path: string, builtin: boolean): ResolvedServer {
  return {
    name: server.name,
    path,
    args: server.args ?? [],
    extensions: new Set(server.extensions.map(normalizeExtension)),
    rootMarkers: server.rootMarkers ?? [],
    languageIds: languageIds(server),
    initializationOptions: server.initializationOptions,
    builtin,
  };
}

function languageIds(server: LspServerConfig): Map<string, string> {
  const { languageId } = server;
  if (typeof languageId === "string") return new Map(server.extensions.map((extension) => [normalizeExtension(extension), languageId]));
  return new Map(Object.entries(languageId ?? {}).map(([extension, id]) => [normalizeExtension(extension), id]));
}

function normalizeExtension(extension: string): string {
  return (extension.startsWith(".") ? extension : `.${extension}`).toLowerCase();
}
