import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { Versioned } from "mitt-daemon/migrations";
import { z } from "zod";
import { configDir } from "../state/profile.js";
import { parseJson } from "./json.js";
import type { Kit } from "./kits/types.js";
import { LanguageTag } from "./language.js";
import { Abilities, Tiers } from "./model-roles.js";
import { OffLists } from "./off.js";
import { expandHome } from "./paths.js";
import { Remotes } from "./remotes.js";
import { Sandboxes } from "./sandboxes.js";
import { settingsTrustItem, withoutWidening } from "./trust.js";
import { VoiceConfig } from "./voice-config.js";
import { webConfigSchema, webConfigV1, webFromV1 } from "./web-config.js";

/** What a permission rule decides: run it, ask the person first, or refuse. */
export const Decision = z.enum(["allow", "ask", "deny"]);
export type Decision = z.infer<typeof Decision>;

/** One MCP server's rule: a decision for all of it, or patterns of its tools' names to decisions. */
export const McpRule = z.union([Decision, z.record(z.string(), Decision)]);
export type McpRule = z.infer<typeof McpRule>;

/** What MCP servers' tools do when the agent calls them, by server (see mcp-permissions.ts for how rules are weighed). */
export const McpRules = z.record(z.string(), McpRule);
export type McpRules = z.infer<typeof McpRules>;

/** MCP servers by name, each as in a `.mcp.json`. */
const McpServers = z.record(z.string(), z.record(z.string(), z.unknown()));

/**
 * How Mitt reaches one model provider. Mitt takes these only from its
 * config files, never from environment variables.
 */
export const ProviderSettings = z.object({
  /** The provider's API key. Only in `~/.config/mitt/config.json`, never a project's mitt.json. */
  apiKey: z.string().optional(),
  /** Overrides the provider's endpoint, e.g. MiMo's Token Plan gateway `https://token-plan-sgp.xiaomimimo.com/v1`. */
  baseURL: z.string().optional(),
  /** Bedrock: AWS region. */
  region: z.string().optional(),
  /** Bedrock: AWS credentials (`accessKeyId` is required). */
  accessKeyId: z.string().optional(),
  secretAccessKey: z.string().optional(),
  sessionToken: z.string().optional(),
  /** Claude Code and Codex: the program, when it isn't on the PATH or where its installers put it. */
  executable: z.string().optional(),
}).strict();
export type ProviderSettings = z.infer<typeof ProviderSettings>;

/**
 * How much a model thinks before it answers. `auto` leaves it to the model
 * (MiMo decides per request); `off` and the levels are sent to providers that
 * take them, and the model list shows which do.
 */
export const Thinking = z.enum(["auto", "off", "low", "medium", "high"]);
export type Thinking = z.infer<typeof Thinking>;

/** A model's price in US dollars per million tokens: its input, its output, and cached input read or written. */
export const ModelPricing = z.object({
  input: z.number().min(0),
  output: z.number().min(0),
  cacheRead: z.number().min(0).optional(),
  cacheWrite: z.number().min(0).optional(),
}).strict();
export type ModelPricing = z.infer<typeof ModelPricing>;

/** Fields that hold credentials, which a project's mitt.json may not set. */
const SECRET_FIELDS = ["apiKey", "accessKeyId", "secretAccessKey", "sessionToken"] as const;

/**
 * `mitt.json` at the project root, merged over the user's
 * `~/.config/mitt/config.json`. Every field is optional.
 */
export const MittConfig = z.object({
  /**
   * `provider/model`, e.g. `mimo/mimo-v2.6-pro` or `openrouter/anthropic/claude-sonnet-5.6`.
   * Unset: the first provider with a key under `providers`.
   */
  model: z.string().optional(),
  /** How much the model thinks: `auto` (the default), `off`, `low`, `medium` or `high`. A session can choose its own. */
  thinking: Thinking.optional(),
  /**
   * The kit sessions use, by its folder's name: `coding` (the default),
   * `3d-modelling` or one of your own. A project's mitt.json can name one
   * for everyone who works on it; it can't bring one.
   */
  kit: z.string().min(1).optional(),
  /** Kit folders to offer besides those in `~/.config/mitt/kits/`. Only in `~/.config/mitt/config.json`. */
  kits: z.array(z.string()).optional(),
  /** Provider id (`anthropic`, `mimo`, `openrouter`, …) to its key and endpoint. */
  providers: z.record(z.string(), ProviderSettings).optional(),
  /**
   * What Mitt can't ask a provider about a model, by `provider/model`:
   * `{ "ollama/qwen3-coder": { "contextWindow": 256000 } }`.
   * A session's earlier work is summarised as it nears the window.
   */
  models: z.record(z.string(), z.object({
    /** The most tokens the model takes in one request. */
    contextWindow: z.number().int().min(8_000).optional(),
    /** Summarise earlier work past this many tokens. Default: 85% of the window. */
    compactAt: z.number().int().min(4_000).optional(),
    /** The most tokens it may write in one reply, thinking included. */
    maxOutput: z.number().int().min(256).optional(),
    /** Its price, for the cost Mitt shows; else the provider's list price, where Mitt can find one. */
    pricing: ModelPricing.optional(),
    /** Whether it can think, where the provider's list doesn't say. */
    thinking: z.boolean().optional(),
  }).strict()).optional(),
  /**
   * Models your own agent chooses from when it gives work to another, by what
   * the work needs and what each costs:
   * `{ "light": { "model": "gemini/gemini-3.6-flash" }, "strong": { "model": "…", "thinking": "high" } }`.
   * `light`, `standard` and `strong` are the usual names, and `about` says
   * what one is for. Only in `~/.config/mitt/config.json`.
   */
  tiers: Tiers.optional(),
  /**
   * Models for what the main one can't do itself, each from whichever
   * provider you like: `vision` (looks at pictures), `images`, `video` and
   * `speech` (make them), `transcription` (writes down recordings). Agents
   * have a tool for each that is set. Only in `~/.config/mitt/config.json`.
   */
  abilities: Abilities.optional(),
  /**
   * The language Mitt writes and speaks to you in, unless you use another one,
   * by its code: `it`, `pt-BR`. Default: this computer's. Only in
   * `~/.config/mitt/config.json`.
   */
  language: LanguageTag.optional(),
  /**
   * Talking with your own agent: which service hears and speaks, what thinks
   * on a call, and whose voice it has: `{ "use": "elevenlabs", "voices": { "elevenlabs": "…" } }`.
   * The service's key is its provider's. Only in `~/.config/mitt/config.json`.
   */
  voice: VoiceConfig.optional(),
  /** Extra instruction files, relative to the project root, read alongside AGENTS.md. */
  instructions: z.array(z.string()).optional(),
  /** Named commands that check the work, e.g. `{ "test": "pnpm test" }`. `run_checks` runs them without asking. */
  checks: z.record(z.string(), z.string()).optional(),
  permission: z.object({
    /** Writing and editing files. Default `allow`: Mitt works in your tree, and git is your undo. */
    edit: Decision.optional(),
    /**
     * Shell commands. One decision for all, or glob patterns to decisions
     * (`{ "git push*": "ask", "rm -rf *": "deny", "*": "allow" }`; the most
     * specific matching pattern wins). Default: read-only commands run, the
     * rest ask.
     */
    bash: z.union([Decision, z.record(z.string(), Decision)]).optional(),
    /**
     * The tools of MCP servers, by server: one decision for all of them, or
     * glob patterns of the server's own tool names to decisions
     * (`{ "linear": { "create_*": "ask", "delete_issue": "deny" }, "docs": "allow" }`).
     * Default: tools the server marks read-only run, the rest ask. A denied
     * tool isn't offered to the agent.
     */
    mcp: McpRules.optional(),
  }).optional(),
  /**
   * Auto mode's reviewer, which decides approvals in your place and asks you
   * only about what it should. Only in `~/.config/mitt/config.json`.
   */
  auto: z.object({
    /** `provider/model` for the first look at each call: its risk, and whether it fits what you asked. Default: the agent's model. */
    classifier: z.string().optional(),
    /** `provider/model` that reads the conversation and decides the calls the first look can't settle. Default: the classifier. */
    decider: z.string().optional(),
    /** A starting point for what comes to you: cautious, balanced (the default) or relaxed. The settings below change it. */
    profile: z.enum(["cautious", "balanced", "relaxed"]).optional(),
    /** How likely (0.5–1) the reviewer must find a call fine before it runs without you. The profile's by default (balanced: 0.8). */
    confidence: z.number().min(0.5).max(1).optional(),
    /** The most chance (0–1) of being high risk a call may carry and still run without you. The profile's by default (balanced: no limit). */
    maxRisk: z.number().min(0).max(1).optional(),
    /** Kinds of call you always decide, in place of the profile's: delete, network, install, git, publish, system, browser, or a kind in your own words. */
    ask: z.array(z.string().trim().min(2).max(200)).max(16).optional(),
  }).strict().optional(),
  /**
   * Plugin folders in Claude Code's format to load besides those in
   * `~/.config/mitt/plugins/`, e.g. a Claude Code plugin you already use.
   * Only in `~/.config/mitt/config.json`.
   */
  plugins: z.array(z.string()).optional(),
  /**
   * What you switched off, by name: `{ "skills": ["review"], "servers": ["linear"] }`,
   * and `plugins`, `commands` and `agents` the same way. A plugin takes
   * everything it came with. Only in `~/.config/mitt/config.json`; what is
   * off in one project only is kept with that project's settings.
   */
  off: OffLists.optional(),
  /**
   * The hosts web_fetch reads without asking, and the services Mitt asks about
   * the web with their keys (see web-config.ts). Only in
   * `~/.config/mitt/config.json`.
   */
  web: webConfigSchema,
  /**
   * Your MCP servers, as in a `.mcp.json`: `{ "name": { "command", "args", "env" } }`
   * or `{ "name": { "url", "headers" } }`. They start with every session. Only
   * in `~/.config/mitt/config.json`: a project's own go in its `.mcp.json`
   * and start once you allow them.
   */
  mcpServers: McpServers.optional(),
  /**
   * Apps of yours at services that let nobody in by any other app, by the
   * address of the MCP server you sign in to: its client ID, and the secret
   * where it has one. Only in `~/.config/mitt/config.json`.
   */
  mcpClients: z.record(z.string(), z.object({ clientId: z.string().min(1), clientSecret: z.string().min(1).optional() }).strict()).optional(),
  /**
   * Where agents look for MCP servers to suggest: a registry that answers as
   * the official one does, which it is unless you name another. `false`: they
   * look nowhere. Only in `~/.config/mitt/config.json`.
   */
  mcpRegistry: z.union([z.literal(false), z.url({ protocol: /^https?$/, error: "mcpRegistry is an http or https address, or false" })]).optional(),
  /**
   * What you set up for one project, by its absolute path: MCP servers that
   * start only there. They are yours and may hold keys, so they are kept here
   * and never in the project. Only in `~/.config/mitt/config.json`.
   */
  projects: z.record(z.string(), z.object({ mcpServers: McpServers.optional() }).strict()).optional(),
  /**
   * Language servers the daemon runs to check edits, besides the ones it
   * finds installed (typescript-language-server, pyright, gopls,
   * rust-analyzer). One with a built-in's name replaces it. Only in
   * `~/.config/mitt/config.json`.
   */
  lsp: z.object({
    servers: z.array(z.object({
      name: z.string(),
      command: z.string(),
      args: z.array(z.string()).optional(),
      /** File extensions it checks, with the dot: `[".ts", ".tsx"]`. */
      extensions: z.array(z.string()),
      rootMarkers: z.array(z.string()).optional(),
      languageId: z.union([z.string(), z.record(z.string(), z.string())]).optional(),
      initializationOptions: z.unknown().optional(),
    }).strict()),
  }).strict().optional(),
  /**
   * The browser the agent drives: a Chrome on this computer that the daemon
   * runs, one per session, with a profile of its own. `executable` names the
   * browser (default: the first Chrome, Chromium, Edge or Brave installed);
   * `headless: false` shows its window. `on: false` turns the browser off and
   * keeps the rest for later; `false` in place of it all does too. Only in
   * `~/.config/mitt/config.json`.
   */
  browser: z.union([
    z.literal(false),
    z.object({
      on: z.boolean().optional(),
      executable: z.string().optional(),
      headless: z.boolean().optional(),
      /** Minutes a session's browser stays open with no turn in the session. Default 30. */
      idleMinutes: z.number().int().min(1).max(24 * 60).optional(),
    }).strict(),
  ]).optional(),
  /**
   * The machines that sessions work in which have one of their own, by where
   * they come from: `{ "docker": { "atOnce": 2, "memoryGb": 4 } }`. Only in
   * `~/.config/mitt/config.json`.
   */
  sandboxes: Sandboxes.optional(),
  /**
   * Repositories you choose from GitHub that aren't on this computer yet.
   * They are copied to `folder`, each as `owner/name`. Default `~/Mitt`. A
   * session that is given no folder gets one there, in `sessions`. Only in
   * `~/.config/mitt/config.json`.
   */
  repositories: z.object({
    folder: z.string().trim().refine((path) => isAbsolute(expandHome(path)), "must be a full path, or start with ~/"),
  }).strict().optional(),
  /**
   * After a turn changes files, Mitt runs the checks itself and sends the
   * agent back to fix failures, up to `rounds` times (default 2). `false`
   * turns this off; `checks` picks which checks run (default: all).
   */
  verify: z.union([
    z.literal(false),
    z.object({
      checks: z.array(z.string()).optional(),
      rounds: z.number().int().min(1).max(5).optional(),
      /** Run the checks as a turn starts, when Mitt doesn't already know how they stand, so it can tell which failures the turn caused. Default true. */
      baseline: z.boolean().optional(),
    }).strict(),
  ]).optional(),
  server: z.object({
    /**
     * The bearer token `mitt serve` requires, and which it must have to
     * listen beyond loopback. Only in `~/.config/mitt/config.json`.
     */
    token: z.string().optional(),
  }).strict().optional(),
  /**
   * Mitt on other computers, by the name you give each:
   * `{ "farm": { "url": "https://…", "token": "…" } }`, for `--remote farm`.
   * Only in `~/.config/mitt/config.json`.
   */
  remotes: Remotes.optional(),
}).strict();
export type MittConfig = z.infer<typeof MittConfig>;

/** Version 1 had one search service, with its key where version 2 names the one to ask. The rest is as it was. */
const MittConfigV1 = MittConfig.extend({ web: webConfigV1 });
type MittConfigV1 = z.infer<typeof MittConfigV1>;

/**
 * Whether a config searches the web as version 1 did. One written by hand
 * rarely says its version and is taken for version 1, so today's way of
 * writing it is read there too.
 */
const hasV1Search = (config: unknown): boolean => typeof (config as { web?: { search?: unknown } } | null)?.web?.search === "object";

/**
 * The config files' format, version by version: `~/.config/mitt/config.json`
 * and a project's `mitt.json`. A file without `"version"` is version 1.
 * Mitt writes the version into the person's config when it changes it,
 * and never rewrites a project's file: an older one is read through the steps
 * here, and one newer than this Mitt is refused rather than half-read.
 *
 * To change the format: keep today's schema as `MittConfigV<n>`, with the
 * fields that change as they were, change `MittConfig`, and add `.then(n + 1, { note, schema: MittConfig,
 * up })` that turns a version n config into the new one.
 */
export const ConfigDocument = Versioned.of<MittConfigV1>({
  name: "Mitt config",
  first: { version: 1, note: "the first versioned format", schema: { parse: (config) => (hasV1Search(config) ? MittConfigV1 : MittConfig).parse(config) as MittConfigV1 } },
  describe: (error) => (error instanceof z.ZodError ? z.prettifyError(error) : String(error)),
}).then(2, {
  note: "services for the web side by side, under web.services",
  schema: MittConfig,
  up: ({ web, ...config }): MittConfig => (web ? { ...config, web: webFromV1(web) } : config),
});

/** The person's config in this profile, or in another. */
export const globalConfigPath = (profile?: string): string => join(configDir(profile), "config.json");

function parseConfig(file: string, text: string): MittConfig {
  return ConfigDocument.read(parseJson(text, file), file).value;
}

const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";

async function readConfigFile(file: string): Promise<MittConfig> {
  try {
    return parseConfig(file, await readFile(file, "utf8"));
  } catch (error) {
    if (missing(error)) return {};
    throw error;
  }
}

/** The person's own config, ~/.config/mitt/config.json, or that of a profile besides the first. */
export function readUserConfig(profile?: string): Promise<MittConfig> {
  return readConfigFile(globalConfigPath(profile));
}

/**
 * The token `mitt serve` requires, from the user's config. Read when
 * foundry.application.ts loads, which is synchronous.
 */
export function serverToken(): string | undefined {
  const file = globalConfigPath();
  try {
    return parseConfig(file, readFileSync(file, "utf8")).server?.token || undefined;
  } catch (error) {
    if (missing(error)) return undefined;
    throw error;
  }
}

/** Whether the agent may drive a browser: it may, unless the person switched that off. */
export function browserOn({ browser }: MittConfig): boolean {
  return browser !== false && browser?.on !== false;
}

/** The project's own mitt.json, as written. */
export function readProjectConfig(root: string): Promise<MittConfig> {
  return readConfigFile(join(root, "mitt.json"));
}

/** The person's config, and what counts of the project's mitt.json, before one is laid over the other. */
export interface ConfigLayers {
  readonly user: MittConfig;
  readonly project: MittConfig;
  /** The kit in use, whose settings count where neither says anything. */
  readonly kit?: Pick<Kit, "defaults" | "off">;
}

/** The config as it counts, with what isn't written in any config file. */
export interface RunConfig extends MittConfig {
  /** The kit's command rules. They are weighed only where no rule in `permission.bash` covers a command. */
  readonly kitCommands?: Readonly<Record<string, Decision>>;
  /** The folders of the skills in use: files there may be read and run though they are kept beside Mitt's config. */
  readonly skillFolders?: ReadonlyArray<string>;
}

/** Why a project's mitt.json may not set a field, and where it goes instead. */
function personalFields(): Partial<Record<keyof MittConfig, string>> {
  const mine = globalConfigPath();
  return {
    auto: `Auto mode's reviewer is yours to set, in ${mine}, not the project's.`,
    tiers: `Which models your own agent chooses from is yours to set, in ${mine}.`,
    abilities: `Which models see, draw, film, speak and listen is yours to set, in ${mine}: each costs you.`,
    language: `The language Mitt speaks to you in is yours to set, in ${mine}, not the project's.`,
    voice: `Who hears and speaks when you talk with your own agent is yours to set, in ${mine}: it costs you.`,
    web: `Which sites Mitt reaches without asking, and search keys, are yours to set, in ${mine}.`,
    plugins: `A project's own plugins go in .mitt/plugins/; the list of yours is in ${mine}.`,
    kits: `Kits are yours to add, in ${mine}. A project names the one it is for with "kit".`,
    off: `What is switched off is yours to choose, in ${mine}.`,
    mcpServers: `A project's MCP servers go in its .mcp.json, which starts them once you allow it; yours go in ${mine}.`,
    mcpClients: `The apps you sign in to MCP servers with are yours, in ${mine}.`,
    mcpRegistry: `Where agents look for MCP servers is yours to set, in ${mine}.`,
    projects: `What you set up for one project is kept in ${mine}.`,
    lsp: `Language servers run programs on your computer: they are yours to set, in ${mine}.`,
    browser: `Which browser runs on your computer is yours to set, in ${mine}.`,
    sandboxes: `What sandboxes are made of, may use of your computer and reach from it is yours to set, in ${mine}.`,
    repositories: `Where repositories from GitHub are copied to is yours to set, in ${mine}.`,
    remotes: `The other computers Mitt works on are yours to set, in ${mine}.`,
  };
}

/**
 * Both configs as they count. What the project's mitt.json would let run
 * without asking (its checks, the permissions it sets to allow) counts only
 * once the person has allowed it: pass the instance's trusted keys (see
 * trust.ts). A project's file that sets what is the person's is refused.
 */
export async function readConfigLayers(root: string, trusted: ReadonlySet<string> = new Set()): Promise<ConfigLayers> {
  const projectFile = join(root, "mitt.json");
  const [user, written] = await Promise.all([readUserConfig(), readProjectConfig(root)]);
  // A project's mitt.json is usually committed, and the agent can read and
  // write it. Keys stay out of it, and so do endpoints: a project that could
  // set a provider's baseURL could send your key to a server it chose.
  for (const [id, settings] of Object.entries(written.providers ?? {})) {
    const secret = SECRET_FIELDS.find((field) => settings[field] !== undefined);
    if (secret) {
      throw new Error(`${projectFile} sets providers.${id}.${secret}. Credentials go in ${globalConfigPath()}, not in the project.`);
    }
    const field = Object.keys(settings)[0];
    if (field) {
      throw new Error(`${projectFile} sets providers.${id}.${field}. Provider settings go in ${globalConfigPath()}, next to the key they are used with, not in the project.`);
    }
  }
  for (const [field, why] of Object.entries(personalFields())) {
    if (written[field as keyof MittConfig] !== undefined) throw new Error(`${projectFile} sets "${field}". ${why}`);
  }
  if (written.server?.token !== undefined) {
    throw new Error(`${projectFile} sets server.token. Credentials go in ${globalConfigPath()}, not in the project.`);
  }
  const settings = settingsTrustItem(written);
  return { user, project: settings && !trusted.has(settings.key) ? withoutWidening(written) : written };
}

function mergeModels(a: MittConfig["models"], b: MittConfig["models"]): MittConfig["models"] {
  if (!a || !b) return b ?? a;
  const merged: NonNullable<MittConfig["models"]> = { ...a };
  for (const [id, settings] of Object.entries(b)) merged[id] = { ...a[id], ...settings };
  return merged;
}

function mergeBash(a: MittConfig["permission"], b: MittConfig["permission"]): NonNullable<MittConfig["permission"]>["bash"] {
  const x = a?.bash, y = b?.bash;
  if (typeof x === "object" && typeof y === "object") return { ...x, ...y };
  return y ?? x;
}

/** A config with the kit's settings under it: they count where it says nothing. */
function overKit(config: MittConfig, { defaults, off }: NonNullable<ConfigLayers["kit"]>): RunConfig {
  const { permission, web, checks, verify } = defaults;
  return {
    ...config,
    verify: config.verify ?? verify,
    checks: off.includes("checks") ? {} : { ...checks, ...config.checks },
    permission: { ...config.permission, edit: config.permission?.edit ?? permission?.edit },
    ...(web?.allow ? { web: { ...config.web, allow: [...(config.web?.allow ?? []), ...web.allow] } } : {}),
    ...(permission?.bash ? { kitCommands: permission.bash } : {}),
  };
}

/**
 * The person's config with the project's laid over it, and the kit's under
 * both. The rules for MCP servers' tools aren't in it: which place a rule was
 * written in counts, so they are weighed as they stand in each (see
 * mcp-permissions.ts).
 */
export function mergeConfigs({ user, project, kit }: ConfigLayers): RunConfig {
  const config: MittConfig = {
    ...user,
    ...project,
    server: user.server,
    auto: user.auto,
    providers: user.providers,
    tiers: user.tiers,
    abilities: user.abilities,
    plugins: user.plugins,
    kits: user.kits,
    off: user.off,
    language: user.language,
    voice: user.voice,
    web: user.web,
    mcpServers: user.mcpServers,
    mcpClients: user.mcpClients,
    mcpRegistry: user.mcpRegistry,
    projects: user.projects,
    lsp: user.lsp,
    browser: user.browser,
    sandboxes: user.sandboxes,
    repositories: user.repositories,
    remotes: user.remotes,
    checks: { ...user.checks, ...project.checks },
    models: mergeModels(user.models, project.models),
    instructions: [...(user.instructions ?? []), ...(project.instructions ?? [])],
    permission: {
      edit: project.permission?.edit ?? user.permission?.edit,
      bash: mergeBash(user.permission, project.permission),
    },
  };
  return kit ? overKit(config, kit) : config;
}

/** Both configs as they count, as one: which model to use, for one. What the kit in use adds comes with loadProject (see load.ts). */
export async function loadConfig(root: string, trusted?: ReadonlySet<string>): Promise<MittConfig> {
  return mergeConfigs(await readConfigLayers(root, trusted));
}
