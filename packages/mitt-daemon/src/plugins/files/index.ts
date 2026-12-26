import { stat } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { InvalidRequestError } from "../../errors.js";
import type { DaemonPlugin } from "../../plugin.js";
import { listFiles, type Listing } from "./listing.js";
import { rank } from "./rank.js";

export interface FileMatch {
  /** Relative to the root, with `/` between names. */
  readonly path: string;
  readonly kind: "file" | "folder";
}

export interface FileSearch {
  /** Best match first. */
  readonly matches: ReadonlyArray<FileMatch>;
  /** More matched than these, or the folder holds more than was looked at. */
  readonly truncated?: true;
}

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const MAX_QUERY_CHARS = 1_000;
/** How long a listing serves: long enough for the next letter someone types, short enough for a file just made. */
const FRESH_MS = 2_000;
/** Most files whose times are read to find the latest ones. */
const MAX_TIMED = 20_000;

/**
 * Finds files in a project by part of their name, for clients that let a
 * person name one as they type. It only reads names: never what is in a file.
 */
export function filesPlugin(): DaemonPlugin {
  const listings = new Map<string, { readonly listing: Promise<Listing>; readonly at: number }>();

  const listing = (root: string): Promise<Listing> => {
    const now = Date.now();
    for (const [key, kept] of listings) if (now - kept.at > FRESH_MS) listings.delete(key);
    const kept = listings.get(root);
    if (kept) return kept.listing;
    const made = listFiles(root);
    listings.set(root, { listing: made, at: now });
    made.catch(() => listings.delete(root));
    return made;
  };

  return {
    name: "files",
    methods: {
      /**
       * The files and folders under `root` that match `query`, best first. An
       * empty query finds the files changed last, then the folders at the top.
       */
      async search(params): Promise<FileSearch> {
        const { root, query, limit } = searchParams(params);
        const found = await stat(root).catch(() => undefined);
        if (!found?.isDirectory()) throw new InvalidRequestError(`files.search: ${root} isn't a folder.`);
        const all = await listing(root);
        const { matches, more } = query === "" ? await latest(root, all, limit) : await present(root, rank(all, query), limit);
        return { matches, ...(more || all.truncated ? { truncated: true as const } : {}) };
      },
    },
  };
}

function searchParams(params: unknown): { root: string; query: string; limit: number } {
  const { root, query, limit } = (params ?? {}) as { root?: unknown; query?: unknown; limit?: unknown };
  if (typeof root !== "string" || !isAbsolute(root)) throw new InvalidRequestError('files.search: "root" must be an absolute path.');
  if (typeof query !== "string" || query.length > MAX_QUERY_CHARS) throw new InvalidRequestError(`files.search: "query" must be a string of at most ${MAX_QUERY_CHARS} characters.`);
  if (limit !== undefined && (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1)) {
    throw new InvalidRequestError('files.search: "limit" must be a whole number above 0.');
  }
  return { root: resolve(root), query: query.trim().replace(/^\.\//, ""), limit: Math.min(limit ?? DEFAULT_LIMIT, MAX_LIMIT) };
}

interface Found {
  readonly matches: ReadonlyArray<FileMatch>;
  readonly more: boolean;
}

/** The first of these that are on disk, as what they are now: git still lists a file that was deleted, and a submodule as a file. */
async function present(root: string, paths: ReadonlyArray<string>, limit: number): Promise<Found> {
  const matches: FileMatch[] = [];
  let next = 0;
  while (matches.length < limit && next < paths.length) {
    const batch = paths.slice(next, next + limit - matches.length);
    next += batch.length;
    const kinds = await Promise.all(batch.map((path) => kindOf(join(root, path))));
    batch.forEach((path, index) => {
      const kind = kinds[index];
      if (kind) matches.push({ path, kind });
    });
  }
  return { matches, more: next < paths.length };
}

async function kindOf(path: string): Promise<FileMatch["kind"] | undefined> {
  const found = await stat(path).catch(() => undefined);
  if (!found) return undefined;
  return found.isDirectory() ? "folder" : "file";
}

/** What to offer before anything is typed: the files changed last, then the folders at the top. */
async function latest(root: string, listing: Listing, limit: number): Promise<Found> {
  const top = listing.folders.filter((folder) => !folder.includes("/")).sort((a, b) => (a < b ? -1 : 1));
  const timed = await Promise.all(
    listing.files.slice(0, MAX_TIMED).map(async (path) => {
      const found = await stat(join(root, path)).catch(() => undefined);
      return found?.isFile() ? { path, at: found.mtimeMs } : undefined;
    }),
  );
  const files = timed.filter((file) => file !== undefined).sort((a, b) => b.at - a.at || (a.path < b.path ? -1 : 1));
  // Folders keep a third of the places, or more when there are few files.
  const folders = top.slice(0, Math.max(Math.floor(limit / 3), limit - files.length));
  const recent = files.slice(0, limit - folders.length);
  return {
    matches: [...recent.map(({ path }) => ({ path, kind: "file" as const })), ...folders.map((path) => ({ path, kind: "folder" as const }))],
    more: files.length + top.length > recent.length + folders.length,
  };
}
