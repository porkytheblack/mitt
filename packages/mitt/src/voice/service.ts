import { MEDIA_PROVIDERS } from "../project/model-roles.js";
import type { MittConfig } from "../project/config.js";
import { plainOf, type Language } from "../project/language.js";
import { VOICE_SERVICE_IDS, type VoiceServiceId } from "../project/voice-config.js";
import { isDemo } from "../models/demo.js";
import { providers } from "../models/providers.js";
import { frontOf } from "./front.js";

interface ServiceKind {
  readonly name: string;
  /** How it works, in a line. */
  readonly about: string;
  /** Who chooses what thinks on a call: Mitt's own setting, or the service, which does all of it. */
  readonly thinks: "mitt" | "itself";
  /** The speech model unless the person names another. */
  readonly speech: string;
  readonly address: string;
  /** The hosts it answers at, regions included. */
  readonly hosts: RegExp;
}

export const VOICE_SERVICES: Readonly<Record<VoiceServiceId, ServiceKind>> = {
  elevenlabs: {
    name: "ElevenLabs",
    about: "Hears with Scribe and speaks with voices you choose or make. A quick model of yours thinks in between.",
    thinks: "mitt",
    speech: "eleven_flash_v2_5",
    address: MEDIA_PROVIDERS.elevenlabs.baseURL,
    hosts: /(^|\.)elevenlabs\.io$/,
  },
  openai: {
    name: "OpenAI",
    about: "GPT-Live hears and speaks at the same time, and has a quick helper that thinks. It is billed for as long as the call lasts.",
    thinks: "itself",
    speech: "gpt-live-1.2",
    address: providers.openai!.baseURL,
    hosts: /(^|\.)api\.openai\.com$/,
  },
  gemini: {
    name: "Google Gemini",
    about: "Gemini Live hears, thinks and speaks in one.",
    thinks: "itself",
    speech: "gemini-live-1",
    address: providers.gemini!.baseURL,
    hosts: /^generativelanguage\.googleapis\.com$/,
  },
};

/** What hears and speaks on a call, as the person set it up. */
export interface VoiceService {
  readonly id: VoiceServiceId;
  readonly name: string;
  readonly apiKey: string;
  /** Where it answers, without a slash at the end. */
  readonly baseURL: string;
  /** The voice the person chose. */
  readonly voice?: string;
  /** The model that speaks. */
  readonly speech: string;
}

/** Those with a key. */
const keyed = ({ providers: settings = {} }: MittConfig): VoiceServiceId[] => VOICE_SERVICE_IDS.filter((id) => settings[id]?.apiKey);

/** What the service with this id is set up as. Undefined when it has no key. */
export function serviceOf(config: MittConfig, id: VoiceServiceId): VoiceService | undefined {
  const { apiKey, baseURL } = config.providers?.[id] ?? {};
  if (!apiKey) return undefined;
  const { name, address, speech } = VOICE_SERVICES[id];
  const voice = config.voice?.voices?.[id] ?? readAloudWith(config, id);
  return { id, name, apiKey, baseURL: (baseURL ?? address).replace(/\/+$/, ""), speech: config.voice?.speech?.[id] ?? speech, ...(voice ? { voice } : {}) };
}

/** The service calls go through: the one the person named, else the first with a key. Undefined when that one has none. */
export function voiceService(config: MittConfig): VoiceService | undefined {
  const id = usedBy(config);
  return id && serviceOf(config, id);
}

const usedBy = (config: MittConfig): VoiceServiceId | undefined => config.voice?.use ?? keyed(config)[0];

/** The voice texts are read aloud with, where that is ElevenLabs' work too: it is the voice Mitt has already. */
const readAloudWith = ({ abilities }: MittConfig, id: VoiceServiceId): string | undefined =>
  id === "elevenlabs" && abilities?.speech?.model.startsWith("elevenlabs/") ? abilities.speech.voice : undefined;

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/** Whether it is asked where it is known to have what a call needs. Another address may be some gateway, which has the provider's chats alone: neither speech nor the key goes there on a guess. */
function isAtHome({ id, baseURL }: VoiceService): boolean {
  if (!URL.canParse(baseURL)) return false;
  const { hostname, protocol } = new URL(baseURL);
  return LOCAL.test(hostname) || (protocol === "https:" && VOICE_SERVICES[id].hosts.test(hostname));
}

/** Whether a call goes through the stand-in that tests and demos talk with. */
export const isStandIn = (config: MittConfig): boolean => isDemo() && !voiceService(config);

/** Whether a model of the person's thinks on a call, between something that hears and something that speaks. */
export function thinksWithMitt(config: MittConfig): boolean {
  const service = voiceService(config);
  return service ? VOICE_SERVICES[service.id].thinks === "mitt" : isStandIn(config);
}

/** Why the person can't call, in words for them; undefined when they can. */
export function whyNoCall(config: MittConfig): string | undefined {
  if (isStandIn(config)) return undefined;
  const service = voiceService(config);
  if (!service) {
    const named = config.voice?.use;
    return named ? `${VOICE_SERVICES[named].name} has no key yet.` : "Talking needs a service that hears and speaks. Add a key for ElevenLabs, OpenAI or Gemini.";
  }
  if (!isAtHome(service)) return `Calls need ${service.name}'s own address, and yours has another one set: ${URL.canParse(service.baseURL) ? new URL(service.baseURL).host : "one that can't be read"}.`;
  if (VOICE_SERVICES[service.id].thinks === "itself") return undefined;
  const { model, problem } = frontOf(config);
  return model ? undefined : problem;
}

export interface VoiceView {
  /** What a call goes through, whether the person named it or it is the one with a key. */
  readonly use?: VoiceServiceId;
  /** What thinks on a call, where the service leaves that to Mitt: `provider/model`. */
  readonly model?: string;
  /** What is wrong with the model the person set, whether another one stands in for it or not. */
  readonly modelProblem?: string;
  /** Why the service calls go through can't well speak the language Mitt goes by. */
  readonly languageProblem?: string;
  readonly services: ReadonlyArray<{
    readonly id: VoiceServiceId;
    readonly name: string;
    readonly about: string;
    readonly thinks: ServiceKind["thinks"];
    readonly hasKey: boolean;
    readonly voice?: string;
    readonly speech: string;
  }>;
}

/** What ElevenLabs' quick voices speak. The other services' speak all that Mitt knows. */
const FLASH: ReadonlySet<string> = new Set("ar bg cs da de el en es fi fil fr hi hr hu id it ja ko ms nl no pl pt ro ru sk sv ta tr uk vi zh".split(" "));

function whyNotIn({ tag, name }: Language, id: VoiceServiceId | undefined, speech: string): string | undefined {
  if (id !== "elevenlabs" || !speech.startsWith("eleven_flash_") || FLASH.has(plainOf(tag))) return undefined;
  return `ElevenLabs' quick voices don't speak ${name}, and it will sound wrong. Gemini Live speaks it.`;
}

export function voiceView(config: MittConfig, language: Language): VoiceView {
  const { voices, speech: chosen } = config.voice ?? {};
  const use = usedBy(config);
  const { model, problem } = frontOf(config);
  const usable = keyed(config);
  const languageProblem = whyNotIn(language, use, (use && chosen?.[use]) ?? VOICE_SERVICES.elevenlabs.speech);
  return {
    ...(use ? { use } : {}),
    ...(model ? { model } : {}),
    ...(problem ? { modelProblem: problem } : {}),
    ...(languageProblem ? { languageProblem } : {}),
    services: VOICE_SERVICE_IDS.map((id) => {
      const { name, about, thinks, speech } = VOICE_SERVICES[id];
      return { id, name, about, thinks, hasKey: usable.includes(id), speech: chosen?.[id] ?? speech, ...(voices?.[id] ? { voice: voices[id] } : {}) };
    }),
  };
}
