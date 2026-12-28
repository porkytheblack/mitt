import { posix } from "node:path";
import type { Computer } from "../../computer/index.js";
import { carryCommits, Comparison, gitIn, runGit, treeOfFiles, type ProjectRepo, type RefsAt } from "../../git/index.js";
import type { ThreadBranch } from "../../plugin.js";

/** The thread whose code it is. */
export interface CodeOf {
  readonly threadId: string;
  /** Its branch: `mitt/fix-login-3f9a`. */
  readonly branch: string;
  /** The commit it started from. */
  readonly base: string;
  /** The branch that was on, as a full ref, unless it was on none. */
  readonly baseBranch?: string;
  /** The folder of the repository in its machine. */
  readonly top: string;
}

/** What a thread has made of the code so far. */
export interface Progress {
  readonly branch: string;
  /** What `git merge` takes in the project to get every commit: the branch, or the last commit while the branch isn't there yet. */
  readonly revision: string;
  /** Commits on top of what it started from. */
  readonly commits: number;
  /** What it changes in all, committed or not. */
  readonly files: number;
  readonly added: number;
  readonly removed: number;
  /** Some of it isn't committed, and so isn't on the branch. */
  readonly uncommitted: boolean;
  /** Why the project's own copy of the branch hasn't got every commit, when it hasn't. */
  readonly behind?: string;
}

/** The commits that are kept of a thread, by the names of the refs that hold them. */
interface Kept {
  /** What it started from. */
  readonly base: string;
  /** Its last commit. */
  readonly head: string;
  /** A commit on top of that with what it hasn't committed, while there is anything. */
  readonly work?: string;
  /** Where its branch was last put. */
  readonly branch?: string;
}

/** Where a machine keeps them. */
const REFS_THERE = "refs/mitt/";

/** Most that is taken from a machine at once. */
const MOST_BYTES = 1024 ** 3;

const COMMIT = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

/** Who makes the commits that hold what isn't committed, which nobody sees, and the thread's own when the person's git doesn't know who they are. */
const NOBODY = { GIT_AUTHOR_NAME: "Mitt", GIT_AUTHOR_EMAIL: "mitt@localhost", GIT_COMMITTER_NAME: "Mitt", GIT_COMMITTER_EMAIL: "mitt@localhost" };

/**
 * A thread's code, which is in two places: the project's repository here, and
 * the machine the thread works in. What is here is what counts, so a machine
 * may go at any time: the next one starts from it.
 *
 * Here it is held by refs that no list of branches shows. Git never runs here
 * in a folder that a machine can write to, and what comes from one is looked
 * at as it arrives.
 */
export class ThreadCode {
  private readonly here: RefsAt;

  constructor(private readonly repo: ProjectRepo, private readonly thread: CodeOf) {
    this.here = { computer: repo.computer, root: repo.root, settings: repo.settings, refs: `refs/mitt/machines/${thread.threadId}/` };
  }

  /** Holds on to the commit the thread starts from. */
  async begin(): Promise<void> {
    const { base } = this.thread;
    await this.move([`update ${this.here.refs}base ${base}`, `update ${this.here.refs}head ${base}`]);
  }

  /** Puts the code into a machine that hasn't got it, just as it last came home. */
  async send(computer: Computer, signal: AbortSignal): Promise<void> {
    const { top, branch, base, baseBranch } = this.thread;
    const there: RefsAt = { computer, root: top, refs: REFS_THERE };
    const git = (...args: string[]) => gitIn(there, args, { signal });
    const kept = await this.kept();
    // What there is comes from an attempt that didn't get to its end.
    await computer.files.rm(top, { recursive: true, force: true });
    await computer.files.mkdir(top, { recursive: true });
    await git("init", "--quiet", `--object-format=${base.length === 64 ? "sha256" : "sha1"}`);
    await this.sendDepth(there);
    await carryCommits(this.here, there, { names: ["base", "head", ...(kept.work ? ["work"] : [])], signal });
    // Git makes no commit without knowing whose it is.
    for (const [name, nobody] of [["user.name", NOBODY.GIT_AUTHOR_NAME], ["user.email", NOBODY.GIT_AUTHOR_EMAIL]] as const) {
      await git("config", name, (await this.repo.config(name)) || nobody);
    }
    const origin = withoutSignIn((await this.repo.config("remote.origin.url")) ?? "");
    if (origin) await git("remote", "add", "origin", origin);
    await git("checkout", "--quiet", "-B", branch, `${REFS_THERE}head`);
    if (baseBranch) await git("update-ref", baseBranch, base);
    if (kept.work) {
      await git("read-tree", "-m", "-u", "HEAD", kept.work);
      await git("reset", "--quiet");
    }
  }

  /** Brings home what is new in the machine: the thread's commits, and what it hasn't committed. */
  async collect(computer: Computer, signal: AbortSignal): Promise<void> {
    const there: RefsAt = { computer, root: this.thread.top, refs: REFS_THERE };
    const kept = await this.kept();
    const found = await this.found(there, signal);
    if (found.head === kept.head && found.work === kept.work) return;

    const { refs } = this.here;
    const known = Object.values(kept) as string[];
    const commits = Object.entries(found) as Array<[string, string]>;
    const held = commits.map(([name, commit]) => `update ${REFS_THERE}${name} ${commit}\n`).join("");
    await gitIn(there, ["update-ref", "--stdin"], { input: held, signal });
    const news = await gitIn(there, ["rev-list", "--max-count=1", "--ignore-missing", ...commits.map(([, commit]) => commit), "--not", ...known], { signal });
    const arrival = `${refs}arrived/`;
    if (news.trim()) {
      await carryCommits(there, { ...this.here, refs: arrival }, { names: commits.map(([name]) => name), known, inspect: true, maxBytes: MOST_BYTES, signal });
    }
    for (const [, commit] of commits) {
      // One that is here already has to be the thread's: a machine could name any.
      const holders = await this.repo.git(["for-each-ref", "--count=1", `--contains=${commit}`, refs]);
      if (!holders.trim()) throw new Error("The sandbox names a commit that it didn't send.");
    }
    const arrived = await this.refsBelow(arrival);
    await this.move([
      ...commits.map(([name, commit]) => `update ${refs}${name} ${commit}`),
      ...(kept.work && !found.work ? [`delete ${refs}work`] : []),
      ...[...arrived.keys()].map((name) => `delete ${arrival}${name}`),
    ]);
  }

  /** Puts the thread's branch in the project where the thread is, once it has commits, unless that would be in someone's way. */
  async land(): Promise<void> {
    const kept = await this.kept();
    const branch = `refs/heads/${this.thread.branch}`;
    const at = await this.repo.commitOf(branch);
    if (at === undefined && kept.head === kept.base) return;
    if (at === kept.head || (await this.obstacle(kept, at))) return;
    // Only from where it was seen: whoever moves it in the meantime was first.
    await this.move([`update ${branch} ${kept.head} ${at ?? "0".repeat(kept.head.length)}`, `update ${this.here.refs}branch ${kept.head}`]);
  }

  /** The thread's last commit, and whether it has work that it hasn't committed. */
  async last(): Promise<Pick<ThreadBranch, "commit" | "uncommitted">> {
    const { head, work } = await this.kept();
    return { commit: head, uncommitted: work !== undefined };
  }

  async progress(): Promise<Progress> {
    const kept = await this.kept();
    const { base, head, work } = kept;
    const commits = await this.repo.git(["rev-list", "--count", `${base}..${head}`]);
    const changes = await this.repo.git(["diff", "--no-ext-diff", "--shortstat", base, work ?? head]);
    const count = (what: RegExp) => Number(what.exec(changes)?.[1] ?? 0);
    const { branch } = this.thread;
    const at = await this.repo.commitOf(`refs/heads/${branch}`);
    const behind = await this.obstacle(kept, at);
    return {
      branch,
      revision: at === head ? branch : head.slice(0, 12),
      commits: Number(commits.trim()),
      files: count(/(\d+) files? changed/),
      added: count(/(\d+) insertions?/),
      removed: count(/(\d+) deletions?/),
      uncommitted: work !== undefined,
      ...(behind ? { behind } : {}),
    };
  }

  /** What the thread changes in all, committed or not. */
  async changes(): Promise<Comparison> {
    const { base, head, work } = await this.kept();
    return this.repo.compare(base, work ?? head);
  }

  /** Lets go of it all, but for a branch that holds work: says why that stays. */
  async forget(): Promise<string | undefined> {
    const names = [...(await this.refsBelow(this.here.refs)).keys()];
    if (names.length > 0) await this.move(names.map((name) => `delete ${this.here.refs}${name}`));
    return this.repo.settleBranch(this.thread);
  }

  /** What is in the way of putting the thread's branch, which is `at` a commit, where the thread is. */
  private async obstacle({ head, branch: last }: Kept, at: string | undefined): Promise<string | undefined> {
    if (at === undefined || at === head) return undefined;
    const { branch } = this.thread;
    if (at !== last && !(await this.repo.contains(head, at))) return `${branch} has commits in the project that this session doesn't have`;
    if ((await this.repo.worktrees()).branches.has(`refs/heads/${branch}`)) return `${branch} is checked out in the project`;
    return undefined;
  }

  /** The commits a machine is at. The one with what isn't committed is made there, and is the same one while nothing changes. */
  private async found(there: RefsAt, signal: AbortSignal): Promise<Pick<Kept, "head" | "work">> {
    const { computer, root: top, refs } = there;
    // A branch without a commit on it has none to start from but the last one that came home.
    const about = (commit: string) => runGit(["-C", top, "show", "--no-patch", "--no-show-signature", "--format=%H %T %ct", commit], { computer, signal });
    const last = await about("HEAD").then((result) => (result.exitCode === 0 ? result : about(`${refs}head`)));
    const [head = "", tree, time] = last.stdout.trim().split(" ");
    if (last.exitCode !== 0 || !COMMIT.test(head)) throw new Error(`The repository in ${top} can't be read: ${last.stderr.trim() || "its last commit isn't known"}`);

    // An index of its own, so that what the thread has staged stays as it is. It starts as a copy: git needn't read every file again.
    const index = posix.join(top, ".git", "mitt-index");
    const git = (args: ReadonlyArray<string>, { input, env }: { input?: string; env?: Record<string, string> } = {}) =>
      gitIn(there, args, { input, signal, env: { ...env, GIT_INDEX_FILE: index } });
    if (!(await copied(computer, posix.join(top, ".git", "index"), index))) await git(["read-tree", head]);
    const files = await treeOfFiles({ computer, top, git });
    if (files.tree === tree) return { head };
    const date = `@${Number(time) || 0} +0000`;
    const work = await git(["commit-tree", files.tree, "-p", head, "-m", "Not committed yet"], { env: { ...NOBODY, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
    if (!COMMIT.test(work.trim())) throw new Error(`The repository in ${top} can't be read.`);
    return { head, work: work.trim() };
  }

  /** A project that was cloned without its whole history has a list of where that ends, which goes along. */
  private async sendDepth(there: RefsAt): Promise<void> {
    if ((await this.repo.git(["rev-parse", "--is-shallow-repository"])).trim() !== "true") return;
    const list = (await this.repo.git(["rev-parse", "--path-format=absolute", "--git-path", "shallow"])).replace(/\n$/, "");
    await there.computer.files.writeFile(posix.join(there.root, ".git", "shallow"), await this.repo.computer.files.readFile(list));
  }

  private async kept(): Promise<Kept> {
    const { base, head, work, branch } = Object.fromEntries(await this.refsBelow(this.here.refs));
    if (!base || !head) throw new Error(`${this.repo.root} no longer has the commits of this session.`);
    return { base, head, ...(work ? { work } : {}), ...(branch ? { branch } : {}) };
  }

  /** The commits of the project's refs in a folder of them, by the rest of their names. */
  private async refsBelow(folder: string): Promise<Map<string, string>> {
    const lines = (await this.repo.git(["for-each-ref", "--format=%(refname) %(objectname)", folder])).split("\n").filter(Boolean);
    return new Map(lines.map((line) => line.slice(folder.length).split(" ") as [string, string]));
  }

  /** Changes several of the project's refs at once, or none of them. */
  private async move(changes: ReadonlyArray<string>): Promise<void> {
    await this.repo.git(["update-ref", "--stdin"], { input: changes.map((change) => `${change}\n`).join("") });
  }
}

async function copied(computer: Computer, from: string, to: string): Promise<boolean> {
  const copy = await computer.start("cp", ["-f", from, to]);
  copy.stdout.resume();
  copy.stderr.resume();
  return (await copy.exited).code === 0;
}

/** A repository's address as it may leave this computer: without a name or password that opens it, and only one that leads somewhere from there. */
export function withoutSignIn(address: string): string | undefined {
  // `git@github.com:owner/name.git`, which has no place for a password.
  if (/^[\w.-]+@[\w.-]+:./.test(address)) return address;
  try {
    const url = new URL(address);
    if (url.protocol !== "https:" && url.protocol !== "http:" && url.protocol !== "ssh:") return undefined;
    if (url.protocol !== "ssh:") url.username = "";
    url.password = url.search = url.hash = "";
    return url.href;
  } catch {
    return undefined;
  }
}
