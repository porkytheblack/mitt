import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseJson } from "../json.js";
import { inside } from "../paths.js";
import { PROVENANCE_FILE, readProvenance } from "./provenance.js";

/*
 * What a plugin says of itself: its `.claude-plugin/plugin.json`, and what
 * the marketplace it came from says of it. Both are in Claude Code's format,
 * and count as they do there.
 */

type Fields = Readonly<Record<string, unknown>>;

/** Commands a manifest names: a file or a folder of them, or one it writes out itself. */
export type CommandAt = { readonly description?: string; readonly argumentHint?: string } & (
  | { readonly path: string; readonly name?: string }
  | { readonly path?: undefined; readonly name: string; readonly content: string; readonly writtenIn: string }
);

/** A table in a manifest, or a file that holds one. */
export type TableAt = { readonly file: string } | { readonly table: Fields; readonly writtenIn: string };

export interface Manifest {
  readonly name?: string;
  readonly description?: string;
  readonly version?: string;
  readonly author?: string;
  /** Where its commands are, when that isn't `commands/`. */
  readonly commands?: ReadonlyArray<CommandAt>;
  /** Where its agents are, when that isn't `agents/`. */
  readonly agents?: ReadonlyArray<string>;
  /** Folders of skills, or skills' own folders, besides what is in `skills/`. */
  readonly skills: ReadonlyArray<string>;
  /** Only the skills it lists are its own, and not all of `skills/`: several plugins share the folder. */
  readonly sharesSkills: boolean;
  /** Hooks besides `hooks/hooks.json`. */
  readonly hooks: ReadonlyArray<TableAt>;
  /** MCP servers besides those in `.mcp.json`. */
  readonly mcpServers: ReadonlyArray<TableAt>;
  /** Other plugins it says it needs. */
  readonly needs: ReadonlyArray<string>;
}

/** A plugin whose manifest and marketplace contradict each other, so that nobody can say what it brings. */
export class ManifestConflict extends Error {}

const isRecord = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value.trim() : undefined);
const listOf = (value: unknown): unknown[] => (value === undefined || value === null ? [] : Array.isArray(value) ? value : [value]);

export const manifestFile = (root: string): string => join(root, ".claude-plugin", "plugin.json");

/** The parts an entry may add to a plugin that has a manifest of its own. */
const PARTS = ["commands", "agents", "skills", "hooks", "outputStyles", "themes"] as const;
/** What of an entry is shown rather than the manifest's. */
const SHOWN = ["description", "author"] as const;

/** What a plugin's folder says of itself, and the marketplace it came from. What it can't say goes to `problems`. */
export async function readManifest(root: string, problems: string[]): Promise<Manifest> {
  const file = manifestFile(root);
  const [own, came] = await Promise.all([readOwn(file, problems), readProvenance(root, problems)]);
  return manifestOf(root, { ...(own ? { own } : {}), ...(came?.marketplace ? { entry: came.marketplace.entry } : {}) }, problems);
}

/** The same from what was already read: its own manifest, and its marketplace's entry. */
export function manifestOf(root: string, { own, entry }: { readonly own?: Fields; readonly entry?: Fields }, problems: string[]): Manifest {
  const reader = new Reader(root, problems);
  // What the marketplace says is kept in the folder too.
  const marketplace = join(root, PROVENANCE_FILE);
  if (!own || !entry) return reader.read(own ?? entry ?? {}, own ? manifestFile(root) : marketplace, entry);
  if (entry.strict === false && PARTS.some((part) => entry[part] !== undefined)) {
    throw new ManifestConflict(`${root}: its own manifest and the marketplace both say what it brings, and the marketplace says that only one may`);
  }
  const mine = reader.read(own, manifestFile(root));
  const more = reader.read(entry, marketplace, entry);
  const shown = Object.fromEntries(SHOWN.flatMap((field) => (more[field] === undefined ? [] : [[field, more[field]]])));
  const commands = [...(mine.commands ?? []), ...(more.commands ?? [])];
  const agents = [...(mine.agents ?? []), ...(more.agents ?? [])];
  return {
    ...mine,
    ...shown,
    ...(mine.version ?? more.version ? { version: mine.version ?? more.version } : {}),
    ...(mine.commands || more.commands ? { commands } : {}),
    ...(mine.agents || more.agents ? { agents } : {}),
    skills: [...mine.skills, ...more.skills],
    sharesSkills: more.sharesSkills,
    hooks: withEntryHooks(mine.hooks, more.hooks),
    needs: [...new Set([...mine.needs, ...more.needs])],
  };
}

/** An entry's hooks at an event stand in for what the manifest has there. Those in files stay: only the manifest's own table is replaced. */
function withEntryHooks(mine: ReadonlyArray<TableAt>, entrys: ReadonlyArray<TableAt>): TableAt[] {
  const events = new Set(entrys.flatMap((at) => ("table" in at ? Object.keys(at.table) : [])));
  return [
    ...mine.map((at) => ("table" in at ? { ...at, table: Object.fromEntries(Object.entries(at.table).filter(([event]) => !events.has(event))) } : at)),
    ...entrys,
  ];
}

async function readOwn(file: string, problems: string[]): Promise<Fields | undefined> {
  const written = await readFile(file, "utf8").catch(() => undefined);
  if (written === undefined) return undefined;
  try {
    const read = parseJson(written, file);
    return isRecord(read) ? read : {};
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error));
    return {};
  }
}

/** Reads one set of fields, with its paths written out. None of them may lead out of the plugin's folder. */
class Reader {
  constructor(
    private readonly root: string,
    private readonly problems: string[],
  ) {}

  read(fields: Fields, from: string, entry?: Fields): Manifest {
    // `"author"` is a name, or an object with one.
    const author = text(fields.author) ?? text(isRecord(fields.author) ? fields.author.name : undefined);
    const facts = { name: text(fields.name), description: text(fields.description), version: text(fields.version), author };
    const skills = this.paths(fields.skills, "skills", from);
    return {
      ...Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== undefined)),
      ...(fields.commands === undefined ? {} : { commands: this.commands(fields.commands, from) }),
      ...(fields.agents === undefined ? {} : { agents: this.paths(fields.agents, "agents", from) }),
      skills,
      sharesSkills: entry !== undefined && skills.length > 0 && isTop(entry.source),
      hooks: this.tables(fields.hooks, "hooks", from).map((at) => ("table" in at && isRecord(at.table.hooks) ? { ...at, table: at.table.hooks } : at)),
      mcpServers: this.tables(fields.mcpServers, "mcpServers", from).map((at) => ("table" in at && isRecord(at.table.mcpServers) ? { ...at, table: at.table.mcpServers } : at)),
      needs: listOf(fields.dependencies).flatMap((need) => text(isRecord(need) ? need.name : need) ?? []),
    };
  }

  /** A path as a manifest writes one, from the plugin's folder. */
  private path(written: string, field: string, from: string): string[] {
    const path = resolve(this.root, written);
    if (inside(path, this.root)) return [path];
    this.problems.push(`${from}: "${field}" names ${JSON.stringify(written)}, which leads out of the plugin's folder`);
    return [];
  }

  private paths(value: unknown, field: string, from: string): string[] {
    return listOf(value).flatMap((item) => (typeof item === "string" ? this.path(item, field, from) : []));
  }

  private commands(value: unknown, from: string): CommandAt[] {
    if (!isRecord(value)) return this.paths(value, "commands", from).map((path) => ({ path }));
    return Object.entries(value).flatMap(([name, at]): CommandAt[] => {
      if (!isRecord(at)) return [];
      const [path] = typeof at.source === "string" ? this.path(at.source, "commands", from) : [];
      const said = { name, description: text(at.description), argumentHint: text(at.argumentHint) };
      if (path !== undefined) return [{ ...said, path }];
      return typeof at.content === "string" ? [{ ...said, content: at.content, writtenIn: from }] : [];
    });
  }

  private tables(value: unknown, field: string, from: string): TableAt[] {
    return listOf(value).flatMap((item): TableAt[] => {
      if (isRecord(item)) return [{ table: item, writtenIn: from }];
      if (typeof item !== "string") return [];
      if (/\.(?:mcpb|dxt)$/i.test(item) || /^https?:/i.test(item)) {
        this.problems.push(`${from}: ${JSON.stringify(item)} is a bundle, which Mitt can't open`);
        return [];
      }
      return this.path(item, field, from).map((file) => ({ file }));
    });
  }
}

/** Whether an entry's plugin is the marketplace's own top folder, which its other plugins may be as well. */
const isTop = (source: unknown): boolean => typeof source === "string" && /^\.?\/?$/.test(source);
