import { join } from "node:path";
import { InvalidRequestError } from "../../errors.js";
import { nulFields } from "../../git/index.js";
import { InTurn } from "../../in-turn.js";
import type { PluginContext, ThreadBranch } from "../../plugin.js";
import { byThread, Records } from "../../records.js";
import type { Checkouts, Named } from "./checkouts.js";
import { refusalOf } from "./git-says.js";
import type { PullRequest } from "./host.js";

/** A thread's branch at the host of its repository, as clients see it. */
export interface ThreadRepository {
  readonly threadId: string;
  /** Which host: "github". */
  readonly host: string;
  /** What people call it: "GitHub". */
  readonly where: string;
  /** The repository there: "acme/shop". */
  readonly id: string;
  readonly branch: string;
  /** How many commits the thread has made. */
  readonly commits: number;
  /** How many of them aren't there yet. */
  readonly unpushed: number;
  /** Whether it has work that it hasn't committed, which can't be sent. */
  readonly uncommitted: boolean;
  /** When the branch was last sent there, and its page. */
  readonly pushed?: { readonly at: string; readonly url: string };
  /** The last pull request for it. */
  readonly pull?: PullRequest;
}

/** What a pull request for a thread's branch could say. */
export interface Draft {
  /** The branch it would be taken into. */
  readonly base: string;
  readonly title: string;
  readonly body: string;
}

interface BranchRecord {
  readonly threadId: string;
  /** Its last commit that was sent. */
  readonly pushed?: { readonly commit: string; readonly at: string };
  readonly pull?: PullRequest;
}

/** A thread that has commits of its own in a repository of a host. */
interface Sendable extends ThreadBranch, Named {
  readonly projectRoot: string;
  readonly title?: string;
}

/** Most commits whose messages a draft is made of. */
const MOST_COMMITS = 50;
/** What became of a pull request isn't asked for again before this. */
const LOOK_AGAIN_MS = 15_000;
const LOOK_MS = 20_000;

/**
 * Threads' branches at the hosts of their repositories. They go there only
 * when the person says so. The branch is the thread's, so it follows when the
 * thread rewrites its commits, but nothing that someone else put there is
 * ever lost.
 */
export class Branches {
  /** One thing at a time for a thread. */
  private readonly lanes = new InTurn();
  private readonly looked = new Map<string, number>();
  private readonly records: Records<BranchRecord>;

  constructor(
    private readonly context: PluginContext,
    private readonly checkouts: Checkouts,
  ) {
    this.records = new Records(join(context.home, "threads"), byThread);
  }

  /** How a thread's branch stands. What became of its pull request is asked for meanwhile, and told once that is known. */
  async state(threadId: string): Promise<ThreadRepository | null> {
    const thread = await this.find(threadId);
    if (typeof thread === "string") return null;
    const record = await this.recordOf(threadId);
    if (record.pushed && Date.now() - (this.looked.get(threadId) ?? 0) > LOOK_AGAIN_MS) {
      this.looked.set(threadId, Date.now());
      void this.look(threadId, thread).catch((error: Error) => this.context.log(`Couldn't look for the pull request of ${thread.branch}: ${error.message}`));
    }
    return this.described(thread, record);
  }

  /** Sends the thread's commits to its branch at the host. */
  push(threadId: string, signal: AbortSignal): Promise<ThreadRepository> {
    return this.lanes.run(threadId, async () => this.sent(threadId, await this.need(threadId), signal));
  }

  /** What a pull request for the thread's branch could say, from what its commits say. */
  async draft(threadId: string, signal: AbortSignal): Promise<Draft> {
    const thread = await this.need(threadId);
    const { host, id, base, commit, baseBranch, projectRoot, branch, title } = thread;
    const from = baseBranch?.replace(/^refs\/heads\//, "");
    const isThere = from !== undefined && (await host.hasBranch(id, from, signal));
    const target = isThere ? from : (await host.find(id, signal))?.defaultBranch;
    if (!target) throw new InvalidRequestError(`${host.title} has no ${id} that whoever is signed in there may see.`);
    const log = await this.checkouts.repo(projectRoot).git(["log", "-z", "--reverse", `--max-count=${MOST_COMMITS}`, "--format=%B", `${base}..${commit}`], { signal });
    const messages = nulFields(log).map((message) => /^\s*(.*)\n*([^]*?)\s*$/.exec(message)!.slice(1) as [string, string]);
    const [only, ...others] = messages;
    if (only && others.length === 0) return { base: target, title: only[0], body: only[1] };
    return { base: target, title: title ?? only?.[0] ?? branch, body: messages.map(([subject]) => `- ${subject}`).join("\n") };
  }

  /** Sends what is new, and opens a pull request for the branch unless one is open. */
  propose(threadId: string, { title, body, draft }: { readonly title: string; readonly body: string; readonly draft: boolean }, signal: AbortSignal): Promise<ThreadRepository> {
    return this.lanes.run(threadId, async () => {
      const thread = await this.need(threadId);
      const { base } = await this.draft(threadId, signal);
      await this.sent(threadId, thread, signal);
      const { host, id, branch } = thread;
      const last = await host.pullRequest(id, branch, signal);
      const isOpen = last?.state === "open" || last?.state === "draft";
      const pull = isOpen ? last : await host.propose(id, { branch, base, title, body, draft }, signal);
      return this.remember(thread, { ...(await this.recordOf(threadId)), pull });
    });
  }

  async forget(threadId: string): Promise<void> {
    this.looked.delete(threadId);
    await this.lanes.run(threadId, () => this.records.remove(threadId));
  }

  /** Asks what became of the pull request, which goes on without this computer. */
  private async look(threadId: string, thread: Sendable): Promise<void> {
    const pull = await thread.host.pullRequest(thread.id, thread.branch, AbortSignal.timeout(LOOK_MS));
    await this.lanes.run(threadId, async () => {
      const record = await this.recordOf(threadId);
      if (pull && JSON.stringify(pull) !== JSON.stringify(record.pull)) await this.remember(thread, { ...record, pull });
    });
  }

  private async sent(threadId: string, thread: Sendable, signal: AbortSignal): Promise<ThreadRepository> {
    const { commit, base } = thread;
    if (commit === base) throw new InvalidRequestError("This session has no commits yet, so there is nothing to push.");
    const record = await this.recordOf(threadId);
    if (record.pushed?.commit === commit) return this.described(thread, record);
    await this.send(thread, record.pushed?.commit, signal);
    return this.remember(thread, { ...record, pushed: { commit, at: new Date().toISOString() } });
  }

  /** Puts the branch there at the thread's last commit, unless it has commits of someone else's. `last` is where it was left. */
  private async send({ host, projectRoot, branch, commit }: Sendable, last: string | undefined, signal: AbortSignal): Promise<void> {
    const repo = this.checkouts.repo(projectRoot);
    const settings = await host.gitSettings();
    const ref = `refs/heads/${branch}`;
    /** Only from where it is expected to be: whoever moved it in the meantime was first. */
    const push = (expected: string) =>
      repo
        .git([...settings, "push", "--porcelain", "--no-follow-tags", "--recurse-submodules=no", `--force-with-lease=${ref}:${expected}`, "origin", `${commit}:${ref}`], { signal })
        .then(() => undefined, (error: unknown) => {
          signal.throwIfAborted();
          return refusalOf(error);
        });
    const refused = await push(last ?? "");
    if (!refused) return;
    const theirs = new InvalidRequestError(`${branch} has commits on ${host.title} that this session doesn't have, so nothing was pushed.`);
    if (!refused.isElsewhere) throw new InvalidRequestError(`It couldn't be pushed: ${refused.reason}`);
    const there = (await repo.git([...settings, "ls-remote", "origin", ref], { signal })).split("\t")[0]!.trim();
    // It may be gone, or have only what this has too.
    if (there && !((await repo.resolves(there)) && (await repo.contains(commit, there)))) throw theirs;
    const again = await push(there);
    if (again) throw again.isElsewhere ? theirs : new InvalidRequestError(`It couldn't be pushed: ${again.reason}`);
  }

  private async remember(thread: Sendable, record: BranchRecord): Promise<ThreadRepository> {
    await this.records.write(record);
    const state = await this.described(thread, record);
    this.context.emit({ type: "repositories.changed", data: state, conversationId: record.threadId });
    return state;
  }

  private async described({ host, id, branch, base, commit, uncommitted, projectRoot }: Sendable, { threadId, pushed, pull }: BranchRecord): Promise<ThreadRepository> {
    const repo = this.checkouts.repo(projectRoot);
    const since = async (from: string) => Number((await repo.git(["rev-list", "--count", `${from}..${commit}`])).trim());
    const commits = await since(base);
    return {
      threadId,
      host: host.name,
      where: host.title,
      id,
      branch,
      commits,
      unpushed: pushed && (await repo.resolves(pushed.commit)) ? await since(pushed.commit) : commits,
      uncommitted,
      ...(pushed ? { pushed: { at: pushed.at, url: host.branchUrl(id, branch) } } : {}),
      ...(pull ? { pull } : {}),
    };
  }

  private async recordOf(threadId: string): Promise<BranchRecord> {
    return (await this.records.read(threadId)) ?? { threadId };
  }

  private async need(threadId: string): Promise<Sendable> {
    const thread = await this.find(threadId);
    if (typeof thread === "string") throw new InvalidRequestError(thread);
    return thread;
  }

  /** The thread, or why there is nothing of it to send. */
  private async find(threadId: string): Promise<Sendable | string> {
    const { workspace, title } = await this.context.thread(threadId);
    const branch = await this.context.branchOf(workspace);
    if (!branch) return "This session works in the project's own folder, so it has no branch of its own.";
    const name = await this.checkouts.nameOf(workspace.projectRoot);
    if (!name) return "This project comes from no host that Mitt knows, so there is nowhere to send its branch.";
    return { ...branch, ...name, projectRoot: workspace.projectRoot, ...(title ? { title } : {}) };
  }
}
