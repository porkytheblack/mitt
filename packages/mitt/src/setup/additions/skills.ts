import { stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { InvalidRequestError, NotFoundError, type AppCall } from "mitt-daemon";
import { slugify } from "mitt-daemon/git";
import { userConfigDir } from "../../project/plugins.js";
import { ensureFolder, moveToFree } from "../folders.js";
import { itemsOf } from "../items.js";
import { originOf, type Scope } from "../scope.js";
import type { LookedAt, SkillLook } from "../types.js";
import { askedFor, programsIn, skillsIn, type FoundSkill } from "./find-skills.js";
import { titleOf, type Given } from "./given.js";
import { bring, incoming, sourceView, type Memory } from "./incoming.js";
import { pluginsIn } from "./market.js";
import { Snapshot, locate, type Found } from "./repository.js";
import { folderTree, type Tree } from "./tree.js";

/*
 * Skills from a repository, or from a folder on this computer: which there
 * are, what one says, and adding them to the person's own or to a project's.
 */

/** A place that was looked at, opened again: at the same commit, so that what is added is what was shown. */
interface Opened {
  readonly tree: Tree;
  readonly base: string;
  readonly title: string;
  readonly found?: Found;
}

async function open(from: LookedAt, signal: AbortSignal): Promise<Opened> {
  if ("repository" in from) return { tree: await Snapshot.open(from, signal), base: from.path, title: basename(titleOf(from.repository)), found: from };
  if (!(await stat(from.folder).catch(() => undefined))?.isDirectory()) throw new InvalidRequestError(`${from.folder} isn't a folder.`);
  return { tree: await folderTree(from.folder), base: "", title: basename(from.folder) };
}

/** The skills at a place a person named. */
export async function lookForSkills(scope: Scope, { names, ...given }: Given, signal: AbortSignal): Promise<SkillLook> {
  const { found: from, name } = "folder" in given ? { found: given, name: undefined } : await locate(given, signal);
  const { tree, base, title, found } = await open(from, signal);
  const [{ skills, more }, { plugins }] = await Promise.all([skillsIn(tree, base, title), pluginsIn(tree, base, title)]);
  if (skills.length === 0) throw new InvalidRequestError(`There is no skill in ${found ? titleOf(found.repository) : title}${base ? `, in ${base}` : ""}: a skill is a folder with a SKILL.md in it.${plugins.length ? " It has plugins: add those under Plugins." : ""}`);
  const { asked, missing } = askedFor([...names, ...(name ? [name] : [])], skills);
  return {
    from,
    ...(found ? { source: sourceView(found) } : {}),
    skills: skills.filter((skill) => !skill.isInternal || asked.includes(skill)).map((skill) => {
      const problem = whyNot(scope, skill);
      return { name: skill.name, description: skill.description, path: skill.folder, scripts: programsIn(skill.files), files: skill.files.length, ...(problem ? { problem } : {}) };
    }),
    asked: asked.map((skill) => skill.name),
    missing,
    // One that is itself a plugin's only skill is no reason to speak of plugins.
    plugins: plugins.filter(({ entry }) => entry !== undefined).length,
    more,
  };
}

/** What a skill says, and which files it has. */
export async function openSkill(from: LookedAt, name: string, signal: AbortSignal): Promise<{ readonly text: string; readonly files: ReadonlyArray<string> }> {
  const { tree, base, title } = await open(from, signal);
  const skill = named((await skillsIn(tree, base, title)).skills, name);
  const main = skill.files.find(({ path }) => path === "SKILL.md")!;
  return { text: (await tree.read([main])).get(main.oid)!.toString("utf8"), files: skill.files.map(({ path }) => path) };
}

function named(skills: ReadonlyArray<FoundSkill>, name: string): FoundSkill {
  const skill = skills.find((candidate) => candidate.name === name);
  if (!skill) throw new NotFoundError(`There is no skill called ${JSON.stringify(name)} there (any more).`);
  return skill;
}

/** What a skill's folder is called here: as the skill is, where that can be a folder's name. */
const folderFor = ({ name, folder }: Pick<FoundSkill, "name" | "folder">): string =>
  /^[A-Za-z0-9][\w-]{0,63}$/.test(name) ? name : slugify(name) || slugify(basename(folder)) || "skill";

/** Why a skill can't be added where the scope's own are, if it can't. */
function whyNot(scope: Scope, { name }: FoundSkill): string | undefined {
  const taken = itemsOf(scope.inventory, "skill").find(({ part }) => part.name === name && part.origin === originOf(scope) && part.editable);
  return taken && `There is already a skill called ${name}, in ${taken.part.path}.`;
}

/** Adds skills from a place, at the commit it was shown at: all of these, or none when one of them can't be. Answers their names. */
export async function addSkills(call: AppCall, scope: Scope, from: LookedAt, names: ReadonlyArray<string>): Promise<string[]> {
  const { tree, base, title, found } = await open(from, call.signal);
  const { skills } = await skillsIn(tree, base, title);
  const wanted = [...new Set(names)].map((name) => named(skills, name));
  if (wanted.length === 0) throw new InvalidRequestError("Say which skills to add.");
  const problems = wanted.flatMap((skill) => whyNot(scope, skill) ?? []);
  if (problems.length) throw new InvalidRequestError(problems.join("\n"));
  const bounds = scope.root ?? userConfigDir();
  const own = join(scope.root === undefined ? bounds : join(bounds, ".mitt"), "skills");
  await incoming(async (folder) => {
    const ready: { readonly from: string; readonly to: string }[] = [];
    for (const skill of wanted) {
      const at = { from: join(folder, folderFor(skill)), to: join(own, folderFor(skill)) };
      await bring(tree, skill.folder, at.from, found && tree instanceof Snapshot ? await memoryOf(tree, found, skill.folder) : undefined);
      ready.push(at);
    }
    await ensureFolder(bounds, own);
    for (const at of ready) await moveToFree(at.from, at.to);
  });
  await call.refreshSummary(scope.projectId);
  return wanted.map(({ name }) => name);
}

/** What there is to remember of a skill's folder at a commit. */
export async function memoryOf(tree: Snapshot, { repository, ref, commit }: Found, path: string): Promise<Memory> {
  const contents = await tree.treeOf(path);
  if (!contents) throw new NotFoundError(`There is no folder ${path} in ${titleOf(repository)} (any more).`);
  return { from: { repository, path, ...(ref ? { ref } : {}), commit, tree: contents } };
}
