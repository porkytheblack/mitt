import type { MittConfig } from "../../project/config.js";
import { ABILITIES, MEDIA_PROVIDERS, serves, type AbilityId } from "../../project/model-roles.js";
import { providerName } from "../abilities.js";
import { modelCatalogue } from "../catalogue.js";
import { providers } from "glove-core/models/providers";

/*
 * What can be chosen for an ability: the models a provider has for it, and
 * the voices of those that speak, from the provider's own lists. OpenRouter's
 * and fal's are public; the others want the person's key.
 */

export interface AbilityChoice {
  /** `provider/model`. */
  readonly id: string;
  readonly name?: string;
  readonly about?: string;
  /** The voices it has, where the list says. */
  readonly voices?: ReadonlyArray<Voice>;
}

export interface Voice {
  readonly id: string;
  readonly name: string;
}

export interface AbilityChoices {
  readonly provider: string;
  readonly name: string;
  readonly models: ReadonlyArray<AbilityChoice>;
  /** Why there is no list. A model can still be named. */
  readonly problem?: string;
}

const LIST_MS = 10_000;
const ABOUT = 160;

/** The person looks through these for a while, and they change by the week. */
const KEPT_MS = 10 * 60_000;
const kept = new Map<string, { readonly at: number; readonly body: Promise<unknown> }>();

async function read<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  const key = `${url} ${Object.values(headers).join()}`;
  const known = kept.get(key);
  if (known && Date.now() - known.at < KEPT_MS) return known.body as Promise<T>;
  const body = (async () => {
    const { host } = new URL(url);
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(LIST_MS) }).catch(() => {
      throw new Error(`${host} didn't answer for its list of models.`);
    });
    if (!response.ok) throw new Error(response.status === 401 || response.status === 403 ? `${host} refused the key.` : `${host} answered ${response.status} for its list of models.`);
    return response.json();
  })();
  kept.set(key, { at: Date.now(), body });
  // What went wrong once is asked again.
  body.catch(() => kept.delete(key));
  return body as Promise<T>;
}

/** The start of a description, which some providers write in Markdown. */
export function shortOf(text: string | undefined): string | undefined {
  const plain = text?.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\*\*|`/g, "").replace(/(^|\s)[*_](\S[^*_\n]*)[*_](?=\W|$)/g, "$1$2").replace(/\s+/g, " ").trim();
  return (plain && plain.length > ABOUT ? `${plain.slice(0, ABOUT).trimEnd()}…` : plain) || undefined;
}

const choice = (provider: string, model: string, name?: string, about?: string, voices?: ReadonlyArray<Voice>): AbilityChoice => {
  const said = shortOf(about);
  return { id: `${provider}/${model}`, ...(name && name !== model ? { name } : {}), ...(said ? { about: said } : {}), ...(voices?.length ? { voices } : {}) };
};

/** The models of one provider for an ability. Never throws: what went wrong is said with it. */
export async function choicesFor(config: MittConfig, id: AbilityId, provider: string): Promise<AbilityChoices> {
  const name = providerName(provider);
  if (!serves(id, provider)) return { provider, name, models: [], problem: `Mitt doesn't ask ${name} for this.` };
  try {
    return { provider, name, models: await listed(config, id, provider) };
  } catch (error) {
    return { provider, name, models: [], problem: error instanceof Error ? error.message : String(error) };
  }
}

/** All the providers that can do it, or for one that any can, those that have a key. */
export const providersFor = (config: MittConfig, id: AbilityId): ReadonlyArray<string> =>
  ABILITIES[id].providers ?? Object.keys(providers).filter((provider) => config.providers?.[provider]);

async function listed(config: MittConfig, id: AbilityId, provider: string): Promise<AbilityChoice[]> {
  if (id === "vision") {
    const [list] = await modelCatalogue(config, { provider });
    if (!list) throw new Error(`${providerName(provider)} has no key yet.`);
    return list.models.filter(({ images }) => images).map((model) => choice(provider, model.model, model.name));
  }
  const settings = config.providers?.[provider];
  const from = (usual: string): string => (settings?.baseURL ?? usual).replace(/\/+$/, "");
  switch (provider) {
    case "openrouter":
      return atOpenRouter(from(providers.openrouter!.baseURL), id);
    case "fal":
      return atFal(id);
    case "elevenlabs":
      return atElevenLabs(from(MEDIA_PROVIDERS.elevenlabs.baseURL), id, keyOf(settings?.apiKey, "ElevenLabs"));
    default:
      return byName(from(providers[provider]!.baseURL), id, provider, keyOf(settings?.apiKey, providerName(provider)));
  }
}

const keyOf = (key: string | undefined, name: string): string => {
  if (!key) throw new Error(`${name} shows its models once its key is set.`);
  return key;
};

interface AtOpenRouter {
  readonly id: string;
  readonly name?: string;
  readonly description?: string;
  readonly required_input_modalities?: ReadonlyArray<string> | null;
  readonly output_modalities?: ReadonlyArray<{ readonly supported_parameters?: { readonly voice?: { readonly values?: ReadonlyArray<unknown> } } }>;
}

const OPENROUTER_LISTS = { images: "images/models", video: "videos/models", speech: "audio/speech/models", transcription: "audio/transcriptions/models" } as const;

async function atOpenRouter(base: string, id: Exclude<AbilityId, "vision">): Promise<AbilityChoice[]> {
  const { data } = await read<{ data: ReadonlyArray<AtOpenRouter> }>(`${base}/${OPENROUTER_LISTS[id]}`);
  return data
    // One that only changes a video there is can't make one from words.
    .filter(({ required_input_modalities: needs }) => !needs?.some((kind) => kind !== "text"))
    .map(({ id: model, name, description, output_modalities: [made] = [] }) =>
      choice("openrouter", model, name, description, made?.supported_parameters?.voice?.values?.filter((voice) => typeof voice === "string").map((voice) => ({ id: voice, name: voice }))));
}

interface AtFal {
  readonly models: ReadonlyArray<{ readonly endpoint_id: string; readonly metadata?: { readonly display_name?: string; readonly description?: string; readonly status?: string } }>;
}

async function atFal(id: AbilityId): Promise<AbilityChoice[]> {
  const { models } = await read<AtFal>(`https://api.fal.ai/v1/models?category=${id === "video" ? "text-to-video" : "text-to-image"}&limit=100`);
  return models.filter(({ metadata }) => metadata?.status !== "deprecated").map(({ endpoint_id: model, metadata }) => choice("fal", model, metadata?.display_name, metadata?.description));
}

async function atElevenLabs(base: string, id: AbilityId, key: string): Promise<AbilityChoice[]> {
  // Its list has only those that speak.
  if (id === "transcription") return [choice("elevenlabs", "scribe_v2", "Scribe v2"), choice("elevenlabs", "scribe_v1", "Scribe v1")];
  const headers = { "xi-api-key": key };
  const [models, { voices }] = await Promise.all([
    read<ReadonlyArray<{ readonly model_id: string; readonly name?: string; readonly description?: string; readonly can_do_text_to_speech?: boolean }>>(`${base}/v1/models`, headers),
    read<{ readonly voices: ReadonlyArray<{ readonly voice_id: string; readonly name: string }> }>(`${base}/v2/voices?page_size=100`, headers),
  ]);
  const named = voices.map(({ voice_id: id, name }) => ({ id, name }));
  return models.filter((model) => model.can_do_text_to_speech).map((model) => choice("elevenlabs", model.model_id, model.name, model.description, named));
}

/** OpenAI's and Gemini's lists give only names, which say what a model is for. */
const NAMED = {
  images: { openai: /image|dall-e/, gemini: /image|imagen/ },
  speech: { openai: /(^|-)tts(-|$)/ },
  transcription: { openai: /transcribe|whisper/, gemini: /^gemini-(?!.*(image|tts|live|audio|embedding|robotics|computer))/ },
} as const;

const OPENAI_VOICES = ["alloy", "ash", "ballad", "cedar", "coral", "echo", "fable", "marin", "nova", "onyx", "sage", "shimmer", "verse"].map((id) => ({ id, name: id }));

async function byName(base: string, id: AbilityId, provider: string, key: string): Promise<AbilityChoice[]> {
  const { data } = await read<{ data: ReadonlyArray<{ readonly id: string }> }>(`${base}/models`, { authorization: `Bearer ${key}` });
  const pattern = (NAMED as Readonly<Record<string, Readonly<Record<string, RegExp>>>>)[id]?.[provider];
  return data
    .map(({ id: model }) => model.replace(/^models\//, ""))
    .filter((model) => pattern?.test(model))
    .sort()
    .map((model) => choice(provider, model, undefined, undefined, id === "speech" ? OPENAI_VOICES : undefined));
}
