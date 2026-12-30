import type { Computer } from "mitt-daemon/computer";
import { READ_ONLY, runGit } from "mitt-daemon/git";

/** How the code in a folder stands, as git has it. */
export interface CodeAt {
  readonly branch?: string;
  readonly commit?: string;
  /** Files changed since that commit, or in none yet. */
  readonly uncommitted: number;
  /** Commits that are on no remote. */
  readonly unpushed: number;
  /** Its repository's page on the web, when its remote has one. */
  readonly remote?: string;
}

/** Hosts whose pages are where git is reached with ssh too. */
const PAGES: ReadonlySet<string> = new Set(["github.com", "gitlab.com", "bitbucket.org", "codeberg.org"]);

/** What git says of a folder; undefined where it isn't in a repository. */
export async function codeAt(computer: Computer, folder: string, signal?: AbortSignal): Promise<CodeAt | undefined> {
  const ask = async (...args: ReadonlyArray<string>): Promise<string | undefined> => {
    const { exitCode, stdout } = await runGit([...READ_ONLY, ...args], { computer, cwd: folder, signal });
    return exitCode === 0 ? stdout.trim() : undefined;
  };
  if ((await ask("rev-parse", "--is-inside-work-tree")) !== "true") return undefined;
  const [commit, branch, changed] = await Promise.all([ask("rev-parse", "--verify", "--quiet", "HEAD"), ask("branch", "--show-current"), ask("status", "--porcelain", "--untracked-files=normal")]);
  const named = branch ? await ask("config", "--get", `branch.${branch}.remote`) : undefined;
  const [address, unpushed] = await Promise.all([ask("remote", "get-url", named || "origin"), commit ? ask("rev-list", "--count", "HEAD", "--not", "--remotes") : undefined]);
  const remote = address && pageOf(address);
  return {
    ...(branch ? { branch } : {}),
    ...(commit ? { commit } : {}),
    uncommitted: changed ? changed.split("\n").length : 0,
    unpushed: Number(unpushed ?? 0),
    ...(remote ? { remote } : {}),
  };
}

/** Where a repository's page is, by the address git reaches it at: without a name, a password or a port that only git uses. */
export function pageOf(address: string): string | undefined {
  const [, sshHost, sshPath] = /^(?:ssh:\/\/)?(?:[\w.-]+@)([\w.-]+)(?::\d+(?=\/))?[:/]\/?(.+)$/.exec(address) ?? [];
  if (sshHost && sshPath) return PAGES.has(sshHost.toLowerCase()) ? `https://${sshHost.toLowerCase()}/${bare(sshPath)}` : undefined;
  if (!/^https?:\/\//i.test(address) || !URL.canParse(address)) return undefined;
  const { protocol, host, pathname } = new URL(address);
  return `${protocol}//${host}${bare(pathname)}`;
}

const bare = (path: string): string => path.replace(/\/+$/, "").replace(/\.git$/, "");
