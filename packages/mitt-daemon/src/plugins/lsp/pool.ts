import type { PluginContext } from "../../plugin.js";
import type { ResolvedServer } from "./config.js";
import { describeExit, LspSession, type SessionExit } from "./session.js";

/** A crashed server restarts on next use at most this many times in the window, then is left alone. */
const MAX_RESTARTS = 3;
const RESTART_WINDOW_MS = 5 * 60_000;

/** What `lsp.status` reports about a running server. */
export interface RunningServer {
  readonly name: string;
  readonly root: string;
  readonly pid: number;
  /** ISO 8601. */
  readonly startedAt: string;
  /** ISO 8601. */
  readonly lastUsedAt: string;
}

export interface PoolOptions {
  readonly idleMs: number;
  readonly log: PluginContext["log"];
  readonly emit: PluginContext["emit"];
}

export interface UseOptions {
  /** Start the server when it isn't running. Default true; false only reaches a server already up. */
  readonly start?: boolean;
}

/** One server for one root: the session running now, if any, and what happened to earlier ones. */
interface Slot {
  readonly key: string;
  readonly server: ResolvedServer;
  readonly root: string;
  session?: LspSession;
  starting?: Promise<LspSession | undefined>;
  /** Operations in progress. The idle clock only runs at zero. */
  busy: number;
  lastUsedAt: number;
  idleTimer?: NodeJS.Timeout;
  /** The last session crashed or failed to start, so the next start is a restart. */
  crashed: boolean;
  /** When each restart still inside the window happened. */
  restarts: number[];
  /** Out of restarts: not started again until the slot is stopped. */
  gaveUp: boolean;
}

/**
 * The running language servers: one process per server and workspace root,
 * started on first use, shut down once idle, restarted after a crash within
 * a budget so a server that dies on every file doesn't respawn forever.
 */
export class ServerPool {
  private readonly slots = new Map<string, Slot>();
  /** Idle servers shutting down, which `stopAll` waits for too. */
  private readonly retiring = new Set<Promise<void>>();
  /** Set by `stopAll`: work still in flight then mustn't start servers no one will stop. */
  private stopped = false;

  constructor(private readonly options: PoolOptions) {}

  /** Runs `work` with the session for (server, root), starting it if needed. Undefined when there is none to use. */
  async use<T>(
    server: ResolvedServer,
    root: string,
    work: (session: LspSession) => Promise<T>,
    options: UseOptions = {},
  ): Promise<T | undefined> {
    if (this.stopped) return undefined;
    const key = slotKey(server, root);
    const existing = this.slots.get(key);
    if (options.start === false && !existing?.session) return undefined;
    const slot = existing ?? this.addSlot(key, server, root);
    slot.busy++;
    slot.lastUsedAt = Date.now();
    clearTimeout(slot.idleTimer);
    try {
      const session = await this.ensure(slot);
      return session ? await work(session) : undefined;
    } finally {
      slot.busy--;
      slot.lastUsedAt = Date.now();
      this.armIdle(slot);
    }
  }

  status(root?: string): RunningServer[] {
    return [...this.slots.values()].flatMap((slot) => {
      if (!slot.session || (root !== undefined && slot.root !== root)) return [];
      return [{
        name: slot.server.name,
        root: slot.root,
        pid: slot.session.pid,
        startedAt: new Date(slot.session.startedAt).toISOString(),
        lastUsedAt: new Date(slot.lastUsedAt).toISOString(),
      }];
    });
  }

  /**
   * Shuts down the servers for `root`, and forgets their crashes so a
   * given-up server may start again. Returns the servers that were running.
   */
  async stopRoot(root: string): Promise<RunningServer[]> {
    const running = this.status(root);
    await this.stopSlots([...this.slots.values()].filter((slot) => slot.root === root));
    return running;
  }

  async stopAll(): Promise<void> {
    this.stopped = true;
    await Promise.all([this.stopSlots([...this.slots.values()]), ...this.retiring]);
  }

  private addSlot(key: string, server: ResolvedServer, root: string): Slot {
    const slot: Slot = { key, server, root, busy: 0, lastUsedAt: Date.now(), crashed: false, restarts: [], gaveUp: false };
    this.slots.set(key, slot);
    return slot;
  }

  private ensure(slot: Slot): Promise<LspSession | undefined> {
    if (slot.session) return Promise.resolve(slot.session);
    if (slot.starting) return slot.starting;
    if (slot.gaveUp || (slot.crashed && !this.takeRestart(slot))) return Promise.resolve(undefined);
    slot.starting = this.launch(slot).finally(() => {
      slot.starting = undefined;
    });
    return slot.starting;
  }

  /** Spends one restart from the slot's budget, or gives up on the server when the budget is spent. */
  private takeRestart(slot: Slot): boolean {
    const now = Date.now();
    slot.restarts = slot.restarts.filter((at) => now - at < RESTART_WINDOW_MS);
    if (slot.restarts.length < MAX_RESTARTS) {
      slot.restarts.push(now);
      return true;
    }
    slot.gaveUp = true;
    this.options.log(
      `lsp: ${slot.server.name} for ${slot.root} kept crashing (${MAX_RESTARTS} restarts in 5 minutes); not starting it again until lsp.stop`,
    );
    return false;
  }

  private async launch(slot: Slot): Promise<LspSession | undefined> {
    let session: LspSession;
    try {
      session = await LspSession.start(slot.server, slot.root);
    } catch (error) {
      slot.crashed = true;
      this.options.log(`lsp: ${slot.server.name} could not start for ${slot.root}: ${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
    if (this.slots.get(slot.key) !== slot) {
      // Stopped while it was starting: no one is waiting for it.
      await session.shutdown();
      return undefined;
    }
    slot.session = session;
    slot.crashed = false;
    this.emit("lsp.started", slot);
    void session.exited.then((exit) => this.onExit(slot, session, exit));
    return session;
  }

  private onExit(slot: Slot, session: LspSession, exit: SessionExit): void {
    if (slot.session === session) slot.session = undefined;
    clearTimeout(slot.idleTimer);
    this.emit("lsp.stopped", slot);
    if (exit.requested) return;
    slot.crashed = true;
    this.options.log(`lsp: ${slot.server.name} for ${slot.root} ${describeExit(exit)}`);
  }

  private armIdle(slot: Slot): void {
    clearTimeout(slot.idleTimer);
    if (slot.busy > 0 || !slot.session || this.slots.get(slot.key) !== slot) return;
    slot.idleTimer = setTimeout(() => this.retire(slot), this.options.idleMs);
    // An idle server is no reason for the daemon to stay up.
    slot.idleTimer.unref();
  }

  private retire(slot: Slot): void {
    if (slot.busy > 0 || !slot.session || this.slots.get(slot.key) !== slot) return;
    this.slots.delete(slot.key);
    const shutdown = slot.session.shutdown().finally(() => this.retiring.delete(shutdown));
    this.retiring.add(shutdown);
  }

  private async stopSlots(slots: ReadonlyArray<Slot>): Promise<void> {
    await Promise.all(slots.map(async (slot) => {
      this.slots.delete(slot.key);
      clearTimeout(slot.idleTimer);
      // A start in progress sees its slot gone and shuts its own server down.
      await slot.starting;
      await slot.session?.shutdown();
    }));
  }

  private emit(type: "lsp.started" | "lsp.stopped", slot: Slot): void {
    this.options.emit({ type, data: { name: slot.server.name, root: slot.root } });
  }
}

function slotKey(server: ResolvedServer, root: string): string {
  return JSON.stringify([server.name, root]);
}
