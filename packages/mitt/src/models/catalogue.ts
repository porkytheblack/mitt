import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { MittConfig, ModelPricing, ProviderSettings } from "../project/config.js";
import { mittHome } from "../state/paths.js";
import { activeAccount } from "./chatgpt/accounts.js";
import { localModels } from "./local.js";
import { PLANS } from "./plans.js";
import { CHATGPT, CLAUDE_CODE, CODEX, isLocal, isOnPlan, isProgram, providers, type PlanProvider, type ProviderDef } from "./providers.js";

/**
 * What Mitt knows of the models a provider offers: their names from the
 * provider itself, and their window, output limit, price and whether they
 * think from OpenRouter's public list, which carries them for most models
 * (MiMo's own list gives only names). The config's `models` wins over both.
 */
export interface ModelInfo {
  /** `provider/model`, as `"model"` in the config takes it. */
  readonly id: string;
  readonly provider: string;
  readonly model: string;
  readonly name?: string;
  /** The most tokens the model takes in one request. */
  readonly contextWindow?: number;
  /** The most tokens it writes in one reply. */
  readonly maxOutput?: number;
  /** US dollars per million tokens. */
  readonly pricing?: ModelPricing;
  /** Where the price came from: the provider's list, OpenRouter's (a list price), or the config. */
  readonly pricingSource?: "provider" | "openrouter" | "config";
  /** Whether it can think before it answers. */
  readonly thinking?: boolean;
  /** Whether it takes images. */
  readonly images?: boolean;
}

export interface ProviderModels {
  readonly provider: string;
  /** The provider's name, such as "Xiaomi MiMo". */
  readonly name: string;
  readonly models: ReadonlyArray<ModelInfo>;
  /** When the provider's list was read. */
  readonly fetchedAt?: string;
  /** Why it couldn't be read; the models are then the ones Mitt knows of, or none if nobody is signed in there. */
  readonly problem?: string;
}

/** How long a list read from a provider serves before it is read again. */
const FRESH_MS = 24 * 60 * 60_000;
/** How long Mitt waits on a provider's list. */
const FETCH_MS = 8_000;
const OPENROUTER_MODELS = "https://openrouter.ai/api/v1/models";

/** Where OpenRouter files a provider's models: `xiaomi/mimo-v2.6-pro` is MiMo's `mimo-v2.6-pro`. */
const OPENROUTER_PREFIX: Readonly<Record<string, string>> = {
  mimo: "xiaomi",
  anthropic: "anthropic",
  [CLAUDE_CODE]: "anthropic",
  openai: "openai",
  [CODEX]: "openai",
  [CHATGPT]: "openai",
  gemini: "google",
  minimax: "minimax",
  kimi: "moonshotai",
  glm: "z-ai",
};

/** Models that don't chat: speech, transcription, embeddings, images. */
const NOT_CHAT = /(^|[-_./])(tts|asr|whisper|embed|embedding|embeddings|moderation|dall-e|image|images|voice|voiceclone|voicedesign|audio|realtime|transcribe|speech)([-_.]|$)/i;

/** A model as a provider's or OpenRouter's list describes it, in either shape they use. */
export interface Listed {
  readonly id: string;
  /** The model behind a name such as Claude Code's `sonnet`. */
  readonly resolved?: string;
  readonly name?: string;
  readonly display_name?: string;
  readonly context_length?: number;
  readonly context_window?: number;
  readonly max_input_tokens?: number;
  readonly max_tokens?: number;
  readonly max_completion_tokens?: number;
  readonly top_provider?: { readonly context_length?: number | null; readonly max_completion_tokens?: number | null };
  readonly pricing?: Readonly<Record<string, string | number | undefined>>;
  readonly supported_parameters?: ReadonlyArray<string>;
  readonly architecture?: { readonly input_modalities?: ReadonlyArray<string>; readonly output_modalities?: ReadonlyArray<string> };
}

interface Cached {
  readonly version: typeof CACHE_VERSION;
  readonly fetchedAt: string;
  readonly models: ReadonlyArray<Listed>;
}

/**
 * The cache files' format. A cache in another version is dropped, not
 * migrated: the list is read again from the provider.
 */
const CACHE_VERSION = 1;

const cacheDir = () => join(mittHome(), "models");
const cacheFile = (name: string) => join(cacheDir(), `${name}.json`);

async function readCache(name: string): Promise<Cached | undefined> {
  try {
    const cached = JSON.parse(await readFile(cacheFile(name), "utf8")) as Cached;
    return cached.version === CACHE_VERSION && Array.isArray(cached.models) && typeof cached.fetchedAt === "string" ? cached : undefined;
  } catch {
    return undefined;
  }
}

async function writeCache(name: string, models: ReadonlyArray<Listed>): Promise<Cached> {
  const cached: Cached = { version: CACHE_VERSION, fetchedAt: new Date().toISOString(), models };
  const file = cacheFile(name);
  await mkdir(dirname(file), { recursive: true });
  // Of its own: two that ask at once would take it from each other.
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, JSON.stringify(cached));
  await rename(temporary, file);
  return cached;
}

const fresh = (cached: Cached | undefined) => cached !== undefined && Date.now() - Date.parse(cached.fetchedAt) < FRESH_MS;

/** The list at `url`, as `{ data: [...] }`, or what went wrong. */
async function fetchList(url: string, headers: Record<string, string>, signal?: AbortSignal): Promise<Listed[]> {
  const timeout = AbortSignal.timeout(FETCH_MS);
  const response = await fetch(url, { headers, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status} for its model list.`);
  const body = (await response.json()) as { data?: unknown };
  if (!Array.isArray(body.data)) throw new Error(`${new URL(url).host} sent a model list Mitt can't read.`);
  return body.data.filter((entry): entry is Listed => typeof (entry as Listed)?.id === "string");
}

/** A provider's own model list. Keys go only to the provider's endpoint. */
async function fetchProviderList(config: MittConfig, def: ProviderDef, signal?: AbortSignal): Promise<ReadonlyArray<Listed>> {
  if (isOnPlan(def.id)) return PLANS[def.id].models(config, signal);
  const settings: ProviderSettings = config.providers?.[def.id] ?? {};
  if (isLocal(def.id)) return localModels(def, settings, signal);
  if (def.format === "bedrock") return def.models.map((id) => ({ id }));
  const base = (settings.baseURL ?? def.baseURL).replace(/\/+$/, "");
  if (!base) return def.models.map((id) => ({ id }));
  if (def.format === "anthropic") {
    const headers: Record<string, string> = { "anthropic-version": "2023-06-01", ...(settings.apiKey ? { "x-api-key": settings.apiKey } : {}) };
    return fetchList(`${base}/v1/models?limit=1000`, headers, signal);
  }
  if (def.id === "openrouter") return fetchList(`${base}/models`, {}, signal);
  return fetchList(`${base}/models`, settings.apiKey ? { authorization: `Bearer ${settings.apiKey}` } : {}, signal);
}

/** OpenRouter's public list, from the cache while it is fresh. */
async function openRouterReference(refresh: boolean, signal?: AbortSignal): Promise<ReadonlyArray<Listed>> {
  const cached = await readCache("openrouter-reference");
  if (!refresh && fresh(cached)) return cached!.models;
  try {
    return (await writeCache("openrouter-reference", await fetchList(OPENROUTER_MODELS, {}, signal))).models;
  } catch {
    return cached?.models ?? [];
  }
}

const perMillion = (value: string | number | undefined): number | undefined => {
  const number = typeof value === "string" ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number) && number >= 0 ? Math.round(number * 1e6 * 1e6) / 1e6 : undefined;
};

function pricingOf(listed: Listed): ModelPricing | undefined {
  const price = listed.pricing;
  if (!price) return undefined;
  const input = perMillion(price.prompt ?? price.input);
  const output = perMillion(price.completion ?? price.output);
  if (input === undefined || output === undefined) return undefined;
  const cacheRead = perMillion(price.input_cache_read ?? price.cache_read ?? price.input_cache_reads);
  const cacheWrite = perMillion(price.input_cache_write ?? price.cache_write ?? price.input_cache_writes);
  return { input, output, ...(cacheRead !== undefined ? { cacheRead } : {}), ...(cacheWrite !== undefined ? { cacheWrite } : {}) };
}

const positive = (...values: ReadonlyArray<number | null | undefined>) => values.find((value): value is number => typeof value === "number" && value > 0);

/** What a list entry says about a model, as Mitt keeps it. */
function describe(listed: Listed): Omit<ModelInfo, "id" | "provider" | "model"> {
  const contextWindow = positive(listed.context_length, listed.context_window, listed.max_input_tokens, listed.top_provider?.context_length);
  const maxOutput = positive(listed.top_provider?.max_completion_tokens, listed.max_completion_tokens, listed.max_tokens);
  const pricing = pricingOf(listed);
  const name = listed.name ?? listed.display_name;
  const inputs = listed.architecture?.input_modalities;
  return {
    ...(name ? { name } : {}),
    ...(contextWindow ? { contextWindow } : {}),
    ...(maxOutput ? { maxOutput } : {}),
    ...(pricing ? { pricing } : {}),
    ...(listed.supported_parameters ? { thinking: listed.supported_parameters.includes("reasoning") } : {}),
    ...(inputs ? { images: inputs.includes("image") } : {}),
  };
}

const chats = (listed: Listed) => {
  const outputs = listed.architecture?.output_modalities;
  const inputs = listed.architecture?.input_modalities;
  return outputs || inputs ? Boolean(outputs?.includes("text") && inputs?.includes("text")) : !NOT_CHAT.test(listed.id);
};

/** The same for a version written either way: Anthropic's `claude-sonnet-5-6` is OpenRouter's `claude-sonnet-5.6`. */
const plainId = (id: string): string => id.replaceAll(".", "-");

/** The entry in OpenRouter's list for a provider's model: by its OpenRouter name, else by the model's own name. */
function referenceFor(provider: string, model: string, reference: ReadonlyArray<Listed>): Listed | undefined {
  const prefix = OPENROUTER_PREFIX[provider];
  const names = new Set([model, model.replace(/-\d{8}$/, "")].map((name) => plainId(`${prefix}/${name}`)));
  return (prefix ? reference.find((entry) => names.has(plainId(entry.id))) : undefined) ??
    reference.find((entry) => plainId(entry.id.slice(entry.id.indexOf("/") + 1)) === plainId(model));
}

/** One model as Mitt sees it: the provider's word, then OpenRouter's for what it leaves out, then the config's over both. */
export function modelOf(config: MittConfig, provider: string, listed: Listed, reference: ReadonlyArray<Listed>): ModelInfo {
  const own = describe(listed);
  const fromProvider = provider === "openrouter";
  const ref = fromProvider ? undefined : referenceFor(provider, listed.resolved ?? listed.id, reference);
  const borrowed = ref ? describe(ref) : {};
  const set = config.models?.[`${provider}/${listed.id}`] ?? config.models?.[listed.id];
  // What is used on a plan of the person's has no price here, and what others take for a model isn't what it costs on this computer.
  const local = isLocal(provider);
  const pricing = isOnPlan(provider) ? undefined : set?.pricing ?? own.pricing ?? (local ? undefined : borrowed.pricing);
  const pricingSource = set?.pricing ? "config" : own.pricing ? "provider" : borrowed.pricing ? "openrouter" : undefined;
  // Codex fills far less of a model's window than the model has elsewhere, and on this computer it has the one it was loaded with.
  const contextWindow = set?.contextWindow ?? own.contextWindow ?? (provider === CODEX || local ? undefined : borrowed.contextWindow);
  const maxOutput = set?.maxOutput ?? own.maxOutput ?? borrowed.maxOutput;
  const thinking = set?.thinking ?? own.thinking ?? borrowed.thinking;
  // OpenAI's list says nothing of it, and every model on the plan takes them. OpenRouter may not have a new one yet.
  const images = own.images ?? borrowed.images ?? (provider === CHATGPT ? true : undefined);
  const name = own.name ?? (isProgram(provider) ? undefined : borrowed.name);
  return {
    id: `${provider}/${listed.id}`,
    provider,
    model: listed.id,
    ...(name ? { name } : {}),
    ...(contextWindow ? { contextWindow } : {}),
    ...(maxOutput ? { maxOutput } : {}),
    ...(pricing ? { pricing, pricingSource } : {}),
    ...(thinking !== undefined ? { thinking } : {}),
    ...(images !== undefined ? { images } : {}),
  };
}

/** Whether a provider's key is set. */
function hasKey(def: ProviderDef, settings: ProviderSettings | undefined): boolean {
  return Boolean(def.format === "bedrock" ? settings?.accessKeyId : settings?.apiKey);
}

export interface CatalogueOptions {
  /** Read the lists again even if the cached ones are fresh. */
  readonly refresh?: boolean;
  /** Only this provider. */
  readonly provider?: string;
  readonly signal?: AbortSignal;
}

/** The models of a plan the person has, or what to do to have them; nothing where they have nothing to do with it. */
async function planModels(config: MittConfig, id: PlanProvider, reference: ReadonlyArray<Listed>, options: CatalogueOptions): Promise<ProviderModels | undefined> {
  const plan = PLANS[id];
  const signIn = await plan.signIn(config);
  if (signIn.state === "ready") return providerModels(config, id, reference, options);
  if (!options.provider && !config.model?.startsWith(`${id}/`) && !(await plan.isKnown(signIn))) return undefined;
  return { provider: id, name: providers[id]!.name, models: [], problem: signIn.help! };
}

/** The models of a program on this computer. One that isn't running is only missed by somebody who uses it. */
async function modelsHere(config: MittConfig, id: string, reference: ReadonlyArray<Listed>, options: CatalogueOptions): Promise<ProviderModels | undefined> {
  const list = await providerModels(config, id, reference, options);
  return !list.problem || options.provider || list.models.length || config.providers?.[id] ? list : undefined;
}

/** Where a provider's list is kept. What ChatGPT offers is for one account, and another may be used next. */
const listName = async (id: string): Promise<string> => (id === CHATGPT ? `${id}-${createHash("sha256").update((await activeAccount()) ?? "").digest("hex").slice(0, 16)}` : id);

/** One provider's models, from its cached list while it is fresh. */
async function providerModels(config: MittConfig, id: string, reference: ReadonlyArray<Listed>, options: CatalogueOptions): Promise<ProviderModels> {
  const def = providers[id]!;
  const name = await listName(id);
  // A program on this computer is asked each time: what it has loaded, and whether it runs, changes by the minute.
  const local = isLocal(id);
  const cached = local ? undefined : await readCache(name);
  let list = cached;
  let problem: string | undefined;
  if (options.refresh || !fresh(cached)) {
    try {
      const read = await fetchProviderList(config, def, options.signal);
      list = local ? { version: CACHE_VERSION, fetchedAt: new Date().toISOString(), models: read } : await writeCache(name, read);
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
  }
  const listed = list?.models ?? def.models.map((model) => ({ id: model }));
  const models = listed.filter(chats).map((entry) => modelOf(config, id, entry, reference));
  // Those the config names stay listed even if the provider's list leaves them out.
  const named = [config.model, ...Object.values(config.tiers ?? {}).map(({ model }) => model), config.abilities?.vision?.model];
  for (const chosen of new Set(named.flatMap((model) => (model?.startsWith(`${id}/`) ? [model.slice(id.length + 1)] : []))))
    if (!models.some((model) => model.model === chosen)) models.unshift(modelOf(config, id, { id: chosen }, reference));
  // Those of a plan come in an order of their own, the ones it recommends first.
  if (!isOnPlan(id)) models.sort((a, b) => a.model.localeCompare(b.model));
  return {
    provider: id,
    name: def.name,
    models,
    ...(list?.fetchedAt ? { fetchedAt: list.fetchedAt } : {}),
    ...(problem ? { problem } : {}),
  };
}

/** The models of every provider the config can call, or of one. */
export async function modelCatalogue(config: MittConfig, options: CatalogueOptions = {}): Promise<ProviderModels[]> {
  const asked = Object.keys(providers).filter((id) => (options.provider ? id === options.provider : true));
  const reference = await openRouterReference(options.refresh ?? false, options.signal);
  const lists = await Promise.all(asked.map((id) => {
    if (isOnPlan(id)) return planModels(config, id, reference, options);
    if (isLocal(id)) return modelsHere(config, id, reference, options);
    return hasKey(providers[id]!, config.providers?.[id]) ? providerModels(config, id, reference, options) : undefined;
  }));
  return lists.filter((list) => list !== undefined);
}

/**
 * What Mitt knows of one model, from the cached lists (read again when
 * stale). Never throws: without a list, what the config says, if anything.
 */
export async function modelInfo(config: MittConfig, provider: string, model: string, signal?: AbortSignal): Promise<ModelInfo> {
  try {
    const def = providers[provider];
    if (!def) return modelOf(config, provider, { id: model }, []);
    const reference = await openRouterReference(false, signal);
    if (provider === "openrouter" || isOnPlan(provider) || isLocal(provider)) {
      const listed = (await providerModels(config, provider, reference, { ...(signal ? { signal } : {}) })).models.find((entry) => entry.model === model);
      if (listed) return listed;
    }
    return modelOf(config, provider, { id: model }, reference);
  } catch {
    return modelOf(config, provider, { id: model }, []);
  }
}
