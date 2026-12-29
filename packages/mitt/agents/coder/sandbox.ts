import { rm, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { bringFolder, copyFile, thisComputer, type Computer, type OnDemandComputer } from "mitt-daemon/computer";
import { inside } from "../../src/project/paths.js";
import { isSecretName } from "../../src/project/permissions.js";
import type { Catalogue } from "../../src/project/plugins.js";
import { runShell } from "../../src/project/shell.js";
import { Workspace } from "../../src/project/workspace.js";
import { scratchDir, uploadsDir } from "../../src/state/paths.js";
import type { TurnChanges } from "./changes.js";
import type { ThreadResults } from "./host.js";

/*
 * What a run whose session has a machine of its own sees to, and one on the
 * person's computer needn't. The run is at home all the same, and so are the
 * person's files, their skills and whoever takes the results: only its hands
 * are on the machine. What the agent needs is brought there and what it
 * hands over is fetched.
 */

export class Sandbox {
  readonly ws: Workspace;
  private readonly uploads: string;
  private readonly fetched: string;

  constructor(root: string, private readonly computer: OnDemandComputer, conversationId: string) {
    this.ws = Workspace.sandbox(root, computer);
    this.uploads = uploadsDir(conversationId);
    this.fetched = join(scratchDir(conversationId), "fetched");
  }

  /**
   * What the machine may have of what the person and the project set up:
   * nothing that would have the project's own programs run on the person's
   * computer. The folders that the rest names are brought to the machine, at
   * the same paths, but for what may hold credentials and git's own.
   */
  async take(catalogue: Catalogue): Promise<Catalogue> {
    const taken = { ...catalogue, mcp: this.reaches(catalogue.mcp) };
    for (const folder of foldersIn(taken)) await bringFolder(folder, thisComputer, this.computer, { leaveOut: (name) => name === ".git" || isSecretName(name) });
    return taken;
  }

  /** The servers a session there may use: a program of the project's would run on the person's computer. */
  reaches = (servers: Catalogue["mcp"]): Catalogue["mcp"] => servers.filter(({ stdio, origin, personal }) => !stdio || origin === "user" || personal);

  /** Brings the files the person handed the session, all of them: they gave them for this work. */
  async bringUploads(signal?: AbortSignal): Promise<void> {
    await bringFolder(this.uploads, thisComputer, this.computer, { signal });
  }

  /** Results handed over from the machine, as whoever takes them on this computer wants them. */
  results(thread: ThreadResults): ThreadResults {
    return new FetchedResults(thread, this.computer, this.fetched);
  }

  async close(): Promise<void> {
    this.computer.close();
    // Whoever took a result has it now.
    await rm(this.fetched, { recursive: true, force: true });
  }
}

/** The folders that what the agent is told may lead into: those of its skills, its kit, and the plugins it has something of. */
function foldersIn({ skills, commands, agents, plugins, kit }: Catalogue): string[] {
  const used = new Set([...skills, ...commands, ...agents].map(({ plugin }) => plugin));
  const named = [
    ...skills.map(({ path }) => path),
    ...plugins.filter(({ name, off }) => !off && used.has(name)).map(({ root }) => root),
    ...(kit ? [kit.root] : []),
  ];
  return [...new Set(named)].filter((folder, _index, folders) => !folders.some((other) => other !== folder && inside(folder, other)));
}

/** Most that is fetched for one result. */
const LARGEST = 1024 ** 3;

class FetchedResults implements ThreadResults {
  constructor(private readonly thread: ThreadResults, private readonly machine: Computer, private readonly folder: string) {}

  expected(signal?: AbortSignal) {
    return this.thread.expected(signal);
  }

  async deliver(delivery: Parameters<ThreadResults["deliver"]>[0], signal?: AbortSignal) {
    const { file, files, folder } = delivery;
    if (file !== undefined) return this.thread.deliver({ ...delivery, file: await this.fetch(file, LARGEST, signal) }, signal);
    if (!files || folder === undefined) return this.thread.deliver(delivery, signal);
    let room = LARGEST;
    const here: Array<{ name: string; path: string }> = [];
    for (const { name, path } of files) {
      const fetched = await this.fetch(path, room, signal);
      room -= (await stat(fetched)).size;
      here.push({ name, path: fetched });
    }
    return this.thread.deliver({ ...delivery, files: here, folder: this.placeOf(folder) }, signal);
  }

  private async fetch(path: string, maxBytes: number, signal?: AbortSignal): Promise<string> {
    const here = this.placeOf(path);
    await copyFile({ computer: this.machine, path }, { computer: thisComputer, path: here }, { maxBytes, signal });
    return here;
  }

  /**
   * Always the same place for the same file, since a result is known by where
   * it is from. The machine says what its paths are: whatever it says, they
   * stay in the folder.
   */
  private placeOf(path: string): string {
    return resolve(this.folder, `.${resolve("/", path)}`);
  }
}

/**
 * From a sandbox only commits reach the person, as the session's branch. A
 * turn that would end with changes it didn't commit is sent back for them,
 * once: some are left on purpose.
 */
export class Uncommitted {
  private asked = false;

  constructor(private readonly ws: Workspace, private readonly changes: TurnChanges) {}

  /** What to send the agent back with, or undefined when it may finish. */
  async next(signal?: AbortSignal): Promise<string | undefined> {
    if (this.asked || this.changes.total === 0) return undefined;
    const { exitCode, output } = await runShell(this.ws, "git status --short --untracked-files=normal", { signal, timeoutMs: 30_000, maxOutput: 4_000 });
    if (exitCode !== 0 || !output.trim()) return undefined;
    this.asked = true;
    return [
      "You said you were done, but these changes aren't committed, so the user won't get them:",
      "",
      output.trimEnd(),
      "",
      "Commit what belongs to the work. What doesn't, such as a build's output, remove or have git ignore. If you left something uncommitted on purpose, say so and finish.",
    ].join("\n");
  }
}
