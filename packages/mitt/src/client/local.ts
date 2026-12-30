import { join } from "node:path";
import { DaemonClient, ensureDaemon, stopDaemon, type StoppedDaemon } from "mitt-daemon/client";
import { daemonHome, packageDir } from "../state/paths.js";
import { profileNow } from "../state/profile.js";

/*
 * This computer's daemon, which every command, page and program here works
 * through: found, started when it is needed, stopped. Each profile has its
 * own; it is this process's unless another is named.
 */

/** The running daemon, started in the background first if there is none. */
export function connectDaemon(profile = profileNow()): Promise<DaemonClient> {
  return ensureDaemon(daemonHome(profile), {
    command: process.execPath,
    args: [join(packageDir, "bin", "mitt.mjs"), "daemon", "run", "--profile", profile],
    logFile: daemonLog(profile),
  });
}

/** Where a daemon in the background writes what it has to say. */
export const daemonLog = (profile?: string): string => join(daemonHome(profile), "daemon.log");

/** The running daemon, if there is one. */
export function runningDaemon(profile?: string): Promise<DaemonClient | undefined> {
  return DaemonClient.connect(daemonHome(profile));
}

/** Stops the running daemon, if there is one, and waits until it is gone. */
export function stopRunningDaemon(profile?: string): Promise<StoppedDaemon | undefined> {
  return stopDaemon(daemonHome(profile));
}
