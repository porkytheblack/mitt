import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { stopGroup } from "../../computer/process.mjs";

const run = promisify(execFile);

/**
 * The ports the programs of these process groups listen on, by group. Where
 * there is no `lsof`, nobody knows, and none is told.
 */
export async function portsOf(groups: ReadonlyArray<number>): Promise<ReadonlyMap<number, ReadonlyArray<number>>> {
  const ports = new Map<number, number[]>();
  if (groups.length === 0) return ports;
  // It answers 1 when it finds nothing, or not all that was asked for.
  const said = await run("lsof", ["-nP", "-a", "-g", groups.join(","), "-iTCP", "-sTCP:LISTEN", "-Fgn"]).then(({ stdout }) => stdout, (error: { stdout?: string }) => error.stdout ?? "");
  let group = 0;
  for (const line of said.split("\n")) {
    if (line.startsWith("g")) group = Number(line.slice(1));
    const port = Number(/^n.*:(\d+)$/.exec(line)?.[1] ?? NaN);
    if (!Number.isInteger(port)) continue;
    const found = ports.get(group) ?? [];
    if (!found.includes(port)) ports.set(group, [...found, port].sort((a, b) => a - b));
  }
  return ports;
}

/** How far a program's start may be from when it was noted down. */
const SAME_START_MS = 5_000;

/**
 * Stops what a daemon that was killed left running, if it still does: the
 * number of its group may be another program's by now. Says whether it did.
 */
export async function stopLeftover(group: number, startedAt: string): Promise<boolean> {
  const started = await run("ps", ["-o", "lstart=", "-p", String(group)], { env: { ...process.env, LC_ALL: "C" } }).then(({ stdout }) => Date.parse(stdout.trim()), () => NaN);
  if (!(Math.abs(started - Date.parse(startedAt)) <= SAME_START_MS)) return false;
  stopGroup(group);
  return true;
}
