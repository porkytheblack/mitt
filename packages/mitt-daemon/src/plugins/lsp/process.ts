import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

/** Process groups of servers still running, killed if the daemon exits first. */
const live = new Set<number>();
let exitHook = false;

/**
 * Starts a server in its own process group, so stopping it also stops what
 * it started (typescript-language-server runs tsserver, for one). Once the
 * server itself exits, whatever is left in its group is killed.
 */
export function spawnServer(command: string, args: ReadonlyArray<string>, cwd: string): ChildProcessWithoutNullStreams {
  const child = spawn(command, [...args], { cwd, detached: true, stdio: "pipe" });
  const pid = child.pid;
  if (pid !== undefined) {
    track(pid);
    child.once("exit", () => {
      live.delete(pid);
      killGroup(pid, "SIGKILL");
    });
  }
  return child;
}

export function killGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch { /* already gone */ }
}

function track(pid: number): void {
  live.add(pid);
  if (exitHook) return;
  exitHook = true;
  process.once("exit", () => {
    for (const group of live) killGroup(group, "SIGKILL");
  });
}
