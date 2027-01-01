import { providers as fromGlove, type ProviderDef as GloveProvider } from "glove-core/models/providers";

/** The Claude Code that is installed on this computer, as a provider: it runs as the person signed in to it there, and Mitt has no part in that. */
export const CLAUDE_CODE = "claude-code";
/** The same of OpenAI's Codex. */
export const CODEX = "codex";

/** OpenAI's models on the plan the person has at ChatGPT, where they sign in from Mitt. With a key of theirs it is `openai`. */
export const CHATGPT = "chatgpt";

/**
 * The providers that are programs on this computer. Each has a sign-in of its
 * own in place of a key, and goes from step to step itself.
 */
export type ProgramId = typeof CLAUDE_CODE | typeof CODEX;
const PROGRAM_IDS: ReadonlyArray<ProgramId> = [CLAUDE_CODE, CODEX];

export const isProgram = (provider: string): provider is ProgramId => (PROGRAM_IDS as ReadonlyArray<string>).includes(provider);

/** The program that a model, as `provider/model`, runs in; undefined for one that is asked over the network. */
export const programOf = (model: string): ProgramId | undefined => PROGRAM_IDS.find((id) => model.startsWith(`${id}/`));

/** The providers that somebody signs in to and has a plan with (see plans.ts). The others take a key, and are paid by the token. */
export type PlanProvider = ProgramId | typeof CHATGPT;
export const PLAN_PROVIDERS: ReadonlyArray<PlanProvider> = [...PROGRAM_IDS, CHATGPT];

export const isOnPlan = (provider: string): provider is PlanProvider => (PLAN_PROVIDERS as ReadonlyArray<string>).includes(provider);

export type ProviderDef = Omit<GloveProvider, "format"> & { readonly format: GloveProvider["format"] | PlanProvider };

const onPlan = (id: PlanProvider, name: string, models: string[]): ProviderDef => ({
  id,
  name,
  baseURL: "",
  envVar: "",
  defaultModel: models[0]!,
  models,
  format: id,
  defaultMaxTokens: 0,
  requiresApiKey: false,
});

/** What a model can come from: the providers Glove has adapters for, Claude Code, Codex, and ChatGPT. */
export const providers: Readonly<Record<string, ProviderDef>> = {
  ...fromGlove,
  [CLAUDE_CODE]: onPlan(CLAUDE_CODE, "Claude Code", ["default", "opus", "sonnet", "haiku"]),
  [CODEX]: onPlan(CODEX, "Codex", ["default"]),
  [CHATGPT]: onPlan(CHATGPT, "ChatGPT", ["gpt-6.2-sol"]),
};

/** Whether a provider is a program on this computer that runs models, and takes no key: LM Studio or Ollama. */
export const isLocal = (provider: string): boolean => providers[provider]?.requiresApiKey === false && !isOnPlan(provider);
