import { chooseModel } from "../models/index.js";
import { CLAUDE_CODE } from "../models/providers.js";
import type { MittConfig, Thinking } from "../project/config.js";

/**
 * What thinks on a call, where the service only hears and speaks. The person
 * waits for its first word every time, so it is a quick one: what it can't do
 * itself goes to their agent, which has its own model.
 */
export interface Front {
  /** `provider/model`; undefined when there is none that can. */
  readonly model?: string;
  readonly thinking?: Thinking;
  /** Why it isn't the one the person set, or why there is none. */
  readonly problem?: string;
}

/** A quick model of each provider's, in the order they are tried. */
const QUICK: ReadonlyArray<readonly [provider: string, model: string]> = [
  ["gemini", "gemini-3.6-flash"],
  ["openai", "gpt-4.1-mini"],
  ["anthropic", "claude-haiku-5-5"],
  ["mimo", "mimo-v2.6-flash"],
  ["openrouter", "google/gemini-3.6-flash"],
  ["vercel", "google/gemini-3.6-flash"],
];

const TURNS_OF_ITS_OWN = "Claude Code works in turns of its own, which take too long to begin for a conversation. A call needs a model with a key.";

export function frontOf(config: MittConfig): Front {
  const { model, thinking } = config.tiers?.light ?? {};
  const wanted = config.voice?.model;
  const wrong = wanted === undefined ? undefined : whyNot(config, wanted);
  if (wanted !== undefined && !wrong) return { model: wanted };
  // Nobody set the tier for calls, so what is wrong with it is no problem of theirs.
  const found = model && !whyNot(config, model) ? { model, ...(thinking ? { thinking } : {}) } : quickOne(config);
  const problem = wrong ?? (found ? undefined : onlyClaudeCode(config) ? TURNS_OF_ITS_OWN : "A call needs a quick model to think with. Add a provider's key, such as Gemini's or OpenAI's.");
  return { ...found, ...(problem ? { problem } : {}) };
}

function whyNot(config: MittConfig, model: string): string | undefined {
  try {
    return chooseModel(config, model).provider === CLAUDE_CODE ? TURNS_OF_ITS_OWN : undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function quickOne(config: MittConfig): Pick<Front, "model"> | undefined {
  for (const [provider, model] of QUICK) if (config.providers?.[provider]?.apiKey) return { model: `${provider}/${model}` };
  // Of any other, the one its sessions use, or the provider's usual one.
  const named = [config.model, ...Object.keys(config.providers ?? {})].find((name) => name !== undefined && !whyNot(config, name));
  if (!named) return undefined;
  const { provider, model } = chooseModel(config, named);
  return model ? { model: `${provider}/${model}` } : undefined;
}

const onlyClaudeCode = ({ model }: MittConfig): boolean => model?.startsWith(`${CLAUDE_CODE}/`) ?? false;
