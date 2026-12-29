import { randomUUID } from "node:crypto";
import { lstat, mkdir, realpath, rename, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { InvalidRequestError } from "../../errors.js";
import { GitError, ProjectRepo, reasonIn, reasonOf, startGit, stepIn, type Step } from "../../git/index.js";
import { InTurn } from "../../in-turn.js";
import { pathKey } from "../../names.js";
import type { Kept, PluginContext } from "../../plugin.js";
import { Records } from "../../records.js";
import type { HostedRepository, RepositoryHost } from "./host.js";

/** A repository of a host. */
export interface Named {
  readonly host: RepositoryHost;
  readonly id: string;
}

/** One name for a repository, however its letters are written: hosts don't tell them apart. */
export const nameKey = ({ host, id }: Named): string => `${host.name}:${id.toLowerCase()}`;

/** A copy of a repository that the daemon made. */
interface CopyRecord {
  readonly root: string;
  readonly host: string;
  readonly id: string;
  /** The folder it is put together in, until all of it is there. */
  readonly draft?: string;
  readonly createdAt: string;
}

/** The folder of a repository, and whether a copy was made for it. */
export interface Brought {
  readonly root: string;
  readonly copied: boolean;
}

/** A repository that someone chose, while it is on its way. */
interface Coming {
  readonly brought: Promise<Brought>;
  readonly stop: (why: Error) => void;
}

/** How long a new thread waits for what is new at the host. */
const FETCH_MS = 30_000;

/**
 * The repositories of hosts that are on this computer: folders of the
 * person's, and copies the daemon made when they chose one that wasn't here.
 * Their own folders are left as they are. A copy is brought to where its host
 * is each time a thread begins in it.
 */
export class Checkouts {
  /** By `nameKey`. They go on when whoever asked for them has gone: a large one takes longer than a page stays open. */
  private readonly coming = new Map<string, Coming>();
  /** One look at a time for what is new in a folder's repository. */
  private readonly asking = new InTurn();
  /** One change to a folder's files at a time. */
  private readonly changing = new InTurn();
  /** The folders that turns work in, by run. */
  private readonly atWork = new Map<string, string>();

  private constructor(
    private readonly context: PluginContext,
    private readonly hosts: ReadonlyArray<RepositoryHost>,
    private readonly folder: () => Promise<string>,
    private readonly copies: Records<CopyRecord>,
    /** An empty folder, used as the hooks path. */
    private readonly hooks: string,
  ) {}

  static async open(context: PluginContext, hosts: ReadonlyArray<RepositoryHost>, folder: () => Promise<string>): Promise<Checkouts> {
    const hooks = join(context.home, "no-hooks");
    await mkdir(hooks, { recursive: true });
    const copies = new Records<CopyRecord>(join(context.home, "copies"), ({ root }) => pathKey(root));
    const checkouts = new Checkouts(context, hosts, folder, copies, hooks);
    await checkouts.clearDrafts();
    return checkouts;
  }

  repo(root: string): ProjectRepo {
    return new ProjectRepo(root, this.hooks);
  }

  /** The repository a project's folder is of, when a host has it. */
  async nameOf(root: string): Promise<Named | undefined> {
    const address = await this.repo(root).config("remote.origin.url");
    for (const host of address ? this.hosts : []) {
      const id = host.idOf(address!);
      if (id) return { host, id };
    }
    return undefined;
  }

  /** The folders of the repositories that are here, by `nameKey`. */
  async here(): Promise<ReadonlyMap<string, string>> {
    const copies = (await this.copies.all()).filter(({ draft }) => !draft).map(({ root }) => root);
    // A copy comes first: it is what there is at the host.
    const roots = [...new Set([...copies, ...(await this.context.projects())])];
    const checkouts = (await Promise.all(roots.map((root) => this.checkoutAt(root)))).filter((checkout) => checkout !== undefined);
    // Then a repository itself, before a worktree of it.
    const ranked = [...checkouts.filter(({ isWhole }) => isWhole), ...checkouts.filter(({ isWhole }) => !isWhole)];
    return new Map(ranked.reverse().map(({ key, root }) => [key, root]));
  }

  /** What a folder is the top of. A worktree has a file where the repository itself has a folder. */
  private async checkoutAt(root: string): Promise<{ readonly key: string; readonly root: string; readonly isWhole: boolean } | undefined> {
    const git = await lstat(join(root, ".git")).catch(() => undefined);
    const name = git && (await this.nameOf(root));
    return name && { key: nameKey(name), root, isWhole: git.isDirectory() };
  }

  /** The folder of a repository, copied from its host first when it isn't here. Whoever asks while it is on its way gets the same. */
  async bring(host: RepositoryHost, repository: HostedRepository, tell: (step: Step) => void): Promise<Brought> {
    const key = nameKey({ host, id: repository.id });
    const known = this.coming.get(key);
    if (known) return { ...(await known.brought), copied: false };
    const stopping = new AbortController();
    const brought = this.find(host, repository, stopping.signal, tell).finally(() => this.coming.delete(key));
    this.coming.set(key, { brought, stop: (why) => stopping.abort(why) });
    return brought;
  }

  /** Stops the copying of a repository, if it is on its way, and leaves nothing of it. */
  async giveUp(name: Named): Promise<void> {
    await gone(this.coming.get(nameKey(name)), new InvalidRequestError(`${name.id} is no longer copied: that was stopped.`));
  }

  /** Stops all copying. */
  async stop(): Promise<void> {
    await Promise.all([...this.coming.values()].map((coming) => gone(coming, new Error("The daemon is stopping."))));
  }

  private async find(host: RepositoryHost, repository: HostedRepository, signal: AbortSignal, tell: (step: Step) => void): Promise<Brought> {
    const key = nameKey({ host, id: repository.id });
    const known = (await this.here()).get(key);
    if (known) return { root: known, copied: false };
    const place = await this.placeFor(repository.id);
    const there = (await isThere(place)) ? await this.nameOf(place) : undefined;
    if (there && nameKey(there) === key) return { root: place, copied: false };
    return { root: await this.copy(host, repository, await freeName(place), signal, tell), copied: true };
  }

  /**
   * Brings a copy to where its host is, before a thread begins in it. Returns
   * what whoever begins it should know of what it starts from; nothing for a
   * folder that isn't a copy.
   */
  async freshen(root: string): Promise<string | undefined> {
    const copy = await this.copies.read(pathKey(root));
    const host = this.hosts.find(({ name }) => name === copy?.host);
    if (!host) return undefined;
    const repo = this.repo(root);
    const branch = (await repo.head()).baseBranch?.replace(/^refs\/heads\//, "");
    if (!branch) return undefined;
    try {
      const fetch = [...(await host.gitSettings()), "fetch", "--quiet", "--no-recurse-submodules", "origin"];
      await this.asking.run(root, () => repo.git(fetch, { signal: AbortSignal.timeout(FETCH_MS) }));
    } catch (error) {
      return `Starts from ${branch} as it was here last. What is new on ${host.title} couldn't be fetched: ${reasonOf(error)}`;
    }
    return this.changing.run(root, async () => {
      const [here, there] = [await repo.commitOf("HEAD"), await repo.commitOf("@{upstream}")];
      if (!here || !there) return undefined;
      if (here !== there) {
        if (await repo.contains(here, there)) return undefined;
        const isTaken = !this.isAtWork(root) && (await repo.git(["merge", "--quiet", "--ff-only", there]).then(() => true, () => false));
        if (!isTaken) return `Starts from the last commit in ${root}. There are newer ones on ${host.title}, but that folder has work of its own.`;
      }
      return `Starts from the latest ${branch} on ${host.title}.`;
    });
  }

  /** The folder of a copy that was made here, and what in it its host hasn't got. None for a folder of the person's. */
  async keeps(root: string): Promise<Kept[]> {
    const copy = await this.copies.read(pathKey(root));
    if (!copy || copy.draft) return [];
    const unsaved = await this.onlyIn(root).catch(() => undefined);
    return [{ path: copy.root, ...(unsaved ? { unsaved } : {}) }];
  }

  /** A copy is about to be deleted. */
  async forget(root: string): Promise<void> {
    await this.copies.remove(pathKey(root));
  }

  private async onlyIn(root: string): Promise<string | undefined> {
    const repo = this.repo(root);
    if ((await repo.git(["status", "--porcelain", "--untracked-files=normal"])).trim()) return "changes that aren't committed";
    return (await repo.git(["log", "--branches", "--not", "--remotes", "--max-count=1", "--format=%H"])).trim() ? "commits that weren't sent" : undefined;
  }

  /** A turn begins that works in a folder itself: nothing is changed there until it has ended. */
  async turnStarted(runId: string, root: string): Promise<void> {
    await this.changing.run(root, async () => void this.atWork.set(runId, root));
  }

  turnEnded(runId: string): void {
    this.atWork.delete(runId);
  }

  private isAtWork(root: string): boolean {
    return [...this.atWork.values()].includes(root);
  }

  /** Where a copy of a repository goes: `<folder>/acme/shop`, as the disk has it. */
  private async placeFor(id: string): Promise<string> {
    const parts = id.split("/");
    if (parts.length < 2 || !parts.every((part) => /^[\w.-]+$/.test(part) && !/^\.+$/.test(part))) throw new InvalidRequestError(`"${id}" isn't the name of a repository.`);
    const place = join(await this.folder(), ...parts);
    await mkdir(dirname(place), { recursive: true });
    return join(await realpath(dirname(place)), basename(place));
  }

  private async copy(host: RepositoryHost, { id, address }: HostedRepository, root: string, signal: AbortSignal, tell: (step: Step) => void): Promise<string> {
    const draft = `${root}.${randomUUID().slice(0, 8)}.part`;
    const record: CopyRecord = { root, host: host.name, id, createdAt: new Date().toISOString() };
    await this.copies.write({ ...record, draft });
    try {
      await clone(address, draft, [...this.repo(root).settings, ...(await host.gitSettings())], signal, tell);
      await rename(draft, root);
      await this.copies.write(record);
      return root;
    } catch (error) {
      await this.drop({ ...record, draft });
      throw error;
    }
  }

  /** Removes what is left of copies that were cut off. */
  private async clearDrafts(): Promise<void> {
    for (const copy of await this.copies.all((_key, error) => this.context.log(`What is remembered of a copy can't be read: ${error.message}`))) if (copy.draft) await this.drop(copy);
  }

  private async drop({ root, draft }: CopyRecord): Promise<void> {
    if (draft) await rm(draft, { recursive: true, force: true });
    await this.copies.remove(pathKey(root));
  }
}

/** Stops what is on its way, and waits until nothing of it is left. */
async function gone(coming: Coming | undefined, why: Error): Promise<void> {
  coming?.stop(why);
  await coming?.brought.catch(() => undefined);
}

const isThere = (path: string): Promise<boolean> => lstat(path).then(() => true, () => false);

/** A path that nothing is at yet: `shop`, or `shop-2` when there is something else by that name. */
async function freeName(path: string): Promise<string> {
  for (let n = 1; ; n++) {
    const free = n === 1 ? path : `${path}-${n}`;
    if (!(await isThere(free))) return free;
  }
}

/** Copies a repository, and tells how far it is. */
async function clone(address: string, folder: string, settings: ReadonlyArray<string>, signal: AbortSignal, tell: (step: Step) => void): Promise<void> {
  const args = [...settings, "clone", "--progress", "--", address, folder];
  const git = await startGit(args);
  git.stdin.end();
  git.stdout.resume();
  if (signal.aborted) git.stop();
  signal.addEventListener("abort", git.stop, { once: true });
  let complaint = "";
  let line = "";
  git.stderr.setEncoding("utf8");
  git.stderr.on("data", (chunk: string) => {
    const lines = (line + chunk).split(/[\r\n]/);
    line = lines.pop()!;
    for (const said of lines) {
      const step = stepIn(said);
      if (step) tell(step);
      else complaint += `${said}\n`;
    }
  });
  try {
    const { code } = await git.exited;
    signal.throwIfAborted();
    if (code !== 0) throw new Error(reasonIn(complaint + line) || new GitError(args, { exitCode: code, stdout: "", stderr: "", truncated: false }).message);
  } finally {
    signal.removeEventListener("abort", git.stop);
  }
}
