import { parseMcpToolName } from "../protocol.js";
import { Decision, McpRule, type ConfigLayers, type McpRules } from "./config.js";
import { isCatchAll, literalLength, matchesPattern } from "./patterns.js";
import { serverName } from "./plugins/servers.js";

/*
 * What happens when the agent calls a tool of an MCP server: it runs, it asks
 * the person first, or it is refused, and then the agent isn't offered it.
 *
 * Rules are written in three places: what the person chose in this project,
 * the project's mitt.json, and the person's config. They count in that
 * order, and the first with a rule for the tool decides. Within one place, a
 * tool's own name comes before a pattern, and a pattern before the server as
 * a whole. A "deny" as exact as the rule that decides, or more so, holds
 * wherever it is written: allowing a server never undoes the refusal of one
 * of its tools. What the kit in use says counts only where none of them has a
 * rule. Without a rule, a tool the server marks read-only runs, and any other
 * asks.
 */

/** Where rules are written. */
export interface McpRulePlaces {
  /** What the person chose in this project: its `mcpPermissions` setting. */
  readonly here?: McpRules;
  /** The project's mitt.json, as far as it counts (see trust.ts). */
  readonly project?: McpRules;
  /** The person's config. */
  readonly user?: McpRules;
  /** The kit in use. */
  readonly kit?: McpRules;
}

/** The rules of both configs as they count, the project's setting and the kit's. */
export function mcpRulePlaces({ user, project, kit }: ConfigLayers, setting: unknown): McpRulePlaces {
  return { here: mcpRulesOf(setting), project: project.permission?.mcp, user: user.permission?.mcp, kit: kit?.defaults.permission?.mcp };
}

/** What happens to a call, and the place that decided it; without one, it is the default. */
export interface McpDecision {
  readonly decision: Decision;
  readonly from?: keyof McpRulePlaces;
}

/** A tool, as its server names and marks it. */
export interface McpToolMarks {
  readonly name: string;
  readonly readOnly: boolean;
}

/** How exactly a rule names a tool: by its server, by a pattern, or by its own name. */
const SERVER = 1, PATTERN = 2, NAME = 3;

interface Match extends Required<McpDecision> {
  readonly exactness: number;
  readonly literals: number;
}

/** One server's rule as patterns: a decision for all of it is the pattern `*`. */
const patternsOf = (rule: McpRule): ReadonlyArray<[string, Decision]> => (typeof rule === "string" ? [["*", rule]] : Object.entries(rule));

/** A server's rules, as patterns. They may be written under its name as its definition has it: `my server` for `my_server`. */
const rulesOf = (rules: McpRules | undefined, server: string): Array<[string, Decision]> =>
  Object.entries(rules ?? {}).flatMap(([name, rule]) => (serverName(name) === server ? patternsOf(rule) : []));

/** The rules of one place that cover a tool (or, without one, the whole server), the most exact first. */
function matchesIn(places: McpRulePlaces, from: keyof McpRulePlaces, server: string, tool: string | undefined): Match[] {
  return rulesOf(places[from], server)
    .flatMap(([pattern, decision]): Match[] => {
      const match = (exactness: number) => [{ decision, from, exactness, literals: literalLength(pattern) }];
      if (isCatchAll(pattern)) return match(SERVER);
      if (tool === undefined) return [];
      if (pattern === tool) return match(NAME);
      return matchesPattern(pattern, tool) ? match(PATTERN) : [];
    })
    .sort((a, b) => b.exactness - a.exactness || b.literals - a.literals);
}

function decide(places: McpRulePlaces, server: string, tool?: string): McpDecision | undefined {
  const written = (["here", "project", "user"] as const).flatMap((from) => matchesIn(places, from, server, tool));
  // Even a kit's refusal gives way to what the person or the project says.
  const found = written.length ? written : matchesIn(places, "kit", server, tool);
  const [deciding] = found;
  if (!deciding) return undefined;
  const { decision, from } = found.find((match) => match.decision === "deny" && match.exactness >= deciding.exactness) ?? deciding;
  return { decision, from };
}

/** What happens when the agent calls this tool. */
export function mcpToolDecision(places: McpRulePlaces, server: string, tool: McpToolMarks): McpDecision {
  return decide(places, server, tool.name) ?? { decision: tool.readOnly ? "allow" : "ask" };
}

/** What was decided for a server as a whole, if anything was. */
export function mcpServerDecision(places: McpRulePlaces, server: string): McpDecision | undefined {
  return decide(places, server);
}

/**
 * Why a call to a server's tool is the person's to approve even in auto mode:
 * a rule says to ask. Undefined when it asks only by default, and for any
 * other tool (see approvalFloor in permissions.ts).
 */
export function mcpFloor(places: McpRulePlaces, toolName: string): string | undefined {
  const named = parseMcpToolName(toolName);
  const rule = named && decide(places, named.server, named.tool);
  if (rule?.decision !== "ask") return undefined;
  if (rule.from === "kit") return "the kit in use asks about it";
  return rule.from === "project" ? "this project's mitt.json asks about it" : "you chose to be asked about it";
}

/**
 * The rules with one decision set, or taken away with `null`: for a tool, or
 * without one for the server as a whole. The server's other rules stay.
 * Undefined when no rule is left.
 */
export function withMcpDecision(rules: McpRules | undefined, server: string, tool: string | undefined, decision: Decision | null): McpRules | undefined {
  const isThis = (pattern: string) => (tool === undefined ? isCatchAll(pattern) : pattern === tool);
  const kept = rulesOf(rules, server).filter(([pattern]) => !isThis(pattern));
  return withRules(rules, server, decision ? [...kept, [tool ?? "*", decision]] : kept);
}

/** The rules with what was decided about a server under its new name, or without it when `to` is undefined. */
export function withServerRenamed(rules: McpRules | undefined, from: string, to: string | undefined): McpRules | undefined {
  const moved = rulesOf(rules, from);
  const others = withRules(rules, from, []);
  return to === undefined || moved.length === 0 ? others : withRules(others, to, moved);
}

/** The rules with one server's replaced by these patterns: written as one decision when that is all there is. */
function withRules(rules: McpRules | undefined, server: string, patterns: ReadonlyArray<[string, Decision]>): McpRules | undefined {
  const rule: McpRule = patterns.length === 1 && patterns[0]![0] === "*" ? patterns[0]![1] : Object.fromEntries(patterns);
  const entries = [...Object.entries(rules ?? {}).filter(([name]) => serverName(name) !== server), ...(patterns.length ? [[server, rule] as const] : [])];
  return entries.length ? Object.fromEntries(entries) : undefined;
}

const isTable = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The rules a project's settings hold. Any client may write there, so what isn't a rule is passed over. */
export function mcpRulesOf(value: unknown): McpRules | undefined {
  if (!isTable(value)) return undefined;
  const entries = Object.entries(value).flatMap(([server, given]) => {
    const rule = McpRule.safeParse(given);
    if (rule.success) return [[server, rule.data] as const];
    if (!isTable(given)) return [];
    // One entry that makes no sense must not take a refusal beside it along.
    const usable = Object.entries(given).filter((entry): entry is [string, Decision] => Decision.safeParse(entry[1]).success);
    return usable.length ? [[server, Object.fromEntries(usable)] as const] : [];
  });
  return entries.length ? Object.fromEntries(entries) : undefined;
}
