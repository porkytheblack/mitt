import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { daemonPaths, migrationOwners, migrationStatus, type OwnerStatus } from "mitt-daemon";
import { findProjectRoot } from "../project/root.js";
import { mittApp } from "../daemon/app.js";
import { connectDaemon, runningDaemon } from "../client/local.js";
import { mittPlugins } from "../daemon/launch.js";
import { ConfigDocument, globalConfigPath, readUserConfig } from "../project/config.js";
import { updateUserConfig } from "../project/user-config.js";
import { daemonHome } from "../state/paths.js";
import { bold, dim, green, print, red, yellow } from "./terminal.js";

export const MIGRATE_HELP = `  mitt migrate status       what format your config, this project's mitt.json and Mitt's data are in
  mitt migrate              bring them up to date: your config now, the data as the daemon starts`;

/** `mitt migrate [status]`. */
export async function migrateCommand(args: ReadonlyArray<string>): Promise<number> {
  const [action] = args;
  if (action !== undefined && action !== "status") {
    process.stderr.write(`Unknown migrate command "${action}".\n${MIGRATE_HELP}\n`);
    return 2;
  }
  if (action === undefined) {
    const config = await fileVersion(globalConfigPath());
    if (config.version !== undefined && config.version < ConfigDocument.latest) {
      await updateUserConfig({});
      print(`Upgraded ${tilde(config.file)} from version ${config.version} to ${ConfigDocument.latest}; the old file is beside it as ${tilde(`${config.file}.v${config.version}.bak`)}.\n`);
    }
    // The daemon migrates its data as it starts, before anything reads it.
    if (!(await runningDaemon())) {
      print(dim("Starting the daemon, which migrates Mitt's data as it starts…\n"));
      await connectDaemon();
    }
  }
  return printStatus();
}

async function printStatus(): Promise<number> {
  let problems = 0;
  const home = daemonHome();
  const owners = migrationOwners(daemonPaths(home), mittApp, mittPlugins(await readUserConfig().catch(() => ({}))));
  let statuses: OwnerStatus[];
  try {
    statuses = await migrationStatus(home, owners);
  } catch (error) {
    print(`${bold("Mitt's data")}  ${tilde(home)}\n  ${red("✗")} ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
  const applied = statuses.flatMap((status) => status.applied.map((item) => ({ owner: status.name, ...item })));
  const pending = statuses.flatMap((status) => status.pending.map((item) => ({ owner: status.name, ...item })));
  const unknown = statuses.flatMap((status) => status.unknown.map((id) => `${status.name}/${id}`));
  print(`${bold("Mitt's data")}  ${tilde(home)}\n`);
  if (unknown.length) {
    problems++;
    print(`  ${red("✗")} migrated by a newer Mitt (${unknown.join(", ")}): this one won't start on it. Update Mitt.\n`);
  } else if (pending.length) {
    const running = await runningDaemon();
    print(`  ${yellow("•")} ${pending.length} migration(s) to run${running ? ": the daemon running now is older than this Mitt; restart it (mitt daemon stop)" : " when the daemon next starts"}\n`);
  } else {
    print(`  ${green("✓")} up to date${applied.length ? `: ${applied.length} migration(s) applied` : ""}\n`);
  }
  const width = Math.max(0, ...[...applied, ...pending].map((item) => `${item.owner} ${item.id}`.length));
  for (const item of applied) print(`  ${dim(`${`${item.owner} ${item.id}`.padEnd(width)}  ${item.at.slice(0, 10)}`)}  ${item.note ?? ""}\n`);
  for (const item of pending) print(`  ${`${item.owner} ${item.id}`.padEnd(width)}  ${yellow("pending   ")}  ${item.note}\n`);

  const config = await fileVersion(globalConfigPath());
  print(`\n${bold("Your config")}  ${tilde(config.file)}\n  ${describeVersion(config, "mitt migrate upgrades it, keeping the old file beside it")}\n`);
  if (config.problem || (config.version ?? 0) > ConfigDocument.latest) problems++;

  const root = await findProjectRoot(process.cwd()).catch(() => undefined);
  if (root) {
    const project = await fileVersion(join(root, "mitt.json"));
    if (project.version !== undefined || project.problem) {
      print(`\n${bold("This project's mitt.json")}  ${tilde(project.file)}\n  ${describeVersion(project, "Mitt reads it through the steps between versions and never rewrites it")}\n`);
      if (project.problem || (project.version ?? 0) > ConfigDocument.latest) problems++;
    }
  }
  return problems ? 1 : 0;
}

interface FileVersion {
  readonly file: string;
  /** Absent when the file doesn't exist or can't be read. */
  readonly version?: number;
  readonly problem?: string;
}

async function fileVersion(file: string): Promise<FileVersion> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { file };
    return { file, problem: (error as Error).message };
  }
  try {
    const document: unknown = JSON.parse(text);
    const version = ConfigDocument.versionOf(document, file);
    // Read it whole too, so a file that won't load says so here.
    if (version <= ConfigDocument.latest) ConfigDocument.read(document, file);
    return { file, version };
  } catch (error) {
    return { file, problem: error instanceof Error ? error.message : String(error) };
  }
}

function describeVersion(found: FileVersion, older: string): string {
  if (found.problem) return `${red("✗")} ${found.problem}`;
  if (found.version === undefined) return dim("none yet");
  const latest = ConfigDocument.latest;
  if (found.version > latest) return `${red("✗")} version ${found.version}, written by a newer Mitt; this one reads up to ${latest}. Update Mitt.`;
  if (found.version < latest) return `${yellow("•")} version ${found.version}; the latest is ${latest}. ${older}.`;
  return `${green("✓")} version ${found.version}, the latest`;
}

const tilde = (path: string) => (path.startsWith(homedir()) ? `~${path.slice(homedir().length)}` : path);
