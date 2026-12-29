import { resolve } from "node:path";
import { counted, type DaemonClient } from "mitt-daemon/client";
import { connectDaemon } from "../client/local.js";
import { Project } from "../client/project.js";
import type { Changes, Placed, PluginDetails, PluginLook, PluginOffer, PluginView, Runs, Setup, SkillLook, SkillOffer, SkillView, SourceView, UpdateState } from "../setup/types.js";
import { LineReader } from "./line-reader.js";
import { bold, dim, green, print, red, short, yellow } from "./terminal.js";

export const ADDITIONS_HELP = `  mitt skills [--here]      your skills, or with --here this project's
  mitt skills add <from> [name …|--all] [--here] [-y]
                               add skills from owner/repo on GitHub, an address (skills.sh
                               too) or a folder; --here: to this project
  mitt skills update [name …] [--here] [-y]
                               take what is newer where they came from, once you have seen it
  mitt skills remove <name> [--here]
                               take one away; its files are moved, not deleted
  mitt plugins              your plugins, and what each brings
  mitt plugins add <from> [name …] [-y]
                               add plugins in Claude Code's format, from a marketplace or alone
  mitt plugins update [name …] [-y]
  mitt plugins remove <name>`;

/** What these commands ask of the daemon. */
export type Asked = Pick<DaemonClient, "callApp">;

export interface AdditionsOptions {
  /** Names given as `--skill`, besides those after the address. */
  readonly names: ReadonlyArray<string>;
  readonly all: boolean;
  /** For the project of this folder, not for the person. Only skills can be. */
  readonly here: boolean;
  /** Take what was asked for without asking again. */
  readonly yes: boolean;
}

interface Wanted {
  readonly daemon: Asked;
  readonly projectId?: string;
  readonly names: ReadonlyArray<string>;
  readonly all: boolean;
  /** Asks before something is taken. */
  readonly confirm: (question: string) => Promise<boolean>;
}

/** `mitt skills …` and `mitt plugins …`: what the person or a project has, and more of it from elsewhere. */
export async function additionsCommand(what: "skills" | "plugins", [action, ...rest]: ReadonlyArray<string>, options: AdditionsOptions): Promise<number> {
  if (what === "plugins" && options.here) throw new Error("Plugins are yours, in every project. --here is for skills.");
  if (action !== undefined && !["add", "update", "remove"].includes(action)) {
    process.stderr.write(`Unknown ${what} command "${action}".\n${ADDITIONS_HELP}\n`);
    return 2;
  }
  const daemon = await connectDaemon();
  const projectId = options.here ? (await Project.open(daemon, process.cwd())).id : undefined;
  const wanted: Wanted = { daemon, projectId, names: [...rest.slice(action === "add" ? 1 : 0), ...options.names], all: options.all, confirm: confirmed(options.yes) };
  if (action === "update") return update(what, wanted);
  if (action === "remove") return remove(what, wanted);
  if (action === undefined) return list(what, wanted);
  const from = rest[0];
  if (!from) throw new Error(`mitt ${what} add <owner/repo, address or folder>`);
  // A folder is named from where the person is, and the daemon is somewhere else.
  const text = /^\.\.?(?:\/|$)/.test(from) ? resolve(from) : from;
  return what === "skills" ? addSkills(text, wanted) : addPlugins(text, wanted);
}

const confirmed = (yes: boolean) => async (question: string): Promise<boolean> => {
  if (yes) return true;
  if (!process.stdin.isTTY) throw new Error("There is nobody here to ask. Pass --yes to go ahead without.");
  const input = new LineReader();
  try {
    return /^y(es)?$/i.test((await input.read(`${question} ${dim("[y/N]")} `))?.trim() ?? "");
  } finally {
    input.close();
  }
};

const at = ({ title, path, ref, commit }: SourceView): string => `${title}${path ? `/${path}` : ""}${ref ? ` (${ref})` : ""} at ${commit.slice(0, 7)}`;
const nameList = (items: ReadonlyArray<{ readonly name: string }>): string => items.map(({ name }) => name).join(", ");
const nothing = (): number => (print(dim("nothing changed\n")), 0);

/** The skills or plugins of a scope that can be spoken of by a command: not a plugin's own skills, nor a kit's. */
function ownOf(what: "skills" | "plugins", { projectId, skills, plugins }: Setup): ReadonlyArray<SkillView | PluginView> {
  const origin = projectId === undefined ? "user" : "project";
  return what === "plugins" ? plugins.filter((item) => item.origin === "user") : skills.filter((item) => item.origin === origin && !item.plugin && !item.kit);
}

const setupOf = ({ daemon, projectId }: Wanted): Promise<Setup> => daemon.callApp<Setup>("setup.get", { projectId });

async function list(what: "skills" | "plugins", wanted: Wanted): Promise<number> {
  const items = ownOf(what, await setupOf(wanted));
  if (items.length === 0) print(dim(`none yet: mitt ${what} add <owner/repo, address or folder>\n`));
  for (const { name, description, source, on, ...item } of items) {
    print(`${bold(name)}${"version" in item && item.version ? dim(` ${item.version}`) : ""}${on ? "" : yellow("  switched off")}\n`);
    if (description) print(`    ${dim(short(description, 160))}\n`);
    print(`    ${dim(source ? `from ${at(source)}` : item.path)}\n`);
  }
  return 0;
}

// Skills.

export async function addSkills(text: string, { daemon, projectId, names, all, confirm }: Wanted): Promise<number> {
  const look = await daemon.callApp<SkillLook>("skills.look", { projectId, text, names: all ? [...names, "*"] : names });
  if (look.missing.length) throw new Error(`There is no skill called ${look.missing.join(", ")} there. It has: ${nameList(look.skills)}.`);
  if (look.source) print(`${bold(at(look.source))}\n`);
  // One by itself is what they mean.
  const chosen = look.asked.length > 0 ? look.skills.filter(({ name }) => look.asked.includes(name)) : look.skills.length === 1 ? look.skills : [];
  print(`${(chosen.length ? chosen : look.skills).map(skillLines).join("\n")}\n`);
  if (chosen.length === 0) {
    print(`\n${dim(`Say which: mitt skills add ${text} <name …>, or --all.${look.more ? ` There are ${look.more} more; give the folder they are in to see them.` : ""}`)}\n`);
    return 0;
  }
  // With --all those that are here already are no reason to leave the others.
  const free = chosen.filter(({ problem }) => problem === undefined);
  if (free.length === 0 || (free.length < chosen.length && !all)) throw new Error(chosen.flatMap(({ problem }) => problem ?? []).join("\n"));
  if (!(await confirm(`\nAdd ${free.length === 1 ? free[0]!.name : `these ${free.length}`}${projectId ? " to this project" : ""}?`))) return nothing();
  const { added } = await daemon.callApp<{ added: string[] }>("skills.add", { projectId, from: look.from, names: free.map(({ name }) => name) });
  print(`${green("added")} ${added.join(", ")} ${dim("from your next message on; /name uses one at once")}\n`);
  return 0;
}

function skillLines({ name, description, scripts, problem }: SkillOffer): string {
  return [
    `  ${bold(name)}`,
    ...(description ? [`    ${dim(short(description, 160))}`] : []),
    ...(scripts.length ? [`    ${yellow(`brings ${counted(scripts.length, "script")}`)} ${dim(short(scripts.join(", "), 120))}`] : []),
    ...(problem ? [`    ${red(problem)}`] : []),
  ].join("\n");
}

// Plugins.

export async function addPlugins(text: string, { daemon, names, confirm }: Wanted): Promise<number> {
  const look = await daemon.callApp<PluginLook | { readonly folder: string }>("plugins.look", { text, names });
  if ("folder" in look) {
    await daemon.callApp("plugins.add", { path: look.folder });
    print(`${green("added")} ${look.folder} ${dim("it stays in its folder")}\n`);
    return 0;
  }
  if (look.missing.length) throw new Error(`There is no plugin called ${look.missing.join(", ")} there. It has: ${nameList(look.plugins)}.`);
  const chosen = look.asked.length > 0 ? look.asked : look.plugins.length === 1 ? [look.plugins[0]!.name] : [];
  if (chosen.length === 0) {
    print(`${bold(look.marketplace?.name ?? at(look.source!))}${look.marketplace?.owner ? dim(`  by ${look.marketplace.owner}`) : ""}\n${look.plugins.map(offerLines).join("\n")}\n`);
    print(`\n${dim(`Say which: mitt plugins add ${text} <name …>`)}\n`);
    return 0;
  }
  for (const name of chosen) {
    const details = await daemon.callApp<PluginDetails>("plugins.open", { from: look.from, name });
    print(`${pluginLines(details)}\n`);
    if (details.problem) throw new Error(details.problem);
    if (!(await confirm(`\nAdd ${details.name}?`))) nothing();
    else {
      await daemon.callApp("plugins.add", { from: look.from, name, commit: details.at.commit });
      print(`${green("added")} ${details.name} ${dim("from your next message on")}\n`);
    }
  }
  return 0;
}

const offerLines = ({ name, description, repository, problem }: PluginOffer): string =>
  [`  ${bold(name)}${repository ? dim(`  in ${repository}`) : ""}`, ...(description ? [`    ${dim(short(description, 160))}`] : []), ...(problem ? [`    ${yellow(problem)}`] : [])].join("\n");

function pluginLines({ name, version, author, description, source, skills, commands, agents, scripts, needs, unused, problems, ...runs }: PluginDetails): string {
  const parts = ([["skills", skills], ["commands", commands], ["agents", agents]] as const).filter(([, items]) => items.length > 0);
  return [
    `${bold(name)}${version ? ` ${version}` : ""}${author ? dim(`  by ${author}`) : ""}`,
    `  ${dim(at(source))}`,
    ...(description ? [`  ${description}`] : []),
    ...parts.map(([kind, items]) => `  ${kind}: ${items.map((item) => item.name.slice(item.name.indexOf(":") + 1)).join(", ")}`),
    ...runLines(runs),
    ...(scripts.length ? [`  ${counted(scripts.length, "script")} the agent may run: ${short(scripts.join(", "), 160)}`] : []),
    ...(needs.length ? [`  ${yellow(`says it needs other plugins: ${needs.join(", ")}`)}`] : []),
    ...(unused.length ? [`  ${dim(`also has ${unused.join(", ")}, which Mitt makes no use of`)}`] : []),
    ...problems.map((problem) => `  ${yellow(problem)}`),
  ].join("\n");
}

/** Every command that would run and every server that would be reached, each whole. */
function runLines({ hooks, servers }: Runs): string[] {
  return [
    ...hooks.map(({ event, matcher, command }) => `  ${yellow("runs")} on ${event}${matcher ? ` (${matcher})` : ""}: ${command}`),
    ...servers.map(({ name, runs, transport, lacks, signsIn }) =>
      lacks
        ? `  ${dim(`MCP server ${name} isn't set up: its definition leaves out ${lacks}`)}`
        : `  ${yellow(transport === "stdio" ? "runs" : "connects to")} MCP server ${name}: ${runs}${signsIn ? dim(signsIn === "yes" ? "  (it wants a sign-in, which Mitt can't do yet)" : "  (it may want a sign-in, which Mitt can't do yet)") : ""}`),
  ];
}

// Newer versions, and taking away.

function named(what: "skills" | "plugins", items: ReadonlyArray<Placed>, names: ReadonlyArray<string>): ReadonlyArray<Placed> {
  return names.map((name) => {
    const item = items.find((candidate) => candidate.name === name);
    if (!item) throw new Error(`You have no ${what === "skills" ? "skill" : "plugin"} called ${name} here.`);
    return item;
  });
}

export async function update(what: "skills" | "plugins", wanted: Wanted): Promise<number> {
  const { daemon, projectId, names, confirm } = wanted;
  const own = ownOf(what, await setupOf(wanted));
  const items = names.length ? named(what, own, names) : own;
  const states = new Map((await daemon.callApp<UpdateState[]>("updates.look", { projectId })).map((state) => [state.id, state]));
  let failed = 0;
  for (const { id, name } of items) {
    const state = states.get(id);
    if (!state) {
      if (names.length) print(`${bold(name)} ${dim("wasn't brought from a repository")}\n`);
    } else if (state.state === "current") print(`${bold(name)} ${dim("nothing newer")}\n`);
    else if (state.state !== "newer") {
      failed++;
      print(`${bold(name)} ${yellow(state.problem ?? "couldn't be looked up")}\n`);
    } else {
      const changes = await daemon.callApp<Changes>("updates.open", { projectId, id });
      print(`${changeLines(name, changes)}\n`);
      if (!(await confirm(`\nTake it?`))) nothing();
      else {
        const { movedTo } = await daemon.callApp<{ movedTo: string }>("updates.take", { projectId, id, at: changes.at });
        print(`${green("updated")} ${name} ${dim(`the one before is in ${movedTo}`)}\n`);
      }
    }
  }
  if (states.size === 0 && names.length === 0) print(dim("nothing here was brought from a repository\n"));
  return failed ? 1 : 0;
}

function changeLines(name: string, { source, version, added, changed, removed, runs, scripts, editedHere }: Changes): string {
  const new_ = runLines(runs);
  return [
    `${bold(name)}${version ? ` ${version}` : ""} ${dim(at(source))}`,
    `  ${[[added, "new"], [changed, "changed"], [removed, "removed"]].filter(([files]) => files!.length > 0).map(([files, how]) => `${counted(files!.length, "file")} ${how as string}`).join(", ") || "no file differs"}`,
    ...(new_.length ? [`  ${yellow("What it would run that it doesn't now:")}`, ...new_] : []),
    ...(scripts.length ? [`  scripts that are new or changed: ${short(scripts.join(", "), 160)}`] : []),
    ...(editedHere ? [`  ${yellow("It was changed here since it was added. That isn't carried over; the files are kept.")}`] : []),
  ].join("\n");
}

export async function remove(what: "skills" | "plugins", wanted: Wanted): Promise<number> {
  const { daemon, projectId, names } = wanted;
  if (names.length === 0) throw new Error(`mitt ${what} remove <name>`);
  for (const { id, name } of named(what, ownOf(what, await setupOf(wanted)), names)) {
    const { movedTo } = await daemon.callApp<{ movedTo?: string }>(what === "skills" ? "setup.remove" : "plugins.remove", what === "skills" ? { projectId, id } : { id });
    print(`${name} is gone ${dim(movedTo ? `its files are in ${movedTo}` : "its folder stays where it is")}\n`);
  }
  return 0;
}
