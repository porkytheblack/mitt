import { spawn } from "node:child_process";
import { mkdir, open } from "node:fs/promises";
import { dirname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { isAlive, lockHolder } from "../lock.js";
import { daemonPaths, readInfo } from "../state.js";
import { DaemonClient } from "./client.js";

/** How to start a daemon process for a home when none runs. */
export interface DaemonLaunch {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  /** Where the detached daemon writes its output. */
  readonly logFile: string;
  readonly cwd?: string;
  /** How long to wait for it to answer. Default 60 s (the first start compiles the app). */
  readonly timeoutMs?: number;
}

/**
 * The daemon for this home, started in the background if none runs. One that
 * holds the home without answering is starting, or on its way out: it is
 * waited for, and ours starts once the home is free. When two clients race to
 * start one, the second daemon finds the lock taken and exits, and both
 * clients connect to the first.
 */
export async function ensureDaemon(home: string, launch: DaemonLaunch): Promise<DaemonClient> {
  const paths = daemonPaths(home);
  const timeoutMs = launch.timeoutMs ?? 60_000;
  const deadline = Date.now() + timeoutMs;
  let ours: { exited: boolean } | undefined;
  for (;;) {
    const client = await DaemonClient.connect(home);
    if (client) return client;
    const holder = await lockHolder(paths);
    if (Date.now() >= deadline) {
      const who = holder ? `The daemon (pid ${holder})` : "The daemon";
      throw new Error(`${who} didn't answer within ${Math.round(timeoutMs / 1000)} s; see ${launch.logFile}.`);
    }
    if (holder === undefined) {
      if (ours?.exited) throw new Error(`The daemon stopped while starting; see ${launch.logFile}.`);
      ours ??= await start(launch);
    }
    await sleep(150);
  }
}

/**
 * The daemon that hosts a run, for the run itself. A daemon has turns begin
 * before it listens, those that waited as the last one stopped, so one that
 * is starting is waited for. Undefined when no daemon has the home.
 */
export async function hostingDaemon(home: string, { timeoutMs = 60_000 } = {}): Promise<DaemonClient | undefined> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const client = await DaemonClient.connect(home);
    if (client || Date.now() >= deadline || (await lockHolder(daemonPaths(home))) === undefined) return client;
    await sleep(100);
  }
}

/** Starts the process on its own, so it outlasts this one. `exited` says whether it is over already. */
async function start({ command, args, cwd, logFile }: DaemonLaunch): Promise<{ exited: boolean }> {
  await mkdir(dirname(logFile), { recursive: true });
  const log = await open(logFile, "a");
  const state = { exited: false };
  try {
    const child = spawn(command, [...args], { cwd, detached: true, stdio: ["ignore", log.fd, log.fd] });
    child.once("exit", () => (state.exited = true));
    child.unref();
  } finally {
    await log.close();
  }
  return state;
}

export interface StoppedDaemon {
  readonly pid: number;
  /** Whether its process is over. False when it was asked to stop and hadn't in the time given. */
  readonly gone: boolean;
}

/**
 * Stops the home's daemon and waits until its process is over, so the home is
 * free for the next one: before that it ends its turns, closes what its
 * plugins opened and writes down what ran. Undefined when none was running.
 */
export async function stopDaemon(home: string, { timeoutMs = 30_000 } = {}): Promise<StoppedDaemon | undefined> {
  const [daemon, info] = [await DaemonClient.connect(home), await readInfo(daemonPaths(home))];
  if (!daemon || !info) return undefined;
  await daemon.stop();
  const deadline = Date.now() + timeoutMs;
  while (isAlive(info.pid)) {
    if (Date.now() >= deadline) return { pid: info.pid, gone: false };
    await sleep(50);
  }
  return { pid: info.pid, gone: true };
}
