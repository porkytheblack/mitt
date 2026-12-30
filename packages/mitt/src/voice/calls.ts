import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, readdir, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { isAlive, replacePrivate } from "mitt-daemon";
import { statePath } from "../state/paths.js";
import type { EndedBecause } from "./line.js";

/*
 * What is kept of the person's calls. Each has a log that only grows, with
 * those of the conversation it was begun from, so that a call that breaks off
 * loses nothing. Which one is on is in a file beside them.
 */

export interface CallLine {
  /** The person, the agent on the call, or the person's own agent, whose word was told. */
  readonly who: "you" | "it" | "mitt";
  readonly text: string;
  readonly at: string;
}

export interface CallRecord {
  /** The thread it is, of the agent that talks. */
  readonly id: string;
  /** The conversation it was begun from. */
  readonly threadId: string;
  readonly startedAt: string;
  /** It was open to the person at some time. */
  readonly opened: boolean;
  readonly endedAt?: string;
  readonly endedBecause?: EndedBecause;
  /** What went wrong, in words for the person. */
  readonly problem?: string;
  readonly lines: ReadonlyArray<CallLine>;
  /** What was passed on to the person's own agent. */
  readonly asked: ReadonlyArray<string>;
  /** Word from it that never was spoken. */
  readonly untold: ReadonlyArray<string>;
}

type Entry =
  | { readonly t: "begun"; readonly id: string; readonly threadId: string; readonly at: string }
  | { readonly t: "opened"; readonly at: string }
  | ({ readonly t: "line" } & CallLine)
  | { readonly t: "asked"; readonly text: string; readonly at: string }
  | { readonly t: "over"; readonly because: EndedBecause; readonly problem?: string; readonly untold?: ReadonlyArray<string>; readonly at: string };

/** The call that is on, and where its run listens once it does. */
export interface CallOn {
  readonly id: string;
  readonly threadId: string;
  readonly at: string;
  readonly open?: { readonly pid: number; readonly port: number; readonly secret: string };
}

const now = (): string => new Date().toISOString();
const folder = (...parts: string[]): string => statePath("calls", ...parts);
const onFile = (): string => folder("on.json");

/** Where the calls begun from a conversation are kept. */
export const callsDir = (threadId: string): string => folder(createHash("sha256").update(threadId).digest("hex").slice(0, 32));

const unlessMissing = <T>(instead: T) => (error: NodeJS.ErrnoException): T => {
  if (error.code === "ENOENT") return instead;
  throw error;
};

// ── The one that is on ─────────────────────────────────────────────────────

/** The call that is on, or was when its run went. */
export async function callOn(): Promise<CallOn | undefined> {
  const text = await readFile(onFile(), "utf8").catch(unlessMissing(undefined));
  return text === undefined ? undefined : (JSON.parse(text) as CallOn);
}

/** A run that hasn't begun after this long never will. */
const BEGINS_WITHIN_MS = 60_000;

/** Whether somebody is still at it. A daemon that was stopped takes its calls with it. */
export const isGoing = ({ at, open }: CallOn): boolean => (open ? isAlive(open.pid) : Date.now() - Date.parse(at) < BEGINS_WITHIN_MS);

const putOn = (on: CallOn): Promise<void> => replacePrivate(onFile(), JSON.stringify(on));

// ── The logs ───────────────────────────────────────────────────────────────

/** Begins a call from a conversation. */
export async function beginCall({ id, threadId }: Pick<CallOn, "id" | "threadId">): Promise<CallRecord> {
  const at = now();
  await mkdir(callsDir(threadId), { recursive: true, mode: 0o700 });
  // By their names they are in their order.
  const log = new CallLog(join(callsDir(threadId), `${Date.parse(at)}-${id}.jsonl`));
  await log.write({ t: "begun", id, threadId, at });
  await putOn({ id, threadId, at });
  return log.read();
}

/** The calls begun from a conversation, the oldest first. */
export async function callsFrom(threadId: string): Promise<CallRecord[]> {
  const names = await readdir(callsDir(threadId)).catch(unlessMissing<string[]>([]));
  return Promise.all(names.filter((name) => name.endsWith(".jsonl")).sort().map((name) => new CallLog(join(callsDir(threadId), name)).read()));
}

/** A call's log, by its id. */
export async function callLog(id: string): Promise<CallLog | undefined> {
  const names = await readdir(folder(), { recursive: true }).catch(unlessMissing<string[]>([]));
  const found = names.find((name) => basename(name).endsWith(`-${id}.jsonl`));
  return found === undefined ? undefined : new CallLog(folder(found));
}

export class CallLog {
  /** One after another, so that lines are whole and in their order. */
  private writes: Promise<unknown> = Promise.resolve();

  constructor(private readonly file: string) {}

  /** It is open to the person, whose line leads there. */
  async open(at: NonNullable<CallOn["open"]>): Promise<void> {
    await this.write({ t: "opened", at: now() });
    const on = await callOn();
    if (on) await putOn({ ...on, open: at });
  }

  say(who: CallLine["who"], text: string): Promise<void> {
    return this.write({ t: "line", who, text, at: now() });
  }

  ask(text: string): Promise<void> {
    return this.write({ t: "asked", text, at: now() });
  }

  /** Once: how it ended first is how it ended. */
  async end(because: EndedBecause, { problem, untold = [] }: Pick<CallRecord, "problem"> & Partial<Pick<CallRecord, "untold">> = {}): Promise<void> {
    if (!(await this.read()).endedAt) await this.write({ t: "over", because, ...(problem ? { problem } : {}), ...(untold.length ? { untold } : {}), at: now() });
    const [on, { id }] = [await callOn(), await this.read()];
    if (on?.id === id) await rm(onFile(), { force: true });
  }

  /** Each begins on a line of its own, whatever a crash left of the one before. */
  write(entry: Entry): Promise<void> {
    const writing = this.writes.then(() => appendFile(this.file, `\n${JSON.stringify(entry)}`, { mode: 0o600 }));
    this.writes = writing.catch(() => undefined);
    return writing;
  }

  async read(): Promise<CallRecord> {
    await this.writes;
    const entries = (await readFile(this.file, "utf8")).split("\n").flatMap(parsed);
    const [begun] = entries;
    if (begun?.t !== "begun") throw new Error(`${this.file} is no log of a call.`);
    const over = entries.find((entry) => entry.t === "over");
    return {
      id: begun.id,
      threadId: begun.threadId,
      startedAt: begun.at,
      opened: entries.some(({ t }) => t === "opened"),
      ...(over ? { endedAt: over.at, endedBecause: over.because, ...(over.problem ? { problem: over.problem } : {}) } : {}),
      lines: entries.flatMap((entry) => (entry.t === "line" ? [{ who: entry.who, text: entry.text, at: entry.at }] : [])),
      asked: entries.flatMap((entry) => (entry.t === "asked" ? [entry.text] : [])),
      untold: over?.untold ?? [],
    };
  }
}

/** One that was cut off as it was written is left out. */
function parsed(line: string): Entry[] {
  try {
    return line ? [JSON.parse(line) as Entry] : [];
  } catch {
    return [];
  }
}
