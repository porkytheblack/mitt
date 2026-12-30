import { parseArgs } from "node:util";
import { plain } from "mitt-daemon/client";
import type { Mode } from "../client/turn.js";
import type { Place } from "./place.js";

/** The commands that also work with another computer's Mitt. */
const REMOTE = new Set(["run", "sessions", "ps", "web", "mcp"]);

/** `mitt …`, to its exit code. */
export async function main(argv: string[]): Promise<number> {
  try {
    return await run(argv);
  } catch (error) {
    process.stderr.write(plain(`mitt: ${error instanceof Error ? error.message : String(error)}\n`));
    return 1;
  }
}

/** Runs the command. Each loads what it needs and no more: some are run often, and one stays for as long as another agent works. */
async function run(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      continue: { type: "boolean", short: "c" },
      session: { type: "string", short: "s" },
      worktree: { type: "boolean", short: "w" },
      sandbox: { type: "boolean", short: "x" },
      plan: { type: "boolean" },
      auto: { type: "boolean" },
      kit: { type: "string" },
      yes: { type: "boolean", short: "y" },
      remote: { type: "string" },
      project: { type: "string" },
      create: { type: "boolean" },
      approve: { type: "boolean" },
      host: { type: "string" },
      port: { type: "string" },
      dev: { type: "boolean" },
      all: { type: "boolean", short: "a" },
      here: { type: "boolean" },
      skill: { type: "string", multiple: true },
      refresh: { type: "boolean" },
      force: { type: "boolean" },
      empty: { type: "boolean" },
      profile: { type: "string" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });
  if (values.help) {
    process.stdout.write(`${(await import("./help.js")).HELP}\n`);
    return 0;
  }
  if (values.version) {
    process.stdout.write(`${await (await import("../state/version.js")).mittVersion()}\n`);
    return 0;
  }
  // Before anything looks for the config or a daemon: each profile has its own.
  if (values.profile !== undefined) {
    const [{ profileNamed }, { useProfile }] = [await import("../profiles/store.js"), await import("../state/profile.js")];
    useProfile((await profileNamed(values.profile)).id);
  }
  const [command, ...rest] = positionals;
  if (values.remote !== undefined && !REMOTE.has(command ?? "")) {
    throw new Error(command === undefined
      ? "A session in the terminal is with this computer's Mitt. mitt run --remote sends one message, and mitt web --remote opens its page."
      : `mitt ${command} is about this computer's Mitt; --remote is for ${[...REMOTE].join(", ")}.`);
  }
  const place: Place = { remote: values.remote, project: values.project, create: values.create };
  const mode: Mode = values.plan ? "plan" : values.auto ? "auto" : "build";
  if (values.worktree && values.sandbox) throw new Error("A session works in a worktree or in a sandbox, not in both.");
  const workspace = values.worktree ? ("worktree" as const) : values.sandbox ? ("sandbox" as const) : undefined;
  const session = { session: values.session, latest: values.continue, workspace, kit: values.kit };
  switch (command) {
    case undefined:
      return (await import("./interactive.js")).interactiveCommand({ ...place, ...session, mode });
    case "run":
      return (await import("./run.js")).runCommand(rest, { ...place, ...session, mode, yes: values.yes ?? false });
    case "sessions":
      return (await import("./sessions.js")).sessionsCommand(place, values.all ?? false);
    case "ps":
      return (await import("./ps.js")).psCommand(values.all ?? false, values.remote);
    case "web":
      return (await import("./web.js")).webCommand(rest[0], { remote: values.remote, port: values.port, dev: values.dev ?? false });
    case "mcp":
      return (await import("./mcp.js")).mcpCommand({ remote: values.remote, project: values.project, approve: values.approve ?? false });
    case "kits":
      return (await import("./kits.js")).kitsCommand(rest, values.all ?? false);
    case "skills":
    case "plugins":
      return (await import("./additions.js")).additionsCommand(command, rest, { names: values.skill ?? [], all: values.all ?? false, here: values.here ?? false, yes: values.yes ?? false });
    case "config":
      return (await import("./config.js")).configCommand(rest);
    case "models":
      return (await import("./config.js")).modelsCommand(rest, values.refresh ?? false);
    case "migrate":
      return (await import("./migrate.js")).migrateCommand(rest);
    case "profiles":
      return (await import("./profiles.js")).profilesCommand(rest, { empty: values.empty ?? false, force: values.force ?? false });
    case "daemon":
      return (await import("./daemon.js")).daemonCommand(rest[0], { host: values.host, port: values.port }, { force: values.force ?? false, one: values.profile !== undefined });
    case "serve":
      return (await import("./daemon.js")).runInForeground({ host: values.host, port: values.port ?? "4150" });
    default:
      process.stderr.write(`Unknown command ${JSON.stringify(command)}.\n\n${(await import("./help.js")).HELP}\n`);
      return 2;
  }
}
