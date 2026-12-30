import { providers as fromGlove, type ProviderDef as GloveProvider } from "glove-core/models/providers";

/** The Claude Code that is installed on this computer, as a provider: it runs as the person signed in to it there, and Mitt has no part in that. */
export const CLAUDE_CODE = "claude-code";

export type ProviderDef = Omit<GloveProvider, "format"> & { readonly format: GloveProvider["format"] | typeof CLAUDE_CODE };

/** What a model can come from: the providers Glove has adapters for, and Claude Code. */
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
};
