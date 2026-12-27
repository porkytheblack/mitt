import { randomUUID } from "node:crypto";
import { posix } from "node:path";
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
  /** Looks at each object as it arrives: when what comes from the other side is anyone's word. */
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
    const strict = inspect ? ["-c", "fetch.fsckObjects=true"] : [];
    const quietly = ["--quiet", "--no-tags", "--no-prune", "--no-write-fetch-head", "--no-auto-maintenance", "--no-recurse-submodules"];
    await gitIn(to, ["-c", "protocol.file.allow=always", ...strict, "fetch", ...quietly, file, `+${from.refs}*:${to.refs}*`], { signal });
  } finally {
    bundle.stop();
    await to.computer.files.rm(file, { force: true }).catch(() => undefined);
  }
}
