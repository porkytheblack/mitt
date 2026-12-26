import { execFileSync, spawn, type ChildProcess } from "node:child_process";

/** How a process ended. */
export interface ProcessOutcome {
  /** The exit code; null when a signal ended the process. */
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  /** Whether the bench killed it for running past its time limit. */
  timedOut: boolean;
  /** From spawn until the process exited, in milliseconds. */
  wallMs: number;
}

export interface RunOptions {
  cwd: string;
  timeoutMs: number;
  /** Laid over the bench's environment (see `benchEnv`). */
  env?: Record<string, string>;
  /** Receives stdout and stderr, interleaved as they arrive. */
  onOutput?: (chunk: Buffer) => void;
}

/**
 * How long stdout and stderr may stay open after the process exits. A process
 * that escaped its parent's tree (a daemon, say) can hold them forever.
 */
const PIPE_GRACE_MS = 2_000;

/** Processes started and not yet ended, so an interrupt of the bench can take them down. */
const running = new Set<ChildProcess>();

/**
 * The environment of every process the bench starts: its own, without
 * NODE_TEST_CONTEXT (inherited, it makes a nested `node --test` exit 0 whatever
 * its tests did), with `overrides` laid over it.
 */
export function benchEnv(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...overrides };
  delete env.NODE_TEST_CONTEXT;
  return env;
}

/**
 * Runs `argv` in a process group of its own and resolves once it has ended.
 * Past the time limit the whole process tree is killed; after the process
 * exits, whatever it left running in its group is killed too.
 */
export function runProcess(argv: readonly [command: string, ...args: string[]], options: RunOptions): Promise<ProcessOutcome> {
  const [command, ...args] = argv;
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const child = spawn(command, args, { cwd: options.cwd, env: benchEnv(options.env), detached: true, stdio: ["ignore", "pipe", "pipe"] });
    running.add(child);
    let timedOut = false;
    let wallMs = 0;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, options.timeoutMs);
    // Unread pipes fill up and block the process, so output is always consumed.
    const onOutput = options.onOutput ?? (() => {});
    child.stdout.on("data", onOutput);
    child.stderr.on("data", onOutput);
    child.once("error", (error) => {
      clearTimeout(timer);
      running.delete(child);
      reject(error);
    });
    child.once("exit", () => {
      clearTimeout(timer);
      wallMs = performance.now() - started;
      killTree(child);
      setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
      }, PIPE_GRACE_MS).unref();
    });
    child.once("close", (exitCode, signal) => {
      running.delete(child);
      resolve({ exitCode, signal, timedOut, wallMs });
    });
  });
}

/** Kills every process the bench is running, with everything each started. */
export function killRunning(): void {
  for (const child of running) killTree(child);
}

/**
 * SIGKILL to `child`, every descendant it has (Mitt starts shell commands
 * in process groups of their own, so killing the group is not enough), and
 * its process group (what remains of it once `child` has exited and its
 * descendants were handed to init).
 */
function killTree(child: ChildProcess): void {
  if (child.pid === undefined) return;
  for (const pid of descendants(child.pid)) kill(pid);
  kill(child.pid);
  kill(-child.pid);
}

/** Every process below `root`, from a snapshot of the process table. */
function descendants(root: number): number[] {
  const children = new Map<number, number[]>();
  for (const line of execFileSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8" }).split("\n")) {
    const [pid, parent] = line.trim().split(/\s+/).map(Number);
    if (!Number.isInteger(pid) || !Number.isInteger(parent)) continue;
    children.set(parent, [...(children.get(parent) ?? []), pid]);
  }
  const found: number[] = [];
  const visit = (pid: number): void => {
    for (const child of children.get(pid) ?? []) {
      found.push(child);
      visit(child);
    }
  };
  visit(root);
  return found;
}

/** SIGKILL to a process or (negative) a process group that may already be gone. */
function kill(target: number): void {
  try {
    process.kill(target, "SIGKILL");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ESRCH" && code !== "EPERM") throw error;
  }
}
