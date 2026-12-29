import { resolve } from "node:path";
import type { DaemonClient } from "mitt-daemon/client";
import { connectDaemon } from "../client/local.js";
import { Project } from "../client/project.js";
import { readKit } from "../project/kits/format.js";
import { isUsable } from "../project/kits/types.js";
import { findProjectRoot } from "../project/root.js";
import { kitContents } from "../setup/contents.js";
import { kitView } from "../setup/kits.js";
import type { KitContents, KitList, KitView } from "../setup/types.js";
import { bold, dim, green, print, red, yellow } from "./terminal.js";

export const KITS_HELP = `  mitt kits                 what Mitt can be set up for, and what it is set up for here
  mitt kits use <id|default> [--all]
                               the kit new sessions in this project begin with; --all: in every project
  mitt kits add <folder>    add one of your own; it stays in its folder
  mitt kits remove <id>     take one of yours away
  mitt kits check <folder>  whether a folder is a kit, and what in it can't be used`;

const BRINGS: ReadonlyArray<readonly [keyof KitContents, one: string, more: string]> = [
  ["skills", "skill", "skills"],
  ["commands", "command", "commands"],
  ["agents", "agent", "agents"],
  ["hooks", "hook", "hooks"],
  ["servers", "MCP server", "MCP servers"],
];

function kitLines(kit: KitView, current?: string): string {
  const { id, title, description, origin, path, has, needs, off, problem } = kit;
  const head = `${id === current ? green("▸") : " "} ${bold(id)}${title === id ? "" : `  ${title}`}${origin === "user" ? dim(`  yours, in ${path}`) : ""}`;
  if (problem) return [head, ...problem.split("\n").map((line) => `    ${red(line)}`)].join("\n");
  const brings = BRINGS.filter(([part]) => has[part] > 0).map(([part, one, more]) => `${has[part]} ${has[part] === 1 ? one : more}`);
  const missing = needs.filter(({ found }) => !found).map(({ command, for: use, optional, install }) => {
    const from = install ? `: ${install}` : "";
    return optional ? dim(`${command} isn't installed (${use}); it can do without${from}`) : yellow(`${command} isn't installed (${use})${from}`);
  });
  return [
    head,
    `    ${dim(description)}`,
    ...(brings.length ? [`    ${dim(`brings ${brings.join(", ")}`)}`] : []),
    ...(off.length ? [`    ${dim(`goes without ${off.join(", ")}`)}`] : []),
    ...missing.map((line) => `    ${line}`),
  ].join("\n");
}

const CHOSEN: Readonly<Record<KitList["set"], string>> = {
  session: "chosen for this session",
  here: "chosen for this project",
  "mitt.json": "named by this project's mitt.json",
  config: "named by your config, for every project",
  default: "what Mitt is unless you choose",
};

export function printKits({ kits, current, set, problem }: KitList): void {
  print(`${kits.map((kit) => kitLines(kit, current)).join("\n")}\n`);
  print(problem ? `${yellow(problem)}\n` : dim(`\n${current}: ${CHOSEN[set]}\n`));
}

/** `mitt kits …`: what Mitt is set up for. */
export async function kitsCommand([action, argument]: ReadonlyArray<string>, everywhere: boolean): Promise<number> {
  const named = (what: string): string => {
    if (!argument) throw new Error(`mitt kits ${action} <${what}>`);
    return argument;
  };
  switch (action) {
    case undefined: {
      const daemon = await connectDaemon();
      printKits(await daemon.callApp<KitList>("kits.list", { projectId: everywhere ? undefined : await projectHere(daemon) }));
      return 0;
    }
    case "use":
      return use(await connectDaemon(), named("id|default"), everywhere);
    case "add": {
      const path = resolve(named("folder"));
      const { kits } = await (await connectDaemon()).callApp<KitList>("kits.add", { path });
      const added = kits.find((kit) => kit.path === path);
      print(`${added ? kitLines(added) : path}\nadded: ${dim(`mitt --kit ${added?.id ?? "<id>"} for one session, mitt kits use ${added?.id ?? "<id>"} for this project`)}\n`);
      return 0;
    }
    case "remove": {
      const id = named("id");
      await (await connectDaemon()).callApp<KitList>("kits.remove", { id });
      print(`${id} is no longer one of your kits\n`);
      return 0;
    }
    case "check":
      return check(resolve(named("folder")));
    default:
      process.stderr.write(`Unknown kits command "${action}".\n${KITS_HELP}\n`);
      return 2;
  }
}

/** This folder's project, if the daemon has met it: listing kits is no reason to add one. */
async function projectHere(daemon: DaemonClient): Promise<string | undefined> {
  const root = await findProjectRoot(process.cwd());
  return (await daemon.instances()).find((instance) => instance.root === root)?.id;
}

async function use(daemon: DaemonClient, id: string, everywhere: boolean): Promise<number> {
  const project = everywhere ? undefined : await Project.open(daemon, process.cwd());
  const { current, set, problem } = await daemon.callApp<KitList>("kits.use", { projectId: project?.id, kit: id === "default" ? null : id });
  print(`new sessions${project ? ` in ${project.root}` : ""} begin with ${bold(current)} ${dim(`(${CHOSEN[set]})`)}\n${problem ? `${yellow(problem)}\n` : ""}`);
  return 0;
}

/** Reads a folder as Mitt would, for whoever is writing the kit: nothing is added or started, and no daemon is needed. */
async function check(folder: string): Promise<number> {
  const kit = await readKit(folder, "user");
  print(`${kitLines(await kitView(kit))}\n`);
  if (!isUsable(kit)) return 1;
  const { problems } = await kitContents(kit);
  print(problems.length ? `${problems.map((problem) => red(`✗ ${problem}`)).join("\n")}\n` : `${green("✓")} ${dim(`mitt kits add ${folder}`)}\n`);
  return problems.length ? 1 : 0;
}
