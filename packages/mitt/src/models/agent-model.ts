import type { ModelAdapter } from "glove-core";
import type { MittConfig } from "../project/config.js";
import { claudeSession } from "../state/claude-session.js";
import { scratchDir } from "../state/paths.js";
import { ClaudeCodeModel } from "./claude-code/model.js";
import { mittModel } from "./index.js";
import { PatientModel, type Patience } from "./patience.js";
import { CLAUDE_CODE } from "./providers.js";
import type { SessionModel } from "./session.js";

/** The run an agent's model is for. */
export interface Turn {
  readonly conversationId: string;
  readonly patience: Patience;
  /** The folder the agent works in, if it is on this computer. */
  readonly folder?: string | undefined;
  /** A helper of the conversation's agent works with it: what the two say is over with its task. */
  readonly helper?: boolean;
}

/** The model an agent works its turns with. While it can't be reached, the turn waits for it. */
export async function agentModel(config: MittConfig, { id, provider, model, thinking, info }: Pick<SessionModel, "id" | "provider" | "model" | "thinking" | "info">, { conversationId, patience, folder, helper = false }: Turn): Promise<ModelAdapter> {
  if (provider === CLAUDE_CODE) {
    return ClaudeCodeModel.open(config, { model, thinking, patience, cwd: folder ?? scratchDir(conversationId), session: helper ? undefined : claudeSession(conversationId) });
  }
  return new PatientModel(mittModel(config, undefined, { model: id, thinking, info, conversation: conversationId }), patience);
}
