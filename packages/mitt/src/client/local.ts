import { join } from "node:path";
import { DaemonClient, ensureDaemon, stopDaemon, type StoppedDaemon } from "mitt-daemon/client";
import { daemonHome, packageDir } from "../state/paths.js";

/*
 * This computer's daemon, which every command, page and program here works
 * through: found, started when it is needed, stopped.
 */

/** The running daemon, started in the background first if there is none. */
export function connectDaemon(): Promise<DaemonClient> {
  return ensureDaemon(daemonHome(), {
    command: process.execPath,
    args: [join(packageDir, "bin", "mitt.mjs"), "daemon", "run"],
    logFile: daemonLog(),
  });
}

/** Where a daemon in the background writes what it has to say. */
export const daemonLog = (): string => join(daemonHome(), "daemon.log");

/** The running daemon, if there is one. */
export function runningDaemon(): Promise<DaemonClient | undefined> {
  return DaemonClient.connect(daemonHome());
}

/** Stops the running daemon, if there is one, and waits until it is gone. */
export function stopRunningDaemon(): Promise<StoppedDaemon | undefined> {
  return stopDaemon(daemonHome());
}
