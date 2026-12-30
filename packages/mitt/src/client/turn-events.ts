import type { FoundryEvent } from "glove-foundry";
import type { MachineInfo, ThreadProgress } from "mitt-daemon/plugins/machines";
import { noticeOf } from "../notices.js";
import {
  ASK_EVENT,
  CHECKS_EVENT,
  MODEL_WAIT_EVENT,
  RESULTS_EVENT,
  REVIEW_EVENT,
  type AskEvent,
  type ChecksEvent,
  type ModelWaitEvent,
  type ResultsEvent,
  type ReviewEvent,
} from "../protocol.js";

export interface ToolStart {
  readonly uid?: string;
  readonly name: string;
  readonly input: unknown;
}

export interface ToolEnd {
  readonly uid?: string;
  readonly name: string;
  readonly status: "success" | "error" | "aborted";
  readonly message?: string;
  readonly data?: unknown;
}

/** What to do with what a turn reports as it unfolds. */
export interface EventHandlers {
  onText?(delta: string): void;
  onToolStart?(tool: ToolStart): void;
  onToolEnd?(tool: ToolEnd): void;
  onCompaction?(): void;
  /** Something the person should know that isn't the agent's reply: a server that didn't start, a hook that failed. */
  onNotice?(text: string): void;
  /** Mitt ran the checks after the agent's changes. */
  onChecks?(checks: ChecksEvent): void;
  /** Mitt looked whether what was asked for is handed over. */
  onResults?(results: ResultsEvent): void;
  /** The model's provider failed a request and Mitt sends it again; what that attempt wrote is dropped. */
  onRetry?(attempt: number, error?: string): void;
  /** The model can't be reached and the turn waits for it; without a trouble, it is back. */
  onWait?(wait: ModelWaitEvent): void;
  /** Auto mode's reviewer decided a call: it ran, or it goes to the person. */
  onReview?(review: ReviewEvent): void;
  /** A call went to the person; `allow` holds the command patterns they could always allow in the project. */
  onAsk?(ask: AskEvent): void;
  /** The session's sandbox came to be in another state: it waits for room, it starts, it is ready. */
  onSandbox?(sandbox: MachineInfo): void;
  /** What a session with a sandbox has made of the code so far, as its turn ends. */
  onProgress?(progress: ThreadProgress): void;
}

function record(data: unknown): Record<string, unknown> {
  return data && typeof data === "object" ? (data as Record<string, unknown>) : {};
}

/** Puts a run's events to handlers, one after another, and keeps the reply they add up to. */
export class TurnEvents {
  /** What the agent wrote since it last used a tool: the reply, once the turn has ended. */
  reply = "";

  constructor(private readonly handlers: EventHandlers) {}

  handle(event: FoundryEvent): void {
    const { handlers } = this;
    const data = record(event.data);
    // What the agent itself reports arrives as `agent.<glove event>`.
    const type = event.type.startsWith("agent.") ? event.type.slice("agent.".length) : event.type;
    switch (type) {
      case "text_delta":
        if (typeof data.text === "string") {
          this.reply += data.text;
          handlers.onText?.(data.text);
        }
        break;
      case "tool_use":
        handlers.onToolStart?.({ uid: data.uid as string | undefined, name: String(data.name ?? data.tool_name ?? "tool"), input: data.input ?? data.input_args });
        break;
      case "tool_use_result": {
        const result = record(data.result);
        handlers.onToolEnd?.({
          uid: (data.uid ?? data.call_uid) as string | undefined,
          name: String(data.name ?? data.tool_name ?? "tool"),
          status: (result.status as ToolEnd["status"]) ?? "success",
          message: result.message as string | undefined,
          data: result.data,
        });
        break;
      }
      case MODEL_WAIT_EVENT:
        handlers.onWait?.(data);
        break;
      case REVIEW_EVENT:
        handlers.onReview?.(data as unknown as ReviewEvent);
        break;
      case ASK_EVENT:
        handlers.onAsk?.(data as unknown as AskEvent);
        break;
      case CHECKS_EVENT:
        handlers.onChecks?.(data as unknown as ChecksEvent);
        break;
      case RESULTS_EVENT:
        handlers.onResults?.(data as unknown as ResultsEvent);
        break;
      case "machines.changed":
        handlers.onSandbox?.(data as unknown as MachineInfo);
        break;
      case "daemon.turn.ended": {
        const { machines } = record(data.plugins);
        if (machines) handlers.onProgress?.(machines as ThreadProgress);
        break;
      }
      case "compaction_start":
        handlers.onCompaction?.();
        break;
      case "model_request_retry":
        this.reply = "";
        handlers.onRetry?.(Number(data.attempt ?? 0), typeof data.error === "string" ? data.error : undefined);
        break;
      case "model_response_complete":
        // A tool step starts a fresh stretch of text.
        this.reply = "";
        break;
      default: {
        const notice = noticeOf(event);
        if (notice) handlers.onNotice?.(notice);
      }
    }
  }
}
