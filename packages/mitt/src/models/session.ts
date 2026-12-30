import { Thinking, type MittConfig } from "../project/config.js";
import { MODEL_SETTING, THINKING_SETTING } from "../protocol.js";
import { modelInfo, type ModelInfo } from "./catalogue.js";
import { chooseModel, contextBudget, thinkingLevels, type ContextBudget } from "./index.js";
import { CLAUDE_CODE, providers } from "./providers.js";

/** What the person chose for one session, if anything: its model and how much it thinks. */
export interface SessionChoice {
  readonly model?: string | undefined;
  readonly thinking?: Thinking | undefined;
}

/** The choice kept in a session's settings in the daemon. */
export function sessionChoiceOf(settings: Readonly<Record<string, unknown>>): SessionChoice {
  const model = settings[MODEL_SETTING];
  const thinking = Thinking.safeParse(settings[THINKING_SETTING]);
  return {
    ...(typeof model === "string" && model.includes("/") ? { model } : {}),
    ...(thinking.success ? { thinking: thinking.data } : {}),
  };
}

/** The model a session runs on, as Mitt will call it. */
export interface SessionModel {
  /** `provider/model`. */
  readonly id: string;
  readonly provider: string;
  readonly model: string;
  /** Whether the person chose it for this session, rather than the config's. */
  readonly chosen: boolean;
  /** How much it thinks: the session's level, else the config's, if the model takes it; else `auto`. */
  readonly thinking: Thinking;
  /** The levels it takes. */
  readonly levels: ReadonlyArray<Thinking>;
  readonly info: ModelInfo;
  readonly budget: ContextBudget;
}

/** Whether a provider counts cached prompt tokens inside `tokens_in`: OpenAI-compatible ones do, Anthropic's, Bedrock's and Claude Code don't. */
export function cachedInInput(provider: string): boolean {
  const format = providers[provider]?.format;
  return format !== "anthropic" && format !== "bedrock" && format !== CLAUDE_CODE;
}

/** The session's model, thinking level and budget. Throws, saying why, when the model can't be called. */
export async function sessionModel(config: MittConfig, choice: SessionChoice, signal?: AbortSignal): Promise<SessionModel> {
  const { provider, model } = chooseModel(config, choice.model ?? config.model);
  const id = `${provider}/${model}`;
  const info = await modelInfo(config, provider, model, signal);
  const levels = thinkingLevels(provider, info);
  const wanted = choice.thinking ?? config.thinking ?? "auto";
  return {
    id,
    provider,
    model,
    chosen: choice.model !== undefined && choice.model !== config.model,
    thinking: levels.includes(wanted) ? wanted : "auto",
    levels,
    info,
    budget: contextBudget(config, id, info),
  };
}
