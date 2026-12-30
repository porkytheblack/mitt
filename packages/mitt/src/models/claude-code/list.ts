import { tmpdir } from "node:os";
import { query } from "@anthropic-ai/claude-agent-sdk";
import type { MittConfig } from "../../project/config.js";
import { CLAUDE_CODE_HELP, claudeCodeEnv, findClaudeCode } from "./here.js";

/** How long Claude Code gets to say which models the person has. */
const LIST_MS = 20_000;

export interface ClaudeCodeModelName {
  /** Claude Code's own name for it, such as `sonnet`. */
  readonly id: string;
  readonly name: string;
  /** The model that is behind the name now. */
  readonly resolved?: string;
}

/** The models Claude Code offers the person. Asking calls none of them. */
export async function claudeCodeModels(config: MittConfig, signal?: AbortSignal): Promise<ClaudeCodeModelName[]> {
  const program = await findClaudeCode(config);
  if (!program) throw new Error(CLAUDE_CODE_HELP.missing);
  const over = new AbortController();
  const until = AbortSignal.any([over.signal, AbortSignal.timeout(LIST_MS), ...(signal ? [signal] : [])]);
  const tooLate = new Promise<never>((_, reject) => until.addEventListener("abort", () => reject(new Error("Claude Code didn't say which models it has.")), { once: true }));
  const asking = query({
    prompt: nothing(until),
    options: { pathToClaudeCodeExecutable: program, env: claudeCodeEnv(), cwd: tmpdir(), abortController: over, persistSession: false, tools: [], settingSources: [], strictMcpConfig: true },
  });
  try {
    const models = await Promise.race([asking.supportedModels(), tooLate]);
    return models.map(({ value, displayName, resolvedModel }) => ({ id: value, name: displayName, ...(resolvedModel ? { resolved: resolvedModel } : {}) }));
  } finally {
    tooLate.catch(() => undefined);
    over.abort();
  }
}

/** Says nothing for as long as Claude Code is asked, so that no turn begins. */
async function* nothing(until: AbortSignal): AsyncGenerator<never> {
  if (!until.aborted) await new Promise<void>((resolve) => until.addEventListener("abort", () => resolve(), { once: true }));
}
