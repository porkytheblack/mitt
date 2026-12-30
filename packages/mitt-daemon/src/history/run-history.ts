import type { FoundryEvent, FoundryRun, FoundryRuntime } from "glove-foundry";
import { JsonLines } from "./json-lines.js";

export type RunStatus = FoundryRun["status"];

/** One run, as the daemon recorded it. */
export interface RunRecord {
  readonly id: string;
  /** The route of the agent that ran it. */
  readonly agent: string;
  readonly agentId?: string;
  readonly conversationId?: string;
  readonly status: RunStatus;
  /** What the message that started it said: its text, or its first text part when it carried files. */
  readonly message?: string;
  /** The message was longer than this record keeps: `message` is how it began. */
  readonly messageCut?: true;
  readonly createdAt: string;
  readonly startedAt?: string;
  readonly completedAt?: string;
  readonly error?: string;
}

export interface RunHistoryOptions {
  /** The file the history is kept in. */
  readonly file: string;
  /** How many runs are kept, the newest. Default 10,000. */
  readonly maxRuns?: number;
}

const DEFAULT_MAX_RUNS = 10_000;
/** The longest message a record keeps; a longer one keeps how it began. */
const MESSAGE_CHARS = 8_000;
/** What a run is recorded as that the daemon stopped in the middle of, and Foundry knows no more. */
const INTERRUPTED = "The daemon stopped while this ran.";

/** Why a run that ran past its time limit ended. */
const TIMED_OUT = "It ran past its time limit and was stopped.";

/** Foundry's run events, and the status each one means. */
const STATUS_OF: Readonly<Record<string, RunStatus>> = {
  "run.dispatched": "pending",
  "run.started": "running",
  "run.retry": "running",
  "run.completed": "completed",
  "run.failed": "failed",
  "run.timeout": "failed",
  "run.cancelled": "cancelled",
  "run.skipped": "cancelled",
};
const ENDED: ReadonlySet<RunStatus> = new Set<RunStatus>(["completed", "failed", "cancelled"]);

/**
 * Every run the daemon has seen and how it went, kept in a file. Foundry's
 * queue only has those that wait or are at work and the last that ended, and
 * nothing of before a restart unless the app gives it a queue that lasts. This
 * record is built from Foundry's run events, which name each run's agent
 * instance and conversation, so a thread's runs outlast the daemon.
 */
export class RunHistory {
  private readonly runs = new Map<string, RunRecord>();
  private readonly maxRuns: number;

  private constructor(
    private readonly lines: JsonLines,
    records: Iterable<RunRecord>,
    maxRuns: number,
  ) {
    this.maxRuns = maxRuns;
    for (const record of records) this.runs.set(record.id, record);
  }

  /**
   * Opens the history in its file. How the runs it left unfinished stand is
   * for `settle` to find out, once the runtime has started.
   */
  static open(options: RunHistoryOptions): RunHistory {
    const maxRuns = options.maxRuns ?? DEFAULT_MAX_RUNS;
    if (!Number.isInteger(maxRuns) || maxRuns < 1) throw new Error("maxRuns must be a whole number above 0.");
    const { lines, values } = JsonLines.open(options.file);
    // Each change appends the whole record: the last one for an id is the run as it stands.
    const latest = new Map<string, RunRecord>();
    for (const value of values) if (isRecord(value)) latest.set(value.id, value);
    const records = [...latest.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(-maxRuns);
    lines.rewrite(records);
    return new RunHistory(lines, records, maxRuns);
  }

  /** Records the runtime's runs as their events arrive. Returns how to stop. */
  watch(runtime: FoundryRuntime): () => void {
    return runtime.observability.subscribe((event) => this.record(event, runtime));
  }

  /**
   * After a restart: sees how the runs stand that the last daemon left
   * unfinished. Some wait on in a queue that lasts. One that the runtime
   * doesn't know was cut off as the daemon stopped, and is recorded as failed.
   */
  async settle(runtime: FoundryRuntime): Promise<void> {
    for (const { id } of [...this.runs.values()].filter(({ status }) => !ENDED.has(status))) {
      const run = await runtime.getRun(id);
      const record = this.runs.get(id);
      // Its end may have been told meanwhile.
      if (!record || ENDED.has(record.status)) continue;
      this.put(run ? { ...record, ...recordOf(run) } : { ...record, status: "failed", completedAt: new Date().toISOString(), error: INTERRUPTED });
    }
  }

  /** A conversation's runs, oldest first: those recorded, and as the runtime knows them where they haven't ended here. */
  async ofConversation(conversationId: string, runtime: FoundryRuntime): Promise<RunRecord[]> {
    const runs = new Map<string, RunRecord>();
    for (const record of this.runs.values()) if (record.conversationId === conversationId) runs.set(record.id, record);
    for (const run of await runtime.listRuns()) {
      if (run.conversationId !== conversationId) continue;
      const record = runs.get(run.id);
      runs.set(run.id, record && ENDED.has(record.status) ? { ...recordOf(run), ...record } : { ...record, ...recordOf(run) });
    }
    return [...runs.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  /** Forgets these runs, unless they are under way. Answers with their ids. */
  forget(isOne: (run: RunRecord) => boolean): string[] {
    const gone = [...this.runs.values()].filter((run) => ENDED.has(run.status) && isOne(run)).map(({ id }) => id);
    if (gone.length === 0) return gone;
    for (const id of gone) this.runs.delete(id);
    this.lines.rewrite(this.runs.values());
    return gone;
  }

  close(): void {
    this.lines.close();
  }

  private record(event: FoundryEvent, runtime: FoundryRuntime): void {
    const status = STATUS_OF[event.type];
    if (!status || !event.runId) return;
    const prior = this.runs.get(event.runId);
    const data = (event.data ?? {}) as Readonly<Record<string, unknown>>;
    // An event that arrives after the run ended doesn't reopen it, but may say why it ended.
    if (prior && ENDED.has(prior.status)) {
      if (!prior.error && typeof data.error === "string") this.put({ ...prior, error: data.error });
      return;
    }
    // A timeout's own event says nothing; the failure that follows it may come too late to be read.
    const error = typeof data.error === "string" ? data.error : event.type === "run.timeout" ? TIMED_OUT : undefined;
    this.put({
      ...(prior ?? { id: event.runId, agent: event.agent ?? "", createdAt: event.timestamp }),
      ...(typeof data.agentId === "string" ? { agentId: data.agentId } : {}),
      ...(typeof data.conversationId === "string" ? { conversationId: data.conversationId } : {}),
      status,
      ...(status === "running" && !prior?.startedAt ? { startedAt: event.timestamp } : {}),
      ...(ENDED.has(status) ? { completedAt: event.timestamp } : {}),
      ...(error ? { error } : {}),
    });
    // The events don't carry the message, nor when the run was made: the runtime still knows them.
    if (!prior) void this.complete(event.runId, runtime);
  }

  private async complete(runId: string, runtime: FoundryRuntime): Promise<void> {
    const run = await runtime.getRun(runId).catch(() => null);
    const current = this.runs.get(runId);
    if (!run || !current) return;
    const { status: _status, ...known } = recordOf(run);
    void _status;
    this.put({ ...current, ...known, status: current.status, ...(current.startedAt ? { startedAt: current.startedAt } : {}) });
  }

  private put(record: RunRecord): void {
    this.runs.delete(record.id);
    this.runs.set(record.id, record);
    while (this.runs.size > this.maxRuns) this.runs.delete(this.runs.keys().next().value!);
    this.lines.append(record);
    if (this.lines.length > 4 * this.maxRuns) this.lines.rewrite(this.runs.values());
  }
}

/** A run as the runtime knows it, as a record. */
export function recordOf(run: FoundryRun): RunRecord {
  const said = messageOf(run.input);
  return {
    id: run.id,
    agent: run.agent,
    ...(run.agentId ? { agentId: run.agentId } : {}),
    ...(run.conversationId ? { conversationId: run.conversationId } : {}),
    status: run.status,
    ...(said !== undefined
      ? said.length > MESSAGE_CHARS
        ? { message: said.slice(0, MESSAGE_CHARS), messageCut: true as const }
        : { message: said }
      : {}),
    createdAt: run.createdAt,
    ...(run.startedAt ? { startedAt: run.startedAt } : {}),
    ...(run.completedAt ? { completedAt: run.completedAt } : {}),
    ...(run.error ? { error: run.error } : {}),
  };
}

/** The text of a request's message: a string, or the first text part of a message with files. */
function messageOf(input: unknown): string | undefined {
  const message = input && typeof input === "object" ? (input as { message?: unknown }).message : undefined;
  if (typeof message === "string") return message;
  if (!Array.isArray(message)) return undefined;
  const part = message.find((candidate): candidate is { type: "text"; text: string } =>
    Boolean(candidate) && typeof candidate === "object" && (candidate as { type?: unknown }).type === "text" && typeof (candidate as { text?: unknown }).text === "string");
  return part?.text;
}

function isRecord(value: unknown): value is RunRecord {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<RunRecord>;
  return typeof record.id === "string" && typeof record.status === "string" && typeof record.createdAt === "string";
}
