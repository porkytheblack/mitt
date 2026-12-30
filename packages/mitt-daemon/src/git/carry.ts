import { randomUUID } from "node:crypto";
import { posix } from "node:path";
import { pipeline } from "node:stream/promises";
import { complaintOf, writeFrom } from "../computer/index.js";
import { gitIn, startGit, type Repository } from "./run.js";

/** The refs of a repository below one of their folders, such as `refs/mitt/`. */
export interface RefsAt extends Repository {
  readonly refs: string;
}

export interface Cargo {
  /** Names of refs, the same on both sides. */
  readonly names: ReadonlyArray<string>;
  /** Commits the other side has already: only what is new to it goes. One that isn't known on this side is passed over. */
  readonly known?: ReadonlyArray<string>;
  /** Looks at each object before any is kept: when what comes from the other side is anyone's word. */
  readonly inspect?: boolean;
  /** Past this it isn't taken. */
  readonly maxBytes?: number;
  readonly signal?: AbortSignal;
}

/**
 * Takes commits from one repository to another, with neither knowing where
 * the other is. The refs called `names` below `from.refs` arrive below
 * `to.refs`; one whose commits are all known there doesn't, and git complains
 * when that is so for every one.
 */
export async function carryCommits(from: RefsAt, to: RefsAt, { names, known = [], inspect = false, maxBytes, signal }: Cargo): Promise<void> {
  const file = posix.join(to.computer.tmp, `mitt-${randomUUID()}.bundle`);
  const commits = ["--ignore-missing", ...names.map((name) => from.refs + name), ...(known.length > 0 ? ["--not", ...known] : [])];
  const bundle = await startGit(["-C", from.root, ...(from.settings ?? []), "bundle", "create", "-", ...commits], { computer: from.computer });
  bundle.stdin.end();
  const complaint = complaintOf(bundle);
  try {
    const [{ code }] = await Promise.all([bundle.exited, writeFrom(bundle.stdout, to.computer, file, { maxBytes, signal })]);
    if (code !== 0) throw new Error(`git bundle failed: ${complaint() || `exit code ${code}`}`);
    // The fetch finds it all there then, and has only the refs to see to.
    if (inspect) await unpackSound(to, file, signal);
    const quietly = ["--quiet", "--no-tags", "--no-prune", "--no-write-fetch-head", "--no-auto-maintenance", "--no-recurse-submodules"];
    await gitIn(to, ["-c", "protocol.file.allow=always", "fetch", ...quietly, file, `+${from.refs}*:${to.refs}*`], { signal });
  } finally {
    bundle.stop();
    await to.computer.files.rm(file, { force: true }).catch(() => undefined);
  }
}

/**
 * Unpacks a bundle in a repository, which keeps none of it when an object in
 * it isn't sound. A fetch can be told to look too (`fetch.fsckObjects`), but
 * when it fetches from a bundle, git 2.43 and others of its time don't, and
 * don't say so.
 */
async function unpackSound(to: Repository, file: string, signal?: AbortSignal): Promise<void> {
  const { computer, root, settings = [] } = to;
  // Not told where that is, it looks for it below the folder it runs in, and makes a new one there.
  const repository = (await gitIn(to, ["rev-parse", "--absolute-git-dir"], { signal })).trimEnd();
  const unpacking = await startGit(["-C", root, `--git-dir=${repository}`, ...settings, "index-pack", "--stdin", "--fix-thin", "--strict"], { computer });
  unpacking.stdout.resume();
  const complaint = complaintOf(unpacking);
  try {
    const reader = await computer.start("cat", [file]);
    reader.stderr.resume();
    // Git stops reading once something is wrong, and is the one to say what.
    const read = pipeline(reader.stdout, packOf, unpacking.stdin, { signal }).catch(() => reader.stop());
    const [{ code }] = await Promise.all([unpacking.exited, read]);
    signal?.throwIfAborted();
    if (code !== 0) throw new Error(`git index-pack failed: ${complaint() || `exit code ${code}`}`);
  } finally {
    unpacking.stop();
  }
}

/** What follows the heading of a bundle, which ends with the first empty line. */
async function* packOf(bundle: AsyncIterable<Buffer>): AsyncGenerator<Buffer> {
  let before: Buffer | undefined = Buffer.alloc(0);
  for await (const chunk of bundle) {
    if (!before) {
      yield chunk;
      continue;
    }
    const read: Buffer = Buffer.concat([before, chunk]);
    const end = read.indexOf("\n\n");
    // The empty line may be cut in two.
    before = end < 0 ? read.subarray(-1) : undefined;
    if (end >= 0) yield read.subarray(end + 2);
  }
}
