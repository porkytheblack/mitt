import { isAbsolute } from "node:path";
import { InvalidRequestError } from "../../errors.js";
import { isWhoeverAsks } from "../../hosts.js";

/** What can be somewhere. */
export const WHATS = ["site", "repository", "pull-request", "release", "package", "document", "folder", "other"] as const;
export type What = (typeof WHATS)[number];

/** One place something is at: an address, or a folder on the computer the daemon runs on. */
export interface Place {
  readonly what: What;
  readonly url?: string;
  readonly folder?: string;
  /** What sets it apart from the others: "production", "the docs". */
  readonly label?: string;
  /** Code: the branch and commit it was at. */
  readonly branch?: string;
  readonly commit?: string;
  /** Code: how many files weren't committed, and how many commits were on no remote. */
  readonly uncommitted?: number;
  readonly unpushed?: number;
}

/**
 * A result that isn't a file but is somewhere: a site that is live, the
 * repository it is in, the folder it is built in. One result may be at several
 * places, the one that matters most first.
 */
export interface Whereabouts {
  readonly places: ReadonlyArray<Place>;
  /** What else there is to know, by name: "host project", "deploy", "settings it needs". */
  readonly facts?: Readonly<Record<string, string>>;
  /** What whoever goes on with it has to know. */
  readonly carryOn?: string;
}

const MAX_PLACES = 12;
const MAX_URL = 2_000;
const MAX_FOLDER = 1_000;
const MAX_LABEL = 200;
const MAX_BRANCH = 250;
const MAX_FACTS = 40;
const MAX_FACT_NAME = 100;
const MAX_FACT = 1_000;
const MAX_CARRY_ON = 4_000;
/** All of it together. It goes wherever its result is told of, whole. */
const MAX_BYTES = 8 * 1024;

const KEYS = new Set(["places", "facts", "carryOn"]);
const PLACE_KEYS = new Set(["what", "url", "folder", "label", "branch", "commit", "uncommitted", "unpushed"]);

type Fields = Readonly<Record<string, unknown>>;
const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const wrong = (at: string, what: string) => new InvalidRequestError(`"${at}" ${what}.`);

function knownOnly(fields: Fields, known: ReadonlySet<string>, at: string): void {
  const other = Object.keys(fields).find((key) => !known.has(key));
  if (other !== undefined) throw wrong(at, `has no "${other}". It takes ${[...known].join(", ")}`);
}

/** Reads where something is said to be. `at` is what the caller calls it. */
export function readWhereabouts(value: unknown, at: string): Whereabouts {
  if (!isFields(value)) throw wrong(at, 'must be an object, such as { "places": [{ "what": "site", "url": "https://…" }] }');
  knownOnly(value, KEYS, at);
  const { places, facts, carryOn } = value;
  if (!Array.isArray(places) || places.length === 0 || places.length > MAX_PLACES) throw wrong(`${at}.places`, `must be a list of 1 to ${MAX_PLACES} places`);
  const words = textOf(carryOn, `${at}.carryOn`, MAX_CARRY_ON);
  const known = factsOf(facts, `${at}.facts`);
  const where: Whereabouts = {
    places: places.map((place, index) => readPlace(place, `${at}.places[${index}]`)),
    ...(known ? { facts: known } : {}),
    ...(words ? { carryOn: words } : {}),
  };
  const twice = where.places.find((place, index) => where.places.slice(0, index).some((other) => spotOf(other) === spotOf(place) && other.what === place.what));
  if (twice) throw wrong(`${at}.places`, `names ${spotOf(twice)} twice as ${twice.what}`);
  if (Buffer.byteLength(JSON.stringify(where)) > MAX_BYTES) throw wrong(at, `may hold at most ${MAX_BYTES / 1024} KB. Leave out what can be read at the places themselves, or hand it over as a file of its own`);
  return where;
}

/** Where a place is, in one string. */
export const spotOf = ({ url, folder }: Place): string => url ?? folder ?? "";

function readPlace(value: unknown, at: string): Place {
  if (!isFields(value)) throw wrong(at, "must be an object");
  knownOnly(value, PLACE_KEYS, at);
  const { what, url, folder } = value;
  if (!WHATS.includes(what as What)) throw wrong(`${at}.what`, `must be one of ${WHATS.join(", ")}`);
  if ((url === undefined) === (folder === undefined)) throw wrong(at, 'takes either a "url" or a "folder"');
  if (what === "folder" && folder === undefined) throw wrong(at, 'is a folder, so it takes "folder", not "url"');
  const label = textOf(value.label, `${at}.label`, MAX_LABEL);
  const branch = textOf(value.branch, `${at}.branch`, MAX_BRANCH);
  const { commit } = value;
  if (commit !== undefined && !(typeof commit === "string" && /^[0-9a-f]{7,64}$/.test(commit))) throw wrong(`${at}.commit`, "must be a commit's hash, of 7 to 64 of the characters 0-9 and a-f");
  const uncommitted = countOf(value.uncommitted, `${at}.uncommitted`);
  const unpushed = countOf(value.unpushed, `${at}.unpushed`);
  return {
    what: what as What,
    ...(url !== undefined ? { url: addressOf(url, `${at}.url`) } : { folder: folderOf(folder, `${at}.folder`) }),
    ...(label ? { label: oneLine(label) } : {}),
    ...(branch ? { branch: oneLine(branch) } : {}),
    ...(commit !== undefined ? { commit: commit as string } : {}),
    ...(uncommitted ? { uncommitted } : {}),
    ...(unpushed ? { unpushed } : {}),
  };
}

/** An address anybody can be sent to, as URLs are written. */
function addressOf(value: unknown, at: string): string {
  const written = typeof value === "string" ? value.trim() : "";
  if (!written || written.length > MAX_URL) throw wrong(at, `must be an address of at most ${MAX_URL} characters`);
  if (!/^https?:\/\//i.test(written) || !URL.canParse(written)) throw wrong(at, "must be a whole address that begins with https:// or http://");
  const url = new URL(written);
  if (url.username || url.password) throw wrong(at, "has a name or a password in it. Give the address without them");
  if (isWhoeverAsks(url.hostname)) throw wrong(at, `is at ${url.hostname}, which leads whoever opens it to their own computer. Give the address it can be reached at from elsewhere, or hand over the files`);
  return url.href;
}

function folderOf(value: unknown, at: string): string {
  if (typeof value !== "string" || !isAbsolute(value) || value.length > MAX_FOLDER || /[\u0000-\u001f]/.test(value)) throw wrong(at, `must be an absolute path of at most ${MAX_FOLDER} characters`);
  return value.replace(/(?<=.)\/+$/, "");
}

function factsOf(value: unknown, at: string): Readonly<Record<string, string>> | undefined {
  if (value === undefined) return undefined;
  if (!isFields(value)) throw wrong(at, 'must be an object of short texts, such as { "deploy": "npm run deploy" }');
  const facts = Object.entries(value).map(([name, fact]) => {
    const called = oneLine(name);
    if (!called || called.length > MAX_FACT_NAME) throw wrong(at, `must have names of 1 to ${MAX_FACT_NAME} characters`);
    const text = textOf(fact, `${at}.${called}`, MAX_FACT);
    if (!text) throw wrong(`${at}.${called}`, "is empty. Leave it out");
    return [called, text] as const;
  });
  if (facts.length > MAX_FACTS) throw wrong(at, `holds at most ${MAX_FACTS}`);
  return facts.length ? Object.fromEntries(facts) : undefined;
}

function textOf(value: unknown, at: string, most: number): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw wrong(at, "must be text");
  if (value.length > most) throw wrong(at, `has at most ${most} characters`);
  return value.trim() || undefined;
}

function countOf(value: unknown, at: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) throw wrong(at, "must be a whole number from 0");
  return value;
}

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/** Kept by the path of an address: which one of a host it is says more than the host. */
const IN_A_REPOSITORY: ReadonlySet<What> = new Set(["repository", "pull-request", "release"]);

/** What to call something nobody named, by its first place: "lamps.example/shop", "acme/shop", the folder's own name. */
export function nameOfPlace({ what, url, folder }: Place): string {
  if (url === undefined) return folder!.split("/").filter(Boolean).at(-1) ?? "folder";
  const { hostname, pathname } = new URL(url);
  const path = decoded(pathname).replace(/^\/+|\/+$/g, "");
  if (IN_A_REPOSITORY.has(what) && path) return path.replace(/\.git$/, "");
  return path ? `${hostname}/${path}` : hostname;
}

function decoded(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}
