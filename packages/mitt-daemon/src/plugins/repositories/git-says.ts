import { GitError } from "../../git/index.js";
import { cut } from "../../text.js";

/*
 * What git says while it talks to a host, in the words that matter to the
 * person: how far it is, and why it couldn't.
 */

export interface Step {
  /** "Downloading". */
  readonly step: string;
  /** How much of it is done, from 0 to 1. */
  readonly done: number;
}

/** `Receiving objects:  45% (450/1000), 1.20 MiB | 2.40 MiB/s` */
const PROGRESS = /^(Receiving objects|Resolving deltas|Updating files):\s+(\d+)%/;

export function stepIn(line: string): Step | undefined {
  const [, what, percent] = PROGRESS.exec(line) ?? [];
  return what ? { step: what === "Receiving objects" ? "Downloading" : "Unpacking", done: Number(percent) / 100 } : undefined;
}

/** Lines that say nothing of what is wrong. */
const ASIDE = /^(?:Cloning into |To |warning: |hint: |error: failed to push |remote: (?:Enumerating|Counting|Compressing|Total|Resolving) )/;

const LONGEST = 400;

/** Why git couldn't: what the host says of it, else the first thing git has to say, since the rest follows from that. */
export function reasonIn(complaint: string): string {
  const lines = complaint.split(/[\r\n]+/).map((line) => line.trim()).filter((line) => line && !ASIDE.test(line));
  const hosts = lines.filter((line) => line.startsWith("remote: ")).map((line) => line.slice("remote: ".length).trim()).filter((line) => /\w/.test(line));
  return cut((hosts.length ? hosts.join(" ") : (lines[0] ?? "")).replace(/^(?:ERROR|error|fatal): /, ""), LONGEST);
}

/** Why something with git failed, in words. */
export function reasonOf(error: unknown): string {
  if (error instanceof GitError) return reasonIn(error.result.stderr) || `exit code ${error.result.exitCode}`;
  if (error instanceof Error && error.name === "TimeoutError") return "it took too long";
  return error instanceof Error ? error.message : String(error);
}

/** Why a branch wasn't taken, as `git push --porcelain` says it: `!<tab>from:to<tab>[remote rejected] (why)`. */
const REFUSED = /^!\t[^\t]*\t\[(?:remote )?rejected\] \((.*)\)$/m;

export interface Refusal {
  readonly reason: string;
  /** The branch there isn't where it was thought to be. */
  readonly isElsewhere: boolean;
}

export function refusalOf(error: unknown): Refusal {
  const why = error instanceof GitError ? REFUSED.exec(error.result.stdout)?.[1] : undefined;
  if (why === "stale info") return { reason: why, isElsewhere: true };
  const said = error instanceof GitError ? reasonIn(error.result.stderr) : reasonOf(error);
  return { reason: said || why || reasonOf(error), isElsewhere: false };
}
