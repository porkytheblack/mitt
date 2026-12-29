import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * A daemon's home directory:
 *
 *   daemon.json   where the running daemon listens (written once it does, removed when it stops)
 *   token         the bearer token clients and runs send (owner-only; kept across restarts)
 *   daemon.lock   which process owns this home (see lock.ts)
 *   data/         the app's data: Foundry's store, transcripts
 *   plugins/<n>/  each plugin's own files
 *   telling/      which threads are told how another one gets on (see driving/telling.ts)
 *   migrations.json  which data migrations have run (see migrations/store.ts)
 *   backups/      files as they were before a migration changed them
 */
export interface DaemonPaths {
  readonly home: string;
  readonly info: string;
  readonly token: string;
  readonly lock: string;
  /** The app's own data. */
  readonly data: string;
  readonly plugins: string;
  /** The daemon's record of what ran: Foundry's event log and every run, kept across restarts. */
  readonly history: string;
  /** Which threads are told how another one gets on. */
  readonly telling: string;
}

export function daemonPaths(home: string): DaemonPaths {
  return {
    home,
    info: join(home, "daemon.json"),
    token: join(home, "token"),
    lock: join(home, "daemon.lock"),
    data: join(home, "data"),
    plugins: join(home, "plugins"),
    history: join(home, "history"),
    telling: join(home, "telling"),
  };
}

/** What a running daemon publishes for its clients. */
export interface DaemonInfo {
  readonly pid: number;
  readonly url: string;
  readonly app: string;
  readonly startedAt: string;
}

export async function readInfo(paths: DaemonPaths): Promise<DaemonInfo | undefined> {
  try {
    const info = JSON.parse(await readFile(paths.info, "utf8")) as Partial<DaemonInfo>;
    return typeof info.pid === "number" && typeof info.url === "string" ? (info as DaemonInfo) : undefined;
  } catch {
    return undefined;
  }
}

export async function writeInfo(paths: DaemonPaths, info: DaemonInfo): Promise<void> {
  await writePrivate(paths.info, `${JSON.stringify(info, null, 2)}\n`);
}

export async function removeInfo(paths: DaemonPaths): Promise<void> {
  await rm(paths.info, { force: true });
}

export async function readToken(paths: DaemonPaths): Promise<string | undefined> {
  const token = (await readFile(paths.token, "utf8").catch(() => "")).trim();
  return token || undefined;
}

/**
 * The token for this start: the one the launcher chose (a person's own, for
 * clients beyond this machine), else the one kept from before, else a new one.
 */
export async function settleToken(paths: DaemonPaths, chosen?: string): Promise<string> {
  const token = chosen ?? (await readToken(paths)) ?? randomBytes(32).toString("base64url");
  await writePrivate(paths.token, `${token}\n`);
  return token;
}

async function writePrivate(file: string, text: string): Promise<void> {
  await writeFile(file, text, { mode: 0o600 });
  // writeFile keeps the mode of a file that already exists.
  await chmod(file, 0o600);
}

/** Replaces a file only its owner can read, in one step: whoever reads it, even after a crash, finds all of the old one or all of the new. */
export async function replacePrivate(file: string, text: string): Promise<void> {
  const temporary = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    await writePrivate(temporary, text);
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

export async function prepareHome(paths: DaemonPaths): Promise<void> {
  await mkdir(paths.home, { recursive: true, mode: 0o700 });
  await mkdir(paths.data, { recursive: true });
  await mkdir(paths.plugins, { recursive: true });
  await mkdir(paths.history, { recursive: true, mode: 0o700 });
}
