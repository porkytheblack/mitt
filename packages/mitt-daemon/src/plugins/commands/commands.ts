import { rm } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { thisComputer, type Computer, type Process } from "../../computer/index.js";
import { InvalidRequestError, NotFoundError } from "../../errors.js";
import { InTurn } from "../../in-turn.js";
import type { Kept, PluginContext, Workspace } from "../../plugin.js";
import { byThread, Records } from "../../records.js";
import type { CommandEnd, CommandInfo, CommandRecord, StoppedBy, ThreadRecord } from "./command.js";
import { OutputLog } from "./log.js";
import { portsOf, stopLeftover } from "./programs.js";

/** What a command runs in and how many there may be. */
export interface CommandsOptions {
  /** This computer, as the threads' commands find it. */
  readonly computer?: Computer;
  /** What changes in the environment of commands, on whichever computer. */
  readonly env?: () => Readonly<Record<string, string | undefined>>;
  /** Commands a thread may have running at once. Default 6. */
  readonly most?: number;
  /**
   * One on a computer of the thread's own is stopped after this long with no
   * turn in its thread: nobody else can reach it, and it keeps that computer
   * awake. Default 30 minutes.
   */
  readonly elsewhereIdleMs?: number;
}

/** What a command printed, and how it stands. */
export interface CommandOutput {
  readonly command: CommandInfo;
  readonly output: string;
}

/** Ended ones a thread keeps, with what they printed. */
const MOST_ENDED = 10;
/** The most of its output in one answer, in bytes. */
const MOST_READ = 30_000;
/** While a command is this young it is looked at often: it may be about to listen. */
const YOUNG_MS = 60_000;
const LOOK_YOUNG_MS = 1_500;
const LOOK_MS = 20_000;

interface Running {
  readonly threadId: string;
  readonly id: string;
  readonly program: Process;
  readonly log: OutputLog;
  /** Resolves once how it ended is noted down. */
  readonly ended: Promise<void>;
  ports: ReadonlyArray<number>;
  by?: StoppedBy;
}

/** A command among all threads'. */
const keyOf = (threadId: string, id: string): string => `${threadId}/${id}`;

/**
 * The commands threads leave running. How each stands is in `threads/`, a
 * file a thread, and what it prints in `output/`, a folder a command.
 */
export class Commands {
  private readonly records: Records<ThreadRecord>;
  private readonly threads = new Map<string, ReadonlyArray<CommandRecord>>();
  private readonly running = new Map<string, Running>();
  private readonly starting = new InTurn();
  private readonly writing = new InTurn();
  private look?: NodeJS.Timeout;
  private stopping = false;

  constructor(
    private readonly context: PluginContext,
    private readonly options: CommandsOptions,
  ) {
    this.records = new Records<ThreadRecord>(join(context.home, "threads"), byThread);
  }

  /** Reads what there is, and sees to what a daemon that was killed left running. */
  async open(): Promise<void> {
    const threads = await this.records.all((threadId, error) => this.context.log(`the commands of ${threadId} can't be read: ${error.message}`));
    for (const { threadId, commands } of threads) {
      this.threads.set(threadId, commands);
      for (const { about: { id, startedAt }, group, ended } of commands) {
        if (ended) continue;
        if (group && (await stopLeftover(group, startedAt))) this.context.log(`stopped ${id} of ${threadId}, which an earlier daemon left running`);
        await this.change(threadId, id, { ended: { at: new Date().toISOString(), code: null, by: "daemon" } });
      }
    }
  }

  async close(): Promise<void> {
    this.stopping = true;
    clearTimeout(this.look);
    await this.stopWhere(() => true, "daemon");
  }

  /** Those of a thread, or of all, oldest first. */
  list(threadId?: string): CommandInfo[] {
    const threads = threadId === undefined ? [...this.threads.keys()] : [threadId];
    return threads.flatMap((id) => this.of(id).map((record) => this.info(id, record)));
  }

  /** Starts one in the thread's workspace. */
  async start(threadId: string, { command, description }: { readonly command: string; readonly description?: string }): Promise<CommandInfo> {
    const { workspace } = await this.context.thread(threadId);
    return this.starting.run(threadId, async () => {
      if (this.stopping) throw new InvalidRequestError("The daemon is stopping.");
      const { most = 6 } = this.options;
      if (this.of(threadId).filter(({ ended }) => !ended).length >= most) throw new InvalidRequestError(`${most} background commands are running already. Stop one first.`);
      const id = `bg${Math.max(0, ...this.of(threadId).map(({ about }) => Number(about.id.slice(2)))) + 1}`;
      await this.dropOldest(threadId);
      const dir = this.outputOf(threadId, id);
      await rm(dir, { recursive: true, force: true });
      const log = await OutputLog.open(dir);
      const program = await this.launch(workspace, command);
      const record: CommandRecord = {
        about: { id, command, ...(description ? { description } : {}), startedAt: new Date().toISOString(), ...(workspace.elsewhere ? { elsewhere: true } : {}) },
        ...(program.group ? { group: program.group } : {}),
        read: 0,
      };
      for (const output of [program.stdout, program.stderr]) output.setEncoding("utf8").on("data", (text: string) => log.add(text));
      const ended = program.exited.then(
        ({ code, signal, leftRunning }) => ({ code, ...(signal ? { signal } : {}), ...(leftRunning ? { leftRunning: true as const } : {}) }),
        (error: Error) => ({ code: null, problem: error.message }),
      );
      const running: Running = { threadId, id, program, log, ports: [], ended: ended.then((end) => this.end(threadId, id, end)) };
      this.running.set(keyOf(threadId, id), running);
      await this.keep(threadId, [...this.of(threadId), record]);
      this.tell(threadId, id);
      this.lookSoon();
      return this.info(threadId, record);
    });
  }

  /** What it printed since the agent last read, which it now has. With `waitMs` once it ended, or that long from now. */
  async read(threadId: string, id: string, { waitMs = 0, signal }: { readonly waitMs?: number; readonly signal?: AbortSignal } = {}): Promise<CommandOutput> {
    const { read } = this.find(threadId, id);
    const running = this.running.get(keyOf(threadId, id));
    if (running && waitMs > 0) await orAfter(running.ended, waitMs, signal);
    const log = await this.logOf(threadId, id);
    const { text, end } = await log.since(read, MOST_READ);
    // It may have ended while it was read.
    const { ended } = this.find(threadId, id);
    await this.change(threadId, id, { read: end, ...(ended ? { told: true } : {}) });
    return { command: this.info(threadId, this.find(threadId, id)), output: text };
  }

  /** The agent knows how these ended, whether it has read what they printed or not. */
  async told(threadId: string, ids: ReadonlyArray<string>): Promise<void> {
    await this.keep(threadId, this.of(threadId).map((record) => (record.ended && ids.includes(record.about.id) ? { ...record, told: true } : record)));
  }

  /** The end of what it printed. For whoever watches: what the agent has read stays as it is. */
  async tail(threadId: string, id: string): Promise<CommandOutput> {
    this.find(threadId, id);
    const { text } = await (await this.logOf(threadId, id)).tail(MOST_READ);
    return { command: this.info(threadId, this.find(threadId, id)), output: text };
  }

  /** Stops one, and all it started. Resolves once it has ended. */
  async stop(threadId: string, id: string, by: StoppedBy): Promise<CommandInfo> {
    this.find(threadId, id);
    await this.stopWhere((one) => one.threadId === threadId && one.id === id, by);
    return this.info(threadId, this.find(threadId, id));
  }

  /** Stops those of a thread. */
  async stopAll(threadId: string, by: StoppedBy): Promise<void> {
    await this.stopWhere((one) => one.threadId === threadId, by);
  }

  /** What a thread's commands printed. */
  keeps(threadId: string): Kept[] {
    return [{ path: join(this.context.home, "output", threadId) }];
  }

  /** The thread is gone: what it has running stops, and nothing is known of it any more. */
  async forget(threadId: string): Promise<void> {
    await this.stopAll(threadId, "daemon");
    this.threads.delete(threadId);
    await this.writing.run(threadId, () => this.records.remove(threadId));
  }

  /** Threads with something running on a computer of their own. */
  get elsewhere(): ReadonlySet<string> {
    return new Set([...this.running.values()].filter(({ program }) => !program.group).map(({ threadId }) => threadId));
  }

  // ── How it is done ─────────────────────────────────────────────────────────

  private async launch({ root, elsewhere }: Workspace, command: string): Promise<Process> {
    const computer = elsewhere ? await this.context.computerOf(root) : this.options.computer ?? thisComputer;
    return computer.start("bash", ["-c", command], { cwd: root, env: this.options.env?.() });
  }

  private async stopWhere(which: (running: Running) => boolean, by: StoppedBy): Promise<void> {
    await Promise.all(
      [...this.running.values()].filter(which).map((running) => {
        running.by ??= by;
        running.program.stop();
        return running.ended;
      }),
    );
  }

  private async end(threadId: string, id: string, how: Omit<CommandEnd, "at" | "by">): Promise<void> {
    const key = keyOf(threadId, id);
    const running = this.running.get(key);
    await running?.log.close();
    this.running.delete(key);
    await this.change(threadId, id, { ended: { at: new Date().toISOString(), ...how, ...(running?.by ? { by: running.by } : {}) } });
    this.tell(threadId, id);
  }

  private of(threadId: string): ReadonlyArray<CommandRecord> {
    return this.threads.get(threadId) ?? [];
  }

  private find(threadId: string, id: string): CommandRecord {
    const found = this.of(threadId).find(({ about }) => about.id === id);
    if (found) return found;
    const known = this.of(threadId).map(({ about }) => about.id);
    throw new NotFoundError(`No background command ${id}.${known.length ? ` There are: ${known.join(", ")}.` : ""}`);
  }

  private info(threadId: string, { about, ended, read, told }: CommandRecord): CommandInfo {
    const running = this.running.get(keyOf(threadId, about.id));
    return { threadId, ...about, ports: running?.ports ?? [], ...(ended ? { ended } : {}), unread: ended ? !told : running !== undefined && running.log.end > read };
  }

  private logOf(threadId: string, id: string): Promise<OutputLog> | OutputLog {
    return this.running.get(keyOf(threadId, id))?.log ?? OutputLog.open(this.outputOf(threadId, id));
  }

  private outputOf(threadId: string, id: string): string {
    return join(this.context.home, "output", threadId, id);
  }

  private async change(threadId: string, id: string, changes: Partial<CommandRecord>): Promise<void> {
    await this.keep(threadId, this.of(threadId).map((record) => (record.about.id === id ? { ...record, ...changes } : record)));
  }

  private async keep(threadId: string, commands: ReadonlyArray<CommandRecord>): Promise<void> {
    this.threads.set(threadId, commands);
    await this.writing.run(threadId, () => this.records.write({ threadId, commands: this.of(threadId) }));
  }

  /** Lets go of the ended ones a thread has too many of. */
  private async dropOldest(threadId: string): Promise<void> {
    const old = new Set(this.of(threadId).filter(({ ended }) => ended).slice(0, -MOST_ENDED));
    if (old.size === 0) return;
    await this.keep(threadId, this.of(threadId).filter((record) => !old.has(record)));
    await Promise.all([...old].map(({ about }) => rm(this.outputOf(threadId, about.id), { recursive: true, force: true })));
  }

  private tell(threadId: string, id: string): void {
    const record = this.of(threadId).find(({ about }) => about.id === id);
    if (record) this.context.emit({ type: "commands.changed", data: this.info(threadId, record), conversationId: threadId });
  }

  /** Looks what they listen on, often while one is young and now and then after that. */
  private lookSoon(): void {
    clearTimeout(this.look);
    if (this.stopping || this.running.size === 0) return;
    const youngest = Math.max(...this.list().filter(({ ended }) => !ended).map(({ startedAt }) => Date.parse(startedAt)));
    this.look = setTimeout(() => void this.lookNow().finally(() => this.lookSoon()), Date.now() - youngest < YOUNG_MS ? LOOK_YOUNG_MS : LOOK_MS).unref();
  }

  private async lookNow(): Promise<void> {
    const here = [...this.running.values()].filter(({ program }) => program.group);
    const ports = await portsOf(here.map(({ program }) => program.group!));
    for (const running of here) {
      const now = ports.get(running.program.group!) ?? [];
      if (now.join() === running.ports.join()) continue;
      running.ports = now;
      this.tell(running.threadId, running.id);
    }
  }
}

/** Waits until this is done, for a time at most, and only while somebody wants to know. */
async function orAfter(done: Promise<unknown>, ms: number, signal?: AbortSignal): Promise<void> {
  const over = new AbortController();
  const time = sleep(ms, undefined, { signal: signal ? AbortSignal.any([over.signal, signal]) : over.signal }).catch(() => undefined);
  await Promise.race([done, time]);
  over.abort();
}
