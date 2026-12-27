import type { Decision, MittConfig, RunConfig } from "./config.js";
import { isCatchAll, literalsOf } from "./patterns.js";
import {
  SYSTEM_SCRATCH,
  approvalFloor,
  bashDecision,
  editPathDecision,
  isReadOnlyCommand,
  matchRule,
  onlyReads,
  suggestAllowed,
  writes,
  type Rule,
} from "./permissions.js";
import { parseShell } from "./shell-parse.js";

/** What becomes of an agent's calls where it works: which run, which ask the person, and which are refused. */
export interface Rules {
  /** Writing a file, by its absolute path. */
  edit(config: MittConfig, path: string): Decision;
  /** A shell line, run from the root. */
  bash(config: RunConfig, line: string): Decision;
  /** Whether a shell line only reads, so that nothing is different after it. */
  onlyReads(line: string): boolean;
  /** The patterns to offer as "always allow" for a line that asks. */
  suggest(config: RunConfig, line: string): string[];
  /**
   * Why a call that asks is the person's own to allow, whoever else may
   * answer for them. `handed` are folders of the session's outside the project.
   */
  floor(config: RunConfig, tool: string, input: unknown, handed?: ReadonlyArray<string>): string | undefined;
}

/** For a folder on the person's computer, where the agent works among what is theirs (see permissions.ts). */
export const folderRules = (root: string): Rules => ({
  edit: (config, path) => editPathDecision(config, path, root),
  bash: (config, line) => bashDecision(config, line, root),
  onlyReads: (line) => isReadOnlyCommand(line, root),
  suggest: (config, line) => suggestAllowed(config, line, root),
  floor: (config, tool, input, handed = []) => approvalFloor(config, tool, input, root, [...SYSTEM_SCRATCH, ...handed]),
});

/**
 * For a machine of the session's own. Nothing there is the person's, so
 * nothing is theirs to allow: the agent writes and runs what it likes. What
 * was refused in so many words stays refused, and what a rule was written for
 * to be asked about is asked. What is set for everything says how careful to
 * be on the person's own computer, and so do a kit's rules.
 */
export const sandboxRules: Rules = {
  edit: ({ permission }) => (permission?.edit === "deny" ? "deny" : "allow"),
  bash(config, line) {
    const rules = rulesOn(line, config);
    if (rules.some(({ decision }) => decision === "deny")) return "deny";
    return rules.some(asks) ? "ask" : "allow";
  },
  onlyReads(line) {
    const parsed = parseShell(line);
    if ("opaque" in parsed || parsed.commands.length === 0) return false;
    return parsed.commands.every((command) => (onlyReads(command) || command.words[0]?.text === "cd") && writes(command).length === 0);
  },
  // Only a rule that was written to ask does: offering to undo it would change it for the person's own computer too.
  suggest: () => [],
  floor(config, tool, input) {
    const line = tool === "bash" ? (input as { command?: unknown } | null)?.command : undefined;
    const rule = typeof line === "string" ? rulesOn(line, config).find(asks) : undefined;
    return rule && (rule.unsure ? `it may be what your rule "${rule.pattern}" is about` : `your rule "${rule.pattern}" asks for it`);
  },
};

interface Met extends Rule {
  /** The line can't be followed command by command, and has the words of this rule in it. */
  readonly unsure?: true;
}

/** The rule that each command of a line falls under. */
function rulesOn(line: string, { permission }: RunConfig): Met[] {
  const rules = permission?.bash;
  if (rules === undefined) return [];
  if (typeof rules === "string") return [{ pattern: "*", decision: rules }];
  const parsed = parseShell(line);
  if ("commands" in parsed) return parsed.commands.flatMap(({ raw }) => matchRule(rules, raw) ?? []);
  const whole = matchRule(rules, line.trim());
  const may = Object.entries(rules)
    .filter(([pattern, decision]) => decision !== "allow" && !isCatchAll(pattern) && literalsOf(pattern).every((words) => line.includes(words)))
    .map(([pattern]): Met => ({ pattern, decision: "ask", unsure: true }));
  return [...(whole ? [whole] : []), ...may];
}

/** Whether a rule was written to be asked. One for everything is only a default. */
const asks = ({ pattern, decision }: Rule): boolean => decision === "ask" && !isCatchAll(pattern);
