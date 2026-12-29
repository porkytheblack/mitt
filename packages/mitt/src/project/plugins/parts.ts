import { basename, extname, join, relative } from "node:path";
import type { CommandAt } from "./manifest.js";
import { fillRoot, type Root } from "./roots.js";
import { NAME, children, inPlace, isDir, mayRead, readText, type Source } from "./sources.js";
import type { AgentFile, Command, Skill } from "./types.js";

/*
 * Commands, agents and skills: markdown files with a few fields on top.
 */

type Meta = Record<string, string | string[]>;

/**
 * The fields between a file's `---` fences and the text after them: `key:
 * value` lines, `- item` lists under a key, and values that go on over
 * indented lines (`description: >-`).
 */
export function frontmatter(text: string): { meta: Meta; body: string } {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return { meta: {}, body: text };
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
  if (end < 0) return { meta: {}, body: text };
  const meta: Meta = {};
  let last: string | undefined;
  /** What joins the lines of a `>` or `|` block, while in one: all of its lines are text. */
  let block: string | undefined;
  for (const line of lines.slice(1, end)) {
    const pair = line.match(/^([A-Za-z][\w-]*)\s*:\s*(.*)$/);
    if (pair) {
      last = pair[1]!;
      const value = pair[2]!.trim();
      const marker = value.match(/^([>|])[+-]?$/)?.[1];
      block = marker === undefined ? undefined : marker === "|" ? "\n" : " ";
      meta[last] = marker ? "" : unquote(value);
      continue;
    }
    const more = line.trim();
    if (last === undefined || !more) continue;
    const current = meta[last]!;
    const item = block === undefined ? line.match(/^\s*-\s+(.*)$/) : null;
    if (item) meta[last] = [...(Array.isArray(current) ? current : current ? [current] : []), unquote(item[1]!.trim())];
    else if (/^\s/.test(line) && typeof current === "string") meta[last] = current ? `${current}${block ?? " "}${more}` : more;
  }
  return { meta, body: lines.slice(end + 1).join("\n").replace(/^\n+/, "") };
}

/** A quoted value's text. One in double quotes may have escapes in it, as in JSON. */
function unquote(value: string): string {
  if (!/^(["']).*\1$/.test(value)) return value;
  if (value.startsWith('"')) {
    try {
      return String(JSON.parse(value));
    } catch { /* not quite JSON: as it stands, without its quotes */ }
  }
  return value.slice(1, -1);
}

function field(meta: Meta, key: string): string | undefined {
  const value = meta[key];
  const text = Array.isArray(value) ? value.join(", ") : value;
  return text?.trim() || undefined;
}

function firstLine(body: string): string {
  const line = body.split(/\r?\n/).map((text) => text.replace(/^#+\s*/, "").trim()).find(Boolean) ?? "";
  return line.length > 100 ? `${line.slice(0, 99)}…` : line;
}

/** How far down commands and agents are looked for: a link back up the tree would lead round in circles. */
const MAX_DEPTH = 5;

async function markdownFiles(dir: string, depth = 1): Promise<string[]> {
  const files: string[] = [];
  for (const name of await children(dir)) {
    const path = join(dir, name);
    if (await isDir(path)) files.push(...(depth < MAX_DEPTH ? await markdownFiles(path, depth + 1) : []));
    else if (extname(name) === ".md") files.push(path);
  }
  return files;
}

/** The files Mitt may read; what a project links to outside itself goes to `problems`. */
async function readable(source: Source, files: ReadonlyArray<string>, problems: string[]): Promise<string[]> {
  const kept: string[] = [];
  for (const file of files) {
    if (await mayRead(source, file)) kept.push(file);
    else problems.push(`${file}: a link to a file outside the project, which Mitt doesn't read`);
  }
  return kept;
}

/** The markdown files at a path: the file it is, or those in the folder. */
const markdownAt = async (path: string): Promise<string[]> => (extname(path) === ".md" && !(await isDir(path)) ? [path] : markdownFiles(path));

const named = (source: Source, name: string) => (source.plugin ? `${source.plugin.name}:${name}` : name);

/** What a part says of where it came from. */
async function placed(source: Source, file: string): Promise<Pick<Command, "origin" | "plugin" | "kit" | "editable">> {
  const editable = source.bounds !== undefined && (await inPlace(source.bounds, file));
  return {
    origin: source.origin,
    ...(source.plugin ? { plugin: source.plugin.name } : {}),
    ...(source.kit === undefined ? {} : { kit: source.kit }),
    ...(editable ? { editable } : {}),
  };
}

/** The folder its texts may name, when it came with a plugin or a kit. */
const broughtBy = (source: Source): Root | undefined => (source.plugin || source.kit !== undefined ? source : undefined);

export async function readCommands(source: Source, problems: string[]): Promise<Command[]> {
  const places = source.manifest?.commands ?? [{ path: join(source.root, "commands") }];
  return (await Promise.all(places.map((at) => commandsAt(source, at, problems)))).flat();
}

async function commandsAt(source: Source, at: CommandAt, problems: string[]): Promise<Command[]> {
  const read = async (path: string, name: string, written: string): Promise<Command[]> => {
    if (!NAME.test(name)) {
      problems.push(`${path}: "/${name}" is not a usable command name`);
      return [];
    }
    const { meta, body } = frontmatter(written);
    return [{
      name: named(source, name),
      description: at.description ?? field(meta, "description") ?? (firstLine(body) || `Runs ${relative(source.root, path)}`),
      argumentHint: at.argumentHint ?? field(meta, "argument-hint"),
      body: fillRoot(body, broughtBy(source)),
      path,
      ...(await placed(source, path)),
    }];
  };
  if (at.path === undefined) return read(at.writtenIn, at.name, at.content);
  const files = await readable(source, await markdownAt(at.path), problems);
  // One file under a name of the manifest's, or files that go by their own.
  return (await Promise.all(files.map(async (path) => read(path, at.name ?? basename(path, ".md"), (await readText(path)) ?? "")))).flat();
}

export async function readAgents(source: Source, problems: string[]): Promise<AgentFile[]> {
  const agents: AgentFile[] = [];
  for (const place of source.manifest?.agents ?? [join(source.root, "agents")]) {
    for (const path of await readable(source, await markdownAt(place), problems)) {
      const { meta, body } = frontmatter((await readText(path)) ?? "");
      const name = field(meta, "name") ?? basename(path, ".md");
      if (!NAME.test(name)) {
        problems.push(`${path}: "${name}" is not a usable agent name`);
        continue;
      }
      const tools = meta.tools;
      agents.push({
        name,
        description: field(meta, "description") ?? (firstLine(body) || `Agent from ${relative(source.root, path)}`),
        tools: tools === undefined ? undefined : (Array.isArray(tools) ? tools : tools.split(",")).map((tool) => tool.trim()).filter(Boolean),
        prompt: fillRoot(body.trim(), broughtBy(source)),
        path,
        ...(await placed(source, path)),
      });
    }
  }
  return agents;
}

/** A skill's text as the agent reads it, with the folders it names written out: its own, and that of what it came with. */
const skillText = (text: string, folder: string, source: Source): string =>
  fillRoot(text, broughtBy(source)).replace(/\$\{CLAUDE_SKILL_DIR\}/g, () => folder);

/** What `/name` can bind to: a name of one word, with its plugin's before it. */
const DIRECTIVE = /^(?:[A-Za-z0-9][\w.-]*:)?[A-Za-z][\w-]*$/;

const isSkill = async (folder: string): Promise<boolean> => (await readText(join(folder, "SKILL.md"))) !== undefined;

/** The skills' own folders at a path: itself, or the ones in it. */
async function skillsAt(path: string): Promise<string[]> {
  if (await isSkill(path)) return [path];
  const folders = (await children(path)).map((name) => join(path, name));
  const are = await Promise.all(folders.map(isSkill));
  return folders.filter((_folder, index) => are[index]);
}

/** Every skill's folder a source has: in `skills/`, and where a plugin's manifest says. A plugin can also be one skill. */
async function skillFolders({ root, plugin, manifest }: Source): Promise<string[]> {
  const usual = join(root, "skills");
  const named = manifest?.skills ?? [];
  if (plugin && named.length === 0 && !(await isDir(usual))) return (await isSkill(root)) ? [root] : [];
  const found = await Promise.all([...(manifest?.sharesSkills ? [] : [usual]), ...named].map(skillsAt));
  return [...new Set(found.flat())];
}

/**
 * Skills, with the fields of theirs that say who may use them:
 * `disable-model-invocation: true` leaves one to the person,
 * `user-invocable: false` to the agent, and `hidden: true` to whoever knows
 * its name. The markdown files beside a SKILL.md are its sections. The text
 * says where the skill's folder is, for the files in it.
 */
export async function readSkills(source: Source, problems: string[]): Promise<Skill[]> {
  const skills = await Promise.all((await skillFolders(source)).map((folder) => readSkill(source, folder, problems)));
  return skills.filter((skill) => skill !== undefined);
}

async function readSkill(source: Source, folder: string, problems: string[]): Promise<Skill | undefined> {
  const file = join(folder, "SKILL.md");
  if ((await readable(source, [file], problems)).length === 0) return undefined;
  const { meta, body } = frontmatter((await readText(file)) ?? "");
  const beside = (await children(folder)).filter((name) => name !== "SKILL.md" && extname(name) === ".md").map((name) => join(folder, name));
  const sections: [string, string][] = [];
  for (const path of await readable(source, beside, problems)) {
    const written = await readText(path);
    if (written !== undefined) sections.push([basename(path, ".md"), skillText(written, folder, source)]);
  }
  const own = field(meta, "name") ?? (folder === source.root && source.plugin ? source.plugin.name : basename(folder));
  const name = named(source, own);
  const priority = Number(field(meta, "priority") ?? NaN);
  const argumentHint = field(meta, "argument-hint");
  const hidden = field(meta, "hidden") === "true";
  return {
    name,
    description: field(meta, "description") ?? firstLine(body),
    content: `Base directory for this skill: ${folder}\n\n${skillText(body, folder, source)}`,
    ...(sections.length ? { sections: Object.fromEntries(sections) } : {}),
    ...(Number.isNaN(priority) ? {} : { priority }),
    hidden,
    path: folder,
    file,
    ...(argumentHint ? { argumentHint } : {}),
    byPerson: !hidden && field(meta, "user-invocable") !== "false" && DIRECTIVE.test(name),
    byAgent: !hidden && field(meta, "disable-model-invocation") !== "true",
    ...(await placed(source, file)),
  };
}
