import { randomUUID } from "node:crypto";
import type { EventFilter, FoundryEvent, FoundryObservabilityAdapter } from "glove-foundry";
import { JsonLines } from "./json-lines.js";

export interface EventLogOptions {
  /** The file the log is kept in. */
  readonly file: string;
  /** How many lasting events are kept, and how many passing ones in memory. Default 10,000, as Foundry's own log. */
  readonly maxEvents?: number;
  /** Past this size the file is rewritten with the newest events, in half the room. Default 64 MiB. */
  readonly maxBytes?: number;
  /** Which events outlast the daemon. Default: all but the model's (see `lastingByDefault`). */
  readonly lasting?: (event: FoundryEvent) => boolean;
}

/**
 * The model's events pass: its streamed text and the requests it was sent,
 * which are many, large, and held by the transcript or useful only live.
 */
export const lastingByDefault = (event: FoundryEvent): boolean => event.category !== "model";

const DEFAULT_MAX_EVENTS = 10_000;
const DEFAULT_MAX_BYTES = 64 * 1024 * 1024;
/** How soon the highest event number given out is saved, when only passing events took numbers. */
const MARK_AFTER_MS = 1_000;
/** Foundry's limits on one listing. */
const DEFAULT_LIMIT = 500;
const MAX_LIMIT = 5_000;

/** A line that keeps the highest event number given out, for events that weren't written. */
interface Mark {
  readonly mark: number;
}

/**
 * Foundry's event log, kept in a file so that it outlasts the daemon: what
 * each run did, the notices and decisions it reported, and the daemon's own
 * events. Foundry keeps its log in memory unless it is given an adapter
 * like this one (Durability, in Foundry's docs).
 *
 * Lasting events are written as they happen and read back when the daemon
 * starts; passing ones stay in memory, with a limit of their own, so the
 * model's stream doesn't push a turn's record out. Event numbers keep
 * rising across restarts, so a client resuming "after N" misses nothing.
 */
export class FileEventLog implements FoundryObservabilityAdapter {
  private readonly kept: FoundryEvent[];
  private readonly passing: FoundryEvent[] = [];
  private readonly listeners = new Set<(event: FoundryEvent) => void>();
  private readonly maxEvents: number;
  private readonly maxBytes: number;
  private readonly lasting: (event: FoundryEvent) => boolean;
  private sequence: number;
  /** The highest event number the file holds. */
  private saved: number;
  private markTimer: ReturnType<typeof setTimeout> | undefined;

  private constructor(
    private readonly lines: JsonLines,
    kept: FoundryEvent[],
    sequence: number,
    options: EventLogOptions,
  ) {
    this.maxEvents = options.maxEvents ?? DEFAULT_MAX_EVENTS;
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    this.lasting = options.lasting ?? lastingByDefault;
    this.kept = kept;
    this.sequence = sequence;
    this.saved = sequence;
  }

  /** Opens the log in its file, with the events it kept. */
  static open(options: EventLogOptions): FileEventLog {
    const maxEvents = options.maxEvents ?? DEFAULT_MAX_EVENTS;
    if (!Number.isInteger(maxEvents) || maxEvents < 1) throw new Error("maxEvents must be a whole number above 0.");
    const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    if (!Number.isInteger(maxBytes) || maxBytes < 1024) throw new Error("maxBytes must be a whole number of at least 1024.");

    const { lines, values } = JsonLines.open(options.file);
    const kept: FoundryEvent[] = [];
    let sequence = 0;
    for (const value of values) {
      if (isMark(value)) sequence = Math.max(sequence, value.mark);
      else if (isEvent(value)) {
        kept.push(Object.freeze(value));
        sequence = Math.max(sequence, value.sequence);
      }
    }
    const log = new FileEventLog(lines, kept, sequence, options);
    if (kept.length > maxEvents || lines.bytes > maxBytes) log.compact();
    return log;
  }

  append(input: Omit<FoundryEvent, "id" | "sequence" | "timestamp"> & { timestamp?: string }): FoundryEvent {
    const event: FoundryEvent = Object.freeze({
      id: randomUUID(),
      sequence: ++this.sequence,
      timestamp: input.timestamp ?? new Date().toISOString(),
      type: input.type,
      category: input.category,
      ...(input.agent ? { agent: input.agent } : {}),
      ...(input.runId ? { runId: input.runId } : {}),
      data: input.data,
    });
    if (!this.keep(event)) {
      this.passing.push(event);
      trim(this.passing, this.maxEvents);
      this.markSoon();
    }
    for (const listener of this.listeners) listener(event);
    return event;
  }

  list(filter: EventFilter = {}): FoundryEvent[] {
    const matches = (event: FoundryEvent) =>
      (filter.after === undefined || event.sequence > filter.after) &&
      (!filter.agent || event.agent === filter.agent) &&
      (!filter.runId || event.runId === filter.runId) &&
      (!filter.category || event.category === filter.category);
    const limit = Math.max(1, Math.min(filter.limit ?? DEFAULT_LIMIT, MAX_LIMIT));
    return bySequence(this.kept.filter(matches), this.passing.filter(matches)).slice(-limit);
  }

  subscribe(listener: (event: FoundryEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Forgets these events, on disk too. Numbering goes on where it was. */
  forget(isOne: (event: FoundryEvent) => boolean): void {
    const before = this.kept.length;
    for (const events of [this.kept, this.passing]) {
      const left = events.filter((event) => !isOne(event));
      events.length = 0;
      for (const event of left) events.push(event);
    }
    if (this.kept.length === before) return;
    this.lines.rewrite([{ mark: this.sequence } satisfies Mark, ...this.kept]);
    this.saved = this.sequence;
  }

  clear(): void {
    this.kept.length = 0;
    this.passing.length = 0;
    this.lines.rewrite([{ mark: this.sequence } satisfies Mark]);
    this.saved = this.sequence;
  }

  /** Saves the highest event number given out, and closes the file. */
  close(): void {
    clearTimeout(this.markTimer);
    this.markTimer = undefined;
    this.saveMark();
    this.lines.close();
  }

  /** Writes a lasting event, unless it is one a file this size shouldn't hold. */
  private keep(event: FoundryEvent): boolean {
    if (!this.lasting(event)) return false;
    let line: string;
    try {
      line = JSON.stringify(event);
    } catch {
      return false;
    }
    if (Buffer.byteLength(line) > this.maxBytes / 8) return false;
    this.kept.push(event);
    trim(this.kept, this.maxEvents);
    this.lines.append(event);
    this.saved = event.sequence;
    // The file holds up to twice what is kept before it is rewritten, so rewrites are rare.
    if (this.lines.length > 2 * this.maxEvents || this.lines.bytes > this.maxBytes) this.compact();
    return true;
  }

  /** Rewrites the file with the newest events that fit in half its room, and how far numbering has gone. */
  private compact(): void {
    trim(this.kept, this.maxEvents);
    let room = this.maxBytes / 2;
    let first = this.kept.length;
    while (first > 0) {
      const size = Buffer.byteLength(JSON.stringify(this.kept[first - 1])) + 1;
      if (size > room) break;
      room -= size;
      first--;
    }
    this.kept.splice(0, first);
    this.lines.rewrite([{ mark: this.sequence } satisfies Mark, ...this.kept]);
    this.saved = this.sequence;
  }

  private markSoon(): void {
    if (this.markTimer) return;
    this.markTimer = setTimeout(() => {
      this.markTimer = undefined;
      this.saveMark();
    }, MARK_AFTER_MS);
    this.markTimer.unref();
  }

  private saveMark(): void {
    if (this.sequence <= this.saved) return;
    this.lines.append({ mark: this.sequence } satisfies Mark);
    this.saved = this.sequence;
  }
}

function trim(events: FoundryEvent[], max: number): void {
  if (events.length > max) events.splice(0, events.length - max);
}

/** Two lists in sequence order, merged into one. */
function bySequence(a: ReadonlyArray<FoundryEvent>, b: ReadonlyArray<FoundryEvent>): FoundryEvent[] {
  const merged: FoundryEvent[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (j >= b.length || (i < a.length && a[i]!.sequence < b[j]!.sequence)) merged.push(a[i++]!);
    else merged.push(b[j++]!);
  }
  return merged;
}

function isMark(value: unknown): value is Mark {
  return Boolean(value) && typeof value === "object" && typeof (value as Mark).mark === "number";
}

function isEvent(value: unknown): value is FoundryEvent {
  if (!value || typeof value !== "object") return false;
  const event = value as Partial<FoundryEvent>;
  return typeof event.id === "string" && typeof event.sequence === "number" && typeof event.type === "string" && typeof event.category === "string";
}
