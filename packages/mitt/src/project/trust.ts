import { createHash } from "node:crypto";
import type { TrustItem } from "mitt-daemon";
import type { MittConfig, McpRule, McpRules } from "./config.js";
import { isCatchAll } from "./patterns.js";

export type { TrustItem } from "mitt-daemon";

/**
 * What a project may bring that runs on the person's computer, or that widens
 * what runs without asking, waits until they allow it in that project: its
 * MCP servers, its hooks, and the parts of its mitt.json that loosen
 * permissions. A cloned repository is someone else's code until then. Each
 * item's key changes with its definition, so an edit makes it wait again.
 *
 * The allowed keys live on the project instance's context as `trusted`, where
 * the daemon writes them and every run reads them.
 */
export function trustedKeys(context: Readonly<Record<string, unknown>> | undefined): ReadonlySet<string> {
  const value = context?.trusted;
  return new Set(Array.isArray(value) ? value.filter((key): key is string => typeof key === "string") : []);
}

export const hash = (value: unknown): string => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 24);

/** What a project's mitt.json lets run without asking. */
interface Widening {
  readonly checks: Readonly<Record<string, string>>;
  readonly commands: ReadonlyArray<string>;
  readonly edits: boolean;
  /** MCP tools, as [server, pattern]. Left out when there are none, so a file without any keeps the key it was allowed under. */
  readonly mcp?: ReadonlyArray<readonly [server: string, pattern: string]>;
}

/** The tools an MCP rule table lets run without asking. */
function allowedTools(rules: McpRules | undefined): Array<readonly [server: string, pattern: string]> {
  return Object.entries(rules ?? {}).flatMap(([server, rule]) =>
    typeof rule === "string"
      ? rule === "allow" ? [[server, "*"] as const] : []
      : Object.entries(rule).flatMap(([pattern, decision]) => (decision === "allow" ? [[server, pattern] as const] : [])));
}

function wideningOf(project: MittConfig): Widening | undefined {
  const bash = project.permission?.bash;
  const commands = bash === "allow" ? ["*"] : typeof bash === "object" ? Object.keys(bash).filter((pattern) => bash[pattern] === "allow") : [];
  const checks = project.checks ?? {};
  const edits = project.permission?.edit === "allow";
  const mcp = allowedTools(project.permission?.mcp);
  return commands.length || Object.keys(checks).length || edits || mcp.length ? { checks, commands, edits, ...(mcp.length ? { mcp } : {}) } : undefined;
}

export function settingsTrustItem(project: MittConfig): TrustItem | undefined {
  const widening = wideningOf(project);
  if (!widening) return undefined;
  const lines = [
    ...Object.entries(widening.checks).map(([name, command]) => `check "${name}" runs without asking: ${command}`),
    ...widening.commands.map((pattern) => `commands matching ${pattern} run without asking`),
    ...(widening.edits ? ["file edits never ask, even if your config says they should"] : []),
    ...(widening.mcp ?? []).map(([server, pattern]) =>
      isCatchAll(pattern) ? `every tool of the MCP server ${server} runs without asking` : `tools of the MCP server ${server} matching ${pattern} run without asking`),
  ];
  return { key: `settings:${hash(widening)}`, kind: "settings", title: "mitt.json permissions", detail: lines.join("\n"), source: "mitt.json" };
}

/** MCP rules without the ones that let a tool run. */
function withoutAllowed(rules: McpRules | undefined): McpRules | undefined {
  const kept = Object.entries(rules ?? {}).flatMap(([server, rule]): Array<readonly [string, McpRule]> => {
    if (typeof rule === "string") return rule === "allow" ? [] : [[server, rule]];
    const patterns = Object.entries(rule).filter(([, decision]) => decision !== "allow");
    return patterns.length ? [[server, Object.fromEntries(patterns)]] : [];
  });
  return kept.length ? Object.fromEntries(kept) : undefined;
}

/** Settings the agent could have written itself, a project's say, with everything that widens permissions taken out; tightening ones stay. */
export function withoutWidening<Written extends Pick<MittConfig, "checks" | "permission">>(project: Written): Written {
  const rest: Written = { ...project };
  delete rest.checks;
  const bash = project.permission?.bash;
  const keptBash =
    bash === "allow" ? undefined : typeof bash === "object" ? Object.fromEntries(Object.entries(bash).filter(([, decision]) => decision !== "allow")) : bash;
  const edit = project.permission?.edit === "allow" ? undefined : project.permission?.edit;
  const mcp = withoutAllowed(project.permission?.mcp);
  return {
    ...rest,
    ...(project.permission ? { permission: { ...(edit ? { edit } : {}), ...(keptBash !== undefined ? { bash: keptBash } : {}), ...(mcp ? { mcp } : {}) } } : {}),
  };
}
