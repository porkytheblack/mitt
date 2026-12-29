// @ts-check
import { spawn } from "node:child_process";
import { Writable } from "node:stream";

/*
 * Programs in process groups of their own. When one ends or is stopped, all it
 * started goes with it: nothing runs on unseen, holding a port after whoever
 * asked for it has moved on.
 *
 * Plain JavaScript that needs only Node, like the other `.mjs` files here:
 * it also runs in machines that have nothing of ours (see ../line/program.ts).
 */

/** How long a group has to end once it is asked to. */
const GRACE_MS = 2_000;

/** @type {Set<number>} Groups that may still be running. None outlives this process. */
const groups = new Set();

process.once("exit", () => {
  for (const group of groups) signalGroup(group, "SIGKILL");
});

/**
 * Whether there was anything left in the group to signal; 0 only asks.
 * @param {number} group
 * @param {NodeJS.Signals | 0} signal
 */
function signalGroup(group, signal) {
  try {
    process.kill(-group, signal);
    return true;
  } catch {
    return false;
  }
}

/**
 * Asks a group to end, and makes it after a while.
 * @param {number} group
 */
export function stopGroup(group) {
  if (!signalGroup(group, "SIGTERM")) {
    groups.delete(group);
    return;
  }
  setTimeout(() => {
    signalGroup(group, "SIGKILL");
    groups.delete(group);
  }, GRACE_MS).unref();
}

/** Stops everything started here, and resolves once it is gone or its time is up. The rest dies with this process. */
export async function stopEverything() {
  for (const group of groups) signalGroup(group, "SIGTERM");
  const until = Date.now() + GRACE_MS;
  while (Date.now() < until && [...groups].some((group) => signalGroup(group, 0))) await new Promise((resolve) => setTimeout(resolve, 20));
}

/**
 * @param {string} command
 * @param {ReadonlyArray<string>} args
 * @param {{ cwd?: string, env: NodeJS.ProcessEnv, input?: boolean }} options
 * @returns {Promise<import("./computer.js").Process>}
 */
export function startProcess(command, args, { cwd, env, input = false }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, detached: true, stdio: [input ? "pipe" : "ignore", "pipe", "pipe"] });
    child.on("error", reject);
    child.once("spawn", () => {
      const group = /** @type {number} */ (child.pid);
      groups.add(group);
      let stopped = false;
      const stop = () => {
        stopped = true;
        if (groups.has(group)) stopGroup(group);
      };
      const stdin = child.stdin ?? new Writable({ write: (_chunk, _encoding, done) => done() });
      // A program may end without reading what it is given: how it ended says why.
      stdin.on("error", () => undefined);
      resolve({
        stdin,
        stdout: /** @type {import("node:stream").Readable} */ (child.stdout),
        stderr: /** @type {import("node:stream").Readable} */ (child.stderr),
        exited: new Promise((ended) => {
          child.once("close", (code, signal) => {
            const leftRunning = !stopped && signalGroup(group, 0);
            stopGroup(group);
            ended({ code, signal, leftRunning });
          });
        }),
        group,
        stop,
      });
    });
  });
}

/**
 * An environment with changes made to it; one without a value is taken out.
 * @param {NodeJS.ProcessEnv} env
 * @param {Readonly<Record<string, string | null | undefined>>} changes
 * @returns {NodeJS.ProcessEnv}
 */
export function changedEnv(env, changes) {
  const changed = { ...env };
  for (const [name, value] of Object.entries(changes)) {
    if (value === undefined || value === null) delete changed[name];
    else changed[name] = value;
  }
  return changed;
}
