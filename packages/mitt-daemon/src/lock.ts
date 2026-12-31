import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import type { DaemonPaths } from "./state.js";

/*
 * One daemon per home: Foundry needs one runtime per data store, or schedules
 * and runs would be armed twice. The lock names the process that holds the
 * home by its number and by when it began. The number alone won't do: after a
 * daemon died, the next process with it may be anything, and in a container
 * that starts again it is often the next daemon itself.
 */

export class DaemonRunningError extends Error {
  constructor(readonly pid: number) {
    super(`A daemon is already running for this home (pid ${pid}).`);
  }
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** The live process holding the home's lock, if any. */
export async function lockHolder(paths: DaemonPaths): Promise<number | undefined> {
  return holderIn((await textOf(paths.lock)) ?? "");
}

/** Takes the home for this process, and answers with how to let it go. A lock left by a daemon that died is taken over. */
export async function takeLock(paths: DaemonPaths): Promise<() => Promise<void>> {
  await take(paths.lock, [process.pid, await beginningOf(process.pid)].join(" ").trim());
  return () => rm(paths.lock, { force: true });
}

/** How often one that waits for its turn looks whether it has come. */
const TURN_MS = 25;

/**
 * Does something that no other process of this computer does at the same
 * time: each waits for the one before. `file` says whose turn it is, and one
 * that died in its turn holds nobody up.
 */
export async function oneAtATime<T>(file: string, work: () => Promise<T>): Promise<T> {
  const itself = [process.pid, await beginningOf(process.pid)].join(" ").trim();
  for (;;) {
    try {
      await take(file, itself);
      break;
    } catch (error) {
      if (!(error instanceof DaemonRunningError)) throw error;
      await sleep(TURN_MS);
    }
  }
  try {
    return await work();
  } finally {
    await rm(file, { force: true });
  }
}

/**
 * Puts a process in a file, unless a live one is there. A dead one isn't just
 * removed: another daemon may have taken its place since it was read. Only
 * whoever claims that place first may have it, and a claim is a file taken in
 * the same way, so one left by a daemon that died holds nobody up.
 */
async function take(file: string, itself: string): Promise<void> {
  for (;;) {
    try {
      return await writeFile(file, itself, { flag: "wx" });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    const left = await textOf(file);
    if (left === undefined) continue;
    if (left === "" && (await isFresh(file))) {
      await sleep(20);
      continue;
    }
    // Our own process counts too: two daemons in one would share a data store.
    const pid = await holderIn(left);
    if (pid) throw new DaemonRunningError(pid);
    const claim = `${file}.${createHash("sha256").update(left).digest("hex").slice(0, 12)}`;
    await take(claim, itself);
    if ((await textOf(file)) === left) return rename(claim, file);
    await rm(claim);
  }
}

/** Whether a file was made just now: whoever made this one is about to write in it who they are. */
async function isFresh(file: string): Promise<boolean> {
  const made = await stat(file).catch(() => undefined);
  return made !== undefined && Math.abs(Date.now() - made.mtimeMs) < 1_000;
}

/** The process a lock names, while it is still that one. */
async function holderIn(lock: string): Promise<number | undefined> {
  const [, number, began] = /^(\d+) ?(.*)$/.exec(lock.trim()) ?? [];
  const pid = Number(number);
  if (!pid || !isAlive(pid)) return undefined;
  // Where one of the two doesn't say when it began, the number has to do.
  const beginning = began ? await beginningOf(pid) : undefined;
  return beginning === undefined || beginning === began ? pid : undefined;
}

/** What a file says; undefined when it isn't there. */
async function textOf(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/**
 * When a process began, in its system's words: the same however often it is
 * asked, and others for the next process with that number. Undefined where
 * the system doesn't tell.
 */
async function beginningOf(pid: number): Promise<string | undefined> {
  try {
    if (process.platform === "linux") {
      const [stat, boot] = await Promise.all([readFile(`/proc/${pid}/stat`, "utf8"), readFile("/proc/sys/kernel/random/boot_id", "utf8").catch(() => "")]);
      // The 22nd field, in ticks since that boot. The second is the program's name in brackets, which may hold anything.
      return `${boot.trim()} ${stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]}`.trim();
    }
    const { stdout } = await promisify(execFile)("/bin/ps", ["-o", "lstart=", "-p", String(pid)], { env: { LC_ALL: "C", TZ: "UTC" } });
    return stdout.trim() || undefined;
  } catch {
    return undefined;
  }
}
