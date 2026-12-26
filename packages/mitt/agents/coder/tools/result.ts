import type { GloveFoldArgs, ToolResultData } from "glove-core";
import { redactDeep, type Redactor } from "../../../src/project/redact.js";

/** A tool of any input: what Foundry's `tools` field and `defineSubagent` take. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each tool has its own input type
export type AnyTool = GloveFoldArgs<any>;

export const ok = (data: unknown, message?: string): ToolResultData => ({ status: "success", data, ...(message ? { message } : {}) });
export const fail = (message: string, data: unknown = null): ToolResultData => ({ status: "error", data, message });

/** Runs a tool body, turning a thrown error into a failed result the model can read. */
export async function guarded(run: () => Promise<ToolResultData>): Promise<ToolResultData> {
  try {
    return await run();
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
}

/** What a tool returns when the person's permission settings, or the project's, deny the call. */
export function refused(what: string): ToolResultData {
  return fail(`${what} is denied by the permission settings, the user's or the project's. Do not try another way to do the same thing; tell the user what you needed and why.`);
}

/** A tool whose results pass through the redactor before the model, the transcript or a client sees them. */
export function redacting<I>(tool: GloveFoldArgs<I>, redact: Redactor): GloveFoldArgs<I> {
  return {
    ...tool,
    async do(...call) {
      const result = await tool.do(...call);
      return {
        ...result,
        data: redactDeep(result.data, redact),
        ...(result.message !== undefined ? { message: redact(result.message) } : {}),
        // What the transcript keeps for display (an MCP tool's raw content) is masked too.
        ...(result.renderData !== undefined ? { renderData: redactDeep(result.renderData, redact) } : {}),
      };
    },
  };
}
