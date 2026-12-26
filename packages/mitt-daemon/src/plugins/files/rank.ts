import type { Listing } from "./listing.js";

/** One way a path can match what was typed. */
interface Tier {
  readonly matches: (text: string, query: string) => boolean;
  /** What is matched: the last part of the path, or all of it. */
  readonly on: "name" | "path";
}

const is = (text: string, query: string) => text === query;
const starts = (text: string, query: string) => text.startsWith(query);
const holds = (text: string, query: string) => text.includes(query);

/**
 * How well a path matches, best first. A match in the name comes before one
 * in the folders it is in, the start of either before the middle, and letters
 * merely in order come last: `prm` finds `permissions.ts`, after everything
 * that has "prm" in it.
 */
const TIERS: ReadonlyArray<Tier> = [
  { on: "name", matches: is },
  { on: "name", matches: starts },
  { on: "name", matches: holds },
  { on: "path", matches: starts },
  { on: "path", matches: holds },
  { on: "name", matches: inOrder },
  { on: "path", matches: inOrder },
];

/** The listing's paths that match, best first: within a tier, the less there is besides what was typed the better. */
export function rank(listing: Listing, typed: string): string[] {
  const query = typed.toLowerCase();
  const tiers: Array<Array<{ readonly path: string; readonly length: number }>> = TIERS.map(() => []);
  for (const path of [...listing.folders, ...listing.files]) {
    const text = path.toLowerCase();
    const name = text.slice(text.lastIndexOf("/") + 1);
    const tier = TIERS.findIndex(({ on, matches }) => matches(on === "name" ? name : text, query));
    if (tier >= 0) tiers[tier]!.push({ path, length: TIERS[tier]!.on === "name" ? name.length : text.length });
  }
  return tiers.flatMap((found) =>
    found.sort((a, b) => a.length - b.length || a.path.length - b.path.length || (a.path < b.path ? -1 : 1)).map(({ path }) => path));
}

/** Whether the letters are all there, in this order. */
function inOrder(text: string, letters: string): boolean {
  let at = -1;
  for (const letter of letters) {
    at = text.indexOf(letter, at + 1);
    if (at < 0) return false;
  }
  return true;
}
