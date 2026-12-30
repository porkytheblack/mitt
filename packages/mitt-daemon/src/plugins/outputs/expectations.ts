import { InvalidRequestError } from "../../errors.js";
import { sameName } from "../../names.js";
import { fitsGlob } from "./glob.js";
import type { Kind } from "./output.js";
import { WHATS, type What, type Whereabouts } from "./place.js";
import { problemsOf, schemaProblem, type JsonObject } from "./schema.js";

/** Something whoever asked wants back from a thread. */
export interface Expectation {
  /** What it goes by, one of its kind in the thread: "model", "report", "stats". */
  readonly name: string;
  readonly kind: Kind;
  readonly description?: string;
  /** Whether the work isn't done without it. Default true. */
  readonly required?: boolean;
  /** A file: patterns for its name, such as `*.glb`; one of them must fit. */
  readonly match?: ReadonlyArray<string>;
  /** Files: how many. Default 1. */
  readonly atLeast?: number;
  /** JSON: a JSON Schema the value must meet. */
  readonly schema?: JsonObject;
  /** A place: what has to be there, such as "site". Without it, any will do. */
  readonly what?: What;
}

export interface ExpectationView extends Expectation {
  readonly met: boolean;
  /** How many results it has: for one that wants several, how far it is. */
  readonly have: number;
}

/** An expectation as it is kept. */
export interface Asked extends Expectation {
  /** Where in the thread's order of things it was asked for: what was handed over before doesn't count. */
  readonly since: number;
}

const MAX_EXPECTS = 50;
const MAX_NAME = 100;
const MAX_DESCRIPTION = 2_000;
const MAX_GLOBS = 20;
const MAX_FILES = 1_000;
/** All of a thread's together: the agent reads them with every request. */
const MAX_BYTES = 64 * 1024;

/** Reads what a client asks for. Anything unclear is refused now, not when the work is done. */
export function readExpectations(value: unknown): Expectation[] {
  if (!Array.isArray(value)) throw new InvalidRequestError('"expects" must be a list, such as [{ "name": "model", "kind": "file", "match": ["*.glb"] }].');
  if (value.length > MAX_EXPECTS) throw new InvalidRequestError(`"expects" holds at most ${MAX_EXPECTS}.`);
  const expects = value.map(readOne);
  const twice = expects.find((one, index) => expects.slice(0, index).some((other) => sameName(one.name, other.name)));
  if (twice) throw new InvalidRequestError(`"expects" names "${twice.name}" twice.`);
  if (Buffer.byteLength(JSON.stringify(expects)) > MAX_BYTES) throw new InvalidRequestError(`"expects" may hold at most ${MAX_BYTES / 1024} KB.`);
  return expects;
}

function readOne(value: unknown, index: number): Expectation {
  const wrong = (what: string) => new InvalidRequestError(`expects[${index}]: ${what}.`);
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw wrong("must be an object");
  const given = value as Readonly<Record<string, unknown>>;
  const name = typeof given.name === "string" ? given.name.trim() : "";
  if (!name || name.length > MAX_NAME) throw wrong(`"name" must be 1 to ${MAX_NAME} characters`);
  const { kind, description, required, match, atLeast, schema, what } = given;
  if (kind !== "file" && kind !== "json" && kind !== "place") throw wrong('"kind" must be "file", "json" or "place"');
  if (description !== undefined && (typeof description !== "string" || description.length > MAX_DESCRIPTION)) throw wrong(`"description" must be at most ${MAX_DESCRIPTION} characters`);
  if (required !== undefined && typeof required !== "boolean") throw wrong('"required" must be true or false');
  if (kind === "json" && (match !== undefined || atLeast !== undefined)) throw wrong('"match" and "atLeast" are for files; for JSON, "schema" says what it must be');
  if (kind === "file" && schema !== undefined) throw wrong('"schema" is for JSON; for a file, "match" says what it is called');
  if (kind === "place" && [match, atLeast, schema].some((value) => value !== undefined)) throw wrong('"match", "atLeast" and "schema" aren\'t for a place; "what" says what has to be there');
  if (kind !== "place" && what !== undefined) throw wrong('"what" is for a place');
  if (what !== undefined && !WHATS.includes(what as What)) throw wrong(`"what" must be one of ${WHATS.join(", ")}`);
  if (match !== undefined && !(Array.isArray(match) && match.length > 0 && match.length <= MAX_GLOBS && match.every((glob) => typeof glob === "string" && glob.trim() && glob.length <= MAX_NAME))) {
    throw wrong(`"match" must be a list of 1 to ${MAX_GLOBS} patterns, such as ["*.glb"]`);
  }
  if (atLeast !== undefined && !(typeof atLeast === "number" && Number.isInteger(atLeast) && atLeast >= 1 && atLeast <= MAX_FILES)) throw wrong(`"atLeast" must be a whole number from 1 to ${MAX_FILES}`);
  if (schema !== undefined) {
    const problem = typeof schema === "boolean" ? "the schema must be an object of keywords" : schemaProblem(schema);
    if (problem) throw wrong(problem);
  }
  return {
    name,
    kind,
    ...(description?.trim() ? { description: description.trim() } : {}),
    ...(required === false ? { required } : {}),
    ...(match ? { match: (match as string[]).map((glob) => glob.trim()) } : {}),
    ...(atLeast !== undefined && atLeast > 1 ? { atLeast } : {}),
    ...(schema ? { schema: schema as JsonObject } : {}),
    ...(what ? { what: what as What } : {}),
  };
}

/** What a result is, as far as an expectation cares. */
export interface Candidate {
  readonly name: string;
  readonly kind: Kind;
  /** A JSON result's value. */
  readonly value?: unknown;
  /** Where something is that is somewhere. */
  readonly where?: Whereabouts;
}

/** What a result of the wrong kind has to be instead. */
const mustBe: Record<Kind, (kind: Kind) => string> = {
  file: (kind) => `it must be a file, not a ${kind === "json" ? "value" : "place"}`,
  json: () => "it must be JSON: its value, or a .json file",
  place: (kind) => `it must be a place, where something is, not a ${kind === "json" ? "value" : "file"}`,
};

/** Why a result isn't what is expected, or undefined when it is. */
export function misfit(expectation: Expectation, result: Candidate): string | undefined {
  const { kind, match, schema, what } = expectation;
  if (kind !== result.kind) return mustBe[kind](result.kind);
  if (match && !allows(expectation, result)) return `it must be called ${match.join(" or ")}, not ${result.name}`;
  if (what && !allows(expectation, result)) return `one of its places must be a ${what}, and it has ${result.where?.places.map((place) => `a ${place.what}`).join(", ") ?? "none"}`;
  const problems = schema ? problemsOf(result.value, schema) : [];
  return problems.length ? problems.join("; ") : undefined;
}

const withoutEnding = (name: string) => name.slice(name.lastIndexOf("/") + 1).replace(/(?!^)\.[^.]+$/, "");
/** Whether a result goes by the expectation's own name: `report.pdf` for "report". */
export const goesBy = (name: string, expected: string): boolean => sameName(name, expected) || sameName(withoutEnding(name), expected);
/** Whether a file may have this name, or something be at these places. An expectation that doesn't say takes every one. */
const allows = ({ match, what }: Expectation, { name, where }: Candidate): boolean =>
  (!match || match.some((glob) => fitsGlob(name, glob))) && (!what || (where?.places.some((place) => place.what === what) ?? false));

export interface Meeting {
  /** The expected result it is, if it is one. */
  readonly expectation?: Asked;
  /** It could be any of these, and nobody said which. */
  readonly unsure?: ReadonlyArray<string>;
}

/**
 * Which expected result something is: the one it is said to be, the one it
 * was before, the one that has its name, or the one it fits (a file by its
 * name, something else by where it is) and nothing else does. What fits
 * several says nothing, unless only one of them is still wanted.
 */
export function meeting(
  expects: ReadonlyArray<ExpectationView & Asked>,
  candidate: Candidate,
  { said, before }: { readonly said?: string; readonly before?: string } = {},
): Meeting {
  const { kind, name } = candidate;
  if (said !== undefined) {
    const expectation = expects.find((one) => sameName(one.name, said));
    // With nothing expected at all, there is nothing to have got wrong.
    if (!expectation && expects.length) throw new InvalidRequestError(`Nothing called "${said}" is expected. What is: ${expects.map((one) => `"${one.name}"`).join(", ")}.`);
    return expectation ? { expectation } : {};
  }
  // `lamp.stl` beside an expected "lamp" that must be a .glb is something else, and welcome.
  const possible = expects.filter((one) => one.kind === kind && allows(one, candidate));
  const own = possible.find((one) => before !== undefined && sameName(one.name, before)) ?? possible.find((one) => goesBy(name, one.name));
  if (own) return { expectation: own };
  const fitting = possible.filter((one) => one.match || kind === "place");
  const wanted = fitting.filter((one) => !one.met);
  const [only, ...others] = wanted.length ? wanted : fitting;
  if (!only) return {};
  return others.length ? { unsure: [only, ...others].map((one) => one.name) } : { expectation: only };
}
