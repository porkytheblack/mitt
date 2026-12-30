import { createHash, randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Versioned, type Schema } from "mitt-daemon/migrations";
import {
  MemoryStore,
  type InboxItem,
  type Message,
  type StoreAdapter,
  type Task,
  type TokenConsumptionCounter,
} from "glove-core";

import { statePath } from "./paths.js";

/** Tokens a session spent on one model, cached input apart from the rest. */
export interface ModelUsage {
  /** Model requests. */
  readonly requests: number;
  /** Input tokens read in full. */
  readonly input: number;
  /** Input tokens read from the provider's cache. */
  readonly cacheRead: number;
  /** Input tokens written to the provider's cache. */
  readonly cacheWrite: number;
  readonly output: number;
}

/** What a session spent, by `provider/model`. Kept for the session's life: compaction doesn't reset it. */
export type UsageLedger = Readonly<Record<string, ModelUsage>>;

/**
 * Which model a run's requests go to, so the store can file what each one
 * spent under it. `cachedInInput`: the provider counts cached tokens inside
 * `tokens_in` (OpenAI-compatible ones do; Anthropic's and Bedrock's don't).
 */
export interface Meter {
  readonly model: string;
  readonly cachedInInput: boolean;
}

/** The meter of each conversation a run in this process works on. */
const meters = new Map<string, Meter>();

/** Files what the conversation's requests spend under `meter.model` from now on. */
export function meterConversation(conversationId: string, meter: Meter): void {
  meters.set(conversationId, meter);
}

/** Files what one of the conversation's helpers spends under its own model. Without this it counts as the conversation's. */
export function meterHelper(conversationId: string, name: string, meter: Meter): void {
  meters.set(helperOf(conversationId, name), meter);
}

const helperOf = (conversationId: string, name: string): string => `${conversationId}__${name}`;

/** What was spent for a conversation besides its own requests, until its next one files it with that one's. */
const asides = new Map<string, Array<readonly [model: string, usage: ModelUsage]>>();

/** Files what another model spent for the conversation: one that looked at a picture for it, a helper. */
export function spentAside(conversationId: string, meter: Meter, usage: TokenConsumptionCounter): void {
  asides.set(conversationId, [...(asides.get(conversationId) ?? []), [meter.model, usageOf(meter, usage)]]);
}

function usageOf({ cachedInInput }: Meter, usage: TokenConsumptionCounter): ModelUsage {
  const cacheRead = usage.cache_read_input_tokens ?? 0;
  const cacheWrite = usage.cache_creation_input_tokens ?? 0;
  const input = Math.max(0, usage.tokens_in - (cachedInInput ? cacheRead + cacheWrite : 0));
  return { requests: 1, input, cacheRead, cacheWrite, output: usage.tokens_out };
}

/** The state beside the messages: small, rewritten on each change. */
interface SavedState {
  readonly turns: number;
  readonly tokens: TokenConsumptionCounter;
  /** How full the context was at the latest model request. */
  readonly context?: number;
  readonly tasks: Task[];
  readonly inbox: InboxItem[];
  readonly usage?: UsageLedger;
}

const savedStateV2: Schema<SavedState> = {
  parse(value) {
    const state = value as Partial<SavedState>;
    if (typeof state.turns !== "number") throw new Error("turns must be a number.");
    if (typeof state.tokens !== "object" || state.tokens === null) throw new Error("tokens must be an object.");
    if (!Array.isArray(state.tasks) || !Array.isArray(state.inbox)) throw new Error("tasks and inbox must be lists.");
    if (state.context !== undefined && typeof state.context !== "number") throw new Error("context must be a number.");
    return state as SavedState;
  },
};

/**
 * The state file's format. It begins at 2: 1 was one file with the messages
 * inside and no version field, from before Mitt had its name, and is refused.
 * A change to this format is a new version here, with its `up` step (see
 * mitt-daemon's Versioned).
 */
export const TranscriptState = Versioned.of<SavedState>({
  name: "transcript",
  first: { version: 2, note: "messages in an append-only log beside this file", schema: savedStateV2 },
  unversioned: 1,
});

const addUsage = (a: ModelUsage | undefined, b: ModelUsage): ModelUsage => ({
  requests: (a?.requests ?? 0) + b.requests,
  input: (a?.input ?? 0) + b.input,
  cacheRead: (a?.cacheRead ?? 0) + b.cacheRead,
  cacheWrite: (a?.cacheWrite ?? 0) + b.cacheWrite,
  output: (a?.output ?? 0) + b.output,
});

/** Where a conversation's state is; its messages are in a log beside it. */
const stateFile = (conversationId: string, directory: string): string => join(directory, `${createHash("sha256").update(conversationId).digest("hex").slice(0, 32)}.json`);
const logOf = (file: string): string => file.replace(/\.json$/, ".messages.jsonl");
/** Which session of Claude Code's a conversation goes on in, when its model runs there (see claude-session.ts). */
export const claudeSessionFile = (conversationId: string, directory = statePath("transcripts")): string => stateFile(conversationId, directory).replace(/\.json$/, ".claude.json");

/** The files a conversation's transcript is in. */
export function transcriptFiles(conversationId: string, directory = statePath("transcripts")): string[] {
  const file = stateFile(conversationId, directory);
  return [file, logOf(file), claudeSessionFile(conversationId, directory)];
}

/**
 * Foundry runs every message in a fresh process, so a plain `MemoryStore`
 * would start each turn with no history. This one keeps a conversation in two
 * files: its messages in a log that only grows (`<id>.messages.jsonl`, one
 * line each), and the rest (counters, tasks, inbox, what it spent) in a small
 * JSON file rewritten on each change. A message costs one appended line, not
 * a rewrite of the whole transcript. A line a crash cut off is skipped when
 * read, and the next message starts on a line of its own. Reading never
 * writes: the daemon reads a transcript while a run appends to it.
 *
 * One host, one active run per conversation. Replace it with a database-backed
 * StoreAdapter when several hosts share conversations.
 */
export class FileStore extends MemoryStore {
  private restoring = false;
  private usage: Record<string, ModelUsage> = {};
  /** Whether the log ends mid-line, as a crash can leave it: the next append starts a new line first. */
  private ragged = false;
  /** Writes made one after another, so lines and the state never interleave. */
  private writes: Promise<unknown> = Promise.resolve();

  private constructor(conversationId: string, private readonly file: string) {
    super(conversationId);
  }

  private get log(): string {
    return logOf(this.file);
  }

  /** Transcripts live in the daemon's data directory, under `transcripts/`. */
  static async open(conversationId: string, directory = statePath("transcripts")): Promise<FileStore> {
    const store = new FileStore(conversationId, stateFile(conversationId, directory));
    await store.restore();
    return store;
  }

  /** What the session spent, by model. */
  getUsage(): UsageLedger {
    return this.usage;
  }

  private async restore(): Promise<void> {
    let state: SavedState | undefined;
    let text: string | undefined;
    try {
      text = await readFile(this.file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    // A transcript in a format this Mitt doesn't read is refused, not overwritten.
    if (text !== undefined) state = TranscriptState.read(JSON.parse(text), this.file).value;
    const messages = await this.readLog();
    this.restoring = true;
    try {
      await this.appendMessages(messages);
      if (state) {
        await this.addTokens(state.tokens);
        if (typeof state.context === "number") await this.setContextTokens(state.context);
        for (let turn = 0; turn < state.turns; turn++) await this.incrementTurn();
        await this.addTasks(state.tasks);
        for (const item of state.inbox) await this.addInboxItem(item);
        this.usage = { ...state.usage };
      }
    } finally {
      this.restoring = false;
    }
  }

  /**
   * The log's messages. A line that doesn't parse was cut off as it was
   * written (by a crash, or by a run still writing it as this reads) and is
   * skipped: what it held never fully reached the store.
   */
  private async readLog(): Promise<Message[]> {
    let text: string;
    try {
      text = await readFile(this.log, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    this.ragged = text.length > 0 && !text.endsWith("\n");
    const messages: Message[] = [];
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        messages.push(JSON.parse(line) as Message);
      } catch {
        // Cut off as it was written: skipped.
      }
    }
    return messages;
  }

  private enqueue(write: () => Promise<void>): Promise<void> {
    const run = this.writes.then(write);
    this.writes = run.catch(() => undefined);
    return run;
  }

  private async writeState(): Promise<void> {
    const context = await this.getContextTokens();
    const state: SavedState = {
      turns: await this.getTurnCount(),
      tokens: await this.getTokenConsumption(),
      ...(context !== undefined ? { context } : {}),
      tasks: await this.getTasks(),
      inbox: await this.getInboxItems(),
      usage: this.usage,
    };
    await mkdir(dirname(this.file), { recursive: true });
    const temporary = `${this.file}.${process.pid}.${randomUUID()}.tmp`;
    await writeFile(temporary, JSON.stringify(TranscriptState.stamp(state)));
    await rename(temporary, this.file);
  }

  private save(): Promise<void> {
    return this.restoring ? Promise.resolve() : this.enqueue(() => this.writeState());
  }

  override async appendMessages(messages: Message[]) {
    await super.appendMessages(messages);
    if (this.restoring || messages.length === 0) return;
    const lines = messages.map((message) => `${JSON.stringify(message)}\n`).join("");
    await this.enqueue(async () => {
      await mkdir(dirname(this.log), { recursive: true });
      await appendFile(this.log, this.ragged ? `\n${lines}` : lines);
      this.ragged = false;
    });
  }

  override async addTokens(usage: TokenConsumptionCounter) {
    await super.addTokens(usage);
    const meter = meters.get(this.identifier);
    if (!this.restoring) {
      if (meter) this.fileUnder(meter.model, usageOf(meter, usage));
      for (const [model, spent] of asides.get(this.identifier) ?? []) this.fileUnder(model, spent);
      asides.delete(this.identifier);
    }
    await this.save();
  }

  private fileUnder(model: string, usage: ModelUsage): void {
    this.usage = { ...this.usage, [model]: addUsage(this.usage[model], usage) };
  }

  /** A helper's messages are gone with it; what it spent is the conversation's. */
  override async createSubAgentStore(namespace: string, durable = false): Promise<StoreAdapter> {
    return durable ? super.createSubAgentStore(namespace, durable) : new HelperStore(this.identifier, namespace);
  }

  override async incrementTurn() { await super.incrementTurn(); await this.save(); }
  override async resetCounters() { await super.resetCounters(); await this.save(); }
  override async setContextTokens(tokens: number) { await super.setContextTokens(tokens); await this.save(); }
  override async addTasks(tasks: Task[]) { await super.addTasks(tasks); await this.save(); }
  override async updateTask(id: string, updates: Partial<Pick<Task, "status" | "content" | "activeForm">>) {
    await super.updateTask(id, updates);
    await this.save();
  }
  override async addInboxItem(item: InboxItem) { await super.addInboxItem(item); await this.save(); }
  override async updateInboxItem(id: string, updates: Partial<Pick<InboxItem, "status" | "response" | "resolved_at">>) {
    await super.updateInboxItem(id, updates);
    await this.save();
  }
}

/** What a helper has said and read while it works. */
class HelperStore extends MemoryStore {
  constructor(private readonly conversationId: string, private readonly helper: string) {
    super(`${helperOf(conversationId, helper)}_${randomUUID()}`);
  }

  override async addTokens(usage: TokenConsumptionCounter) {
    await super.addTokens(usage);
    const meter = meters.get(helperOf(this.conversationId, this.helper)) ?? meters.get(this.conversationId);
    if (meter) spentAside(this.conversationId, meter, usage);
  }
}
