import { providers as fromGlove, type ProviderDef as GloveProvider } from "glove-core/models/providers";

/** The Claude Code that is installed on this computer, as a provider: it runs as the person signed in to it there, and Mitt has no part in that. */
export const CLAUDE_CODE = "claude-code";
/** The same of OpenAI's Codex. */
export const CODEX = "codex";

/**
 * The providers that are programs on this computer. Each has a sign-in of its
 * own in place of a key, goes from step to step itself, and is on the
 * person's plan there (see programs.ts).
 */
export type ProgramId = typeof CLAUDE_CODE | typeof CODEX;
export const PROGRAM_IDS: ReadonlyArray<ProgramId> = [CLAUDE_CODE, CODEX];

export const isProgram = (provider: string): provider is ProgramId => (PROGRAM_IDS as ReadonlyArray<string>).includes(provider);

/** The program that a model, as `provider/model`, runs in; undefined for one that is asked over the network. */
export const programOf = (model: string): ProgramId | undefined => PROGRAM_IDS.find((id) => model.startsWith(`${id}/`));

export type ProviderDef = Omit<GloveProvider, "format"> & { readonly format: GloveProvider["format"] | ProgramId };

const program = (id: ProgramId, name: string, models: string[]): ProviderDef => ({
  id,
  name,
  baseURL: "",
  envVar: "",
  defaultModel: "default",
  models,
  format: id,
  defaultMaxTokens: 0,
  requiresApiKey: false,
});

/** What a model can come from: the providers Glove has adapters for, Claude Code and Codex. */
export const providers: Readonly<Record<string, ProviderDef>> = {
  ...fromGlove,
  [CLAUDE_CODE]: program(CLAUDE_CODE, "Claude Code", ["default", "opus", "sonnet", "haiku"]),
  [CODEX]: program(CODEX, "Codex", ["default"]),
};
