import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { TestContext } from "node:test";
import type { ComputerFiles, OnDemandComputer } from "mitt-daemon/computer";
import { agentsComputer } from "../../src/project/computer.js";

/** A machine of a session's own, played by a folder: it is the machine's whole disk, so `/work` there is `<disk>/work` here. */
export async function machine(t: TestContext) {
  const disk = await realpath(await mkdtemp(join(tmpdir(), "mitt-machine-")));
  t.after(() => rm(disk, { recursive: true, force: true }));
  const here = (path: string) => join(disk, resolve("/", path));
  const placed = (part: unknown) => (typeof part === "string" && part.startsWith("/") ? here(part) : part);
  const state = { open: true };
  const files = Object.fromEntries(
    Object.entries(agentsComputer.files).map(([name, work]) => [name, (...asked: unknown[]) => (work as (...asked: unknown[]) => unknown)(...asked.map(placed))]),
  ) as unknown as ComputerFiles;
  const computer: OnDemandComputer = {
    ...agentsComputer,
    files,
    tmp: "/tmp",
    home: "/root",
    start: (command, args, options = {}) =>
      agentsComputer.start(command, args.map((arg) => placed(arg) as string), { ...options, ...(options.cwd ? { cwd: here(options.cwd) } : {}) }),
    close: () => {
      state.open = false;
    },
  };
  return { computer, disk, here, state, read: (path: string) => readFile(here(path), "utf8").catch(() => undefined) };
}
