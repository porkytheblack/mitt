import { globalConfigPath, type MittConfig } from "../project/config.js";
import { ABILITIES, ASKS, MEDIA_PROVIDERS, isMaking, serves, type AbilityId } from "../project/model-roles.js";
import type { ModelInfo } from "./catalogue.js";
import { chooseModel } from "./index.js";
import { CLAUDE_CODE, providers } from "./providers.js";

/** A model that stands in for what the main one can't do, and where it is asked. */
export interface AbilityModel {
  /** `provider/model`. */
  readonly id: string;
  readonly provider: string;
  readonly model: string;
  /** Where the provider answers, without a slash at the end. */
  readonly baseURL: string;
  readonly apiKey?: string;
  readonly voice?: string;
  /** Whether the person is asked before each piece it makes. */
  readonly asks: boolean;
}

/** What a provider is called, one that chats or not. */
export const providerName = (id: string): string => providers[id]?.name ?? (MEDIA_PROVIDERS as Readonly<Record<string, { readonly name: string }>>)[id]?.name ?? id;

/** The model the person set for an ability; undefined when they set none. Throws, saying why, when it can't be called. */
export function abilityModel(config: MittConfig, id: AbilityId): AbilityModel | undefined {
  const set = config.abilities?.[id];
  if (!set) return undefined;
  const slash = set.model.indexOf("/");
  const provider = set.model.slice(0, slash);
  if (!serves(id, provider)) throw new Error(`${ABILITIES[id].name} can't be done by ${set.model}.`);
  // One that chats is looked at as any other model is, keys included.
  if (id === "vision") chooseModel(config, set.model);
  const settings = config.providers?.[provider];
  if (id !== "vision" && !settings?.apiKey && !settings?.baseURL) throw new Error(`No apiKey for ${providerName(provider)}. Add it to ${globalConfigPath()}: { "providers": { "${provider}": { "apiKey": "…" } } }.`);
  const usual = providers[provider]?.baseURL ?? (MEDIA_PROVIDERS as Readonly<Record<string, { readonly baseURL: string }>>)[provider]?.baseURL ?? "";
  return {
    id: set.model,
    provider,
    model: set.model.slice(slash + 1),
    baseURL: (settings?.baseURL ?? usual).replace(/\/+$/, ""),
    ...(settings?.apiKey ? { apiKey: settings.apiKey } : {}),
    ...("voice" in set && set.voice ? { voice: set.voice } : {}),
    asks: isMaking(id) && (("ask" in set ? set.ask : undefined) ?? ASKS[id as keyof typeof ASKS]),
  };
}

/** Whether the main model needs another to see for it: it takes no pictures, as far as Mitt can tell, and the person set one that does. Claude Code's all do. */
export const needsEyes = (config: MittConfig, info: Pick<ModelInfo, "id" | "images">): boolean =>
  config.abilities?.vision !== undefined && info.images !== true && config.abilities.vision.model !== info.id && !info.id.startsWith(`${CLAUDE_CODE}/`);
