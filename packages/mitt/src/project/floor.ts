import type { RunConfig } from "./config.js";
import { mcpFloor, type McpRulePlaces } from "./mcp-permissions.js";
import { realOfNearest } from "./paths.js";
import type { Rules } from "./rules.js";

/** Where a call is made, with the person's rules there as they are now. */
export interface CallPlace {
  readonly config: RunConfig;
  readonly mcp: McpRulePlaces;
  /** Those of the place the session works in. */
  readonly rules: Rules;
  /** Where the files are that the person handed the session: the agent's to work on, as its scratch files are. */
  readonly uploads: string;
}

/**
 * Why a call that asks is always the person's own to allow, whoever else may
 * answer for them: auto mode's reviewer, `mitt run --yes`, or another agent
 * that drives the session. Undefined when one of those may.
 */
export const personFloor = ({ config, mcp, rules, uploads }: CallPlace, tool: string, input: unknown): string | undefined =>
  rules.floor(config, tool, input, [uploads, realOfNearest(uploads)]) ?? mcpFloor(mcp, tool);

/** Why Mitt asks about a call, where the tool alone says it. */
export function whyAsked(tool: string): string | undefined {
  if (tool === "bash") return "it runs a command that is not on Mitt's read-only list";
  if (tool === "research_start") return "each longer research costs you money, by your account with the service";
  if (tool === "write_file" || tool === "edit_file") return "this project's settings ask before changing files";
  return undefined;
}
