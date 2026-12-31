import { Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import type { FoundryEvent } from "glove-foundry";
import { createFoundryClient, type FoundryClient } from "glove-foundry/client";
import type { ProjectInstance } from "../app.js";
import type { AnswerRequest, Answered, MessageRequest, Said, StartRequest, Started, TakenBack, ThreadState, WaitingMessage } from "../driving/index.js";
import { LONGEST_WAIT_S } from "../driving/state.js";
import { computerOnDemand, connectComputer, type OnDemandComputer } from "../computer/index.js";
import type { FolderListing } from "../folders.js";
import { HANDS_PATH, HANDS_PROTOCOL } from "../hands-line.js";
import type { RunRecord } from "../history/run-history.js";
import type { TrustState } from "../instances.js";
import { isAlive } from "../lock.js";
import type { TurnStatus } from "../plugin.js";
import type { Opening } from "../roots.js";
import { daemonPaths, readInfo, readToken, type DaemonInfo } from "../state.js";
import type { StandingState } from "../standing-agents.js";
import type { StorageReport } from "../storage/index.js";
import type { NewThread, Thread, ThreadSummary } from "../threads.js";
import { Connection, DaemonError, UnreachableError, jsonIn, reading, type ConnectionOptions } from "./connection.js";

/**
 * Talks to a running daemon: its own routes, plugin methods, and Foundry's API
 * through `foundry`. Clients (a terminal, a web server) and the app's runs use
 * the same client.
 */
export class DaemonClient {
  readonly foundry: FoundryClient<Record<string, never>>;
  private readonly connection: Connection;

  constructor(url: string, token: string, options?: ConnectionOptions) {
    this.connection = new Connection(url, token, options);
    this.foundry = createFoundryClient({
      baseUrl: this.connection.address,
      fetch: this.connection.briefly,
      authorization: { identifier: "daemon", headers: () => this.headers },
    });
  }

  /** Where the daemon is. */
  get url(): string {
    return this.connection.address;
  }

  /** The daemon running for this home, or undefined when there is none (or it doesn't answer). */
  static async connect(home: string): Promise<DaemonClient | undefined> {
    const paths = daemonPaths(home);
    const [info, token] = await Promise.all([readInfo(paths), readToken(paths)]);
    if (!info || !token || !isAlive(info.pid)) return undefined;
    const client = new DaemonClient(info.url, token);
    return (await client.healthy()) ? client : undefined;
  }

  /** The headers a request to the daemon needs, for clients that make their own (a proxy, an event stream). */
  get headers(): Readonly<Record<string, string>> {
    return this.connection.headers;
  }

  async healthy(): Promise<boolean> {
    try {
      return (await this.connection.fetch(`${this.url}/health`, { signal: AbortSignal.timeout(2_000) })).ok;
    } catch {
      return false;
    }
  }

  info(signal?: AbortSignal): Promise<Omit<DaemonInfo, "url"> & { readonly plugins: ReadonlyArray<string> }> {
    return this.request("GET", "/daemon/info", undefined, signal);
  }

  instances(): Promise<ProjectInstance[]> {
    return this.request("GET", "/daemon/instances");
  }

  /** The project's instance, made the first time. */
  open(root: string, { create, knownOnly }: Opening = {}): Promise<ProjectInstance> {
    return this.request("POST", "/daemon/instances", { root, create, knownOnly });
  }

  /** A project in a folder the daemon makes for it, called after what the work is about. */
  openNew(about: string): Promise<ProjectInstance> {
    return this.request("POST", "/daemon/folders", { about });
  }

  instance(id: string): Promise<ProjectInstance> {
    return this.request("GET", `/daemon/instances/${encodeURIComponent(id)}`);
  }

  /** The app's agents that belong to no project, each with the thread it is spoken to in. */
  standing(): Promise<StandingState[]> {
    return this.request("GET", "/daemon/standing");
  }

  trust(instanceId: string): Promise<TrustState[]> {
    return this.request("GET", `/daemon/instances/${encodeURIComponent(instanceId)}/trust`);
  }

  allow(instanceId: string, keys: ReadonlyArray<string>): Promise<TrustState[]> {
    return this.request("POST", `/daemon/instances/${encodeURIComponent(instanceId)}/trust`, { keys });
  }

  threads(instanceId: string): Promise<Thread[]> {
    return this.request("GET", `/daemon/instances/${encodeURIComponent(instanceId)}/threads`);
  }

  /** Every project's threads, newest first, each marked when a run of it is under way. */
  recentThreads(limit?: number): Promise<ThreadSummary[]> {
    return this.request("GET", `/daemon/threads${limit === undefined ? "" : `?limit=${limit}`}`);
  }

  /** What the daemon keeps for each project and thread, and how much it takes. It measures them now, which takes a while with much in them. */
  storage(signal?: AbortSignal): Promise<StorageReport> {
    return this.request("GET", "/daemon/storage", undefined, signal);
  }

  /** Deletes a thread and all that is kept for it, for good. One that is at work has to be stopped first. */
  async removeThread(threadId: string): Promise<void> {
    await this.request("DELETE", `/daemon/threads/${encodeURIComponent(threadId)}`);
  }

  /** Deletes a project's threads and what is kept for it, for good, and its folder when the daemon made that. The person's own folders stay. */
  async removeInstance(instanceId: string): Promise<void> {
    await this.request("DELETE", `/daemon/instances/${encodeURIComponent(instanceId)}`);
  }

  /** A thread's runs, oldest first, including those from before the daemon last restarted. */
  threadRuns(threadId: string): Promise<RunRecord[]> {
    return this.request("GET", `/daemon/threads/${encodeURIComponent(threadId)}/runs`);
  }

  /** The folders in a folder on the daemon's machine (the home folder when none is named). */
  folders(path?: string): Promise<FolderListing> {
    return this.request("GET", `/daemon/folders${path === undefined ? "" : `?path=${encodeURIComponent(path)}`}`);
  }

  createThread(instanceId: string, thread: NewThread = {}): Promise<Thread> {
    return this.request("POST", `/daemon/instances/${encodeURIComponent(instanceId)}/threads`, thread);
  }

  thread(instanceId: string, threadId: string): Promise<Thread> {
    return this.request("GET", `/daemon/instances/${encodeURIComponent(instanceId)}/threads/${encodeURIComponent(threadId)}`);
  }

  /** Merges settings into a project's: `null` removes a key. */
  configureInstance(instanceId: string, settings: Readonly<Record<string, unknown>>): Promise<ProjectInstance> {
    return this.request("PATCH", `/daemon/instances/${encodeURIComponent(instanceId)}`, { settings });
  }

  /** Merges settings into a thread's: `null` removes a key. */
  configureThread(instanceId: string, threadId: string, settings: Readonly<Record<string, unknown>>): Promise<Thread> {
    return this.request("PATCH", `/daemon/instances/${encodeURIComponent(instanceId)}/threads/${encodeURIComponent(threadId)}`, { settings });
  }

  /** Starts work in a project: makes a thread with everything it is given, and sends it its message. */
  start(request: StartRequest): Promise<Started> {
    return this.request("POST", "/daemon/start", request);
  }

  /** Sends a thread a message, which starts a turn or joins the one under way. */
  say(threadId: string, message: MessageRequest): Promise<Said> {
    return this.request("POST", `/daemon/threads/${encodeURIComponent(threadId)}/messages`, message);
  }

  /**
   * How a thread stands. With `wait` (seconds, at most 60) the answer comes as
   * soon as it stops working or needs someone, or once the time is up; the
   * approvals in `known` are no reason to answer.
   */
  state(threadId: string, { wait, known, signal }: StateOptions = {}): Promise<ThreadState> {
    const query = new URLSearchParams({ ...(wait === undefined ? {} : { wait: String(wait) }), ...(known?.length ? { known: known.join(",") } : {}) });
    const path = `/daemon/threads/${encodeURIComponent(threadId)}/state${query.size ? `?${query}` : ""}`;
    if (wait === undefined) return this.connection.json("GET", path, undefined, { signal });
    // The connection may have broken without a word: an answer that is long overdue won't come.
    const seconds = wait >= 0 && wait < LONGEST_WAIT_S ? wait : LONGEST_WAIT_S;
    return this.connection.json("GET", path, undefined, { signal, limitMs: seconds * 1_000 + OVERDUE_MS });
  }

  /** Answers a call that waits, for the person. What only they can allow is refused with a 403. */
  answer(threadId: string, answer: AnswerRequest): Promise<Answered> {
    return this.request("POST", `/daemon/threads/${encodeURIComponent(threadId)}/answer`, answer);
  }

  /** Stops what a thread is doing. */
  stopThread(threadId: string): Promise<{ readonly stopped: boolean }> {
    return this.request("POST", `/daemon/threads/${encodeURIComponent(threadId)}/stop`, {});
  }

  /** Takes back a message that no turn has read yet, and answers with it; one that a turn has read stays. */
  takeBack(threadId: string, which: WaitingMessage): Promise<TakenBack> {
    return this.request("POST", `/daemon/threads/${encodeURIComponent(threadId)}/take-back`, which);
  }

  /** For a turn that is about to read a message sent while it worked: false when that was taken back. */
  async reads(threadId: string, eventId: string): Promise<boolean> {
    const { reads } = await this.request<{ reads: boolean }>("POST", `/daemon/threads/${encodeURIComponent(threadId)}/reads`, { event: eventId });
    return reads;
  }

  /** Calls a plugin method, such as `checkpoints.undo`. */
  async call<T = unknown>(method: string, params: unknown = {}, signal?: AbortSignal): Promise<T> {
    const { result } = await this.request<{ result: T }>("POST", `/daemon/call/${encodeURIComponent(method)}`, { params }, signal);
    return result;
  }

  /**
   * A file a plugin serves, such as `outputs.file`. The response streams it;
   * `range` asks for a part of it, as in the HTTP header (`bytes=0-1023`).
   */
  async file(method: string, query: FileParams, { range, signal }: { readonly range?: string; readonly signal?: AbortSignal } = {}): Promise<Response> {
    return this.connection.send(filePath(method, query), { ...(range ? { headers: { range } } : {}), ...(signal ? { signal } : {}) });
  }

  /** Sends a plugin a file, such as `uploads.put`. A stream is sent as it is read, however large. */
  async upload<T = unknown>(method: string, query: FileParams, body: Readable | Blob | Uint8Array | string, signal?: AbortSignal): Promise<T> {
    const response = await this.connection.send(filePath(method, query), {
      method: "PUT",
      headers: { "content-type": "application/octet-stream" },
      body: (body instanceof Readable ? Readable.toWeb(body) : body) as BodyInit,
      ...(signal ? { signal } : {}),
      // What fetch asks of a body it can't send twice.
      duplex: "half",
    } as RequestInit);
    return ((await response.json()) as { result: T }).result;
  }

  /** Calls one of the app's own methods (`DaemonApp.methods`). */
  async callApp<T = unknown>(method: string, params: unknown = {}, signal?: AbortSignal): Promise<T> {
    const { result } = await this.request<{ result: T }>("POST", `/daemon/app/${encodeURIComponent(method)}`, { params }, signal);
    return result;
  }

  /**
   * The other computer that the root of a workspace is on, one that is
   * `elsewhere`. The daemon wakes it when it sleeps, which may take a while.
   * What is started there over this line ends with it.
   */
  computer(root: string, signal?: AbortSignal): Promise<OnDemandComputer> {
    return computerOnDemand(async () => {
      const line = await this.connection.line(`${HANDS_PATH}?${new URLSearchParams({ root })}`, HANDS_PROTOCOL, signal);
      return connectComputer({ from: line, to: line });
    });
  }

  turnStarted(runId: string): Promise<void> {
    return this.request("POST", `/daemon/turns/${encodeURIComponent(runId)}/start`, {});
  }

  /** Notes for the model about files the run just changed (type errors, say). */
  async filesChanged(runId: string, files: ReadonlyArray<string>, signal?: AbortSignal): Promise<string[]> {
    const { notes } = await this.request<{ notes: string[] }>("POST", `/daemon/turns/${encodeURIComponent(runId)}/files`, { files }, signal);
    return notes;
  }

  turnEnded(runId: string, status: TurnStatus): Promise<{ plugins: Record<string, unknown> }> {
    return this.request("POST", `/daemon/turns/${encodeURIComponent(runId)}/end`, { status });
  }

  /** Asks the daemon to stop; it answers first, then stops. */
  stop(): Promise<{ stopping: boolean }> {
    return this.request("POST", "/daemon/stop", {});
  }

  /**
   * Everything a run reports, from its start, as it happens; the stream ends
   * with the run. One that is cut off on the way goes on where it was.
   * Aborting `signal` stops following it (the run goes on).
   */
  async *runEvents(runId: string, signal?: AbortSignal): AsyncGenerator<FoundryEvent> {
    let after: number | undefined;
    for (let cuts = 0; ; cuts++) {
      try {
        for await (const event of this.eventsAfter(runId, after, signal)) {
          yield event;
          if (RUN_ENDED.has(event.type)) return;
          after = event.sequence;
          cuts = 0;
        }
      } catch (error) {
        if (signal?.aborted) return;
        if (!(error instanceof UnreachableError) || cuts >= MOST_CUTS) throw error;
      }
      // Something on the way may end it as if it were whole.
      if (signal?.aborted || cuts >= MOST_CUTS) return;
      await sleep(CUT_MS * (cuts + 1), undefined, { signal }).catch(() => undefined);
    }
  }

  private async *eventsAfter(runId: string, after: number | undefined, signal?: AbortSignal): AsyncGenerator<FoundryEvent> {
    const response = await this.connection.send(`/v1/runs/${encodeURIComponent(runId)}/events${after === undefined ? "" : `?after=${after}`}`, {
      headers: { accept: "text/event-stream" },
      ...(signal ? { signal } : {}),
    });
    if (!response.body) throw new DaemonError("The run's events came without any.", response.status);
    const decoder = new TextDecoder();
    const reader = response.body.getReader();
    let buffered = "";
    try {
      for (;;) {
        const { done, value } = await reading(() => reader.read());
        if (done) break;
        buffered += decoder.decode(value, { stream: true });
        let end: number;
        while ((end = buffered.indexOf("\n\n")) >= 0) {
          const frame = buffered.slice(0, end);
          buffered = buffered.slice(end + 2);
          const data = frame
            .split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trimStart())
            .join("\n");
          if (data) yield jsonIn<FoundryEvent>(data, response.status);
        }
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
  }

  private request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    return this.connection.json<T>(method, path, body, { signal });
  }
}

/** The event a run's stream ends with. */
const RUN_ENDED: ReadonlySet<string> = new Set(["run.completed", "run.failed", "run.cancelled", "run.timeout", "run.skipped"]);

/** How often in a row a stream may be cut off without bringing anything before it is given up, and how long to wait before the next try. */
const MOST_CUTS = 4;
const CUT_MS = 250;

/** How much longer than it was asked to wait the daemon may take to say how a thread stands. */
const OVERDUE_MS = 15_000;

export interface StateOptions {
  readonly wait?: number;
  readonly known?: ReadonlyArray<string>;
  readonly signal?: AbortSignal;
}

/** The query of a file, for `DaemonClient.file` and `upload`. */
export type FileParams = Readonly<Record<string, string | number | undefined>>;

function filePath(method: string, params: FileParams): string {
  const query = new URLSearchParams(Object.entries(params).flatMap(([name, value]) => (value === undefined ? [] : [[name, String(value)]])));
  return `/daemon/files/${encodeURIComponent(method)}?${query}`;
}
