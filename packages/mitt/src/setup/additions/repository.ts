import { createHash } from "node:crypto";
import { mkdir, readdir, rm, stat, utimes } from "node:fs/promises";
import { join } from "node:path";
import { InvalidRequestError } from "mitt-daemon";
import { GitError, gitIn, nulFields, reasonOf, runGit, startGit, type Repository } from "mitt-daemon/git";
import { thisComputer } from "mitt-daemon/computer";
import { mittHome } from "../../state/paths.js";
import { titleOf, type GivenRepository } from "./given.js";
import type { FileKind, Tree, TreeFile } from "./tree.js";

/*
 * Repositories as git gives them, at one commit. Mitt keeps what it fetched
 * without ever checking it out, so none of its programs, hooks or filters
 * gets to run, and reads files from there by name.
 */

/** Where a folder is, with the commit found. */
export interface Found {
  readonly repository: string;
  readonly path: string;
  readonly ref?: string;
  readonly commit: string;
}

const LOOK_MS = 30_000;
const FETCH_MS = 3 * 60_000;
const MOST_LISTED = 64_000_000;
/** Kept this long after they were last read, so that adding what one just looked at fetches nothing again. */
const KEPT_MS = 24 * 60 * 60_000;

const COMMIT = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

/** Nothing of a repository's runs, and nothing of it is fetched but what is asked for. */
const SETTINGS = ["-c", "core.hooksPath=/dev/null", "-c", "submodule.recurse=false", "-c", "gc.auto=0", "-c", "maintenance.auto=false", "-c", "protocol.ext.allow=never"];
const QUIETLY = ["--quiet", "--no-tags", "--no-write-fetch-head", "--no-recurse-submodules"];

/** What git says when a repository isn't there, or isn't for whoever asks: hosts don't tell which. */
const NOT_THERE = /could not read Username|terminal prompts disabled|Authentication failed|[Rr]epository .*not found|does not appear to be a git repository|Permission denied/;

/** Why something with a repository failed, for the person who named it. */
function refusalOf(repository: string, error: unknown): InvalidRequestError {
  const title = titleOf(repository);
  if (error instanceof GitError && NOT_THERE.test(error.result.stderr)) return new InvalidRequestError(`There is no repository ${title}, or it isn't open to everyone and git can't sign in to it on this computer.`);
  return new InvalidRequestError(`${title} couldn't be read: ${reasonOf(error)}`);
}

/** Finds the commit a person means, and the folder. A name after `@` that is no branch or tag is the `name` of one thing in it. */
export async function locate({ repository, at, path = "" }: GivenRepository, signal: AbortSignal): Promise<{ readonly found: Found; readonly name?: string }> {
  const said = await listRefs(repository, at !== undefined, signal);
  const commitOf = (ref: string): string | undefined => (COMMIT.test(ref) ? ref : (said.get(`refs/heads/${ref}`) ?? said.get(`refs/tags/${ref}`)));
  const none = (ref: string) => new InvalidRequestError(`${titleOf(repository)} has no branch or tag called ${ref}.`);
  const join = (...parts: ReadonlyArray<string>) => parts.filter(Boolean).join("/");
  if (at === undefined || ("refOrName" in at && commitOf(at.refOrName) === undefined)) {
    const commit = said.get("HEAD");
    if (!commit) throw new InvalidRequestError(`There is nothing in ${titleOf(repository)} yet.`);
    return { found: { repository, path, commit }, ...(at ? { name: at.refOrName } : {}) };
  }
  if ("refAndPath" in at) {
    // `feature/x/skills/y`: the longest that is a branch or a tag is one.
    const parts = at.refAndPath.split("/").filter(Boolean);
    for (let count = parts.length; count > 0; count--) {
      const ref = parts.slice(0, count).join("/");
      const commit = commitOf(ref);
      if (commit) return { found: { repository, path: join(...parts.slice(count), path), ref, commit } };
    }
    throw none(parts[0] ?? "");
  }
  const ref = "ref" in at ? at.ref : at.refOrName;
  const commit = commitOf(ref);
  if (!commit) throw none(ref);
  return { found: { repository, path, ref, commit } };
}

/** The commits a repository's branches and tags are at, by their full names, and the one it shows first as `HEAD`. */
async function listRefs(repository: string, all: boolean, signal: AbortSignal): Promise<ReadonlyMap<string, string>> {
  try {
    const { stdout, exitCode, stderr } = await runGit([...SETTINGS, "ls-remote", "--quiet", "--", repository, "HEAD", ...(all ? ["refs/heads/*", "refs/tags/*"] : [])], {
      signal: AbortSignal.any([signal, AbortSignal.timeout(LOOK_MS)]),
      maxBytes: MOST_LISTED,
    });
    if (exitCode !== 0) throw new GitError(["ls-remote"], { exitCode, stdout, stderr, truncated: false });
    // A tag that says something of its own is followed by the commit it is on, as `v1^{}`.
    return new Map(stdout.split("\n").filter(Boolean).map((line) => line.split("\t") as [string, string]).map(([commit, name]) => [name.replace(/\^\{\}$/, ""), commit]));
  } catch (error) {
    signal.throwIfAborted();
    throw refusalOf(repository, error);
  }
}

const folderOfAll = (): string => join(mittHome(), "repositories");

/** One fetch at a time for each repository: two that begin at once would get in each other's way. */
const busy = new Map<string, Promise<unknown>>();

/** A repository's files at a commit. */
export class Snapshot implements Tree {
  private constructor(
    private readonly at: Repository,
    private readonly repository: string,
    readonly commit: string,
    readonly files: ReadonlyArray<TreeFile>,
    private readonly signal: AbortSignal,
  ) {}

  /** Fetches a commit, unless it is here already: only the names of its files, where the host can give those by themselves. */
  static async open({ repository, commit }: Pick<Found, "repository" | "commit">, signal: AbortSignal): Promise<Snapshot> {
    if (!COMMIT.test(commit)) throw new InvalidRequestError(`${JSON.stringify(commit)} isn't a commit.`);
    const root = join(folderOfAll(), `${createHash("sha256").update(repository).digest("hex").slice(0, 24)}.git`);
    const at: Repository = { computer: thisComputer, root, settings: SETTINGS };
    const opening = (busy.get(root) ?? Promise.resolve()).catch(() => undefined).then(() => Snapshot.fetch(at, repository, commit, signal));
    busy.set(root, opening);
    try {
      await opening;
      return new Snapshot(at, repository, commit, listed(await gitIn(at, ["ls-tree", "-r", "-z", "--full-tree", commit], { signal, maxBytes: MOST_LISTED })), signal);
    } finally {
      if (busy.get(root) === opening) busy.delete(root);
    }
  }

  private static async fetch(at: Repository, repository: string, commit: string, signal: AbortSignal): Promise<void> {
    await clearOld(at.root);
    await mkdir(at.root, { recursive: true, mode: 0o700 });
    await gitIn(at, ["init", "--quiet", "--bare", "--template=", at.root]);
    // As a clone that leaves out what it wasn't asked for says it of itself.
    for (const [name, value] of [["remote.origin.url", repository], ["remote.origin.promisor", "true"], ["remote.origin.partialclonefilter", "blob:none"], ["extensions.partialClone", "origin"], ["core.repositoryFormatVersion", "1"]] as const) {
      await gitIn(at, ["config", name, value]);
    }
    const here = await runGit(["-C", at.root, ...SETTINGS, "rev-parse", "--verify", "--quiet", `${commit}^{tree}`], { env: ALREADY_HERE });
    if (here.exitCode === 0) return;
    await gitIn(at, ["fetch", ...QUIETLY, "--depth=1", "--filter=blob:none", "origin", commit], { signal: AbortSignal.any([signal, AbortSignal.timeout(FETCH_MS)]) }).catch((error: unknown) => {
      signal.throwIfAborted();
      throw refusalOf(repository, error);
    });
  }

  /** What git calls a folder's contents: the same as long as nothing in it changes. */
  async treeOf(path: string): Promise<string | undefined> {
    const found = await runGit(["-C", this.at.root, ...SETTINGS, "rev-parse", "--verify", "--quiet", path ? `${this.commit}:${path}` : `${this.commit}^{tree}`], { env: ALREADY_HERE });
    return found.exitCode === 0 ? found.stdout.trim() : undefined;
  }

  /** Reads files, by what git calls their contents, and fetches those that aren't here yet all at once. */
  async read(files: ReadonlyArray<TreeFile>): Promise<ReadonlyMap<string, Buffer>> {
    const wanted = [...new Set(files.filter(({ kind }) => kind !== "submodule").map(({ oid }) => oid))];
    if (wanted.length === 0) return new Map();
    const here = await gitIn(this.at, ["cat-file", "--batch-check"], { input: `${wanted.join("\n")}\n`, env: ALREADY_HERE });
    const missing = here.split("\n").filter((line) => line.endsWith(" missing")).map((line) => line.split(" ")[0]!);
    if (missing.length > 0) {
      await gitIn(this.at, ["-c", "fetch.negotiationAlgorithm=noop", "fetch", ...QUIETLY, "--filter=blob:none", "--stdin", "origin"], {
        input: `${missing.join("\n")}\n`,
        signal: AbortSignal.any([this.signal, AbortSignal.timeout(FETCH_MS)]),
      }).catch((error: unknown) => {
        this.signal.throwIfAborted();
        throw refusalOf(this.repository, error);
      });
    }
    return contentsOf(this.at, wanted);
  }
}

/** Set for what only looks: whatever isn't here stays away. */
const ALREADY_HERE = { GIT_NO_LAZY_FETCH: "1" };

const KINDS: Readonly<Record<string, FileKind>> = { "100755": "program", "120000": "link", "160000": "submodule" };

/** `<mode> <type> <oid>\t<path>` */
function listed(output: string): TreeFile[] {
  return nulFields(output).map((line) => {
    const tab = line.indexOf("\t");
    const [mode, , oid] = line.slice(0, tab).split(" ");
    return { path: line.slice(tab + 1), kind: KINDS[mode!] ?? "file", oid: oid! };
  });
}

/** The bytes of these, as `cat-file --batch` gives them: a line that says how many, then those, then the end of the line. */
async function contentsOf({ root, settings = [] }: Repository, oids: ReadonlyArray<string>): Promise<ReadonlyMap<string, Buffer>> {
  const args = ["-C", root, ...settings, "cat-file", "--batch"];
  const git = await startGit(args, { env: ALREADY_HERE });
  const chunks: Buffer[] = [];
  git.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
  git.stderr.resume();
  git.stdin.end(`${oids.join("\n")}\n`);
  await git.exited;
  const output = Buffer.concat(chunks);
  const contents = new Map<string, Buffer>();
  for (let at = 0; at < output.length; ) {
    const end = output.indexOf(10, at);
    const [oid, type, size] = output.toString("latin1", at, end).split(" ");
    if (type === "missing" || size === undefined) throw new Error(`git has no ${oid}.`);
    contents.set(oid!, output.subarray(end + 1, end + 1 + Number(size)));
    at = end + 1 + Number(size) + 1;
  }
  return contents;
}

/** Drops the repositories nobody has read for a day, and marks this one as read. */
async function clearOld(reading: string): Promise<void> {
  const all = folderOfAll();
  const now = new Date();
  await utimes(reading, now, now).catch(() => undefined);
  for (const name of await readdir(all).catch(() => [])) {
    const folder = join(all, name);
    const read = await stat(folder).catch(() => undefined);
    if (read && folder !== reading && now.getTime() - read.mtimeMs > KEPT_MS) await rm(folder, { recursive: true, force: true });
  }
}
