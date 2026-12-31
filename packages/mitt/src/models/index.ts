import type { ModelAdapter } from "glove-core";
import { createAdapter, type CreateAdapterOptions } from "glove-core/models/providers";
import { globalConfigPath, type MittConfig, type ProviderSettings, type Thinking } from "../project/config.js";
import type { ModelInfo } from "./catalogue.js";
import { ChatGptModel } from "./chatgpt/model.js";
import { ClaudeCodeAnswer } from "./claude-code/model.js";
import { CodexAnswer } from "./codex/model.js";
import { DemoModel } from "./demo-model.js";
import { demoScript } from "./demo-scripts.js";
import { CHATGPT, CLAUDE_CODE, CODEX, isOnPlan, providers, type ProviderDef } from "./providers.js";

/** Which providers Mitt tries, in order, when no model is configured; and its pick for each. */
const PREFERRED: ReadonlyArray<readonly [provider: string, model: string]> = [
  ["anthropic", "claude-sonnet-5-6"],
  ["openrouter", "anthropic/claude-sonnet-5.6"],
  ["openai", "gpt-4.1"],
  ["gemini", "gemini-3.6-flash"],
  ["mimo", "mimo-v2.6-pro"],
];

export interface ModelChoice {
  readonly provider: string;
  readonly model: string;
}

/** Whether Mitt can call a provider with nothing but its config: keyless, or a key is set. */
function usable(def: ProviderDef, settings: ProviderSettings | undefined): boolean {
  if (def.requiresApiKey === false) return true;
  return Boolean(def.format === "bedrock" ? settings?.accessKeyId : settings?.apiKey);
}

/**
 * `provider/model` from `"model"` in the config, else the first provider with
 * a key under `"providers"`. OpenRouter-style names keep their slash:
 * `openrouter/anthropic/claude-sonnet-5.6`. Keys and endpoints come only from
 * the config files, never from environment variables.
 */
export function chooseModel(config: MittConfig, named: string | undefined = config.model): ModelChoice {
  if (named) {
    const slash = named.indexOf("/");
    const provider = slash > 0 ? named.slice(0, slash) : named;
    const def = providers[provider];
    if (!def) {
      throw new Error(`Unknown provider "${provider}" in model "${named}". Use provider/model, with one of: ${Object.keys(providers).join(", ")}.`);
    }
    if (!usable(def, config.providers?.[provider])) {
      const field = def.format === "bedrock" ? "accessKeyId" : "apiKey";
      throw new Error(`No ${field} for ${def.name}. Add it to ${globalConfigPath()}: { "providers": { "${provider}": { "${field}": "…" } } }.`);
    }
    const model = slash > 0 ? named.slice(slash + 1) : PREFERRED.find(([id]) => id === provider)?.[1] ?? def.defaultModel;
    return { provider, model };
  }
  const keyed = Object.entries(config.providers ?? {}).filter(([id, settings]) => providers[id] && providers[id].requiresApiKey !== false && usable(providers[id], settings));
  for (const [provider, model] of PREFERRED) {
    if (keyed.some(([id]) => id === provider)) return { provider, model };
  }
  const other = keyed.find(([id]) => providers[id]!.defaultModel);
  if (other) return { provider: other[0], model: providers[other[0]]!.defaultModel };
  throw new Error(
    `Mitt has no model. Add a provider key to ${globalConfigPath()}, ` +
      'e.g. { "model": "mimo/mimo-v2.6-pro", "providers": { "mimo": { "apiKey": "…" } } }.',
  );
}

/**
 * What Mitt knows itself of models it picks, by `provider/model`, for when
 * no list can be read. Claude thinks before every answer, which counts as
 * output: Glove's default would cut it off.
 */
const KNOWN: Readonly<Record<string, Pick<ModelInfo, "contextWindow" | "maxOutput">>> = {
  "anthropic/claude-sonnet-5-6": { contextWindow: 1_000_000, maxOutput: 128_000 },
  "openrouter/anthropic/claude-sonnet-5.6": { contextWindow: 1_000_000, maxOutput: 128_000 },
  "mimo/mimo-v2.6-pro": { contextWindow: 1_000_000 },
};

/** Where Mitt summarises without a known window: what fits every model it offers. */
export const DEFAULT_COMPACT_AT = 150_000;

/** How much of the window a session fills before its earlier work is summarised: the rest is for the reply and the summary. */
const COMPACT_SHARE = 0.85;

export interface ContextBudget {
  /** The model's window, when Mitt knows it. */
  readonly contextWindow?: number;
  /** Earlier work is summarised past this many tokens. */
  readonly compactAt: number;
}

/**
 * The chosen model's window and where a session compacts: from the config,
 * else the model list (`info`, see catalogue.ts), else what Mitt knows.
 */
export function contextBudget(config: MittConfig, named?: string, info?: ModelInfo): ContextBudget {
  let choice: ModelChoice;
  try {
    choice = chooseModel(config, named);
  } catch {
    return { compactAt: DEFAULT_COMPACT_AT };
  }
  const id = `${choice.provider}/${choice.model}`;
  const set = config.models?.[id] ?? config.models?.[choice.model];
  const window = set?.contextWindow ?? (info?.id === id ? info.contextWindow : undefined) ?? KNOWN[id]?.contextWindow;
  if (!window) return { compactAt: set?.compactAt ?? DEFAULT_COMPACT_AT };
  const most = Math.floor(window * 0.95);
  return { contextWindow: window, compactAt: Math.min(set?.compactAt ?? Math.floor(window * COMPACT_SHARE), most) };
}

export interface ModelOptions {
  /** `provider/model` to use instead of the config's `"model"`, such as `auto.classifier` or the session's choice. */
  readonly model?: string | undefined;
  /** A short, structured answer is wanted: keep thinking to a minimum where the provider allows. */
  readonly quick?: boolean;
  /** How much to think, where the provider takes it. Default: the config's `thinking`. */
  readonly thinking?: Thinking | undefined;
  /** What the model list says of the model: its output limit. */
  readonly info?: ModelInfo | undefined;
  /** The conversation it is asked in, where it goes on with one. */
  readonly conversation?: string | undefined;
}

/** The thinking levels a model takes, by its provider, and whether its list says it thinks at all. */
export function thinkingLevels(provider: string, info?: Pick<ModelInfo, "thinking">): Thinking[] {
  if (info?.thinking === false) return ["auto"];
  const format = providers[provider]?.format;
  if (isOnPlan(provider)) return ["auto", "low", "medium", "high"];
  // MiMo takes low, medium and high; at low it often doesn't think at all.
  if (format === "mimo") return ["auto", "low", "medium", "high"];
  // OpenRouter normalises `reasoning` across its upstreams, and can turn it off.
  if (provider === "openrouter") return ["auto", "off", "low", "medium", "high"];
  // OpenAI-compatible providers take `reasoning_effort` on their reasoning models.
  if (format === "openai") return info?.thinking ? ["auto", "low", "medium", "high"] : ["auto"];
  // Glove's Anthropic and Bedrock adapters don't send extended thinking.
  return ["auto"];
}

/** What a thinking level asks of the provider's adapter; `auto` and levels it doesn't take ask nothing. */
function thinkingOptions(provider: string, level: Thinking | undefined, info: ModelInfo | undefined): Partial<CreateAdapterOptions> {
  if (!level || level === "auto" || !thinkingLevels(provider, info).includes(level)) return {};
  if (providers[provider]?.format === "mimo") return { reasoningEffort: level === "off" ? "low" : level };
  if (provider === "openrouter") return { reasoning: { reasoningObject: level === "off" ? { enabled: false } : { effort: level } } };
  if (level === "off") return {};
  return { reasoning: { effort: level } };
}

/**
 * The most a reply may hold: the config's `maxOutput`, else the model list's
 * limit up to 32k (a request asking for all of a 128k limit leaves the prompt
 * less room on some providers), else the provider's default.
 */
export function maxOutputOf(config: MittConfig, id: string, info?: ModelInfo): number | undefined {
  const set = config.models?.[id]?.maxOutput;
  if (set) return set;
  const listed = (info?.id === id ? info.maxOutput : undefined) ?? KNOWN[id]?.maxOutput;
  return listed ? Math.min(listed, 32_768) : undefined;
}

/**
 * The model to ask. In a test, `demo` names the script that stands in for the
 * provider. An agent's own turns go to `agentModel`'s, which is waited for.
 */
export function mittModel(config: MittConfig, demo?: string, options: ModelOptions = {}): ModelAdapter {
  if (demo !== undefined) return new DemoModel("mitt", demoScript(demo));
  const { provider, model } = chooseModel(config, options.model ?? config.model);
  const thinking = options.quick ? "low" : options.thinking ?? config.thinking;
  if (provider === CLAUDE_CODE) return new ClaudeCodeAnswer(config, { model, thinking });
  if (provider === CODEX) return new CodexAnswer(config, { model, thinking });
  if (provider === CHATGPT) return new ChatGptModel({ model, thinking: options.info?.thinking === false ? undefined : thinking, conversation: options.conversation });
  const def = providers[provider]!;
  const maxTokens = options.quick ? undefined : maxOutputOf(config, `${provider}/${model}`, options.info);
  const settings = config.providers?.[provider] ?? {};
  // Passing the endpoint always, and the key whenever the provider takes one,
  // keeps glove-core from falling back to environment variables.
  const baseURL = settings.baseURL ?? (def.baseURL || undefined);
  // glove-core checks Bedrock's AWS access key id as its "API key".
  const apiKey = def.format === "bedrock" ? settings.accessKeyId : settings.apiKey;
  return createAdapter({
    provider,
    model,
    stream: true,
    cache: true,
    ...(apiKey !== undefined && { apiKey }),
    ...(baseURL !== undefined && { baseURL }),
    ...(settings.region !== undefined && { region: settings.region }),
    ...(settings.accessKeyId !== undefined && { accessKeyId: settings.accessKeyId }),
    ...(settings.secretAccessKey !== undefined && { secretAccessKey: settings.secretAccessKey }),
    ...(settings.sessionToken !== undefined && { sessionToken: settings.sessionToken }),
    ...(maxTokens !== undefined && { maxTokens }),
    // A quick answer: MiMo takes "low" as "don't think"; other providers may refuse the field.
    ...(options.quick
      ? provider === "mimo" ? { reasoningEffort: "low" as const } : {}
      : thinkingOptions(provider, options.thinking ?? config.thinking, options.info)),
  });
}
