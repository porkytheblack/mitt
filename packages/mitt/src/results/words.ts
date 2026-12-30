import { relative } from "node:path";
import { counted, sizeOf } from "mitt-daemon/client";
import type { Output, Place, Whereabouts } from "mitt-daemon/plugins/outputs";
import { inside } from "../project/paths.js";
import { quoted, shown, upTo } from "../quoted.js";

/* What a session handed over, in words for an agent. */

/** The most of where something is in a list of results. */
const MOST_WHERE = 4_000;

/** A result on one line, with all there is to know of where it is. `here`: the project of whoever reads it. */
export const resultLine = (output: Output, here?: string): string => lineOf(output, output.where && whereLine(output.where, here));

/** The same, shorter: of something that is somewhere only its places. */
export const briefLine = (output: Output, here?: string): string => lineOf(output, output.where?.places.map((place) => placeLine(place, here)).join("; "));

function lineOf({ name, page, kind, bytes, version, title, note, value, where }: Output, isAt: string | undefined): string {
  const about = [...(where ? [] : [kind === "json" ? "JSON" : page ? "a web page" : "a file", sizeOf(bytes)]), ...(version > 1 ? [`version ${version}`] : [])];
  return [
    `${quoted(name)}:`,
    [
      ...about,
      ...(title ? [quoted(title)] : []),
      ...(note ? [`with the note ${quoted(note, 500)}`] : []),
      ...(value === undefined ? [] : [shown(value, 500)]),
      ...(isAt === undefined ? [] : [`which is at ${upTo(MOST_WHERE, isAt)}`]),
    ].join(", "),
  ].join(" ");
}

/** One place, on a line: `folder: "/work/lamps", on the branch "main", at the commit 0123abc`. */
export function placeLine({ what, url, folder, label, branch, commit, uncommitted, unpushed }: Place, here?: string): string {
  const isHere = folder !== undefined && here !== undefined && inside(folder, here);
  const spot = isHere ? `${JSON.stringify(relative(here, folder) || ".")} in this project` : JSON.stringify(url ?? folder);
  return [
    `${what}${label ? ` (${JSON.stringify(label)})` : ""}: ${spot}`,
    ...(branch ? [`on the branch ${JSON.stringify(branch)}`] : []),
    ...(commit ? [`at the commit ${commit.slice(0, 12)}`] : []),
    ...(uncommitted ? [`with ${counted(uncommitted, "changed file")} not committed then`] : []),
    ...(unpushed ? [`with ${counted(unpushed, "commit")} not pushed then`] : []),
  ].join(", ");
}

const factsIn = ({ facts = {} }: Whereabouts): string[] => Object.entries(facts).map(([name, fact]) => `${JSON.stringify(name)}: ${JSON.stringify(fact)}`);

const whereLine = (where: Whereabouts, here?: string): string =>
  [
    ...where.places.map((place) => placeLine(place, here)),
    ...factsIn(where),
    ...(where.carryOn ? [`to go on with it: ${JSON.stringify(where.carryOn)}`] : []),
  ].join("; ");

/** Where something is and all there is to know of it, a line for each thing. */
export function whereLines(where: Whereabouts, here?: string): string[] {
  const facts = factsIn(where);
  return [
    "It is at:",
    ...where.places.map((place) => `- ${placeLine(place, here)}`),
    ...(facts.length ? ["What there is to know of it:", ...facts.map((fact) => `- ${fact}`)] : []),
    ...(where.carryOn ? [`To go on with it: ${JSON.stringify(where.carryOn)}`] : []),
  ];
}
