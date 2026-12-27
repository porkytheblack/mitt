/*
 * The patterns permission rules are written in, for commands (`git push *`)
 * and for the tools of MCP servers (`create_*`): `*` is any text and `?` one
 * character. Of the rules that match, the most specific decides.
 */

/** The longest pattern a client may set. */
export const MAX_PATTERN = 200;

/** Whether a pattern covers a text. One that ends in ` *` also covers the words before it alone: `git push *` matches `git push`. */
export function matchesPattern(pattern: string, text: string): boolean {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  const body = escaped.endsWith(" .*") ? `${escaped.slice(0, -3)}(?:\\s.*)?` : escaped;
  return new RegExp(`^${body}$`, "s").test(text);
}

/** Only wildcards, so it covers everything: a default rather than a rule about something. */
export const isCatchAll = (pattern: string): boolean => pattern.replace(/[*?\s]/g, "") === "";

/** How much of a pattern is said outright: the more, the more specific. */
export const literalLength = (pattern: string): number => pattern.replace(/[*?]/g, "").length;

/** What a pattern says outright: `git push *--force*` says `git push` and `--force`. */
export const literalsOf = (pattern: string): string[] => pattern.split(/[*?]+/).map((words) => words.trim()).filter(Boolean);
