import { spawn } from "node:child_process";
import { providers } from "glove-core/models/providers";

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
  readonly cwd: string;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  /** Most characters of output kept: the start and the end, with the middle cut. */
  readonly maxOutput?: number;
}

/**
 * Mitt's own credentials: the model providers' keys. Commands the model
 * writes never see them. Everything else in the user's environment passes
 * through, as in their own shell: builds need their registry and forge tokens.
 */
const MODEL_KEYS = new Set(
  Object.values(providers)
    .flatMap((provider) => [provider.envVar, ...(provider.fallbackEnvVars ?? [])])
    // AWS credentials are the user's for everything else too (Bedrock reads them).
    .filter((name) => name && !name.startsWith("AWS_")),
);

export function commandEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (name.startsWith("MITT_") || name.startsWith("FOUNDRY_")) continue;
    if (MODEL_KEYS.has(name)) continue;
    // Inherited from a test runner, it makes `node --test` exit 0 whatever its tests do.
    if (name === "NODE_TEST_CONTEXT") continue;
    env[name] = value;
  }
  // Nothing a command starts should wait on a terminal that no one is watching.
  return { ...env, CI: env.CI ?? "1", GIT_TERMINAL_PROMPT: "0", GIT_PAGER: "cat", PAGER: "cat", NO_COLOR: "1" };
}

/** Process groups of commands still running, killed if this process exits first. */
const live = new Set<number>();
let exitHook = false;
function track(pid: number): void {
  live.add(pid);
  if (exitHook) return;
  exitHook = true;
  process.once("exit", () => {
    for (const group of live) {
      try {
        process.kill(-group, "SIGKILL");
      } catch { /* already gone */ }
    }
  });
}

/**
 * Runs a command with bash in its own process group, so a timeout or an
 * abort stops everything it started, not just the shell. So does the end of
 * the command: what it left running in the background (`server &` with its
 * output sent elsewhere) is stopped too, so nothing outlives the command
 * unseen, holding a port after the session has moved on.
 */
export function runShell(command: string, options: ShellOptions): Promise<ShellResult> {
  const maxOutput = options.maxOutput ?? 30_000;
  const timeoutMs = options.timeoutMs ?? 120_000;
  return new Promise((resolve) => {
    const child = spawn("bash", ["-c", command], {
      cwd: options.cwd,
      env: commandEnv(),
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (child.pid) track(child.pid);
    let head = "";
    let tail = "";
    let total = 0;
    const take = (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      total += text.length;
      if (head.length < maxOutput / 2) {
        const room = maxOutput / 2 - head.length;
        head += text.slice(0, room);
        tail = (tail + text.slice(room)).slice(-maxOutput / 2);
      } else {
        tail = (tail + text).slice(-maxOutput / 2);
      }
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);

    let timedOut = false;
    let aborted = false;
    const kill = () => {
      try {
        if (child.pid) process.kill(-child.pid, "SIGTERM");
      } catch { /* already gone */ }
      setTimeout(() => {
        try {
          if (child.pid) process.kill(-child.pid, "SIGKILL");
        } catch { /* already gone */ }
      }, 2_000).unref();
    };
    const timer = setTimeout(() => { timedOut = true; kill(); }, timeoutMs);
    const onAbort = () => { aborted = true; kill(); };
    options.signal?.addEventListener("abort", onAbort, { once: true });
    if (options.signal?.aborted) onAbort();

    const finish = (exitCode: number | null, signal: NodeJS.Signals | null) => {
      clearTimeout(timer);
      let leftRunning = false;
      if (child.pid && !timedOut && !aborted) {
        try {
          process.kill(-child.pid, 0);
          leftRunning = true;
          kill();
        } catch { /* nothing left in the group */ }
      }
      if (child.pid) live.delete(child.pid);
      options.signal?.removeEventListener("abort", onAbort);
      const truncated = total > head.length + tail.length;
      const output = truncated
        ? `${head}\n\n… ${total - head.length - tail.length} characters cut …\n\n${tail}`
        : head + tail;
      resolve({ exitCode, signal, output, timedOut, aborted, truncated, leftRunning });
    };
    child.on("error", (error) => {
      take(Buffer.from(String(error.message)));
      finish(127, null);
    });
    child.on("close", finish);
  });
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
 * Starts a command that keeps running, a dev server or a watcher, in its own
 * process group with the same environment `runShell` gives. Its output waits
 * to be read. Whoever starts one stops it: nothing here outlives the process
 * that started it (see `track`).
 */
export function startBackground(command: string, options: { readonly cwd: string }): BackgroundCommand {
  const child = spawn("bash", ["-c", command], { cwd: options.cwd, env: commandEnv(), detached: true, stdio: ["ignore", "pipe", "pipe"] });
  if (child.pid) track(child.pid);
  let unread = "";
  let dropped = 0;
  let exitCode: number | null = null;
  let signal: NodeJS.Signals | null = null;
  let running = true;
  const take = (chunk: Buffer) => {
    unread += chunk.toString("utf8");
    if (unread.length > BACKGROUND_BUFFER) {
      dropped += unread.length - BACKGROUND_BUFFER;
      unread = unread.slice(-BACKGROUND_BUFFER);
    }
  };
  child.stdout.on("data", take);
  child.stderr.on("data", take);
  const done = new Promise<void>((resolve) => {
    child.once("error", (error) => {
      take(Buffer.from(error.message));
      exitCode = 127;
      running = false;
      resolve();
    });
    child.once("close", (code, how) => {
      exitCode = code;
      signal = how;
      running = false;
      if (child.pid) live.delete(child.pid);
      resolve();
    });
  });
  const group = (name: NodeJS.Signals) => {
    try {
      if (child.pid) process.kill(-child.pid, name);
    } catch { /* already gone */ }
  };
  return {
    command,
    startedAt: Date.now(),
    get running() {
      return running;
    },
    done,
    read(max = 30_000) {
      let output = unread;
      let truncated = dropped > 0;
      if (dropped > 0) output = `… ${dropped} earlier characters dropped …\n${output}`;
      if (output.length > max) {
        output = `${output.slice(0, max / 2)}\n\n… ${output.length - max} characters cut …\n\n${output.slice(-max / 2)}`;
        truncated = true;
      }
      unread = "";
      dropped = 0;
      return { output, truncated, running, exitCode, signal };
    },
    async stop() {
      if (!running) return;
      group("SIGTERM");
      const timer = setTimeout(() => group("SIGKILL"), 3_000);
      timer.unref();
      await done;
      clearTimeout(timer);
      // What it started may outlive the shell: the group goes with it.
      group("SIGKILL");
    },
  };
}
