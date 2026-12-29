import type { GloveFoldArgs, ToolResultData } from "glove-core";
import { plain } from "mitt-daemon/client";
import { z } from "zod";

/** A tool of any input: what Foundry's `tools` field takes. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each tool has its own input type
export type AnyTool = GloveFoldArgs<any>;

export interface Spoken<Takes extends z.ZodRawShape> {
  readonly name: string;
  readonly description: string;
  readonly takes: Takes;
  run(given: z.output<z.ZodObject<Takes>>, signal: AbortSignal): Promise<string>;
}

/** A tool that answers in words, and says in words why it couldn't. */
export function spoken<Takes extends z.ZodRawShape>({ name, description, takes, run }: Spoken<Takes>): AnyTool {
  return {
    name,
    description,
    inputSchema: z.strictObject(takes),
    async do(given: z.output<z.ZodObject<Takes>>, _display, _glove, signal = new AbortController().signal): Promise<ToolResultData> {
      try {
        return { status: "success", data: plain(await run(given, signal)) };
      } catch (error) {
        return { status: "error", data: null, message: plain(error instanceof Error ? error.message : String(error)) };
      }
    },
  };
}
