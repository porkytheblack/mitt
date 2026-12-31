import type { ToolItem } from "./timeline";

// How a tool call reads in one line: a verb, what it touched, a detail.

const text = (value: unknown): string => (typeof value === "string" ? value : "");

export interface Line {
  readonly verb: string;
  readonly target: string;
  readonly detail?: string;
}

/** `$ cmd`, output, then `[exit code N]`, as Mitt's bash tool reports. */
export function shellOutput(data: unknown): { output: string; exitCode?: number } {
  const raw = text(data);
  const match = raw.match(/\n?\[exit code (-?\d+)\]\s*$/);
  const body = match ? raw.slice(0, match.index) : raw;
  const lines = body.split("\n");
  if (lines[0]?.startsWith("$ ")) lines.shift();
  return { output: lines.join("\n").replace(/\s+$/, ""), ...(match ? { exitCode: Number(match[1]) } : {}) };
}

/** read_file returns the path, then `N| line` for each line. */
export function fileContent(data: unknown): { path: string; lines: Array<{ n: number; text: string }> } {
  const [path = "", ...rest] = text(data).split("\n");
  const lines: Array<{ n: number; text: string }> = [];
  for (const line of rest) {
    const match = line.match(/^(\d+)\| ?(.*)$/);
    if (match) lines.push({ n: Number(match[1]), text: match[2] ?? "" });
  }
  // A file's final newline is not a line of its own.
  if (lines.length > 1 && lines[lines.length - 1]!.text === "") lines.pop();
  return { path, lines };
}

/** Content to show as a file, numbered from 1. */
export function numberedLines(content: string): Array<{ n: number; text: string }> {
  const lines = content.split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines.map((line, index) => ({ n: index + 1, text: line }));
}

function countLines(value: string): number {
  return value ? value.split("\n").length : 0;
}

/** `settled`: the call is over even without a result (stopped, or denied). */
export function describe(tool: ToolItem, settled = false): Line {
  const input = tool.input;
  const done = tool.result !== undefined || settled;
  const asking = tool.approval?.status === "pending";
  const pick = (present: string, past: string, ask: string) => (asking ? ask : done ? past : present);
  switch (tool.name) {
    case "read_file": {
      const range = typeof input.offset === "number" ? `:${input.offset}${typeof input.limit === "number" ? `–${input.offset + input.limit - 1}` : ""}` : "";
      return { verb: pick("Reading", "Read", "Read"), target: `${text(input.path)}${range}` };
    }
    case "list":
      return { verb: pick("Listing", "Listed", "List"), target: [text(input.path), text(input.pattern)].filter(Boolean).join(" ") || "." };
    case "grep":
      return { verb: pick("Searching", "Searched", "Search"), target: `“${text(input.pattern)}”${text(input.path) ? ` in ${text(input.path)}` : ""}` };
    case "edit_file": {
      const removed = countLines(text(input.old_string));
      const added = countLines(text(input.new_string));
      return { verb: pick("Editing", "Edited", "Edit"), target: text(input.path), detail: `+${added} −${removed}` };
    }
    case "write_file":
      return { verb: pick("Writing", "Wrote", "Write"), target: text(input.path), detail: `${countLines(text(input.content))} lines` };
    case "bash": {
      const { exitCode } = shellOutput(tool.result?.data);
      const detail = exitCode === undefined ? undefined : exitCode === 0 ? "exit 0" : `exit ${exitCode}`;
      return { verb: pick("Running", "Ran", "Run"), target: text(input.command), ...(detail ? { detail } : {}) };
    }
    case "run_checks": {
      const names = Array.isArray(input.names) && input.names.length ? input.names.join(", ") : "all checks";
      const summary = text(tool.result?.data).split("\n")[0] || tool.result?.message?.split("\n")[0];
      return { verb: pick("Checking", "Checked", "Check"), target: names, ...(done && summary ? { detail: summary } : {}) };
    }
    case "glove_invoke_subagent":
      return { verb: pick("Exploring", "Explored", "Explore"), target: text(input.prompt) || text(input.name) };
    case "bash_output":
      return { verb: input.stop ? pick("Stopping", "Stopped", "Stop") : pick("Reading", "Read", "Read"), target: `background ${text(input.id)}` };
    case "web_search":
      return { verb: pick("Searching", "Searched", "Search"), target: `the web for “${text(input.query)}”`, ...(input.service ? { detail: text(input.service) } : {}) };
    case "web_fetch":
      return { verb: pick("Reading", "Read", "Read"), target: text(input.url) };
    case "research_start":
      return { verb: pick("Starting research", "Started research", "Research"), target: text(input.question) };
    case "research_result":
      return { verb: pick("Waiting for", "Looked for", "Look for"), target: "the research", detail: text(input.id) };
    case "x_search":
      return { verb: pick("Searching", "Searched", "Search"), target: `X for “${text(input.query)}”` };
    case "x_read":
      return { verb: pick("Reading", "Read", "Read"), target: text(input.person) ? `${text(input.person)} on X` : text(input.post) || "a post on X" };
    case "browser_navigate":
      return { verb: pick("Opening", "Opened", "Open"), target: text(input.url), ...pageTitle(tool) };
    case "browser_back":
      return { verb: pick("Going back", "Went back", "Go back"), target: "", ...pageTitle(tool) };
    case "browser_observe":
      return { verb: pick("Reading", "Read", "Read"), target: "the page", ...pageTitle(tool) };
    case "browser_interact": {
      const command = (input.command ?? {}) as { op?: string; target?: { name?: string; value?: string; selector?: string } };
      const what = command.target?.name ?? command.target?.value ?? command.target?.selector ?? "";
      return { verb: pick("Using", "Used", "Use"), target: [command.op, what && `“${what}”`].filter(Boolean).join(" ") || "the page", ...pageTitle(tool) };
    }
    case "browser_screenshot":
      return { verb: pick("Taking", "Took", "Take"), target: "a screenshot", ...pageTitle(tool) };
    case "browser_evaluate":
      return { verb: pick("Running", "Ran", "Run"), target: text(input.expression).split("\n")[0] ?? "" };
    case "browser_close":
      return { verb: pick("Closing", "Closed", "Close"), target: "the browser" };
    case "view_image": {
      const shown = (tool.result?.renderData ?? {}) as { width?: number; height?: number };
      const detail = shown.width && shown.height ? `${shown.width}×${shown.height}` : undefined;
      return { verb: pick("Looking at", "Looked at", "Look at"), target: text(input.path), ...(detail ? { detail } : {}) };
    }
    case "look_at_picture":
      return { verb: pick("Looking at", "Looked at", "Look at"), target: text(input.picture), ...(text(input.question) ? { detail: text(input.question) } : {}) };
    case "make_picture":
      return { verb: pick("Making", "Made", "Make"), target: "a picture", detail: text(input.prompt) };
    case "make_video":
      return { verb: pick("Making", "Made", "Make"), target: "a video", detail: text(input.prompt) };
    case "make_speech":
      return { verb: pick("Reading aloud", "Read aloud", "Read aloud"), target: `“${text(input.text)}”` };
    case "transcribe":
      return { verb: pick("Listening to", "Listened to", "Listen to"), target: text(input.path) };
    case "find_servers":
      return { verb: pick("Looking for", "Looked for", "Look for"), target: "an MCP server", detail: text(input.query) };
    case "suggest_server":
      return { verb: pick("Suggesting", "Suggested", "Suggest"), target: "an MCP server", detail: text(input.name) || text(input.listing) };
    case "deliver":
      return { verb: pick("Handing over", "Handed over", "Hand over"), target: text(input.title) || text(input.path) || text(input.name) || (Array.isArray(input.places) && input.places.length ? "where it is" : "a result") };
    case "earlier_results":
      return { verb: pick("Looking at", "Looked at", "Look at"), target: text(input.result) || "earlier results" };
    default: {
      const mcp = mcpTool(tool.name);
      if (mcp) return { verb: pick("Using", "Used", "Use"), target: plainName(mcp.tool), detail: [mcp.server, accountIn(input)].filter(Boolean).join(" · ") };
      return { verb: plainName(tool.name.replace(/^glove_/, "")), target: "" };
    }
  }
}

/** A tool's or a field's name in code as words: `create_issue` and `dueDate` as "create issue" and "due date". */
export const plainName = (name: string): string =>
  name
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .toLowerCase();

/** `mcp__linear__create_issue`: the server's name for it, and the server. Older transcripts have it without `mcp__`. */
export function mcpTool(name: string): { server: string; tool: string } | undefined {
  const match = /^(?:mcp__)?(.+?)__(.+)$/.exec(name);
  return match ? { server: match[1]!, tool: match[2]! } : undefined;
}

/** Whose account a call to an MCP server is for, where the person has several there. */
function accountIn(input: Readonly<Record<string, unknown>>): string | undefined {
  const named = input.mitt_account ?? input.signed_in_as ?? input.account;
  return typeof named === "string" && named.length <= 40 ? named : undefined;
}

/** A URL's site: its host, give or take `www.`. */
function siteOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** The page a browser call ended on, as its detail. */
function pageTitle(tool: ToolItem): { detail?: string } {
  const data = tool.result?.data as { title?: unknown } | undefined;
  return data && typeof data === "object" && typeof data.title === "string" && data.title ? { detail: data.title } : {};
}

/** One line for a run of reads: "4 files, 2 searches". */
export function exploreSummary(tools: ReadonlyArray<ToolItem>): string {
  const files = new Set(tools.filter((tool) => tool.name === "read_file").map((tool) => text(tool.input.path))).size;
  const searches = tools.filter((tool) => tool.name === "grep").length;
  const listings = tools.filter((tool) => tool.name === "list").length;
  const parts = [
    files ? `${files} ${files === 1 ? "file" : "files"}` : "",
    searches ? `${searches} ${searches === 1 ? "search" : "searches"}` : "",
    listings ? `${listings} ${listings === 1 ? "listing" : "listings"}` : "",
  ].filter(Boolean);
  return parts.join(", ");
}

/**
 * What the approval buttons say, so the button names the action. `always` is
 * missing where one yes shouldn't cover later calls: an action on another
 * site's page.
 */
export function approvalVerb(tool: ToolItem): { ask: string; allow: string; always?: string } {
  switch (tool.name) {
    case "bash":
      return { ask: "Run this command?", allow: "Run", always: "Always run this command" };
    case "edit_file":
      return { ask: "Apply this edit?", allow: "Apply", always: "Allow changes to this file" };
    case "write_file":
      return { ask: "Write this file?", allow: "Write", always: "Allow changes to this file" };
    case "read_file":
      return { ask: "Read this file? It may hold credentials.", allow: "Read", always: "Allow reading this file" };
    case "browser_navigate": {
      const site = siteOf(text(tool.input.url));
      return { ask: `Open ${site} in Mitt's browser?`, allow: "Open", always: `Allow ${site} this session` };
    }
    case "research_start":
      return { ask: "Start this research? It costs you money.", allow: "Start", always: "Allow longer research this session" };
    case "browser_interact":
      return { ask: "Act on this page? It isn't on this computer.", allow: "Do it" };
    case "browser_evaluate":
      return { ask: "Run this script in the page? It isn't on this computer.", allow: "Run" };
    default: {
      const mcp = mcpTool(tool.name);
      if (mcp) return { ask: `Use ${mcp.tool} from ${[mcp.server, accountIn(tool.input)].filter(Boolean).join(" · ")}?`, allow: "Use it", always: `Always allow ${mcp.tool}` };
      return { ask: `Allow ${tool.name}?`, allow: "Allow", always: `Allow ${tool.name} this session` };
    }
  }
}

/** `python3 *` reads as `python3 …`: the command with any arguments. */
export function shownPattern(pattern: string): string {
  return pattern.endsWith(" *") ? `${pattern.slice(0, -2)} …` : pattern;
}

/**
 * What "allow for this session" covers. A shell approval covers that exact
 * command and a file approval that one file, never the whole tool: one yes
 * to `npm test` must not let `rm -rf` through later.
 */
export function allowanceKey(toolName: string, input: Readonly<Record<string, unknown>>): string {
  const field = (name: string) => (typeof input[name] === "string" ? (input[name] as string).trim() : "");
  if (toolName === "bash") return `bash\u0000${field("command")}`;
  if (toolName === "write_file" || toolName === "edit_file") return `change\u0000${field("path")}`;
  if (toolName === "read_file") return `read\u0000${field("path")}`;
  // Loading one site, or one exact action on a page: never every page or every click.
  if (toolName === "browser_navigate") return `site\u0000${siteOf(field("url"))}`;
  if (toolName.startsWith("browser_")) return `${toolName}\u0000${JSON.stringify(input)}`;
  return toolName;
}

/** "1 file", "3 files". */
export const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;

/** `/Users/me/x` reads as `~/x`. */
export function homePath(path: string | undefined): string {
  if (!path) return "";
  return path.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~");
}

const EXTENSIONS: Record<string, string> = {
  ts: "typescript", mts: "typescript", cts: "typescript", tsx: "tsx", js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "jsx",
  json: "json", md: "markdown", mdx: "mdx", css: "css", scss: "scss", html: "html", py: "python", go: "go", rs: "rust",
  rb: "ruby", java: "java", kt: "kotlin", swift: "swift", c: "c", h: "c", cpp: "cpp", hpp: "cpp", sh: "bash", zsh: "bash",
  yml: "yaml", yaml: "yaml", toml: "toml", sql: "sql", diff: "diff", vue: "vue", svelte: "svelte", php: "php", cs: "csharp",
};

export function languageOf(path: string): string | undefined {
  const name = path.split("/").pop() ?? "";
  if (name === "Dockerfile") return "dockerfile";
  if (name === "Makefile") return "makefile";
  return EXTENSIONS[name.split(".").pop()?.toLowerCase() ?? ""];
}

/** What Foundry and the daemon say of work that was cut off, and what that means to the person. */
const CUT_OFF: ReadonlyArray<readonly [RegExp, string]> = [
  [/^Station lease expired/, "This computer slept while Mitt worked, which cut the work off."],
  [/^(The daemon|Foundry) stopped while this/, "Mitt was stopped while it worked, which cut the work off."],
  [/^It ran past its time limit/, "This run reached its time limit and stopped."],
];

/** Whether a run failed for want of the person's ChatGPT plan, as Mitt says it (packages/mitt/src/models/chatgpt/api.ts). */
export const isPlanUsedUp = (error: string | undefined): boolean => /\bUsage limit reached: your ChatGPT plan\b/.test(error ?? "");

/** Why a run failed, in words: Station's timeout reads as the limit it is. */
export function describeFailure(error: string | undefined): string {
  const timedOut = error?.match(/^Timed out after (\d+)ms/);
  if (timedOut) {
    const minutes = Math.round(Number(timedOut[1]) / 60_000);
    return `This run reached its time limit (${minutes} minute${minutes === 1 ? "" : "s"}) and stopped.`;
  }
  // Where to look is a link beside it.
  if (isPlanUsedUp(error)) return "Usage limit reached. Your ChatGPT plan, or what you let Mitt use of it, is used up for now.";
  const known = CUT_OFF.find(([said]) => said.test(error ?? ""));
  if (known) return known[1];
  return error ? `The run failed: ${error}` : "The run failed.";
}
