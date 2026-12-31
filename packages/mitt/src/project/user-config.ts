import { stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { z } from "zod";
import { findChrome } from "mitt-daemon/plugins/browser";
import { abilityModel } from "../models/abilities.js";
import { accounts, type ChatGptAccount } from "../models/chatgpt/accounts.js";
import { chooseModel } from "../models/index.js";
import { PLANS, type PlanSignIn } from "../models/plans.js";
import { CHATGPT, PLAN_PROVIDERS, isOnPlan, providers, type PlanProvider } from "../models/providers.js";
import { voiceView, type VoiceView } from "../voice/service.js";
import { mittCommand, listening, type Listening } from "../state/here.js";
import { editUserConfig } from "./config-file.js";
import { ModelPricing, ProviderSettings, Thinking, browserOn, globalConfigPath, readUserConfig, type MittConfig } from "./config.js";
import { LanguageTag, knownLanguage, languageView, type LanguageView } from "./language.js";
import { ABILITIES, ABILITY_IDS, AbilityChanges, MEDIA_PROVIDERS, TierChanges, USUAL_TIERS, aboutTier, changedAbilities, changedTiers, isMaking, ASKS, tierNames, type AbilityId } from "./model-roles.js";
import { AUTO_KINDS, AUTO_PROFILES, autoSettings, type AutoConfig, type AutoSettings } from "./auto-settings.js";
import { RemoteChanges, changedRemotes, remoteViews, type RemoteView } from "./remotes.js";
import { SandboxChanges, sandboxesView, type SandboxesView } from "./sandboxes.js";
import { VoiceChanges, changedVoice } from "./voice-config.js";
import { WebChanges, changedWeb, webView, type WebView } from "./web-changes.js";

/**
 * A change to the person's own config, from the CLI or a client of the
 * daemon. `null` removes a value. Keys are written to the config file and
 * nowhere else; nothing here ever hands one back.
 */
export const ConfigChange = z.object({
  /** `provider/model` new sessions use. */
  model: z.string().min(3).nullable().optional(),
  thinking: Thinking.nullable().optional(),
  /** One provider's key and endpoint; `remove` drops the provider. */
  provider: z.object({
    id: z.string(),
    apiKey: z.string().min(1).nullable().optional(),
    baseURL: z.url().nullable().optional(),
    region: z.string().min(1).nullable().optional(),
    accessKeyId: z.string().min(1).nullable().optional(),
    secretAccessKey: z.string().min(1).nullable().optional(),
    sessionToken: z.string().min(1).nullable().optional(),
    remove: z.boolean().optional(),
  }).strict().optional(),
  /** The models your own agent hands work to, by the tier's name; `null` drops one. */
  tiers: TierChanges.optional(),
  /** The models for what the main one can't do; `null` drops one. */
  abilities: AbilityChanges.optional(),
  /** Auto mode: its profile, bar, risk limit and the kinds of call you always decide. `null` puts a setting back to the profile's. */
  auto: z.object({
    profile: z.enum(["cautious", "balanced", "relaxed"]).nullable().optional(),
    confidence: z.number().min(0.5).max(1).nullable().optional(),
    maxRisk: z.number().min(0).max(1).nullable().optional(),
    ask: z.array(z.string().trim().min(2).max(200)).max(16).nullable().optional(),
  }).strict().optional(),
  /** What Mitt should take as one model's window, compaction point, output limit or price. */
  modelSettings: z.object({
    id: z.string().min(3),
    contextWindow: z.number().int().min(8_000).nullable().optional(),
    compactAt: z.number().int().min(4_000).nullable().optional(),
    maxOutput: z.number().int().min(256).nullable().optional(),
    pricing: ModelPricing.nullable().optional(),
    thinking: z.boolean().nullable().optional(),
    remove: z.boolean().optional(),
  }).strict().optional(),
  /** The browser the agent drives. `null` puts a setting back to its default; switching it off keeps the rest. */
  browser: z.object({
    on: z.boolean().optional(),
    headless: z.boolean().nullable().optional(),
    executable: z.string().trim().min(1).nullable().optional(),
    idleMinutes: z.number().int().min(1).max(24 * 60).nullable().optional(),
  }).strict().optional(),
  /** The machines of sessions that have one of their own. `null` puts a setting back to its default. */
  sandboxes: SandboxChanges.optional(),
  /** What of the web is read without asking, and the services asked about it. */
  web: WebChanges.optional(),
  /** The language Mitt writes and speaks to you in; `null` is this computer's. */
  language: LanguageTag.nullable().optional(),
  /** Talking with your own agent: the service, the model that thinks on a call, and the voices. */
  voice: VoiceChanges.optional(),
  /** Mitt on other computers, by name. The token a remote has is kept when none is given, unless its address now leads elsewhere. */
  remotes: RemoteChanges.optional(),
}).strict();
export type ConfigChange = z.infer<typeof ConfigChange>;

/** One provider as a client may see it: whether a key is set, never the key. */
export interface ProviderView {
  readonly id: string;
  readonly name: string;
  /** The field that holds its credential, or none for local servers. */
  readonly keyField: "apiKey" | "accessKeyId" | null;
  readonly keySet: boolean;
  readonly baseURL?: string;
  readonly defaultBaseURL?: string;
  readonly region?: string;
  /** Its models make pictures, video or sound and don't chat: none can be the main one. */
  readonly media?: true;
  /** Of those that somebody signs in to, and uses on a plan they have there: whether it can be used now, and what they can do if it can't. */
  readonly signIn?: PlanSignIn;
  /** ChatGPT's alone, where the person signs in from here: who has. */
  readonly accounts?: ReadonlyArray<ChatGptAccount>;
}

/** One of the models the person's own agent chooses from. */
export interface TierView {
  readonly name: string;
  readonly model: string;
  readonly thinking?: Thinking;
  /** What it is for: in the person's words, or as its name usually means. */
  readonly about: string;
  /** Why it can't be called, when it can't. */
  readonly problem?: string;
}

/** Something a model besides the main one can be there for. */
export interface AbilityView {
  readonly id: AbilityId;
  readonly name: string;
  readonly what: string;
  /** The providers Mitt can ask for it. */
  readonly providers: ReadonlyArray<string>;
  /** Unset: nobody does this, unless the main model can itself. */
  readonly model?: string;
  readonly voice?: string;
  /** Whether the person is asked before each; only of those that make something. */
  readonly ask?: boolean;
  readonly problem?: string;
}

export interface ConfigView {
  /** Where the config is. */
  readonly file: string;
  /** `"model"` as set. */
  readonly model?: string;
  /** What new sessions use, or why they can't start. */
  readonly chosen?: string;
  readonly problem?: string;
  readonly thinking: Thinking;
  readonly providers: ReadonlyArray<ProviderView>;
  readonly models: NonNullable<MittConfig["models"]>;
  readonly tiers: ReadonlyArray<TierView>;
  /** The names tiers usually have, and what each is for. */
  readonly usualTiers: typeof USUAL_TIERS;
  readonly abilities: ReadonlyArray<AbilityView>;
  /** The kit sessions use where their project doesn't say, if the person chose one, and the folders of theirs that the config lists. */
  readonly kit?: string;
  readonly kits: ReadonlyArray<string>;
  readonly auto: AutoView;
  readonly browser: BrowserView;
  readonly sandboxes: SandboxesView;
  readonly web: WebView;
  readonly language: LanguageView;
  readonly voice: VoiceView;
  /** Mitt on other computers. */
  readonly remotes: ReadonlyArray<RemoteView>;
  /** Where this computer's daemon listens now, and whether the person chose it a token for clients on other computers. */
  readonly server: Listening & { readonly tokenSet: boolean };
  /** How to run this Mitt's command line on this computer: a program and the arguments it begins with. */
  readonly command: ReadonlyArray<string>;
}

/** The browser the agent drives, as it runs: the person's settings, and the defaults for the rest. */
export interface BrowserView {
  readonly on: boolean;
  readonly headless: boolean;
  /** The one the person chose; without it, `found` is used. */
  readonly executable?: string;
  /** The first browser of a kind Mitt can drive that is installed here. */
  readonly found?: string;
  readonly idleMinutes: number;
}

/** Auto mode as set, as it runs, and what may be chosen. */
export interface AutoView {
  /** The fields the person set, the rest coming from the profile. */
  readonly set: AutoConfig;
  /** What the reviewer runs with. */
  readonly settings: AutoSettings;
  readonly profiles: typeof AUTO_PROFILES;
  readonly kinds: typeof AUTO_KINDS;
}

/** The person's config as clients see it. */
export async function configView(): Promise<ConfigView> {
  const config = await readUserConfig();
  let chosen: string | undefined;
  let problem: string | undefined;
  try {
    const choice = chooseModel(config);
    chosen = `${choice.provider}/${choice.model}`;
  } catch (error) {
    problem = error instanceof Error ? error.message : String(error);
  }
  const [signIns, language] = await Promise.all([signInsOf(config), languageView(config)]);
  if (chosen) problem = signInProblem(chosen, signIns);
  const views = await Promise.all(Object.values(providers).map(async (def): Promise<ProviderView> => {
    const settings = config.providers?.[def.id] ?? {};
    const keyField = def.requiresApiKey === false ? null : def.format === "bedrock" ? "accessKeyId" : "apiKey";
    return {
      id: def.id,
      name: def.name,
      keyField,
      keySet: Boolean(keyField && settings[keyField]),
      ...(settings.baseURL ? { baseURL: settings.baseURL } : {}),
      ...(def.baseURL ? { defaultBaseURL: def.baseURL } : {}),
      ...(settings.region ? { region: settings.region } : {}),
      ...(isOnPlan(def.id) ? { signIn: signIns[def.id] } : {}),
      ...(def.id === CHATGPT ? { accounts: await accounts() } : {}),
    };
  }));
  const media = Object.entries(MEDIA_PROVIDERS).map(([id, { name, baseURL }]): ProviderView => {
    const settings = config.providers?.[id] ?? {};
    return { id, name, keyField: "apiKey", keySet: Boolean(settings.apiKey), ...(settings.baseURL ? { baseURL: settings.baseURL } : {}), defaultBaseURL: baseURL, media: true };
  });
  return {
    file: globalConfigPath(),
    ...(config.model ? { model: config.model } : {}),
    ...(chosen ? { chosen } : {}),
    ...(problem ? { problem } : {}),
    thinking: config.thinking ?? "auto",
    providers: [...views, ...media],
    models: config.models ?? {},
    tiers: tierNames(config.tiers).map((name) => tierView(config, name, signIns)),
    usualTiers: USUAL_TIERS,
    abilities: ABILITY_IDS.map((id) => abilityView(config, id, signIns)),
    ...(config.kit ? { kit: config.kit } : {}),
    kits: config.kits ?? [],
    auto: {
      set: autoFields(config.auto),
      settings: autoSettings(config.auto),
      profiles: AUTO_PROFILES,
      kinds: AUTO_KINDS,
    },
    browser: await browserView(config),
    sandboxes: sandboxesView(config.sandboxes),
    web: webView(config.web),
    language,
    voice: voiceView(config, language),
    remotes: remoteViews(config.remotes),
    server: { ...(await listening()), tokenSet: Boolean(config.server?.token) },
    command: await mittCommand(),
  };
}

const whyNot = (check: () => unknown): string | undefined => {
  try {
    check();
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};

type SignIns = Readonly<Record<PlanProvider, PlanSignIn>>;

/** Each is asked once for a view, however many of its models are in it. */
const signInsOf = async (config: MittConfig): Promise<SignIns> =>
  Object.fromEntries(await Promise.all(PLAN_PROVIDERS.map(async (id) => [id, await PLANS[id].signIn(config)] as const))) as SignIns;

/** What keeps a model from being called that is on a plan of the person's. */
const signInProblem = (model: string, signIns: SignIns): string | undefined => {
  const provider = model.split("/", 1)[0]!;
  return isOnPlan(provider) ? signIns[provider].help : undefined;
};

function tierView(config: MittConfig, name: string, signIns: SignIns): TierView {
  const { model, thinking } = config.tiers![name]!;
  const problem = whyNot(() => chooseModel(config, model)) ?? signInProblem(model, signIns);
  return { name, model, ...(thinking ? { thinking } : {}), about: aboutTier(name, config.tiers), ...(problem ? { problem } : {}) };
}

function abilityView(config: MittConfig, id: AbilityId, signIns: SignIns): AbilityView {
  const { name, what, providers: some } = ABILITIES[id];
  const view = { id, name, what, providers: some ?? Object.keys(providers) };
  const set = config.abilities?.[id];
  if (!set) return view;
  const problem = whyNot(() => abilityModel(config, id)) ?? signInProblem(set.model, signIns);
  return {
    ...view,
    model: set.model,
    ...("voice" in set && set.voice ? { voice: set.voice } : {}),
    ...(isMaking(id) ? { ask: ("ask" in set ? set.ask : undefined) ?? ASKS[id as keyof typeof ASKS] } : {}),
    ...(problem ? { problem } : {}),
  };
}

const IDLE_MINUTES = 30;

async function browserView(config: MittConfig): Promise<BrowserView> {
  const { headless = true, executable, idleMinutes = IDLE_MINUTES } = config.browser || {};
  const found = await findChrome();
  return { on: browserOn(config), headless, ...(executable ? { executable } : {}), ...(found ? { found } : {}), idleMinutes };
}

/** The auto settings the person set, without the models it runs on. */
function autoFields(auto: MittConfig["auto"]): AutoConfig {
  if (!auto) return {};
  const { profile, confidence, maxRisk, ask } = auto;
  return { ...(profile ? { profile } : {}), ...(confidence !== undefined ? { confidence } : {}), ...(maxRisk !== undefined ? { maxRisk } : {}), ...(ask ? { ask } : {}) };
}

/** Sets or, for `null`, removes each field of `changes` on a copy of `current`. */
function changed<T extends object>(current: T | undefined, changes: Readonly<Record<string, unknown>>): T {
  const next: Record<string, unknown> = { ...current };
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) continue;
    if (value === null) delete next[key];
    else next[key] = value;
  }
  return next as T;
}

const isEmpty = (value: object): boolean => Object.keys(value).length === 0;

/**
 * Applies a change to ~/.config/mitt/config.json as written, keeping every
 * field it doesn't touch, and refuses a result that isn't a valid config (see
 * config-file.ts). Answers the config as clients may see it.
 */
export async function updateUserConfig(input: unknown): Promise<ConfigView> {
  const parsed = ConfigChange.safeParse(input);
  if (!parsed.success) throw new Error(refusal(parsed.error));
  const change = parsed.data;
  if (change.browser?.executable) await requireProgram(change.browser.executable);
  await editUserConfig((config) => {
    if (change.model !== undefined) changeModel(config, change.model);
    if (change.thinking !== undefined) Object.assign(config, { thinking: change.thinking ?? undefined });
    if (change.provider) changeProvider(config, change.provider);
    if (change.auto) {
      const auto = changed(config.auto, change.auto);
      config.auto = isEmpty(auto) ? undefined : auto;
    }
    if (change.modelSettings) changeModelSettings(config, change.modelSettings);
    if (change.tiers) config.tiers = changedTiers(config.tiers, checkedTiers(change.tiers));
    if (change.abilities) config.abilities = changedAbilities(config.abilities, change.abilities);
    if (change.browser) changeBrowser(config, change.browser);
    if (change.sandboxes) changeSandboxes(config, change.sandboxes);
    if (change.web) changeWeb(config, change.web);
    if (change.language !== undefined) config.language = change.language ? knownLanguage(change.language) : undefined;
    if (change.voice) changeVoice(config, change.voice);
    if (change.remotes) changeRemotes(config, change.remotes);
  });
  return configView();
}

/** What is wrong with a change. Checks of our own say it in a sentence for whoever made the change, and need nothing around it. */
function refusal(error: z.ZodError): string {
  const own = error.issues.every(({ code }) => code === "custom");
  return own ? error.issues.map(({ message }) => message).join("\n") : `Not a config change Mitt takes:\n${z.prettifyError(error)}`;
}

function changeModel(config: MittConfig, model: string | null): void {
  if (model === null) {
    delete config.model;
    return;
  }
  requireChatProvider(model);
  config.model = model;
}

/** A tier is a model that chats, of a provider Mitt knows. */
function checkedTiers(changes: TierChanges): TierChanges {
  for (const change of Object.values(changes)) if (change?.model) requireChatProvider(change.model);
  return changes;
}

function requireChatProvider(model: string): void {
  const provider = model.slice(0, model.indexOf("/"));
  if (provider in MEDIA_PROVIDERS) throw new Error(`${MEDIA_PROVIDERS[provider as keyof typeof MEDIA_PROVIDERS].name}'s models make pictures, video or sound, and can't hold a conversation. Choose one for an ability instead.`);
  if (!providers[provider]) throw new Error(`Unknown provider in "${model}". Use provider/model, with one of: ${Object.keys(providers).join(", ")}.`);
}

function changeProvider(config: MittConfig, { id, remove, ...fields }: NonNullable<ConfigChange["provider"]>): void {
  if (!providers[id] && !(id in MEDIA_PROVIDERS)) throw new Error(`Unknown provider "${id}". Mitt knows: ${[...Object.keys(providers), ...Object.keys(MEDIA_PROVIDERS)].join(", ")}.`);
  // Its sign-in is somewhere else, and OpenAI's address isn't one to set: a token must not go to another.
  if (id === CHATGPT) throw new Error("ChatGPT takes no key and no address. You sign in to it: with Continue with ChatGPT in the settings, or `mitt config sign-in chatgpt`. To use a key of yours, set up OpenAI instead.");
  const all = { ...config.providers };
  if (remove) delete all[id];
  else all[id] = ProviderSettings.parse(changed(all[id], fields));
  config.providers = all;
}

function changeModelSettings(config: MittConfig, { id, remove, ...fields }: NonNullable<ConfigChange["modelSettings"]>): void {
  const all = { ...config.models };
  const settings = changed(all[id], fields);
  if (remove || isEmpty(settings)) delete all[id];
  else all[id] = settings;
  config.models = all;
}

function changeBrowser(config: MittConfig, { on, ...fields }: NonNullable<ConfigChange["browser"]>): void {
  // On is the default, so only off is written; `false` for all of it is the older way to say off.
  const settings = changed(config.browser || undefined, { ...fields, on: (on ?? browserOn(config)) ? null : false });
  config.browser = isEmpty(settings) ? undefined : settings;
}

function changeSandboxes(config: MittConfig, { docker = {} }: NonNullable<ConfigChange["sandboxes"]>): void {
  const settings = changed(config.sandboxes?.docker, docker);
  config.sandboxes = isEmpty(settings) ? undefined : { docker: settings };
}

function changeWeb(config: MittConfig, changes: WebChanges): void {
  const web = changedWeb(config.web, changes);
  config.web = isEmpty(web) ? undefined : web;
}

function changeVoice(config: MittConfig, changes: VoiceChanges): void {
  if (changes.model) requireChatProvider(changes.model);
  const voice = changedVoice(config.voice, changes);
  config.voice = isEmpty(voice) ? undefined : voice;
}

function changeRemotes(config: MittConfig, changes: NonNullable<ConfigChange["remotes"]>): void {
  const remotes = changedRemotes(config.remotes, changes);
  config.remotes = isEmpty(remotes) ? undefined : remotes;
}

/** A browser that isn't there would only be found out when the agent wants it. */
async function requireProgram(path: string): Promise<void> {
  const found = isAbsolute(path) && (await stat(path).then((info) => info.isFile(), () => false));
  if (!found) throw new Error(`${path} isn't a program on this computer. Give the browser's full path, or leave it empty for the first one found.`);
}
