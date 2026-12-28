import { mkdir, realpath } from "node:fs/promises";
import { basename, join, posix, resolve } from "node:path";
import { computerOf, handsCommand, type Computer, type Process } from "../../computer/index.js";
import { InvalidRequestError, NotFoundError } from "../../errors.js";
import { folderName, freeBranch, namesFor, ProjectRepo, slugify, type Diff, type FileChange } from "../../git/index.js";
import { InTurn } from "../../in-turn.js";
import type { PluginContext, ProvisionedWorkspace, ProvisionRequest, ThreadBranch } from "../../plugin.js";
import { byThread, Records } from "../../records.js";
import { ThreadCode, type Progress } from "./code.js";
import { Pool, type PoolLimits } from "./pool.js";
import { MachineGoneError, type MachineProvider } from "./provider.js";

export interface MachineLimits extends PoolLimits {
  /** How long one that sleeps is kept. The code is safe here; whatever else was in it goes with it. */
  readonly keepMs: number;
}

export interface MachinesOptions {
  /** Where machines can come from. A new thread's are from the first that has any to give. */
  readonly providers: ReadonlyArray<MachineProvider>;
  /** What holds for a provider's machines. Read each time, since the person may change it while the daemon runs. */
  limits(provider: string): Promise<MachineLimits>;
}

/**
 * `none`: it has none yet, or none any more, and gets one when it needs it.
 * `waiting`: as many as may be are awake, and all of them work.
 */
export type MachineState = "none" | "waiting" | "starting" | "awake" | "asleep";

/** What clients see of a thread's machine. */
export interface MachineInfo {
  readonly threadId: string;
  readonly projectRoot: string;
  readonly root: string;
  /** Where it comes from: "Docker". */
  readonly where: string;
  readonly state: MachineState;
  /** What is going on while it starts. */
  readonly step?: string;
  /** Why what was done in it couldn't be brought home. The machine stays until it can. */
  readonly unsaved?: string;
  readonly usedAt: string;
}

/** A thread's machine, and what the thread has made of the code: what the thread's own state has as `machine`, and what is said of it as a turn ends. */
export type ThreadMachine = MachineInfo & ThreadProgress;
export type ThreadProgress = Progress & Pick<MachineInfo, "unsaved">;

/** A place machines come from, as whoever chooses one sees it. */
export interface MachineSource {
  readonly name: string;
  readonly title: string;
  /** Why it has none to give now, when that is so. */
  readonly whyNot?: string;
  readonly awake: number;
  readonly atOnce: number;
}

interface RememberedMachine {
  readonly id: string;
  /** That the code is in it. */
  readonly filled: boolean;
  /** That it was worked in since it last went to sleep in good order, so it may hold what isn't here. */
  readonly ahead?: boolean;
}

/** What is remembered of a thread that works in a machine. */
interface MachineRecord {
  readonly threadId: string;
  readonly projectRoot: string;
  /** What its machine is called, and its folder there. No other thread's is. */
  readonly name: string;
  /** The folder of the repository in the machine. */
  readonly top: string;
  /** Where the thread works: `top`, or the project's own folder inside it when the project is part of a larger repository. */
  readonly root: string;
  readonly branch: string;
  readonly base: string;
  readonly baseBranch?: string;
  readonly provider: string;
  readonly machine?: RememberedMachine;
  readonly unsaved?: string;
  readonly createdAt: string;
  readonly usedAt: string;
}

/** A provider, and which of its machines are awake. */
interface Source {
  readonly provider: MachineProvider;
  readonly pool: Pool;
  /** That the machines there are were compared with the ones remembered here. */
  compared?: Promise<void>;
}

/** The kind of workspace a thread gets here: a sandbox is what a machine is to whoever works in it. */
const KIND = "sandbox";

/** Shown with every new one, since the person may expect their work in progress there. */
const NOTE = "Starts from the last commit: uncommitted changes in the project aren't in it.";

/** How long bringing the code home may take before it is given up, and how long while the daemon stops. */
const COLLECT_MS = 5 * 60_000;
const LAST_COLLECT_MS = 20_000;
/** How often machines that have slept for long are looked for. */
const TIDY_MS = 60 * 60_000;

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Threads that work in machines of their own. A machine is made when its
 * thread first needs it, sleeps while nobody does, and is removed when that
 * has lasted. The thread outlives it: its code comes home after every turn,
 * and the next machine starts from there.
 */
export class Machines {
  private readonly threads = new Map<string, MachineRecord>();
  private readonly sources: ReadonlyArray<Source>;
  /** What each machine is doing now, where that is known. */
  private readonly now = new Map<string, { readonly state: MachineState; readonly step?: string }>();
  /** The hands that are open, by thread. */
  private readonly lines = new Map<string, Set<Process>>();
  /** The run of each thread that is in the middle of a turn. */
  private readonly working = new Map<string, string>();
  /** One change to a thread's record, or to its commits here, after another. */
  private readonly lanes = new InTurn();
  private readonly stopping = new AbortController();
  /** A thread whose record can't be read may still have a machine. */
  private unreadable = false;
  private tidying: NodeJS.Timeout | undefined;

  private constructor(
    private readonly context: PluginContext,
    private readonly options: MachinesOptions,
    private readonly records: Records<MachineRecord>,
    /** An empty folder, used as the hooks path. */
    private readonly hooks: string,
  ) {
    this.sources = options.providers.map((provider) => {
      const source: Source = {
        provider,
        pool: new Pool({ sleep: (threadId) => this.putToSleep(source, threadId), waits: (threadId) => this.tell(threadId, "waiting") }),
      };
      return source;
    });
  }

  static async open(context: PluginContext, options: MachinesOptions): Promise<Machines> {
    await mkdir(context.home, { recursive: true });
    const home = await realpath(context.home);
    const hooks = join(home, "no-hooks");
    await mkdir(hooks, { recursive: true });
    const machines = new Machines(context, options, new Records<MachineRecord>(join(home, "threads"), byThread), hooks);
    await machines.recall();
    return machines;
  }

  /** Gives the thread a place of its own in a machine. The machine itself is made when someone first works in it. */
  async provision(request: ProvisionRequest): Promise<ProvisionedWorkspace | undefined> {
    if (request.kind !== KIND) return undefined;
    const threadId = folderName(request.threadId);
    const known = this.threads.get(threadId);
    if (known) return this.provisioned(known);
    const projectRoot = resolve(request.project.projectRoot);
    const repo = this.repo(projectRoot);
    const { base, baseBranch, prefix } = await repo.head();
    const { provider } = await this.sourceWithMachines();
    const taken = new Set([...this.threads.values()].map((record) => record.name));
    const name = namesFor(slugify(basename(projectRoot)) || "project", threadId).find((candidate) => !taken.has(candidate));
    if (!name) throw new Error("Every name for this thread's machine is taken already.");
    const top = posix.join(provider.folder, name);
    const now = new Date().toISOString();
    const record: MachineRecord = {
      threadId,
      projectRoot,
      name,
      top,
      root: posix.join(top, prefix),
      branch: await freeBranch(repo, request.title, threadId),
      base,
      ...(baseBranch ? { baseBranch } : {}),
      provider: provider.name,
      createdAt: now,
      usedAt: now,
    };
    await this.codeOf(record).begin();
    await this.records.write(record);
    this.threads.set(threadId, record);
    return this.provisioned(record);
  }

  /** Starts hands in the machine of the thread whose root this is, after waking it or making it one. */
  async hands(root: string, signal: AbortSignal): Promise<Process | undefined> {
    const threadId = this.recordAt(root)?.threadId;
    if (!threadId) return undefined;
    const source = this.sourceOf(threadId);
    const until = AbortSignal.any([signal, this.stopping.signal]);
    try {
      await this.compared(source);
      source.pool.limits = await this.options.limits(source.provider.name);
      const leave = await source.pool.use(threadId, () => this.wake(source, threadId, until), until);
      try {
        const machine = this.machineOf(threadId);
        await this.change(threadId, { usedAt: new Date().toISOString(), machine: { ...machine, ahead: true } });
        this.tell(threadId, "awake");
        const hands = await source.provider.run(machine.id, handsCommand());
        this.keepLine(threadId, hands, leave);
        return hands;
      } catch (error) {
        leave();
        throw error;
      }
    } catch (error) {
      if (!source.pool.isAwake(threadId)) this.tell(threadId, this.threads.get(threadId)?.machine ? "asleep" : "none");
      until.throwIfAborted();
      // The provider knows best what is wrong when it has nothing to give at all.
      throw new Error((await source.provider.whyNot().catch(() => undefined)) ?? messageOf(error), { cause: error });
    }
  }

  turnStarted(threadId: string, runId: string): void {
    if (this.threads.has(threadId)) this.working.set(threadId, runId);
  }

  /** Brings home what the turn did, and says what the thread has made of the code so far. */
  async turnEnded(threadId: string): Promise<ThreadProgress | undefined> {
    this.working.delete(threadId);
    if (!this.threads.has(threadId)) return undefined;
    const source = this.sourceOf(threadId);
    // One that went to sleep in the meantime was asked for its code before that.
    const leave = await source.pool.keep(threadId);
    if (leave) await this.bringHome(source, threadId).finally(leave);
    return this.progress(threadId);
  }

  async progress(threadId: string): Promise<ThreadProgress> {
    const record = this.recordOf(threadId);
    const progress = await this.codeOf(record).progress();
    return { ...progress, ...(record.unsaved ? { unsaved: record.unsaved } : {}) };
  }

  /** The commits of the thread whose root this is, as they last came home. */
  async branchOf(root: string): Promise<ThreadBranch | undefined> {
    const record = this.recordAt(root);
    if (!record) return undefined;
    const { branch, base, baseBranch } = record;
    return { branch, commit: await this.codeOf(record).head(), base, ...(baseBranch ? { baseBranch } : {}) };
  }

  /** The files a thread has changed since it started, committed or not. */
  async changes(threadId: string): Promise<FileChange[]> {
    return (await this.codeOf(this.recordOf(threadId)).changes()).files();
  }

  /** The unified diff of all that, or of one file. */
  async diff(threadId: string, path: string | undefined, signal: AbortSignal): Promise<Diff> {
    return (await this.codeOf(this.recordOf(threadId)).changes()).diff(path, signal);
  }

  has(threadId: string): boolean {
    return this.threads.has(threadId);
  }

  info(threadId: string): MachineInfo {
    const { projectRoot, root, machine, provider, unsaved, usedAt } = this.recordOf(threadId);
    const { state = machine ? "asleep" : "none", step } = this.now.get(threadId) ?? {};
    const where = this.sources.find((source) => source.provider.name === provider)?.provider.title ?? provider;
    return { threadId, projectRoot, root, where, state, ...(step ? { step } : {}), ...(unsaved ? { unsaved } : {}), usedAt };
  }

  list(projectRoot?: string): MachineInfo[] {
    const records = [...this.threads.values()].filter((record) => projectRoot === undefined || record.projectRoot === projectRoot);
    return records.map((record) => this.info(record.threadId)).sort((a, b) => b.usedAt.localeCompare(a.usedAt));
  }

  /** Where machines can come from, and whether they do. */
  sourcesNow(): Promise<MachineSource[]> {
    return Promise.all(
      this.sources.map(async ({ provider, pool }) => {
        const [whyNot, { atOnce }] = await Promise.all([provider.whyNot(), this.options.limits(provider.name)]);
        return { name: provider.name, title: provider.title, ...(whyNot ? { whyNot } : {}), awake: pool.awake, atOnce };
      }),
    );
  }

  /** Puts a thread's machine to sleep now, unless the thread works. */
  async rest(threadId: string): Promise<MachineInfo> {
    const source = this.sourceOf(threadId);
    await this.endLines(threadId);
    if (!(await source.pool.rest(threadId))) throw new InvalidRequestError("Its session has just begun to use it.");
    return this.info(threadId);
  }

  /** Removes a thread's machine. The thread stays, and gets another when it needs one. With `force` also when its code couldn't be brought home. */
  async remove(threadId: string, { force = false } = {}): Promise<MachineInfo> {
    const source = this.sourceOf(threadId);
    await this.compared(source);
    await this.rest(threadId);
    if (!force) await this.rescue(source, threadId);
    const { unsaved } = this.recordOf(threadId);
    if (unsaved && !force) throw new InvalidRequestError(`Not all of its code could be brought home, so it would be lost: ${unsaved}`);
    if (!(await source.pool.retire(threadId, () => this.discard(source, threadId)))) throw new InvalidRequestError("Its session has just begun to use it.");
    return this.info(threadId);
  }

  /** The thread is gone: its machine goes too, and so does its branch unless that holds work. */
  async release(root: string): Promise<void> {
    const record = this.recordAt(root);
    if (!record) return;
    const { threadId, projectRoot, branch } = record;
    this.working.delete(threadId);
    // When it can't be removed now it is once its provider is there again, since nobody remembers it then.
    await this.remove(threadId, { force: true }).catch((error) => this.context.log(`Couldn't remove the machine of ${threadId}: ${messageOf(error)}`));
    if (await this.repo(projectRoot).exists()) {
      const kept = await this.codeOf(record).forget();
      if (kept) this.context.log(`Kept branch ${branch}: ${kept}.`);
    }
    await this.lanes.run(threadId, async () => {
      this.threads.delete(threadId);
      this.now.delete(threadId);
      await this.records.remove(threadId);
    });
  }

  /** Puts every machine to sleep. */
  async stop(): Promise<void> {
    clearInterval(this.tidying);
    this.stopping.abort(new Error("The daemon is stopping."));
    await Promise.all(this.sources.map((source) => source.pool.stop()));
  }

  /** Reads what is remembered, and looks what became of it. */
  private async recall(): Promise<void> {
    const records = await this.records.all((threadId, error) => {
      this.unreadable = true;
      this.context.log(`What is remembered of the machine of ${threadId} can't be read: ${error.message}`);
    });
    for (const record of records) this.threads.set(record.threadId, record);
    // Nobody waits for it: one that isn't there now is asked again when it is needed.
    void this.tidy();
    this.tidying = setInterval(() => void this.tidy(), TIDY_MS).unref();
  }

  /** Compares the machines there are with the ones that are remembered. Comes before anything else that is done with a provider's. */
  private compared(source: Source): Promise<void> {
    source.compared ??= this.compare(source).catch((error) => {
      source.compared = undefined;
      throw error;
    });
    return source.compared;
  }

  private async compare({ provider, pool }: Source): Promise<void> {
    pool.limits = await this.options.limits(provider.name);
    const there = new Map((await provider.list()).map((machine) => [machine.id, machine]));
    for (const { threadId, machine, provider: name } of [...this.threads.values()]) {
      if (!machine || name !== provider.name) continue;
      const found = there.get(machine.id);
      there.delete(machine.id);
      if (!found) await this.change(threadId, { machine: undefined });
      else if (found.awake) {
        pool.found(threadId);
        this.tell(threadId, "awake");
      }
    }
    if (this.unreadable) return;
    for (const id of there.keys()) await provider.remove(id);
  }

  /** Removes machines that have slept for long. */
  private async tidy(): Promise<void> {
    for (const source of this.sources) {
      try {
        if (await source.provider.whyNot()) continue;
        await this.compared(source);
        const { keepMs } = await this.options.limits(source.provider.name);
        for (const { threadId, machine, unsaved, usedAt, provider } of [...this.threads.values()]) {
          const isOld = Date.now() - Date.parse(usedAt) > keepMs;
          if (!isOld || !machine || unsaved || provider !== source.provider.name || source.pool.isAwake(threadId)) continue;
          await this.rescue(source, threadId);
          if (!this.recordOf(threadId).unsaved) await source.pool.retire(threadId, () => this.discard(source, threadId));
        }
      } catch (error) {
        this.context.log(`Couldn't tidy up ${source.provider.title}'s machines: ${messageOf(error)}`);
      }
    }
  }

  /** Sees to it that the thread's machine is there, awake, and has the code in it. */
  private async wake(source: Source, threadId: string, signal: AbortSignal): Promise<void> {
    const { provider } = source;
    const { name, root, machine } = this.recordOf(threadId);
    if (this.now.get(threadId)?.state !== "awake") this.tell(threadId, "starting");
    if (machine) {
      const isThere = await provider.wake(machine.id).then(
        () => true,
        (error) => {
          if (error instanceof MachineGoneError) return false;
          throw error;
        },
      );
      if (isThere && machine.filled) return;
      if (!isThere) await this.change(threadId, { machine: undefined });
    }
    if (!this.recordOf(threadId).machine) {
      const id = await provider.make(name, { signal, step: (what) => this.tell(threadId, "starting", what) });
      await this.change(threadId, { machine: { id, filled: false } });
    }
    this.tell(threadId, "starting", "Copying the code");
    const { id } = this.machineOf(threadId);
    await this.inside(source, id, async (computer) => {
      await this.codeOf(this.recordOf(threadId)).send(computer, signal);
      // It may hold nothing that is committed yet.
      await computer.files.mkdir(root, { recursive: true });
    });
    await this.change(threadId, { machine: { id, filled: true } });
  }

  private async putToSleep(source: Source, threadId: string): Promise<void> {
    const { machine } = this.recordOf(threadId);
    if (!machine) return;
    if (machine.filled && (await this.bringHome(source, threadId))) await this.change(threadId, { machine: { ...machine, ahead: false } });
    try {
      await source.provider.sleep(machine.id);
    } finally {
      this.tell(threadId, "asleep");
    }
  }

  /** Has a machine that sleeps bring home what it holds, if it went to sleep without doing so, as when this computer went off. */
  private async rescue({ provider, pool }: Source, threadId: string): Promise<void> {
    const { machine } = this.recordOf(threadId);
    if (!machine?.ahead || pool.isAwake(threadId)) return;
    try {
      const leave = await pool.use(threadId, () => provider.wake(machine.id), this.stopping.signal);
      leave();
      await pool.rest(threadId);
    } catch (error) {
      // One that is gone has nothing to bring home any more.
      if (!(error instanceof MachineGoneError)) throw error;
    }
  }

  private async discard({ provider }: Source, threadId: string): Promise<void> {
    const { machine } = this.recordOf(threadId);
    if (machine) await provider.remove(machine.id);
    await this.change(threadId, { machine: undefined, unsaved: undefined });
    this.tell(threadId, "none");
  }

  /** Brings the code home from a machine that is awake. Gives false when that failed: the thread's record says why, and the machine stays. */
  private async bringHome(source: Source, threadId: string): Promise<boolean> {
    const code = this.codeOf(this.recordOf(threadId));
    const limit = AbortSignal.timeout(this.stopping.signal.aborted ? LAST_COLLECT_MS : COLLECT_MS);
    const failed = await this.lanes
      .run(`code of ${threadId}`, () => this.inside(source, this.machineOf(threadId).id, (computer) => code.collect(computer, limit)))
      .then(() => undefined, messageOf);
    if (failed) this.context.log(`Couldn't bring home the code of ${threadId}: ${failed}`);
    await this.change(threadId, { unsaved: failed });
    if (!failed) await code.land().catch((error) => this.context.log(`Couldn't move ${this.recordOf(threadId).branch}: ${messageOf(error)}`));
    return !failed;
  }

  /** Works in a machine that is awake, over a line of its own. */
  private async inside<T>({ provider }: Source, id: string, work: (computer: Computer) => Promise<T>): Promise<T> {
    const computer = await computerOf(await provider.run(id, handsCommand()));
    try {
      return await work(computer);
    } finally {
      computer.close();
    }
  }

  private keepLine(threadId: string, hands: Process, leave: () => void): void {
    const lines = this.lines.get(threadId) ?? new Set();
    this.lines.set(threadId, lines.add(hands));
    const over = () => {
      lines.delete(hands);
      if (lines.size === 0) this.lines.delete(threadId);
      leave();
    };
    hands.exited.then(over, over);
  }

  /** Ends the lines to a thread's machine that are only kept in case they are needed again. */
  private async endLines(threadId: string): Promise<void> {
    if (this.working.has(threadId)) throw new InvalidRequestError("Its session is at work in it. Stop that first.");
    const lines = [...(this.lines.get(threadId) ?? [])];
    for (const line of lines) line.stop();
    await Promise.allSettled(lines.map((line) => line.exited));
  }

  private tell(threadId: string, state: MachineState, step?: string): void {
    const before = this.now.get(threadId);
    if (!this.threads.has(threadId) || (before?.state === state && before.step === step)) return;
    this.now.set(threadId, { state, step });
    // Whoever follows a turn hears of its machine as a part of it.
    const runId = this.working.get(threadId);
    this.context.emit({ type: "machines.changed", data: this.info(threadId), conversationId: threadId, ...(runId ? { runId } : {}) });
  }

  private change(threadId: string, change: Partial<MachineRecord>): Promise<void> {
    return this.lanes.run(threadId, async () => {
      const record = this.threads.get(threadId);
      if (!record) return;
      const changed = { ...record, ...change };
      await this.records.write(changed);
      this.threads.set(threadId, changed);
    });
  }

  private recordAt(root: string): MachineRecord | undefined {
    return [...this.threads.values()].find((record) => record.root === root);
  }

  private recordOf(threadId: string): MachineRecord {
    const record = this.threads.get(threadId);
    if (!record) throw new NotFoundError("This session doesn't work in a sandbox.");
    return record;
  }

  private machineOf(threadId: string): RememberedMachine {
    const { machine } = this.recordOf(threadId);
    if (!machine) throw new Error("The session has no machine.");
    return machine;
  }

  private sourceOf(threadId: string): Source {
    const { provider } = this.recordOf(threadId);
    const source = this.sources.find((candidate) => candidate.provider.name === provider);
    if (!source) throw new InvalidRequestError(`This session's sandbox comes from "${provider}", which isn't set up any more.`);
    return source;
  }

  private async sourceWithMachines(): Promise<Source> {
    const reasons: string[] = [];
    for (const source of this.sources) {
      const whyNot = await source.provider.whyNot();
      if (!whyNot) return source;
      reasons.push(whyNot);
    }
    throw new InvalidRequestError(reasons.join(" ") || "No place is set up that sandboxes could come from.");
  }

  private provisioned({ root, branch, base, provider }: MachineRecord): ProvisionedWorkspace {
    const where = this.sources.find((source) => source.provider.name === provider)?.provider.title;
    return { root, detail: { branch, base, ...(where ? { where } : {}), note: NOTE } };
  }

  private codeOf(record: MachineRecord): ThreadCode {
    return new ThreadCode(this.repo(record.projectRoot), record);
  }

  private repo(projectRoot: string): ProjectRepo {
    return new ProjectRepo(projectRoot, this.hooks);
  }
}
