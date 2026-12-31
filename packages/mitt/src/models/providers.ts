import { providers as fromGlove, type ProviderDef as GloveProvider } from "glove-core/models/providers";

/** The Claude Code that is installed on this computer, as a provider: it runs as the person signed in to it there, and Mitt has no part in that. */
export const CLAUDE_CODE = "claude-code";

/** OpenAI's models on the plan the person has at ChatGPT, where they sign in from Mitt. With a key of theirs it is `openai`. */
export const CHATGPT = "chatgpt";

/** The providers that somebody signs in to and has a plan with. The others take a key, and are paid by the token. */
export type PlanProvider = typeof CLAUDE_CODE | typeof CHATGPT;
export const isOnPlan = (provider: string): provider is PlanProvider => provider === CLAUDE_CODE || provider === CHATGPT;

export type ProviderDef = Omit<GloveProvider, "format"> & { readonly format: GloveProvider["format"] | PlanProvider };

/** What a model can come from: the providers Glove has adapters for, Claude Code, and ChatGPT. */
export const providers: Readonly<Record<string, ProviderDef>> = {
  ...fromGlove,
  [CLAUDE_CODE]: {
    id: CLAUDE_CODE,
    name: "Claude Code",
    baseURL: "",
    envVar: "",
    defaultModel: "default",
    models: ["default", "opus", "sonnet", "haiku"],
    format: CLAUDE_CODE,
    defaultMaxTokens: 0,
    requiresApiKey: false,
  },
  [CHATGPT]: {
    id: CHATGPT,
    name: "ChatGPT",
    baseURL: "",
    envVar: "",
    defaultModel: "gpt-6.2-sol",
    models: ["gpt-6.2-sol"],
    format: CHATGPT,
    defaultMaxTokens: 0,
    requiresApiKey: false,
  },
};
