import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { InvalidRequestError, type AppCall } from "mitt-daemon";
import { renamed, switched } from "../project/off.js";
import { frontmatter, userConfigDir, type AgentFile, type Command, type Skill } from "../project/plugins.js";
import { NAME } from "../project/plugins/sources.js";
import { ensureFolder, putAway, renameTo, rewrite, writeNew } from "./folders.js";
import { LISTS, itemOf, itemsOf, type AnyItem, type Item } from "./items.js";
import { originOf, type Scope } from "./scope.js";
import { editOff } from "./switches.js";

/*
 * Skills, commands and agents: the markdown files a person can read, write
 * and put away from a client.
 */

export type WrittenKind = "skill" | "command" | "agent";
type Written = Item<"skill"> | Item<"command"> | Item<"agent">;

/** The most a skill, command or agent may hold, and how long its name may be: it is a file's name too. */
const MAX_TEXT_BYTES = 64 * 1024;
const MAX_NAME = 64;

const isWritten = (item: AnyItem): item is Written => item.kind === "skill" || item.kind === "command" || item.kind === "agent";

const fileOf = (item: Written): string => (item.kind === "skill" ? item.part.file : item.part.path);

function writtenItem(scope: Scope, id: string): Written {
  const item = itemOf(scope.inventory, id);
  if (!isWritten(item)) throw new InvalidRequestError(`${JSON.stringify(id)} isn't a skill, a command or an agent.`);
  return item;
}

/** A skill, command or agent as it is written. (What a project links to outside itself is never in a scope: see plugins/parts.ts.) */
export async function readWritten(scope: Scope, id: string): Promise<{ path: string; text: string }> {
  const item = writtenItem(scope, id);
  if (item.kind === "agent" && item.part.builtIn) return { path: item.part.path, text: agentText(item.part) };
  const path = fileOf(item);
  return { path, text: await readFile(path, "utf8") };
}

/** Mitt's own agent, as a file would define it. */
const agentText = ({ name, description, tools, prompt }: AgentFile): string =>
  ["---", `name: ${name}`, `description: ${JSON.stringify(description)}`, ...(tools ? [`tools: ${tools.join(", ")}`] : []), "---", "", prompt, ""].join("\n");

export interface WrittenChange {
  readonly kind: WrittenKind;
  readonly name: string;
  /** The whole file. */
  readonly text: string;
  /** The id of the one it takes the place of, wherever that one is. */
  readonly replace?: string;
}

/**
 * Writes a skill, command or agent: a new one into the scope's own folder, or
 * over the one `replace` names. Never over another.
 */
export async function saveWritten(call: AppCall, scope: Scope, change: WrittenChange): Promise<void> {
  const { kind, text } = change;
  if (!text.trim()) throw new InvalidRequestError(`This ${kind} has no text.`);
  if (Buffer.byteLength(text) > MAX_TEXT_BYTES) throw new InvalidRequestError(`A ${kind} may hold at most ${MAX_TEXT_BYTES / 1024} KB.`);
  const replaced = change.replace === undefined ? undefined : editable(writtenItem(scope, change.replace));
  if (replaced && replaced.kind !== kind) throw new InvalidRequestError(`${JSON.stringify(change.replace)} isn't ${kind === "agent" ? "an agent" : `a ${kind}`}.`);
  const origin = replaced?.part.origin ?? originOf(scope);
  const name = nameFor(change, replaced);
  const taken = [...itemsOf(scope.inventory, "skill"), ...itemsOf(scope.inventory, "command"), ...itemsOf(scope.inventory, "agent")]
    .find((item) => item.kind === kind && item.id !== replaced?.id && item.part.name === name && (item.part.editable ? item.part.origin === origin : builtIn(item)));
  if (taken) throw new InvalidRequestError(builtIn(taken) ? `${name} is Mitt's own agent. Choose another name.` : `There is already ${kind === "agent" ? "an agent" : `a ${kind}`} called ${name}, in ${fileOf(taken)}.`);

  if (!replaced) {
    const bounds = origin === "user" ? userConfigDir() : scope.root!;
    const file = join(origin === "user" ? bounds : join(bounds, ".mitt"), ...(kind === "skill" ? ["skills", name, "SKILL.md"] : [LISTS[kind], `${name}.md`]));
    await ensureFolder(bounds, dirname(file));
    await writeNew(file, text);
  } else {
    await rewrite(name === replaced.part.name ? fileOf(replaced) : await rename(replaced, name), text);
  }
  // Off before, off still under its new name; a new one starts on.
  await editOff(call, scope, origin, (lists) => (replaced ? renamed(lists, LISTS[kind], replaced.part.name, name) : switched(lists, LISTS[kind], name, true)));
  await call.refreshSummary(origin === "project" ? scope.projectId : undefined);
}

const builtIn = (item: Written): boolean => item.kind === "agent" && item.part.builtIn === true;

/** Refuses what Mitt may not rewrite or remove, and says why. */
function editable(item: Written): Written {
  const { name, plugin, kit, editable: may } = item.part as Skill | Command | AgentFile;
  if (may) return item;
  if (builtIn(item)) throw new InvalidRequestError(`${name} is Mitt's own. It can be switched off, not changed.`);
  if (plugin ?? kit) throw new InvalidRequestError(`${name} comes with the ${plugin ? `plugin ${plugin}` : `kit ${kit}`}, so it can't be changed here.`);
  throw new InvalidRequestError(`${fileOf(item)} isn't in a folder Mitt writes to, so it can't be changed here.`);
}

/**
 * What it will be called. A skill's or an agent's file can say its name, and
 * then goes by that, so the two must agree; when only the text was changed
 * and it says another name, that is the new one.
 */
function nameFor({ kind, name, text }: WrittenChange, replaced: Written | undefined): string {
  const said = kind === "command" ? undefined : frontmatter(text).meta.name;
  const written = typeof said === "string" && said ? said : name;
  if (written !== name && name !== replaced?.part.name) throw new InvalidRequestError(`The text says it is called ${JSON.stringify(written)}, not ${JSON.stringify(name)}. Make them the same.`);
  if (!NAME.test(written) || written.length > MAX_NAME) {
    throw new InvalidRequestError(`${JSON.stringify(written)} can't be the name of ${kind === "agent" ? "an agent" : `a ${kind}`}: start with a letter, then letters, digits, - and _, ${MAX_NAME} at most.`);
  }
  return written;
}

/** Gives its file (a skill's folder) the new name, in the same place. Answers the file as it is called now. */
async function rename(item: Written, name: string): Promise<string> {
  if (item.kind === "skill") {
    const folder = join(dirname(dirname(item.part.file)), name);
    await renameTo(dirname(item.part.file), folder);
    return join(folder, "SKILL.md");
  }
  const file = join(dirname(item.part.path), `${name}.md`);
  await renameTo(item.part.path, file);
  return file;
}

/** Moves a skill, command or agent to `removed/`. Answers where it is now. */
export async function removeWritten(call: AppCall, scope: Scope, id: string): Promise<string> {
  const item = editable(writtenItem(scope, id));
  const movedTo = await putAway(item.kind === "skill" ? dirname(item.part.file) : item.part.path);
  const { origin, name } = item.part;
  const others = itemsOf(scope.inventory, item.kind).some((other) => other.id !== id && other.part.name === name);
  await editOff(call, scope, origin, (lists) => (others ? lists : switched(lists, LISTS[item.kind], name, true)));
  await call.refreshSummary(origin === "project" ? scope.projectId : undefined);
  return movedTo;
}
