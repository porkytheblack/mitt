import type { Exit, Process } from "mitt-daemon/computer";
import { unwatched } from "./computer.js";
import type { Workspace } from "./workspace.js";

/** Where a command runs: in the root of a workspace, on the computer that is on. */
export type ShellPlace = Pick<Workspace, "root" | "computer">;

export interface ShellResult {
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly output: string;
  readonly timedOut: boolean;
  readonly aborted: boolean;
  readonly truncated: boolean;
  /** The command ended with something it started still running (`server &`), which was then stopped. */
  readonly leftRunning: boolean;
}

export interface ShellOptions {
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  /** Most characters of output kept: the start and the end, with the middle cut. */
  readonly maxOutput?: number;
}

/** The start and the end of a long text, and how much was cut between them. */
class Ends {
  private head = "";
  private tail = "";
  private total = 0;

  constructor(private readonly max: number) {}

  add(text: string): void {
    this.total += text.length;
    const room = Math.max(0, this.max / 2 - this.head.length);
    this.head += text.slice(0, room);
    this.tail = (this.tail + text.slice(room)).slice(-this.max / 2);
  }

  get cut(): number {
    return this.total - this.head.length - this.tail.length;
  }

  get text(): string {
    return this.cut > 0 ? `${this.head}\n\n… ${this.cut} characters cut …\n\n${this.tail}` : this.head + this.tail;
  }
}

/** Starts a line in bash and passes on what it says, on both of its outputs, as it says it. */
async function startLine({ root, computer }: ShellPlace, line: string, said: (text: string) => void): Promise<Process> {
  const program = await computer.start("bash", ["-c", line], { cwd: root, env: unwatched() });
  for (const output of [program.stdout, program.stderr]) output.setEncoding("utf8").on("data", said);
  return program;
}

/**
 * Runs a command with bash. A timeout or an abort stops everything it
 * started, not just the shell, and so does the end of the command: what it
 * left running in the background (`server &` with its output sent elsewhere)
 * is stopped too, so nothing outlives the command unseen, holding a port
 * after the session has moved on.
 */
export async function runShell(place: ShellPlace, command: string, { timeoutMs = 120_000, signal, maxOutput = 30_000 }: ShellOptions = {}): Promise<ShellResult> {
  const output = new Ends(maxOutput);
  let program: Process;
  try {
    program = await startLine(place, command, (text) => output.add(text));
  } catch (error) {
    return { exitCode: 127, signal: null, output: messageOf(error), timedOut: false, aborted: signal?.aborted ?? false, truncated: false, leftRunning: false };
  }
  let timedOut = false;
  let aborted = false;
  const timer = setTimeout(() => {
    timedOut = true;
    program.stop();
  }, timeoutMs);
  const abort = () => {
    aborted = true;
    program.stop();
  };
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  try {
    const { code, signal: killedBy, leftRunning } = await program.exited;
    return { exitCode: code, signal: killedBy, output: output.text, timedOut, aborted, truncated: output.cut > 0, leftRunning };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

/** What a background command has printed since it was last read, and whether it still runs. */
export interface BackgroundRead {
  readonly output: string;
  /** Some of it was cut: the middle of a long stretch, or what came before the buffer's limit. */
  readonly truncated: boolean;
  readonly running: boolean;
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
}

export interface BackgroundCommand {
  readonly command: string;
  readonly startedAt: number;
  /** Until it exits. */
  readonly running: boolean;
  /** Output since the last read, at most `max` characters of it (the start and the end). */
  read(max?: number): BackgroundRead;
  /** Stops it and everything it started; resolves once it has exited. */
  stop(): Promise<void>;
  /** Resolves when it exits. */
  readonly done: Promise<void>;
}

/** Most output kept unread: a server's chatter beyond this drops its oldest part. */
const BACKGROUND_BUFFER = 1_000_000;

/**
 * Starts a command that keeps running, a dev server or a watcher. Its output
 * waits to be read. Whoever starts one stops it: none outlives the process
 * that started it, wherever it runs.
 */
export async function startBackground(place: ShellPlace, command: string): Promise<BackgroundCommand> {
  let unread = "";
  let dropped = 0;
  const say = (text: string) => {
    unread += text;
    if (unread.length > BACKGROUND_BUFFER) {
      dropped += unread.length - BACKGROUND_BUFFER;
      unread = unread.slice(-BACKGROUND_BUFFER);
    }
  };
  const program = await startLine(place, command, say);
  let exit: Pick<Exit, "code" | "signal"> | undefined;
  const done = program.exited.then(
    (ended) => {
      exit = ended;
    },
    (error) => {
      say(`${unread && !unread.endsWith("\n") ? "\n" : ""}${messageOf(error)}`);
      exit = { code: null, signal: null };
    },
  );
  return {
    command,
    startedAt: Date.now(),
    get running() {
      return exit === undefined;
    },
    done,
    read(max = 30_000) {
      const ends = new Ends(max);
      ends.add(`${dropped > 0 ? `… ${dropped} earlier characters dropped …\n` : ""}${unread}`);
      const truncated = dropped > 0 || ends.cut > 0;
      unread = "";
      dropped = 0;
      return { output: ends.text, truncated, running: exit === undefined, exitCode: exit?.code ?? null, signal: exit?.signal ?? null };
    },
    async stop() {
      if (exit) return;
      program.stop();
      await done;
    },
  };
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
