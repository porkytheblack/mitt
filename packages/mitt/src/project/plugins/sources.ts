import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { globalConfigPath, type MittConfig } from "../config.js";
import { parseJson } from "../json.js";
import { realOfNearest } from "../paths.js";
import type { Origin, PlacedKit, PluginFolder } from "./types.js";

/*
 * Where skills, commands, agents and MCP servers are read from (see
 * plugins.ts for the list), and what a plugin's manifest says of it.
 */

/** Names a person can type, for commands, agents, plugins and what Mitt writes for them. */
export const NAME = /^[A-Za-z][\w-]*$/;

/** One place parts are read from. */
export interface Source {
  readonly root: string;
  readonly origin: Origin;
  /** Set for a plugin: its parts are named `plugin:part`. */
  readonly plugin?: PluginFolder;
  /** Set for the kit in use: its id. Its parts go by their own names. */
  readonly kit?: string;
  /** Extra folders and MCP servers a plugin's manifest names. */
  readonly manifest?: Manifest;
  /** Mitt writes here: the folder its files may not leave, even through a link. */
  readonly bounds?: string;
  /** Set for the project's: its real root (a plugin's or a kit's in it included). Someone else may have written it, so no link in it gets a file from elsewhere read. */
  readonly within?: string;
}

interface Manifest {
  readonly name?: string;
  readonly description?: string;
  readonly version?: string;
  readonly author?: string;
  readonly commands: ReadonlyArray<string>;
  readonly agents: ReadonlyArray<string>;
  readonly skills: ReadonlyArray<string>;
  readonly mcpServers?: string | Record<string, unknown>;
}

/** The person's Mitt folder: their config, skills, commands, agents and plugins. */
export function userConfigDir(): string {
  return dirname(globalConfigPath());
}

/** A path with the `~` it may start with written out. */
export const expandHome = (path: string, home = homedir()): string => (path === "~" || path.startsWith("~/") ? join(home, path.slice(1)) : path);

/** A path as the person writes one in their config: `~` is their home, and anything relative starts at the config. */
export const configuredPath = (path: string): string => resolve(userConfigDir(), expandHome(path));

export async function isDir(path: string): Promise<boolean> {
  return (await stat(path).catch(() => undefined))?.isDirectory() ?? false;
}

export async function children(dir: string): Promise<string[]> {
  return (await readdir(dir).catch(() => [] as string[])).sort();
}

export async function readText(path: string): Promise<string | undefined> {
  return readFile(path, "utf8").catch(() => undefined);
}

export const strings = (value: unknown): string[] =>
  typeof value === "string" ? [value] : Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

/** Whether a file is where its path says, below `bounds`: no link on the way leads somewhere else. */
export async function inPlace(bounds: string, path: string): Promise<boolean> {
  const [root, real] = await Promise.all([realpath(bounds), realpath(path)]).catch(() => []);
  return root !== undefined && real === join(root, relative(bounds, path));
}

/** Whether a source's file may be read: a project's only when it really is in the project. */
export async function mayRead({ within }: Pick<Source, "within">, path: string): Promise<boolean> {
  if (within === undefined) return true;
  const real = await realpath(path).catch(() => undefined);
  return real !== undefined && real.startsWith(within + sep);
}

const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value.trim() : undefined);

function manifestOf(value: unknown): Manifest {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  // `"author"` is a name, or an object with one.
  const author = text(raw.author) ?? text((raw.author as { name?: unknown } | null | undefined)?.name);
  const facts = { name: text(raw.name), description: text(raw.description), version: text(raw.version), author };
  return {
    ...Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== undefined)),
    commands: strings(raw.commands),
    agents: strings(raw.agents),
    skills: strings(raw.skills),
    ...(typeof raw.mcpServers === "string" || (raw.mcpServers && typeof raw.mcpServers === "object") ? { mcpServers: raw.mcpServers as Manifest["mcpServers"] } : {}),
  };
}

/** A plugin's folder as a place to read from, or undefined when it can't be one. */
export async function pluginSource(dir: string, origin: Origin, problems: string[]): Promise<Source | undefined> {
  if (!(await isDir(dir))) {
    problems.push(`${dir}: not a folder`);
    return undefined;
  }
  let manifest = manifestOf({});
  const manifestFile = join(dir, ".claude-plugin", "plugin.json");
  const written = await readText(manifestFile);
  if (written !== undefined) {
    try {
      manifest = manifestOf(parseJson(written, manifestFile));
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error));
    }
  }
  const name = manifest.name ?? basename(dir);
  if (!NAME.test(name)) {
    problems.push(`${dir}: "${name}" is not a usable plugin name (letters, digits, - and _)`);
    return undefined;
  }
  const { description, version, author } = manifest;
  return {
    root: dir,
    origin,
    manifest,
    plugin: { name, root: dir, origin, ...(description ? { description } : {}), ...(version ? { version } : {}), ...(author ? { author } : {}) },
  };
}

/** The kit in use as a place to read from. */
export const kitSource = ({ id, root, origin }: PlacedKit): Source => ({ root, origin, kit: id, ...(origin === "project" ? { within: realOfNearest(root) } : {}) });

/** The folder of the person's own plugins: each folder in it is one. */
export const userPluginsDir = (): string => join(userConfigDir(), "plugins");

/**
 * Where to read from: the kit in use, then the person's own, then the
 * project's, so a later one wins a clash. Without a project, not the last.
 */
export async function sources(root: string | undefined, config: MittConfig, problems: string[], kit?: PlacedKit): Promise<Source[]> {
  const mine = userConfigDir();
  const plugins = async (dirs: ReadonlyArray<string>, origin: Origin) =>
    (await Promise.all(dirs.map((dir) => pluginSource(dir, origin, problems)))).filter((source) => source !== undefined);
  // Not the `.DS_Store` the Finder leaves, nor anything else hidden.
  const within = async (dir: string) => (await children(dir)).filter((name) => !name.startsWith(".")).map((name) => join(dir, name));
  const user: Source[] = [
    ...(kit ? [kitSource(kit)] : []),
    { root: mine, origin: "user", bounds: mine },
    ...(await plugins([...(await within(userPluginsDir())), ...(config.plugins ?? []).map(configuredPath)], "user")),
  ];
  if (root === undefined) return user;
  const project = [
    { root: join(root, ".claude"), origin: "project" as const },
    { root: join(root, ".mitt"), origin: "project" as const, bounds: root },
    ...(await plugins(await within(join(root, ".mitt", "plugins")), "project")),
  ];
  const real = await realpath(root).catch(() => root);
  return [...user, ...project.map((source) => ({ ...source, within: real }))];
}
