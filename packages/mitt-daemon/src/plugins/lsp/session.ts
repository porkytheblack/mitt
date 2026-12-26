import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { languageIdFor, type ResolvedServer } from "./config.js";
import { DiagnosticsFeed } from "./diagnostics-feed.js";
import { JsonRpcConnection } from "./jsonrpc.js";
import { killGroup, spawnServer } from "./process.js";
import {
  answerServerRequest,
  fileUri,
  initializeParams,
  parsePublishDiagnostics,
  wantsTextOnSave,
  type Diagnostic,
} from "./protocol.js";

/** Generous: rust-analyzer and tsserver answer `initialize` before loading the project, but a cold disk is slow. */
const INITIALIZE_TIMEOUT_MS = 30_000;
/** How long a server gets to shut down when asked before it's killed. */
const SHUTDOWN_GRACE_MS = 2_000;
/** A file's diagnostics count as settled after this long without new ones. */
const DIAGNOSTICS_QUIET_MS = 300;
/** How much of a server's stderr is kept, to say why it died. */
const STDERR_TAIL_CHARS = 2_000;

export interface SessionExit {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  /** The plugin asked it to stop; otherwise it crashed. */
  readonly requested: boolean;
  /** The end of what it wrote to stderr. */
  readonly stderr: string;
}

export interface CheckOptions {
  /** How long to wait for the server's diagnostics. */
  readonly waitMs: number;
  readonly signal?: AbortSignal;
}

/**
 * One running language server for one workspace root. It starts and
 * initializes the server, keeps the documents it has open in step with the
 * files on disk, and waits for the diagnostics the server publishes.
 */
export class LspSession {
  readonly startedAt = Date.now();
  /** Resolves when the process exits, for whatever reason. */
  readonly exited: Promise<SessionExit>;
  private readonly connection: JsonRpcConnection;
  private readonly feed = new DiagnosticsFeed();
  /** Open documents by path, with the version last sent for each. */
  private readonly versions = new Map<string, number>();
  private textOnSave = false;
  private stopRequested = false;
  private hasExited = false;
  private stderr = "";

  private constructor(
    readonly server: ResolvedServer,
    readonly root: string,
    readonly pid: number,
    child: ChildProcessWithoutNullStreams,
  ) {
    this.connection = new JsonRpcConnection(child.stdout, child.stdin, {
      onRequest: (method, params) => answerServerRequest(root, method, params),
      onNotification: (method, params) => this.onNotification(method, params),
      // A server that breaks the protocol can't be talked to again: it's stopped, and counts as crashed.
      onClose: () => this.kill(),
    });
    child.stderr.on("data", (chunk: Buffer) => this.keepStderr(chunk.toString("utf8")));
    child.on("error", (error) => this.keepStderr(error.message));
    this.exited = new Promise((resolve) => {
      child.once("exit", (code, signal) => {
        this.hasExited = true;
        this.connection.close(new Error(`${server.name} exited`));
        this.feed.close();
        resolve({ code, signal, requested: this.stopRequested, stderr: this.stderr });
      });
    });
  }

  /** Starts the server in `root` and initializes it. Throws, with the server stopped, when it can't. */
  static async start(server: ResolvedServer, root: string): Promise<LspSession> {
    const child = spawnServer(server.path, server.args, root);
    if (child.pid === undefined) {
      const error = await new Promise<Error>((resolve) => child.once("error", resolve));
      throw new Error(`${server.name} could not start: ${error.message}`);
    }
    const session = new LspSession(server, root, child.pid, child);
    try {
      await session.initialize();
      return session;
    } catch (error) {
      session.kill();
      await session.exited;
      throw error;
    }
  }

  /**
   * Sends a file's current text (opening the document the first time, a full
   * change after that), saves it, and waits for the diagnostics that follow.
   * Resolves undefined when none came in time or the server is gone.
   */
  check(path: string, text: string, options: CheckOptions): Promise<ReadonlyArray<Diagnostic> | undefined> {
    if (this.connection.closed) return Promise.resolve(undefined);
    const settled = this.feed.settled(path, { waitMs: options.waitMs, quietMs: DIAGNOSTICS_QUIET_MS, signal: options.signal });
    const uri = fileUri(path);
    const version = (this.versions.get(path) ?? 0) + 1;
    this.versions.set(path, version);
    if (version === 1) {
      this.connection.notify("textDocument/didOpen", {
        textDocument: { uri, languageId: languageIdFor(this.server, path), version, text },
      });
    } else {
      this.connection.notify("textDocument/didChange", { textDocument: { uri, version }, contentChanges: [{ text }] });
    }
    this.connection.notify("textDocument/didSave", this.textOnSave ? { textDocument: { uri }, text } : { textDocument: { uri } });
    return settled;
  }

  /** Tells the server a file is gone, if it had the file open. */
  close(path: string): void {
    if (!this.versions.delete(path)) return;
    this.connection.notify("textDocument/didClose", { textDocument: { uri: fileUri(path) } });
  }

  /** Asks the server to shut down and exit, and kills it if it hasn't within two seconds. */
  async shutdown(): Promise<void> {
    this.stopRequested = true;
    const deadline = setTimeout(() => this.kill(), SHUTDOWN_GRACE_MS);
    try {
      await this.connection.request("shutdown", null, SHUTDOWN_GRACE_MS);
      this.connection.notify("exit", null);
    } catch {
      this.kill();
    }
    await this.exited;
    clearTimeout(deadline);
  }

  private async initialize(): Promise<void> {
    const result = await Promise.race([
      this.connection.request("initialize", initializeParams(this.root, this.server.initializationOptions), INITIALIZE_TIMEOUT_MS),
      this.exited.then((exit) => Promise.reject(new Error(`${this.server.name} stopped before it was ready: ${describeExit(exit)}`))),
    ]);
    this.textOnSave = wantsTextOnSave(result);
    this.connection.notify("initialized", {});
  }

  private onNotification(method: string, params: unknown): void {
    if (method !== "textDocument/publishDiagnostics") return;
    const published = parsePublishDiagnostics(params);
    if (!published) return;
    const current = this.versions.get(published.path);
    // Diagnostics for an older version of the text describe code that is gone.
    if (published.version !== undefined && current !== undefined && published.version < current) return;
    this.feed.publish(published.path, published.diagnostics);
  }

  private kill(): void {
    if (!this.hasExited) killGroup(this.pid, "SIGKILL");
  }

  private keepStderr(text: string): void {
    this.stderr = (this.stderr + text).slice(-STDERR_TAIL_CHARS);
  }
}

/** How a server ended, for a log line: "exited with code 1" and the end of its stderr. */
export function describeExit(exit: SessionExit): string {
  const how = exit.signal ? `was killed by ${exit.signal}` : `exited with code ${exit.code}`;
  const stderr = exit.stderr.trim();
  return stderr ? `${how}:\n${stderr}` : how;
}
