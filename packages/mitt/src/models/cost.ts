import type { MittConfig, ModelPricing } from "../project/config.js";
import type { ModelUsage, UsageLedger } from "../state/file-store.js";
import { modelInfo, type ModelInfo } from "./catalogue.js";
import { CLAUDE_CODE } from "./providers.js";

/** What a session spent on one model, and what that cost where Mitt knows the price. */
export interface UsageLine extends ModelUsage {
  readonly model: string;
  /** US dollars. */
  readonly cost?: number;
  /** Where the price came from: the provider's list, OpenRouter's list price, or the config. */
  readonly pricingSource?: ModelInfo["pricingSource"];
}

export interface SessionUsage {
  readonly lines: ReadonlyArray<UsageLine>;
  /** Every token the session's requests read and wrote. */
  readonly tokens: number;
  /** US dollars, over the models Mitt has a price for. */
  readonly cost?: number;
  /** Models it spent on that Mitt has no price for. Claude Code's have none: they are on the person's plan. */
  readonly unpriced: ReadonlyArray<string>;
}

/** What `usage` cost at `pricing` (dollars per million tokens). Cached input without its own price costs the input price. */
export function costOf(usage: ModelUsage, pricing: ModelPricing): number {
  return (
    usage.input * pricing.input +
    usage.cacheRead * (pricing.cacheRead ?? pricing.input) +
    usage.cacheWrite * (pricing.cacheWrite ?? pricing.input) +
    usage.output * pricing.output
  ) / 1e6;
}

/** A session's spending, priced: the config's price, else the provider's list, else OpenRouter's list price. */
export async function priceUsage(config: MittConfig, ledger: UsageLedger, signal?: AbortSignal): Promise<SessionUsage> {
  const lines = await Promise.all(Object.entries(ledger).map(async ([model, usage]): Promise<UsageLine> => {
    const slash = model.indexOf("/");
    const info = slash > 0 ? await modelInfo(config, model.slice(0, slash), model.slice(slash + 1), signal) : undefined;
    return {
      model,
      ...usage,
      ...(info?.pricing ? { cost: costOf(usage, info.pricing), pricingSource: info.pricingSource } : {}),
    };
  }));
  const priced = lines.filter((line) => line.cost !== undefined);
  return {
    lines,
    tokens: lines.reduce((sum, line) => sum + line.input + line.cacheRead + line.cacheWrite + line.output, 0),
    ...(priced.length ? { cost: priced.reduce((sum, line) => sum + line.cost!, 0) } : {}),
    unpriced: lines.filter((line) => line.cost === undefined && !line.model.startsWith(`${CLAUDE_CODE}/`)).map((line) => line.model),
  };
}

/** Dollars for people: cents to two places, less than a cent to its first figures. */
export function formatCost(dollars: number): string {
  if (dollars === 0) return "$0.00";
  if (dollars < 0.01) return `$${dollars.toPrecision(2)}`;
  return `$${dollars.toFixed(2)}`;
}
