/** Semantic versions (https://semver.org): parse them, order them, match them against ranges. */

const VERSION =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

/** { major, minor, patch, prerelease: string[] }; build metadata is dropped. Throws a TypeError for anything else. */
export function parse(text) {
  const match = VERSION.exec(String(text).trim());
  if (!match) throw new TypeError(`invalid version: ${text}`);
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : [],
  };
}

/** -1, 0 or 1 as `a` has lower, equal or higher precedence than `b`, by the rules of semver section 11. */
export function compare(a, b) {
  const x = parse(a);
  const y = parse(b);
  for (const part of ["major", "minor", "patch"]) {
    if (x[part] !== y[part]) return x[part] < y[part] ? -1 : 1;
  }
  return comparePrerelease(x.prerelease, y.prerelease);
}

function comparePrerelease(a, b) {
  if (a.length === 0 && b.length === 0) return 0;
  if (a.length === 0) return -1;
  if (b.length === 0) return 1;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] === undefined) return -1;
    if (b[i] === undefined) return 1;
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

/**
 * Whether `version` is in `range`: comparators separated by spaces, all of which
 * must hold. A comparator is a version with an optional operator: = (the
 * default), >, >=, <, <=, ^ (changes that do not modify the left-most non-zero
 * part) or ~ (patch-level changes).
 */
export function satisfies(version, range) {
  return range.trim().split(/\s+/).every((comparator) => holds(version, comparator));
}

function holds(version, comparator) {
  const [, operator = "=", target] = /^(\^|~|>=|<=|>|<|=)?(.+)$/.exec(comparator);
  const order = compare(version, target);
  switch (operator) {
    case "=": return order === 0;
    case ">": return order > 0;
    case ">=": return order >= 0;
    case "<": return order < 0;
    case "<=": return order <= 0;
    case "^": return order >= 0 && compare(version, caretCeiling(target)) < 0;
    case "~": return order >= 0 && compare(version, tildeCeiling(target)) < 0;
  }
  throw new TypeError(`invalid comparator: ${comparator}`);
}

/** The lowest version a caret range leaves out: the next change to its left-most non-zero part. */
function caretCeiling(text) {
  const { major } = parse(text);
  return `${major + 1}.0.0`;
}

/** The lowest version a tilde range leaves out: the next minor version. */
function tildeCeiling(text) {
  const { major, minor } = parse(text);
  return `${major}.${minor + 1}.0`;
}
