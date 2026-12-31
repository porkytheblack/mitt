import type { MittConfig } from "../project/config.js";
import { CLAUDE_CODE_HELP, claudeCodeState, type ClaudeCodeState } from "./claude-code/here.js";
import { claudeCodeModels, type ClaudeCodeModelName } from "./claude-code/list.js";
import { CODEX_HELP, codexState, type CodexState } from "./codex/here.js";
import { codexModels, type CodexModelEntry } from "./codex/list.js";
import { CLAUDE_CODE, CODEX, isProgram, programOf, type ProgramId } from "./providers.js";

/** Whether a program can be used as it is on this computer, and what the person can do in a terminal if it can't. */
export interface SignIn {
  readonly state: ClaudeCodeState | CodexState;
  readonly help?: string;
}

/** What Mitt asks of a program that is a provider, besides having it work. */
interface Program {
  signIn(config: MittConfig): Promise<SignIn>;
  /** Its models, in the order it recommends them. */
  models(config: MittConfig, signal?: AbortSignal): Promise<ReadonlyArray<ClaudeCodeModelName | CodexModelEntry>>;
  /** What the person has with whoever makes it, and is spent there. */
  readonly plan: string;
  /** What they run in a terminal to sign in. */
  readonly login: string;
}

export const PROGRAMS: Readonly<Record<ProgramId, Program>> = {
  [CLAUDE_CODE]: { signIn: async (config) => signInOf(await claudeCodeState(config), CLAUDE_CODE_HELP), models: claudeCodeModels, plan: "Claude plan", login: "claude" },
  [CODEX]: { signIn: async (config) => signInOf(await codexState(config), CODEX_HELP), models: codexModels, plan: "ChatGPT plan", login: "codex login" },
};

const signInOf = (state: SignIn["state"], help: Partial<Record<SignIn["state"], string>>): SignIn => ({ state, ...(help[state] ? { help: help[state] } : {}) });

/** Whether a provider can be called as things are on this computer. One that is asked over the network can, as far as Mitt can tell. */
export const isReady = async (config: MittConfig, provider: string): Promise<boolean> => !isProgram(provider) || (await PROGRAMS[provider].signIn(config)).state === "ready";

/** The plan that a model, as `provider/model`, is on; undefined for one that has a price. */
export const planOf = (model: string): string | undefined => {
  const program = programOf(model);
  return program && PROGRAMS[program].plan;
};
