import { readFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { Versioned } from "mitt-daemon/migrations";
import { z } from "zod";
import { Decision, MittConfig, McpRules } from "../config.js";
import { parseJson } from "../json.js";
import { webConfigSchema } from "../net.js";
import { inside, realOfNearest } from "../paths.js";
import { isCatchAll } from "../patterns.js";
import { fillRoot } from "../plugins/roots.js";
import { isDir, readText } from "../plugins/sources.js";
import type { FoundKit, KitOrigin } from "./types.js";

/*
 * A kit as it is written: a folder named for its id, with
 *
 *   kit.json    what it is called and looks like, the tools it leaves out,
 *               the settings and the programs its work needs
 *   ROLE.md     what the agent is told it does, and how it goes about it
 *   skills/ commands/ agents/ hooks/ .mcp.json
 *               as in a plugin, there only while the kit is in use
 */

/** Tools a kit can leave out, by what they are for. */
export const ToolGroup = z.enum(["shell", "checks", "lsp", "web", "browser", "vision", "explorer"]);
export type ToolGroup = z.infer<typeof ToolGroup>;

const Look = z.object({
  icon: z.enum(["code", "cube", "pen", "film", "chart", "book", "flask", "music", "globe", "wrench"]).default("wrench"),
  color: z.enum(["blue", "green", "purple", "orange", "pink", "teal", "graphite"]).default("graphite"),
});
export type KitLook = Readonly<z.infer<typeof Look>>;

const Need = z.object({
  /** The program's name, as a shell finds it. */
  command: z.string().trim().min(1),
  /** What the work uses it for, in a few words. */
  for: z.string().trim().min(1),
  /** Whether the kit is of use without it. */
  optional: z.boolean().default(false),
  /** Where to get it. */
  install: z.string().trim().min(1).optional(),
  /** Full paths it may also be at, for a program that isn't on the PATH: `/Applications/Blender.app/Contents/MacOS/Blender`. */
  at: z.array(z.string().startsWith("/", "a full path")).default([]),
}).strict();
export type KitNeed = Readonly<z.infer<typeof Need>>;

/**
 * Settings a kit's work needs, as in the config. They count where neither the
 * person nor the project says anything. A kit names the commands it needs to
 * run: it can't let every command run.
 */
export const KitDefaults = z.object({
  permission: z.object({
    edit: Decision.optional(),
    bash: z.record(z.string(), Decision)
      .refine((rules) => !Object.entries(rules).some(([pattern, decision]) => decision === "allow" && isCatchAll(pattern)), {
        error: "a kit can't let every command run: name the ones its work needs",
      })
      .optional(),
    mcp: McpRules.optional(),
  }).strict().optional(),
  /** Sites web_fetch reads without asking. */
  web: webConfigSchema.unwrap().pick({ allow: true }).strict().optional(),
  checks: MittConfig.shape.checks,
  verify: MittConfig.shape.verify,
}).strict();
export type KitDefaults = z.infer<typeof KitDefaults>;

const KitFile = Look.extend({
  title: z.string().trim().min(1).max(60),
  description: z.string().trim().min(1).max(300),
  /** The file that holds the role, in the kit's folder. */
  role: z.string().min(1).default("ROLE.md"),
  starters: z.array(z.string().trim().min(1).max(200)).max(8).default([]),
  tools: z.object({ off: z.array(ToolGroup).default([]) }).strict().default({ off: [] }),
  defaults: KitDefaults.default({}),
  needs: z.array(Need).max(20).default([]),
}).strict();

/** `kit.json`'s format, version by version (see ConfigDocument in config.ts for how to change one). */
export const KitDocument = Versioned.of<z.infer<typeof KitFile>>({
  name: "Mitt kit",
  first: { version: 1, note: "the first format", schema: KitFile },
  describe: (error) => (error instanceof z.ZodError ? z.prettifyError(error) : String(error)),
});

/** What a kit's folder may be called. A digit may come first: `3d-modelling`. */
const ID = /^[A-Za-z0-9][\w-]{0,63}$/;

/** The most a role may hold. It is in every request, so what only some of the work needs goes in a skill. */
const MAX_ROLE = 24_000;

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The kit in a folder, or everything that keeps the folder from being one. */
export async function readKit(root: string, origin: KitOrigin): Promise<FoundKit> {
  const id = basename(root);
  const problems = ID.test(id) ? [] : [`"${id}" can't be a kit's name. Name its folder with letters, digits, - and _, 64 at most.`];
  const found = (await isDir(root)) ? await readFiles(root, problems) : void problems.push(`${root} isn't a folder.`);
  if (!found || problems.length) return { id, root, origin, problem: problems.join("\n") };
  const { file, role } = found;
  const { title, description, icon, color, starters, needs, tools, defaults } = file;
  const fill = (text: string) => fillRoot(text, { root, kit: id });
  return { id, root, origin, title, description, icon, color, starters, needs, role: fill(role), off: tools.off, defaults: filled(defaults, fill) };
}

/** Its kit.json and its role, with what is wrong with either put in `problems`. */
async function readFiles(root: string, problems: string[]) {
  const path = join(root, "kit.json");
  let file: z.infer<typeof KitFile>;
  try {
    file = KitDocument.read(parseJson(await readFile(path, "utf8"), path), path).value;
  } catch (error) {
    problems.push((error as NodeJS.ErrnoException).code === "ENOENT" ? `${root} isn't a kit: there is no kit.json in it.` : messageOf(error));
    return undefined;
  }
  const rolePath = resolve(root, file.role);
  const role = inside(realOfNearest(rolePath), realOfNearest(root)) ? ((await readText(rolePath)) ?? "").trim() : undefined;
  if (role === undefined) problems.push(`"role" names ${rolePath}, which is outside the kit's folder.`);
  else if (role === "") problems.push(`${rolePath} is missing or empty. It tells the agent what it does and how it goes about it.`);
  else if (role.length > MAX_ROLE) problems.push(`${rolePath} is ${role.length} characters long, and a role may have ${MAX_ROLE}. Move what only some of the work needs into a skill.`);
  return { file, role: role ?? "" };
}

/** Its settings with the kit's folder written out in the commands they name. */
function filled({ permission, checks, ...rest }: KitDefaults, fill: (text: string) => string): KitDefaults {
  const { bash } = permission ?? {};
  return {
    ...rest,
    ...(permission ? { permission: { ...permission, ...(bash ? { bash: Object.fromEntries(Object.entries(bash).map(([pattern, decision]) => [fill(pattern), decision])) } : {}) } } : {}),
    ...(checks ? { checks: Object.fromEntries(Object.entries(checks).map(([name, command]) => [name, fill(command)])) } : {}),
  };
}
