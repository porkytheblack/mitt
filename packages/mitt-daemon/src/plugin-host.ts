import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { computerOf, computerOnDemand, thisComputer, type Computer, type OnDemandComputer, type Process } from "./computer/index.js";
import { InvalidRequestError, NotFoundError } from "./errors.js";
import type {
  DaemonPlugin,
  FileMethod,
  FileQuery,
  FilesChanged,
  Kept,
  PluginContext,
  PluginMethod,
  ProvisionedWorkspace,
  ProvisionRequest,
  ServedFile,
  ThreadBranch,
  TrustItem,
  Turn,
  TurnEnd,
  UploadMethod,
  Workspace,
} from "./plugin.js";

const NAME = /^[a-z][a-z0-9-]*$/;

/** How long the daemon keeps its own line to another computer after it last had something to ask there. That computer can't sleep meanwhile. */
const LINE_IDLE_MS = 5_000;

/** What clients call on a plugin by name, by kind. */
interface Offers {
  readonly methods: PluginMethod;
  readonly files: FileMethod;
  readonly uploads: UploadMethod;
}
type Offering = { readonly [K in keyof Offers]?: Readonly<Record<string, Offers[K]>> };

export interface PluginHostOptions {
  readonly home: string;
  readonly log: (message: string) => void;
  readonly isTrusted: PluginContext["isTrusted"];
  readonly projects: PluginContext["projects"];
  readonly thread: PluginContext["thread"];
  readonly emit: PluginContext["emit"];
}

/** No plugin has the method a call names. */
export class UnknownMethodError extends NotFoundError {}

/**
 * Starts the daemon's plugins and fans the daemon's work out to them. One
 * plugin failing never stops another, nor the turn it was asked about: the
 * failure is logged and the others' answers still count.
 */
export class PluginHost {
  private readonly plugins: ReadonlyArray<DaemonPlugin>;
  private started: DaemonPlugin[] = [];
  /** The other computers the plugins work on, by the root that is there. Runs have lines of their own. */
  private readonly computers = new Map<string, Promise<OnDemandComputer>>();
  private readonly stopping = new AbortController();

  constructor(plugins: ReadonlyArray<DaemonPlugin>, private readonly options: PluginHostOptions) {
    const names = new Set<string>();
    for (const plugin of plugins) {
      if (!NAME.test(plugin.name)) throw new Error(`Plugin name "${plugin.name}" must be lowercase letters, digits and dashes.`);
      if (names.has(plugin.name)) throw new Error(`Two plugins are named "${plugin.name}".`);
      names.add(plugin.name);
    }
    this.plugins = plugins;
  }

  get names(): ReadonlyArray<string> {
    return this.plugins.map((plugin) => plugin.name);
  }

  async start(): Promise<void> {
    for (const plugin of this.plugins) {
      const home = join(this.options.home, plugin.name);
      await mkdir(home, { recursive: true });
      await plugin.start?.(this.contextFor(plugin, home));
      this.started.push(plugin);
    }
  }

  async stop(): Promise<void> {
    this.stopping.abort();
    for (const computer of this.computers.values()) computer.then((open) => open.close(), () => undefined);
    this.computers.clear();
    const started = this.started.reverse();
    this.started = [];
    for (const plugin of started) {
      await Promise.resolve(plugin.stop?.()).catch((error) => this.fail(plugin, "stop", error));
    }
  }

  /** Calls `<plugin>.<method>`; its errors go back to the caller. */
  async call(qualified: string, params: unknown, signal: AbortSignal): Promise<unknown> {
    return this.offered("methods", qualified)(params, { signal });
  }

  /** The file `<plugin>.<name>` serves for this query. */
  async file(qualified: string, query: FileQuery, signal: AbortSignal): Promise<ServedFile> {
    return this.offered("files", qualified)(query, { signal });
  }

  /** Hands a file a client sends to `<plugin>.<name>`. */
  async upload(qualified: string, query: FileQuery, body: Readable, signal: AbortSignal): Promise<unknown> {
    return this.offered("uploads", qualified)(query, body, { signal });
  }

  /** What a plugin offers of a kind under this name. */
  private offered<K extends keyof Offers>(kind: K, qualified: string): Offers[K] {
    const [name, method = ""] = qualified.split(".", 2);
    const plugin: Offering | undefined = this.plugins.find((candidate) => candidate.name === name);
    const offers = plugin?.[kind];
    // Own properties only: "lsp.constructor" must not reach Object's prototype.
    if (!offers || !Object.hasOwn(offers, method)) throw new UnknownMethodError(`No plugin method ${qualified}.`);
    return offers[method]!;
  }

  /** What the plugins have to say of a thread, as fields of its state. */
  async threadState(threadId: string): Promise<Readonly<Record<string, unknown>>> {
    return Object.assign({}, ...(await this.each("threadState", (plugin) => plugin.threadState?.(threadId))));
  }

  /** Reads what a thread is to hand over, and returns how to ask one for it. */
  expecting(expects: unknown): (threadId: string) => Promise<void> {
    const keeper = this.plugins.find((plugin) => plugin.expecting);
    if (!keeper) throw new InvalidRequestError("This daemon has no plugin that keeps what a thread is asked for.");
    return keeper.expecting!(expects);
  }

  async trustItems(workspace: Workspace): Promise<TrustItem[]> {
    const lists = await this.each("trustItems", (plugin) => plugin.trustItems?.(workspace));
    return lists.flatMap((items) => [...(items ?? [])]);
  }

  /** Lets the plugins see to what a new thread starts from, and returns what the person should know of that. */
  async beforeThread(request: ProvisionRequest): Promise<string | undefined> {
    return (await this.each("beforeThread", (plugin) => plugin.beforeThread?.(request))).find(Boolean) || undefined;
  }

  /** The first plugin that makes workspaces of the requested kind makes this one. One with hands makes them on other computers. */
  async provision(request: ProvisionRequest): Promise<ProvisionedWorkspace & { readonly plugin: string; readonly elsewhere?: true }> {
    for (const plugin of this.plugins) {
      const made = await plugin.provision?.(request);
      if (made) return { ...made, plugin: plugin.name, ...(plugin.hands ? { elsewhere: true } : {}) };
    }
    throw new InvalidRequestError(`No plugin makes "${request.kind}" workspaces.`);
  }

  /** What there is on this computer for a workspace's thread, or for a project. */
  async keeps(workspace: Workspace): Promise<Kept[]> {
    return (await this.each("keeps", (plugin) => plugin.keeps?.(workspace))).flatMap((kept) => [...(kept ?? [])]);
  }

  async release(workspace: Workspace): Promise<void> {
    const computer = this.computers.get(workspace.root);
    this.computers.delete(workspace.root);
    computer?.then((open) => open.close(), () => undefined);
    await this.each("release", (plugin) => plugin.release?.(workspace));
  }

  /** The commits of a workspace's thread, from the plugin that made it for that. */
  async branchOf(workspace: Workspace): Promise<ThreadBranch | undefined> {
    for (const plugin of this.plugins) {
      const branch = await plugin.branchOf?.(workspace);
      if (branch) return branch;
    }
    return undefined;
  }

  /** Hands on the other computer a root is on, on a line of their own. */
  async handsOf(root: string, signal: AbortSignal): Promise<Process> {
    const hands = await this.startHands(root, signal);
    if (!hands) throw new NotFoundError(`${root} isn't a workspace on another computer.`);
    return hands;
  }

  /** The computer a root is on, for the daemon's own work there. */
  async computerOf(root: string): Promise<Computer> {
    const known = this.computers.get(root);
    if (known) return known;
    if (!this.plugins.some((plugin) => plugin.hands)) return thisComputer;
    const { signal } = this.stopping;
    const first = await this.startHands(root, signal);
    if (!first) return thisComputer;
    // Two may have asked at once.
    const asked = this.computers.get(root);
    if (asked) {
      first.stop();
      return asked;
    }
    let started: Process | undefined = first;
    const connect = async () => {
      const hands = started ?? (await this.handsOf(root, signal));
      started = undefined;
      return computerOf(hands);
    };
    const computer = computerOnDemand(connect, { idleMs: LINE_IDLE_MS });
    this.computers.set(root, computer);
    computer.catch(() => this.computers.delete(root));
    return computer;
  }

  private async startHands(root: string, signal: AbortSignal): Promise<Process | undefined> {
    for (const plugin of this.plugins) {
      const hands = await plugin.hands?.(root, { signal });
      if (hands) return hands;
    }
    return undefined;
  }

  async turnStart(turn: Turn): Promise<void> {
    await this.each("onTurnStart", (plugin) => plugin.onTurnStart?.(turn));
  }

  /** What each plugin says about the turn, by plugin name. */
  async turnEnd(turn: TurnEnd): Promise<Record<string, Readonly<Record<string, unknown>>>> {
    const summaries: Record<string, Readonly<Record<string, unknown>>> = {};
    await this.each("onTurnEnd", async (plugin) => {
      const summary = await plugin.onTurnEnd?.(turn);
      if (summary) summaries[plugin.name] = summary;
    });
    return summaries;
  }

  async filesChanged(change: FilesChanged): Promise<string[]> {
    const notes = await this.each("onFilesChanged", (plugin) => plugin.onFilesChanged?.(change));
    return notes.flatMap((list) => [...(list ?? [])]);
  }

  /** Runs one hook on every plugin at once; a plugin that throws gives nothing. */
  private async each<T>(hook: string, run: (plugin: DaemonPlugin) => Promise<T> | T | undefined): Promise<Array<T | undefined>> {
    return Promise.all(
      this.plugins.map(async (plugin) => {
        try {
          return await run(plugin);
        } catch (error) {
          this.fail(plugin, hook, error);
          return undefined;
        }
      }),
    );
  }

  private fail(plugin: DaemonPlugin, hook: string, error: unknown): void {
    this.options.log(`plugin ${plugin.name} failed in ${hook}: ${error instanceof Error ? error.message : String(error)}`);
  }

  private contextFor(plugin: DaemonPlugin, home: string): PluginContext {
    return {
      home,
      log: (message) => this.options.log(`${plugin.name}: ${message}`),
      isTrusted: this.options.isTrusted,
      computerOf: (root) => this.computerOf(root),
      projects: this.options.projects,
      thread: this.options.thread,
      branchOf: (workspace) => this.branchOf(workspace),
      emit: this.options.emit,
    };
  }
}
