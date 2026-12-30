import type { MittConfig, ModelPricing, Thinking } from "../project/config.js";
import { aboutTier, tierNames } from "../project/model-roles.js";
import { modelInfo } from "./catalogue.js";
import { claudeCodeState } from "./claude-code/here.js";
import { formatCost } from "./cost.js";
import { chooseModel } from "./index.js";
import { CLAUDE_CODE } from "./providers.js";

/** A model the person's own agent can hand work to, as it chooses one. */
export interface KnownTier {
  readonly name: string;
  /** `provider/model`. */
  readonly model: string;
  readonly thinking?: Thinking;
  readonly about: string;
  /** US dollars per million tokens, where Mitt knows it. */
  readonly pricing?: ModelPricing;
  readonly contextWindow?: number;
  /** Whether it sees pictures, where Mitt knows. */
  readonly images?: boolean;
}

/** Those that can be called, in their order. One without a key or a sign-in is left out: the settings say what it lacks. */
export async function knownTiers(config: MittConfig, signal?: AbortSignal): Promise<KnownTier[]> {
  const found = await Promise.all(tierNames(config.tiers).map(async (name): Promise<KnownTier | undefined> => {
    const { model: id, thinking } = config.tiers![name]!;
    try {
      const { provider, model } = chooseModel(config, id);
      if (provider === CLAUDE_CODE && (await claudeCodeState(config)) !== "ready") return undefined;
      const { pricing, contextWindow, images } = await modelInfo(config, provider, model, signal);
      return { name, model: id, ...(thinking ? { thinking } : {}), about: aboutTier(name, config.tiers), ...(pricing ? { pricing } : {}), ...(contextWindow ? { contextWindow } : {}), ...(images === undefined ? {} : { images }) };
    } catch {
      return undefined;
    }
  }));
  return found.filter((tier) => tier !== undefined);
}

/** What a tier costs, in words: `$0.30 in and $2.50 out per million tokens`. */
export function priceOf({ model, pricing }: Pick<KnownTier, "model" | "pricing">): string {
  if (model.startsWith(`${CLAUDE_CODE}/`)) return "on your user's Claude plan, which has limits and no price by the token";
  if (!pricing) return "price not known";
  return pricing.input || pricing.output ? `${formatCost(pricing.input)} in and ${formatCost(pricing.output)} out per million tokens` : "free";
}
