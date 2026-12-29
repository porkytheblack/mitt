import type { Settings } from "./types";

// Other agents handing Mitt work: how each is told about it, and what it is
// called on the sessions it starts.

/** Mitt on another computer, as the person's config names it. */
export interface RemoteView {
  readonly name: string;
  readonly url: string;
  readonly tokenSet: boolean;
  /** Whoever drives it may answer its approvals; otherwise they are the person's. */
  readonly approve: boolean;
}

/** Whether another computer answers. */
export interface RemoteCheck {
  readonly ok: boolean;
  readonly app?: string;
  readonly startedAt?: string;
  readonly problem?: string;
}

/** What names a computer in `--remote`. */
export const REMOTE_NAME = /^[a-z][a-z0-9-]{0,39}$/i;

/** A word as a shell takes it. */
const word = (value: string): string => (/^[\w@%+=:,./~-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`);
export const shellLine = (words: ReadonlyArray<string>): string => words.map(word).join(" ");

export interface Driver {
  readonly id: "claude" | "codex" | "opencode" | "other";
  readonly name: string;
  /** Tells it about Mitt's own MCP server, started with these words. */
  readonly add: (server: ReadonlyArray<string>) => string;
  readonly how: string;
}

export const DRIVERS: ReadonlyArray<Driver> = [
  { id: "claude", name: "Claude Code", add: (server) => `claude mcp add --scope user mitt -- ${shellLine(server)}`, how: "Run this once, in any terminal." },
  { id: "codex", name: "Codex", add: (server) => `codex mcp add mitt -- ${shellLine(server)}`, how: "Run this once, in any terminal." },
  { id: "opencode", name: "OpenCode", add: (server) => `opencode mcp add mitt --global -- ${shellLine(server)}`, how: "Run this once, in any terminal." },
  {
    id: "other",
    name: "Another",
    add: ([command, ...args]) => `{\n  "mcpServers": {\n    "mitt": { "command": ${JSON.stringify(command)}, "args": [${args.map((arg) => JSON.stringify(arg)).join(", ")}] }\n  }\n}`,
    how: "Most agents that speak MCP take it in this form, in their own settings.",
  },
];

/** Mitt's MCP server for other agents, as a command. `cli` is how this computer runs Mitt's CLI. */
export const serverFor = (cli: ReadonlyArray<string>, { remote, approve }: { remote?: string | undefined; approve: boolean }): ReadonlyArray<string> => [
  ...cli,
  "mcp",
  ...(remote ? ["--remote", remote] : []),
  ...(approve ? ["--approve"] : []),
];

/** The names agents give themselves as MCP clients, as people know them. */
const CALLED: ReadonlyArray<readonly [starts: RegExp, name: string]> = [
  [/^claude[-_ ]?code/i, "Claude Code"],
  [/^codex/i, "Codex"],
  [/^opencode/i, "OpenCode"],
  [/^cursor/i, "Cursor"],
];

const fromOf = (settings: Settings | undefined) => settings?.["from"] as { readonly name?: unknown; readonly thread?: unknown } | null | undefined;

/** The agent that started a session, if it wasn't the person. */
export function driverOf(settings: Settings | undefined): string | undefined {
  const from = fromOf(settings);
  const name = typeof from?.name === "string" ? from.name.trim() : "";
  return name ? CALLED.find(([starts]) => starts.test(name))?.[1] ?? name : undefined;
}

/** The conversation in which the person's own agent started a session. Those from before it could have several don't say. */
export function startedIn(settings: Settings | undefined): string | undefined {
  const thread = fromOf(settings)?.thread;
  return typeof thread === "string" ? thread : undefined;
}

/** An address whose token anyone on the way could read. */
export function isOpen(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "http:" && !/^((.+\.)?localhost|127(\.\d+){3}|\[::1\])$/.test(hostname);
  } catch {
    return false;
  }
}
