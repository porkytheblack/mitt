import { basename, extname, join, relative, resolve } from "node:path";
import { loadContentSkillsFromFs } from "glove-core/content-skills-fs";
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

/** Where a source keeps parts of one kind: its folder for them, and any a plugin's manifest adds. */
const foldersOf = (source: Source, kind: "commands" | "agents" | "skills"): string[] =>
  [join(source.root, kind), ...(source.manifest?.[kind] ?? []).map((dir) => resolve(source.root, dir))];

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
  const commands: Command[] = [];
  for (const dir of foldersOf(source, "commands")) {
    for (const path of await readable(source, await markdownFiles(dir), problems)) {
      const name = basename(path, ".md");
      if (!NAME.test(name)) {
        problems.push(`${path}: "/${name}" is not a usable command name`);
        continue;
      }
      const { meta, body } = frontmatter((await readText(path)) ?? "");
      commands.push({
        name: named(source, name),
        description: field(meta, "description") ?? (firstLine(body) || `Runs ${relative(source.root, path)}`),
        argumentHint: field(meta, "argument-hint"),
        body: fillRoot(body, broughtBy(source)),
        path,
        ...(await placed(source, path)),
      });
    }
  }
  return commands;
}

export async function readAgents(source: Source, problems: string[]): Promise<AgentFile[]> {
  const agents: AgentFile[] = [];
  for (const dir of foldersOf(source, "agents")) {
    for (const path of await readable(source, await markdownFiles(dir), problems)) {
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
const DIRECTIVE = /^[A-Za-z][\w-]*(?::[A-Za-z][\w-]*)?$/;

/**
 * Skills, as glove-core reads them, with the fields of theirs that say who
 * may use them: `disable-model-invocation: true` leaves one to the person,
 * `user-invocable: false` to the agent, and `hidden: true` to whoever knows
 * its name. The text says where the skill's folder is, for the files in it.
 */
export async function readSkills(source: Source, problems: string[]): Promise<Skill[]> {
  const found = (await Promise.all(foldersOf(source, "skills").map((dir) => loadContentSkillsFromFs(dir)))).flat();
  const skills = await Promise.all(found.map(async ({ sections: beside, ...skill }): Promise<Skill[]> => {
    const folder = skill.path!;
    const file = join(folder, "SKILL.md");
    if ((await readable(source, [file], problems)).length === 0) return [];
    const sectionFile = (section: string) => join(folder, `${section}.md`);
    const files = new Set(await readable(source, Object.keys(beside ?? {}).map(sectionFile), problems));
    const sections = Object.entries(beside ?? {})
      .filter(([section]) => files.has(sectionFile(section)))
      .map(([section, text]) => [section, skillText(text, folder, source)]);
    const { meta, body } = frontmatter((await readText(file)) ?? "");
    const name = named(source, skill.name);
    const argumentHint = field(meta, "argument-hint");
    return [{
      ...skill,
      content: `Base directory for this skill: ${folder}\n\n${skillText(skill.content, folder, source)}`,
      ...(sections.length ? { sections: Object.fromEntries(sections) } : {}),
      name,
      description: field(meta, "description") ?? firstLine(body),
      path: folder,
      file,
      ...(argumentHint ? { argumentHint } : {}),
      byPerson: !skill.hidden && field(meta, "user-invocable") !== "false" && DIRECTIVE.test(name),
      byAgent: !skill.hidden && field(meta, "disable-model-invocation") !== "true",
      ...(await placed(source, file)),
    }];
  }));
  return skills.flat();
}
