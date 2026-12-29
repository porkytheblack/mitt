import { readFile } from "node:fs/promises";
import { extname, sep } from "node:path";
import type { PluginContext, TrustItem, Workspace } from "../../plugin.js";
import type { ResolvedServer } from "./config.js";
import { serverApplies, surveyWorkspace } from "./detect.js";
import { countErrors, errorNotes, type FileDiagnostics } from "./notes.js";
import { ServerPool, type RunningServer } from "./pool.js";
import type { Diagnostic } from "./protocol.js";
import { trustItem, trustKey } from "./trust.js";

/** Where files are checked: the instance whose trust decides, its project, the root servers run in, and the thread that wants it, if one does. */
export type CheckTarget = Pick<Workspace, "instanceId" | "projectRoot" | "root" | "threadId">;

export interface FileErrors {
  /** Absolute. */
  readonly path: string;
  readonly errors: number;
}

export interface CheckResult {
  /** For the model: one per file with errors. */
  readonly notes: ReadonlyArray<string>;
  /** Every file a server answered for, errors or not. */
  readonly files: ReadonlyArray<FileErrors>;
}

export interface ServiceOptions {
  readonly idleMs: number;
  readonly diagnosticsWaitMs: number;
}

/**
 * What the plugin does, apart from how the daemon calls it: which servers a
 * workspace would run, checking changed files with the servers the person
 * allowed, and the running servers' lifecycle. Roots and paths it is given
 * are absolute and normalized.
 */
export class LspService {
  private readonly pool: ServerPool;

  constructor(
    private readonly servers: ReadonlyArray<ResolvedServer>,
    private readonly context: PluginContext,
    private readonly options: ServiceOptions,
  ) {
    this.pool = new ServerPool({ idleMs: options.idleMs, log: context.log, emit: context.emit });
  }

  async trustItems(workspace: Workspace): Promise<TrustItem[]> {
    const survey = await surveyWorkspace(workspace.root);
    return this.servers.filter((server) => serverApplies(server, survey)).map((server) => trustItem(server, workspace.projectRoot));
  }

  /**
   * Brings each server that handles the files up to date with them and
   * collects the errors it reports. Files outside the root, files no server
   * handles and servers the person hasn't allowed are passed over without
   * starting anything.
   */
  async check(target: CheckTarget, files: ReadonlyArray<string>, signal: AbortSignal): Promise<CheckResult> {
    const paths = [...new Set(files)].filter((path) => path.startsWith(target.root + sep));
    const found = new Map<string, Diagnostic[]>();
    await Promise.all([...this.serversFor(paths)].map(async ([server, serverPaths]) => {
      if (signal.aborted || !(await this.isTrusted(target, server))) return;
      for (const [path, diagnostics] of await this.checkWith(server, target.root, serverPaths, signal)) {
        found.set(path, [...(found.get(path) ?? []), ...diagnostics]);
      }
    }));
    const checked: FileDiagnostics[] = paths.flatMap((path) => {
      const diagnostics = found.get(path);
      return diagnostics ? [{ path, diagnostics }] : [];
    });
    return {
      notes: errorNotes(target.root, checked),
      files: checked.map(({ path, diagnostics }) => ({ path, errors: countErrors(diagnostics) })),
    };
  }

  status(root?: string): RunningServer[] {
    return this.pool.status(root);
  }

  stopRoot(root: string): Promise<RunningServer[]> {
    return this.pool.stopRoot(root);
  }

  stop(): Promise<void> {
    return this.pool.stopAll();
  }

  private serversFor(paths: ReadonlyArray<string>): Map<ResolvedServer, string[]> {
    const byServer = new Map<ResolvedServer, string[]>();
    for (const path of paths) {
      const extension = extname(path).toLowerCase();
      for (const server of this.servers) {
        if (server.extensions.has(extension)) byServer.set(server, [...(byServer.get(server) ?? []), path]);
      }
    }
    return byServer;
  }

  private isTrusted(target: CheckTarget, server: ResolvedServer): Promise<boolean> {
    return this.context.isTrusted(target.instanceId, trustKey(server, target.projectRoot), target.threadId);
  }

  /** Diagnostics from one server for the files it answered for. A server isn't started just to hear that files are gone. */
  private async checkWith(
    server: ResolvedServer,
    root: string,
    paths: ReadonlyArray<string>,
    signal: AbortSignal,
  ): Promise<Array<readonly [string, ReadonlyArray<Diagnostic>]>> {
    const documents = await Promise.all(paths.map(async (path) => ({ path, text: await readText(path) })));
    const results = await this.pool.use(server, root, (session) => Promise.all(documents.map(async ({ path, text }) => {
      if (text === undefined) {
        session.close(path);
        return undefined;
      }
      const diagnostics = await session.check(path, text, { waitMs: this.options.diagnosticsWaitMs, signal });
      return diagnostics && ([path, diagnostics] as const);
    })), { start: documents.some((document) => document.text !== undefined) });
    return (results ?? []).filter((result) => result !== undefined);
  }
}

/** A file's text, or undefined when it can't be read: deleted, most often, and either way not a document to keep open. */
async function readText(path: string): Promise<string | undefined> {
  return readFile(path, "utf8").catch(() => undefined);
}
