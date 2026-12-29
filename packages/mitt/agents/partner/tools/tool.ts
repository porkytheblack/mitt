import type { ToolResultData } from "glove-core";
import { plain } from "mitt-daemon/client";
import { z } from "zod";
import type { AnyTool } from "../../../src/tools/result.js";

export type { AnyTool } from "../../../src/tools/result.js";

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
