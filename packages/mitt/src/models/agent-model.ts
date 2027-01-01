import type { IGloveRunnable, ModelAdapter } from "glove-core";
import type { MittConfig } from "../project/config.js";
import { claudeSession } from "../state/claude-session.js";
import { scratchDir } from "../state/paths.js";
import { ClaudeCodeModel } from "./claude-code/model.js";
import { CodexModel } from "./codex/model.js";
import { mittModel } from "./index.js";
import { checkWindow } from "./local.js";
import { PatientModel, type Patience } from "./patience.js";
import { CLAUDE_CODE, CODEX } from "./providers.js";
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
  if (provider === CODEX) return CodexModel.open(config, { model, thinking, patience });
  checkWindow(info);
  return new PatientModel(mittModel(config, undefined, { model: id, thinking, info, conversation: conversationId }), patience);
}

/** A model that goes from step to step itself, in a program on this computer. It needs the agent whose tools it calls. */
const isProgramModel = (model: ModelAdapter): model is ClaudeCodeModel | CodexModel => model instanceof ClaudeCodeModel || model instanceof CodexModel;

/** What an agent on such a model needs once it is built. On any other this does nothing. */
export function useProgram(agent: IGloveRunnable): void {
  if (isProgramModel(agent.model)) agent.model.attach(agent);
}

/** A subagent takes its parent's model, which in such a program is in the middle of the parent's turn: it gets another of the same. */
export function inItsOwnProgram<Context, Made extends IGloveRunnable, Subagent extends { factory(context: Context): Made | Promise<Made> }>(
  subagent: Subagent & { factory(context: Context): Made | Promise<Made> },
): Subagent {
  return {
    ...subagent,
    async factory(context: Context) {
      const agent = await subagent.factory(context);
      if (isProgramModel(agent.model)) {
        agent.setModel(agent.model.another());
        useProgram(agent);
      }
      return agent;
    },
  };
}
