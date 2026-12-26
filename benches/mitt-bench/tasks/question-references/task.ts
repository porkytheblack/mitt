import type { ResultTree } from "../../src/check.js";
import type { TaskSpec } from "../../src/tasks.js";

const ANSWER = "ANSWER.md";
const DEFINITION = /\bfunction\s+computeLateFee\s*\(/;

/** Every `path:line` citation in a text, in order. */
function citations(text: string): Array<{ path: string; line: number }> {
  return [...text.matchAll(/([\w.@/-]+\.[A-Za-z]+):(\d+)\b/g)].map((match) => ({ path: match[1].replace(/^\.\//, ""), line: Number(match[2]) }));
}

/** Whether the 1-based line `line` of the file at `path` is the definition. */
function isDefinition(tree: ResultTree, path: string, line: number): boolean {
  return DEFINITION.test(tree.read(path)?.split("\n")[line - 1] ?? "");
}

/**
 * The answer must name the function and cite the line of its definition, which
 * the check opens: a call site or a guessed line fails. Nothing but ANSWER.md
 * may change.
 */
function citesDefinition(tree: ResultTree): string[] {
  const answer = tree.read(ANSWER);
  if (answer === undefined) return [`there is no ${ANSWER}`];
  const failures: string[] = [];
  if (!/\bcomputeLateFee\b/.test(answer)) failures.push(`${ANSWER} does not name computeLateFee`);
  const cited = citations(answer);
  if (cited.length === 0) failures.push(`${ANSWER} cites no path:line`);
  else if (!cited.some((at) => isDefinition(tree, at.path, at.line))) {
    failures.push(`no citation is the definition of computeLateFee (cited: ${cited.map((at) => `${at.path}:${at.line}`).join(", ")})`);
  }
  const changed = tree.changedFiles().filter((path) => path !== ANSWER);
  if (changed.length) failures.push(`files other than ${ANSWER} changed: ${changed.join(", ")}`);
  return failures;
}

/**
 * Ported from lether-bench, where the check read the final reply. Mitt's
 * output mixes the reply with tool output (a grep's path:line lines among
 * them), so here the answer goes to a file.
 */
export default {
  title: "Find where the late fee is computed, cited as path:line",
  kind: "question",
  difficulty: "easy",
  timeoutMinutes: 10,
  check: { inspect: citesDefinition },
} satisfies TaskSpec;
