import type { WaitingApproval } from "mitt-daemon/client";
import type { Project } from "../client/project.js";
import { parseMcpToolName, type McpToolName } from "../protocol.js";
import type { LineReader } from "./line-reader.js";
import { describeApproval, dim, green, print, red, yellow } from "./terminal.js";

type Decide = (approval: WaitingApproval) => Promise<"approve" | "deny">;

/** What "always" covers: one command, one file to change or one file to read, never every call of one of Mitt's own tools. */
interface Allowance {
  readonly key: string;
  /** For the person: what it is, and for how long. */
  readonly what: string;
  /** An MCP server's tool, allowed for the project from then on rather than for the session. */
  readonly tool?: McpToolName;
}

const forSession = (key: string, what: string): Allowance => ({ key, what: `${what} this session` });

function allowanceOf(approval: WaitingApproval): Allowance {
  const tool = parseMcpToolName(approval.tool);
  if (tool) return { key: approval.tool, what: "this tool in this project", tool };
  const input = (approval.input && typeof approval.input === "object" ? approval.input : {}) as Record<string, unknown>;
  if (approval.tool === "bash" && typeof input.command === "string") return forSession(`bash\u0000${input.command}`, "this command");
  if ((approval.tool === "write_file" || approval.tool === "edit_file") && typeof input.path === "string") return forSession(`change\u0000${input.path}`, "changes to this file");
  // The browser: loading one site, or one exact action on a page, never every page or every click.
  if (approval.tool === "browser_navigate" && typeof input.url === "string") {
    const site = siteOf(input.url);
    return forSession(`site\u0000${site}`, site);
  }
  if (approval.tool.startsWith("browser_")) return forSession(`${approval.tool}\u0000${JSON.stringify(input)}`, "this exact action");
  if (approval.tool === "research_start") return forSession(approval.tool, "longer research");
  if (typeof input.path === "string") return forSession(`${approval.tool}\u0000${input.path}`, "this file");
  if (typeof input.url === "string") return forSession(`${approval.tool}\u0000${input.url}`, "this address");
  return forSession(approval.tool, approval.tool);
}

/** A URL's site: its host, give or take `www.`. */
function siteOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return url;
  }
}

/**
 * Puts an approval to the person at the terminal. "a" allows the same
 * command or file for the rest of the session, and an MCP server's tool in
 * the project from then on, as the web page does. Only a line typed after
 * the question appears answers it.
 */
export function askAtTerminal(input: LineReader, project: Pick<Project, "permitTool">, alwaysAllowed: Set<string> = new Set()): Decide {
  const allowAlways = async ({ key, tool }: Allowance) => {
    try {
      // The project keeps it, so the person can take it back from any client.
      if (tool) await project.permitTool(tool, "allow");
      else alwaysAllowed.add(key);
    } catch (error) {
      alwaysAllowed.add(key);
      print(`${dim(`allowed for this session only: ${error instanceof Error ? error.message : String(error)}`)}\n`);
    }
  };
  return async (approval) => {
    const allowance = allowanceOf(approval);
    if (alwaysAllowed.has(allowance.key)) return "approve";
    print(`\n${describeApproval(approval)}\n`);
    for (;;) {
      const line = await input.ask(`${yellow("?")} [y]es  [n]o  [a]lways for ${allowance.what}: `);
      if (line === null) return "deny";
      const answer = line.trim().toLowerCase();
      if (answer === "y" || answer === "yes") return "approve";
      if (answer === "n" || answer === "no" || answer === "") return "deny";
      if (answer === "a" || answer === "always") {
        await allowAlways(allowance);
        return "approve";
      }
    }
  };
}

/**
 * With nobody to ask: approve (`--yes`) or deny, saying which. `--yes` never
 * covers what is always the person's own to decide (their credentials,
 * Mitt's config, anything outside the project): with nobody there, those
 * are denied.
 */
export function answerUnattended(yes: boolean): Decide {
  return async (approval) => {
    const { reserved, reason = "only you can allow it" } = approval;
    const verdict = !yes
      ? red("denied (not interactive; pass --yes to allow)")
      : reserved ? red(`denied: ${reason}, which --yes doesn't cover`) : green("approved (--yes)");
    print(`\n${describeApproval(approval)}\n${verdict}\n`);
    return yes && !reserved ? "approve" : "deny";
  };
}
