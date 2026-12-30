import type { AbilityModel } from "../models/abilities.js";
import { sendForJson } from "../models/media/ask.js";
import type { VoiceService } from "./service.js";
import type { VoiceServiceId } from "../project/voice-config.js";

export interface ServiceVoice {
  readonly id: string;
  readonly name: string;
  readonly about?: string;
}

export interface VoiceList {
  readonly voices: ReadonlyArray<ServiceVoice>;
  /** There are others, which a search finds. */
  readonly more: boolean;
}

const MOST = 50;

/** GPT-Live's voices, which no address lists. From OpenAI's guide on live conversations, as of December 2026. */
const GPT_LIVE = ["marin", "yomna", "nader", "pearl", "quartz", "ripple", "halo", "vesper", "aabha", "willow", "stone", "gleam", "meridian", "bossa", "tempo", "beacon", "delta", "cinder", "calandria", "compas", "hornero", "luciernaga", "destello", "senda", "lino", "nuri", "juni", "flitz", "brise", "sillage", "nira", "harema", "shida", "noeul", "sandeul", "bailin", "tanyang", "yaz", "orkun"];

const asModel = ({ id, apiKey, baseURL, speech }: VoiceService): AbilityModel => ({ id: `${id}/${speech}`, provider: id, model: speech, apiKey, baseURL, asks: false });

const lists: Readonly<Record<VoiceServiceId, (service: VoiceService, query: string, signal?: AbortSignal) => Promise<VoiceList>>> = {
  async elevenlabs(service, query, signal) {
    interface Found {
      readonly voices?: ReadonlyArray<{ readonly voice_id: string; readonly name: string; readonly description?: string | null; readonly labels?: Readonly<Record<string, string>> | null }>;
      readonly has_more?: boolean;
    }
    const asked = new URLSearchParams({ page_size: String(MOST), ...(query ? { search: query } : {}) });
    const { voices = [], has_more = false } = await sendForJson<Found>(asModel(service), { url: `${service.baseURL}/v2/voices?${asked}` }, { signal });
    return { voices: voices.map(({ voice_id, name, description, labels }) => voice(voice_id, name, Object.values(labels ?? {}).join(", ") || description)), more: has_more };
  },
  async openai(_service, query) {
    const found = GPT_LIVE.filter((name) => name.includes(query.toLowerCase()));
    return { voices: found.slice(0, MOST).map((name) => voice(name, name[0]!.toUpperCase() + name.slice(1))), more: found.length > MOST };
  },
  async gemini(service, query, signal) {
    interface Found {
      readonly voices?: ReadonlyArray<{ readonly id: string; readonly display_name?: string; readonly language_code?: string; readonly gender?: string; readonly accent?: string; readonly persona?: string }>;
      readonly next_page_token?: string;
    }
    const asked = new URLSearchParams({ type: "prebuilt", page_size: String(MOST), ...(query ? { search: query } : {}) });
    const { voices = [], next_page_token } = await sendForJson<Found>(asModel(service), { url: `${new URL(service.baseURL).origin}/v1beta/voices?${asked}`, keyIn: "x-goog-api-key" }, { signal });
    return { voices: voices.slice(0, MOST).map(({ id, display_name = id, ...about }) => voice(id, display_name, [about.language_code, about.accent, about.gender, about.persona].filter(Boolean).join(", "))), more: Boolean(next_page_token) };
  },
};

const voice = (id: string, name: string, about?: string | null): ServiceVoice => ({ id, name, ...(about ? { about } : {}) });

/** A service's voices, those that fit a search first of all. */
export const voicesOf = (service: VoiceService, query = "", signal?: AbortSignal): Promise<VoiceList> => lists[service.id](service, query, signal);

const names = new Map<string, string>();

/** What the person's voice is called. Undefined when the service doesn't say. */
export async function nameOfVoice(service: VoiceService): Promise<string | undefined> {
  const { id, voice: wanted } = service;
  if (!wanted) return undefined;
  const key = `${id}/${wanted}`;
  const known = names.get(key);
  if (known) return known;
  const isOne = ({ id, name }: ServiceVoice): boolean => id === wanted || name.toLowerCase() === wanted.toLowerCase();
  const signal = AbortSignal.timeout(3_000);
  const found = (await voicesOf(service, "", signal)).voices.find(isOne) ?? (id === "openai" ? undefined : (await voicesOf(service, wanted, signal)).voices.find(isOne));
  if (found) names.set(key, found.name);
  return found?.name;
}
