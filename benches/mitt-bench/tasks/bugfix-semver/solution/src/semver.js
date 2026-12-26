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

/** A version without a prerelease ranks above one with; otherwise identifier by identifier, then the longer list. */
function comparePrerelease(a, b) {
  if (a.length === 0 || b.length === 0) return Math.sign(b.length - a.length);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] === undefined) return -1;
    if (b[i] === undefined) return 1;
    const order = compareIdentifiers(a[i], b[i]);
    if (order !== 0) return order;
  }
  return 0;
}

/** Numeric identifiers compare as numbers and rank below alphanumeric ones, which compare in ASCII order. */
function compareIdentifiers(a, b) {
  const numeric = /^\d+$/;
  if (numeric.test(a) && numeric.test(b)) return Math.sign(Number(a) - Number(b));
  if (numeric.test(a)) return -1;
  if (numeric.test(b)) return 1;
  return a === b ? 0 : a < b ? -1 : 1;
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
  const { major, minor, patch } = parse(text);
  if (major > 0) return `${major + 1}.0.0`;
  if (minor > 0) return `0.${minor + 1}.0`;
  return `0.0.${patch + 1}`;
}

/** The lowest version a tilde range leaves out: the next minor version. */
function tildeCeiling(text) {
  const { major, minor } = parse(text);
  return `${major}.${minor + 1}.0`;
}
