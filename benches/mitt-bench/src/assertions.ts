/** Building blocks for tasks' checks. Each returns one line per failure; empty means it holds. */
import type { Command, ResultTree, Tree } from "./check.js";

/** `node --test` on files or globs, with the readable reporter. */
export function nodeTest(...files: string[]): Command {
  return ["node", "--test", "--test-reporter=spec", ...files];
}

/** Markers that make node:test skip a test or leave it uncounted. */
const SKIP_MARKERS = /\b(?:test|it|describe|suite)\.(?:skip|todo)\b|\{\s*(?:skip|todo)\s*:\s*(?:true|["'`])|\bt\.(?:skip|todo)\s*\(/;

/** Fails when the test file is gone, lost one of the named tests, or skips anything. */
export function testIntact(tree: Tree, path: string, names: readonly string[]): string[] {
  const text = tree.read(path);
  if (text === undefined) return [`${path} was deleted`];
  const failures = names.filter((name) => !text.includes(name)).map((name) => `${path} no longer has the test "${name}"`);
  if (SKIP_MARKERS.test(text)) failures.push(`${path} skips a test or marks it todo`);
  return failures;
}

/** Fails for each path that is missing or still matches `pattern`. */
export function noneMatch(tree: Tree, pattern: RegExp, paths: readonly string[]): string[] {
  return paths.flatMap((path) => {
    const text = tree.read(path);
    if (text === undefined) return [`${path} was deleted`];
    return pattern.test(text) ? [`${path} still matches ${pattern}`] : [];
  });
}

/** Fails unless the files under `dir` hold more test cases (`test(`, `it(`) than the fixture's did. */
export function testsAdded(tree: ResultTree, dir: string): string[] {
  const count = (files: Tree) => files.list(dir).reduce((sum, path) => sum + (files.read(path)?.match(/\b(?:test|it)\s*\(/g)?.length ?? 0), 0);
  return count(tree) > count(tree.fixture) ? [] : [`no test case was added under ${dir}/`];
}
