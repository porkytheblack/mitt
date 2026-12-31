import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";
import { personEnv } from "../../project/computer.js";
import { mittVersion } from "../../state/version.js";

/*
 * `codex app-server` is how Codex works inside another program: JSON-RPC, a
 * line to each message, over its input and output. What is said here of its
 * messages is what Mitt reads of them; `codex app-server generate-ts
 * --experimental` writes out all of it.
 */

/** The first Codex that can be had with none of its own tools (`isolatedDynamicTools`). An older one passes over the wish and keeps them. */
const OLDEST: readonly [major: number, minor: number] = [0, 179];

/** This computer's Codex is one that Mitt can't work with. */
export class OutdatedCodex extends Error {
  constructor() {
    super(`This computer's Codex is too old for Mitt, which needs ${OLDEST.join(".")} or later. Run \`codex update\` in a terminal.`);
  }
}

/** How long a Codex that was told to end gets before it is made to. */
const ENDING_MS = 2_000;
/** What is kept of its complaints, for when it ends without a word. */
const MOST_COMPLAINTS = 2_000;

export interface Listener {
  /** Something happened. Told in the order it did. */
  hear?(method: string, params: unknown): void;
  /** Codex asks for something, and waits for the answer. */
  answer?(method: string, params: unknown): Promise<unknown>;
  /** It is gone, and answers nothing more. */
  lost?(error: Error): void;
}

interface Line {
  readonly id?: number | string;
  readonly method?: string;
  readonly params?: unknown;
  readonly result?: unknown;
  readonly error?: { readonly message?: string };
}

/** Where Codex keeps its files, and whom it trusts on a network that looks into what is sent. */
const KEPT: ReadonlySet<string> = new Set(["CODEX_HOME", "CODEX_SQLITE_HOME", "CODEX_CA_CERTIFICATE"]);

/**
 * What Codex is started with: the person's environment without any key or
 * setting for OpenAI's models, which would take the place of their sign-in
 * unseen.
 */
export function codexEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(personEnv()).filter(([name]) => KEPT.has(name) || !/^(OPENAI|CODEX)_/.test(name)));
}

/** A Codex of Mitt's own, for as long as it is needed. */
export class AppServer {
  private readonly waiting = new Map<number, { resolve(result: unknown): void; reject(error: Error): void }>();
  private readonly gone: Promise<void>;
  private asked = 0;
  private complaints = "";
  private closed = false;
  private over: Error | undefined;

  private constructor(private readonly child: ChildProcessWithoutNullStreams, private readonly listener: Listener) {
    this.gone = new Promise((resolve) => {
      child.once("close", () => resolve());
      child.once("error", (error) => {
        this.end(error);
        // One that never began doesn't close either.
        if (child.pid === undefined) resolve();
      });
    });
    child.once("close", (code, signal) => this.end(new Error(`Codex ended (${signal ?? code})${this.complaints ? `: ${this.complaints.trim()}` : "."}`)));
    child.stderr.setEncoding("utf8").on("data", (text: string) => (this.complaints = (this.complaints + text).slice(-MOST_COMPLAINTS)));
    // It may be gone while something is written to it, which its end tells of.
    child.stdin.on("error", () => undefined);
    createInterface({ input: child.stdout }).on("line", (line) => this.read(line));
  }

  /** Starts one and greets it. The signal ends it, whatever it is at. */
  static async open(program: string, listener: Listener = {}, signal?: AbortSignal): Promise<AppServer> {
    signal?.throwIfAborted();
    // Not in the project: Codex reads the settings of the folder it is in.
    const server = new AppServer(spawn(program, ["app-server"], { cwd: tmpdir(), env: codexEnv(), stdio: "pipe" }), listener);
    const end = () => void server.close();
    signal?.addEventListener("abort", end, { once: true });
    void server.gone.then(() => signal?.removeEventListener("abort", end));
    try {
      const { userAgent } = await server.call<{ userAgent?: string }>("initialize", {
        clientInfo: { name: "mitt", title: "Mitt", version: await mittVersion() },
        // Tools of the client's own are among what Codex calls experimental.
        capabilities: { experimentalApi: true, requestAttestation: false },
      });
      if (isOutdated(userAgent)) throw new OutdatedCodex();
      server.write({ method: "initialized" });
      return server;
    } catch (error) {
      await server.close();
      throw error;
    }
  }

  call<Result>(method: string, params: object = {}): Promise<Result> {
    if (this.over) return Promise.reject(this.over);
    const id = ++this.asked;
    return new Promise<Result>((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as (result: unknown) => void, reject });
      this.write({ id, method, params });
    });
  }

  /** Ends it, in the middle of a turn too. It keeps nothing of what it was asked. */
  async close(): Promise<void> {
    if (!this.closed) {
      this.closed = true;
      this.end(new Error("Codex was ended."));
      // It goes when nobody can write to it any more, and so it does if Mitt itself is gone.
      this.child.stdin.end();
      const { child } = this;
      const hurry = setTimeout(() => child.kill("SIGTERM"), ENDING_MS);
      const force = setTimeout(() => child.kill("SIGKILL"), 2 * ENDING_MS);
      void this.gone.then(() => [hurry, force].forEach(clearTimeout));
    }
    await this.gone;
  }

  private write(message: Line): void {
    if (this.child.stdin.writable) this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private read(line: string): void {
    let message: Line;
    try {
      message = JSON.parse(line) as Line;
    } catch {
      return;
    }
    const { id, method, params } = message;
    if (method === undefined) {
      const asked = this.waiting.get(id as number);
      this.waiting.delete(id as number);
      if (message.error) asked?.reject(new Error(message.error.message ?? "Codex refused, and didn't say why."));
      else asked?.resolve(message.result);
    } else if (id === undefined) {
      if (!this.over) this.listener.hear?.(method, params);
    } else if (!this.over) {
      void this.reply(id, method, params);
    }
  }

  private async reply(id: number | string, method: string, params: unknown): Promise<void> {
    try {
      if (!this.listener.answer) throw new Error("Mitt has no answer to that.");
      this.write({ id, result: await this.listener.answer(method, params) });
    } catch (error) {
      this.write({ id, error: { code: -32_000, message: error instanceof Error ? error.message : String(error) } as Line["error"] });
    }
  }

  /** Whoever waits for an answer won't get one. */
  private end(error: Error): void {
    if (this.over) return;
    this.over = error;
    for (const { reject } of this.waiting.values()) reject(error);
    this.waiting.clear();
    this.listener.lost?.(error);
  }
}

/** By what it calls itself, `mitt/0.180.0 (…)`. One that doesn't say is asked for what Mitt needs, and its answer tells. */
function isOutdated(userAgent: string | undefined): boolean {
  const [, major, minor] = /^[^/]*\/(\d+)\.(\d+)\./.exec(userAgent ?? "") ?? [];
  if (major === undefined) return false;
  return Number(major) < OLDEST[0] || (Number(major) === OLDEST[0] && Number(minor) < OLDEST[1]);
}
