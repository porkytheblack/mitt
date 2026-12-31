import type { MittConfig } from "../project/config.js";
import { CHATGPT_HELP, accounts, chatGptState, type ChatGptState } from "./chatgpt/accounts.js";
import { chatGptModels, type ChatGptModelEntry } from "./chatgpt/list.js";
import { CLAUDE_CODE_HELP, claudeCodeState, type ClaudeCodeState } from "./claude-code/here.js";
import { claudeCodeModels, type ClaudeCodeModelName } from "./claude-code/list.js";
import { CODEX_HELP, codexState, type CodexState } from "./codex/here.js";
import { codexModels, type CodexModelEntry } from "./codex/list.js";
import { CHATGPT, CLAUDE_CODE, CODEX, isOnPlan, type PlanProvider } from "./providers.js";

/** Whether the person is signed in to a provider, so that it can be used, and what they can do if not. */
export interface PlanSignIn {
  readonly state: ClaudeCodeState | CodexState | ChatGptState;
  readonly help?: string;
}

interface Plan {
  /** What the person has there, and is spent. */
  readonly plan: string;
  signIn(config: MittConfig): Promise<PlanSignIn>;
  /** Whether the person has anything to do with it. Without, it is only spoken of where they ask. */
  isKnown(signIn: PlanSignIn): Promise<boolean>;
  /** Its models, in the order it recommends them. */
  models(config: MittConfig, signal?: AbortSignal): Promise<ReadonlyArray<ClaudeCodeModelName | CodexModelEntry | ChatGptModelEntry>>;
  /** What they run in a terminal to sign in. */
  readonly login: string;
}

const isInstalled = async ({ state }: PlanSignIn): Promise<boolean> => state !== "missing";

export const PLANS: Readonly<Record<PlanProvider, Plan>> = {
  [CLAUDE_CODE]: {
    plan: "Claude plan",
    signIn: async (config) => signInOf(await claudeCodeState(config), CLAUDE_CODE_HELP),
    isKnown: isInstalled,
    models: claudeCodeModels,
    login: "claude",
  },
  [CODEX]: {
    plan: "ChatGPT plan",
    signIn: async (config) => signInOf(await codexState(config), CODEX_HELP),
    isKnown: isInstalled,
    models: codexModels,
    login: "codex login",
  },
  [CHATGPT]: {
    plan: "ChatGPT plan",
    signIn: async () => signInOf(await chatGptState(), CHATGPT_HELP),
    isKnown: async () => (await accounts()).length > 0,
    models: (_config, signal) => chatGptModels(signal),
    login: "mitt config sign-in chatgpt",
  },
};

const signInOf = (state: PlanSignIn["state"], help: Partial<Record<PlanSignIn["state"], string>>): PlanSignIn => ({ state, ...(help[state] ? { help: help[state] } : {}) });

/** The plan that a model, as `provider/model`, is on; undefined for one that is paid by the token. */
export function planOf(model: string): Plan | undefined {
  const provider = model.split("/", 1)[0]!;
  return isOnPlan(provider) ? PLANS[provider] : undefined;
}

/** Why a model can't be used as things are, when that is for want of a sign-in. */
export async function signInProblem(config: MittConfig, model: string): Promise<string | undefined> {
  return (await planOf(model)?.signIn(config))?.help;
}
