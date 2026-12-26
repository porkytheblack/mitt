import type { ServerDefinition, ServerView } from "./setup";

// An MCP server as its docs give it: a command to run, a web address, or a
// piece of JSON, which the page turns into the fields to check and save.

export interface Pair {
  readonly name: string;
  readonly value: string;
  /** It has a value the page never sees: left empty, it is kept. */
  readonly kept?: true;
}

export interface ServerDraft {
  readonly name: string;
  readonly kind: "program" | "web";
  /** The whole command line, or the web address. */
  readonly target: string;
  readonly cwd: string;
  /** Environment variables of a program, headers of a web address. */
  readonly pairs: ReadonlyArray<Pair>;
}

export const EMPTY_DRAFT: ServerDraft = { name: "", kind: "program", target: "", cwd: "", pairs: [] };

/** Splits a command line as a shell would, quotes and backslashes included. Nothing in it is expanded. */
export function splitCommand(line: string): string[] {
  const words: string[] = [];
  let word: string | undefined;
  let quote: string | undefined;
  for (let index = 0; index < line.length; index++) {
    const character = line[index]!;
    if (quote) {
      if (character === quote) quote = undefined;
      else if (character === "\\" && quote === '"' && /["\\$`]/.test(line[index + 1] ?? "")) word += line[++index]!;
      else word += character;
    } else if (character === "'" || character === '"') {
      quote = character;
      word ??= "";
    } else if (character === "\\" && index + 1 < line.length) {
      word = (word ?? "") + line[++index]!;
    } else if (/\s/.test(character)) {
      if (word !== undefined) words.push(word);
      word = undefined;
    } else {
      word = (word ?? "") + character;
    }
  }
  if (word !== undefined) words.push(word);
  return words;
}

const quoted = (word: string) => (/^[\w@%+=:,./~-]+$/.test(word) ? word : `'${word.replace(/'/g, "'\\''")}'`);
export const joinCommand = (words: ReadonlyArray<string>): string => words.map(quoted).join(" ");

const RUNNERS = /^(npx|uvx|bunx|pnpx|node|python3?|uv|deno|docker|run|exec|tool|dlx|pnpm|npm|yarn|bun|-.*|--.*|https?:.*)$/;

/** The agent calls a tool `mcp__server__tool`, so a server's name has no `__` in it and no `_` at either end. */
const NAME = /^[A-Za-z0-9-]+(_[A-Za-z0-9-]+)*$/;
const NAME_LENGTH = 64;
/** The nearest name a server can have: "Figma Dev Mode" is figma-dev-mode. */
const nameOf = (written: string) => written.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/_{2,}/g, "_").slice(0, 40).replace(/^[-_]+|[-_]+$/g, "");

/** A name from what it runs: `@modelcontextprotocol/server-github` is github, `https://mcp.linear.app/mcp` is linear. */
export function nameFrom(kind: ServerDraft["kind"], target: string): string {
  if (kind === "web") {
    try {
      const parts = new URL(target).hostname.split(".").filter((part) => !["mcp", "www", "api"].includes(part));
      return nameOf(parts[0] ?? "");
    } catch {
      return "";
    }
  }
  const word = splitCommand(target).find((part) => !RUNNERS.test(part)) ?? "";
  const parts = word.replace(/(?<=.)@[\w.-]+$/, "").split("/").filter(Boolean);
  const last = parts.pop() ?? "";
  // `@playwright/mcp` says who it is in its scope.
  const telling = /^(mcp|server|mcp-server)$/.test(last) && parts.length ? parts.pop()!.replace(/^@/, "") : last;
  return nameOf(telling.replace(/\.(m?js|ts|py)$/, "").replace(/^(mcp-server-|server-|mcp-)|(-mcp-server|-server|-mcp)$/g, ""));
}

const record = (value: unknown): Record<string, unknown> | undefined => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined);
const pairsOf = (value: unknown): Pair[] => Object.entries(record(value) ?? {}).map(([name, held]) => ({ name, value: String(held) }));

function draftOf(name: string, server: Record<string, unknown>): ServerDraft | undefined {
  const url = server.url ?? server.serverUrl;
  if (typeof url === "string") return { name: nameOf(name) || nameFrom("web", url), kind: "web", target: url, cwd: "", pairs: pairsOf(server.headers) };
  if (typeof server.command !== "string") return undefined;
  const args = Array.isArray(server.args) ? server.args.map(String) : [];
  // Without arguments the command may be a whole line.
  const target = args.length ? joinCommand([server.command, ...args]) : server.command;
  return { name: nameOf(name) || nameFrom("program", target), kind: "program", target, cwd: typeof server.cwd === "string" ? server.cwd : "", pairs: pairsOf(server.env) };
}

/** The first server in a piece of JSON: `{ "mcpServers": { … } }`, `{ "name": { … } }` or the server alone. */
function fromJson(text: string): ServerDraft | undefined {
  let parsed: unknown;
  try {
    // Docs often show the entry without the braces around it.
    parsed = JSON.parse(/^\s*\{/.test(text) ? text : `{${text}}`);
  } catch {
    return undefined;
  }
  const root = record(parsed);
  const servers = record(root?.mcpServers) ?? record(root?.servers) ?? root;
  if (!servers) return undefined;
  const alone = draftOf("", servers);
  if (alone) return alone;
  for (const [name, server] of Object.entries(servers)) {
    const found = draftOf(name, record(server) ?? {});
    if (found) return found;
  }
  return undefined;
}

/** What was pasted, as a draft; undefined when it is none of the things a server can be. */
export function readServer(pasted: string): ServerDraft | undefined {
  const text = pasted.trim();
  if (!text) return undefined;
  if (/^https?:\/\/\S+$/.test(text)) return { ...EMPTY_DRAFT, kind: "web", target: text, name: nameFrom("web", text) };
  if (/^["{]/.test(text)) return fromJson(text);
  const line = text.replace(/\\\n\s*/g, " ");
  return line.includes("\n") ? undefined : { ...EMPTY_DRAFT, target: line, name: nameFrom("program", line) };
}

/** A server that is there, to change. Its secrets stay with the daemon. */
export function draftFrom(server: ServerView): ServerDraft {
  const web = server.transport === "http";
  return {
    name: server.name,
    kind: web ? "web" : "program",
    target: web ? server.url ?? "" : joinCommand([server.command ?? "", ...(server.args ?? [])]),
    cwd: server.cwd ?? "",
    pairs: ((web ? server.headers : server.env) ?? []).map((name) => ({ name, value: "", kept: true as const })),
  };
}

/** The draft as the daemon takes it, or what is missing from it. */
export function definitionOf(draft: ServerDraft): ServerDefinition | { readonly missing: string } {
  if (!draft.name) return { missing: "Give it a short name." };
  if (!NAME.test(draft.name) || draft.name.length > NAME_LENGTH) return { missing: `${draft.name} can't be its name: use letters and digits, with single - or _ between them.` };
  const held = draft.pairs.filter((pair) => pair.name.trim());
  const pairs = Object.fromEntries(held.map((pair) => [pair.name.trim(), pair.kept && !pair.value ? (true as const) : pair.value]));
  if (draft.kind === "web") {
    if (!/^https?:\/\/\S+$/.test(draft.target.trim())) return { missing: "Its web address starts with https://" };
    return { url: draft.target.trim(), ...(held.length ? { headers: pairs } : {}) };
  }
  const [command, ...args] = splitCommand(draft.target);
  if (!command) return { missing: "Say which command starts it." };
  return { command, ...(args.length ? { args } : {}), ...(held.length ? { env: pairs } : {}), ...(draft.cwd.trim() ? { cwd: draft.cwd.trim() } : {}) };
}
