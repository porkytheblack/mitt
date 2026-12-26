import { randomUUID } from "node:crypto";
import type { ContentPart } from "glove-core";
import type { FoundryResult } from "glove-foundry";
import type { WaitingApproval } from "mitt-daemon/client";
import { MODE_SETTING, asPerson, asTyped, type Mode } from "../protocol.js";
import { follow } from "./follow.js";
import type { Project, Thread } from "./project.js";
import type { EventHandlers } from "./turn-events.js";

export type { Mode } from "../protocol.js";
export type { ToolEnd, ToolStart } from "./turn-events.js";

/** What a surface (the terminal, a test) does as a turn unfolds. */
export interface TurnHandlers extends EventHandlers {
  /** A tool call waits for the person. Resolve with their decision. */
  onApproval(approval: WaitingApproval): Promise<"approve" | "deny">;
}

export interface TurnResult {
  readonly status: "completed" | "failed" | "cancelled" | "suspended";
  readonly text: string;
  readonly error?: string;
}

export interface TurnOptions {
  readonly mode: Mode;
  readonly signal?: AbortSignal;
  /** More request context (the tests' scripted model). */
  readonly context?: Readonly<Record<string, unknown>>;
}

/**
 * Sends one message to a session, as the person, and follows its turn to the
 * end: streams text and tool events, puts each approval to the person, and
 * stops the session's work if `signal` aborts.
 */
export async function runTurn({ id, daemon }: Project, session: Thread, message: string | ContentPart[], handlers: TurnHandlers, { mode, signal, context }: TurnOptions): Promise<TurnResult> {
  const { foundry } = daemon;
  const answer = async (approval: WaitingApproval) => {
    const decision = signal?.aborted ? "deny" : await handlers.onApproval(approval);
    await foundry.resolveApproval(approval.id, decision).catch(async (error: unknown) => {
      // Settled elsewhere while the person was asked (a command they always
      // allow, the session switched to Auto, another client): that answer stands.
      if ((await foundry.approval(approval.id).catch(() => undefined))?.status === "pending") throw error;
    });
  };
  // The session keeps the mode last chosen in any client: Mitt reads it at each call.
  await daemon.configureThread(id, session.id, { [MODE_SETTING]: mode });
  const sent = await foundry.send(id, session.id, message, { context: { ...context, mode } });
  const stop = () => void daemon.stopThread(session.id).catch(() => undefined);
  if (signal?.aborted) stop();
  signal?.addEventListener("abort", stop, { once: true });
  try {
    const { run = sent, reply = "" } = await follow(daemon, session.id, { ...handlers, onApproval: answer });
    const { status, output, error } = await foundry.getRun<FoundryResult>(run.id);
    const ended = status === "completed" && output?.status === "suspended" ? "suspended" : (status as TurnResult["status"]);
    return { status: ended, text: reply, ...(error ? { error } : {}) };
  } finally {
    signal?.removeEventListener("abort", stop);
  }
}

/**
 * A message for the session's running turn: it joins at the turn's next
 * step, as the person's own words. If the turn ends first, it starts the next
 * one, in this mode.
 */
export async function injectMessage(project: Project, session: Thread, message: string | ContentPart[], mode: Mode): Promise<void> {
  await project.daemon.foundry.emitEvent(
    { agentId: project.id, conversationId: session.id },
    { id: randomUUID(), content: message, ...asPerson(mode) },
    { whenIdle: "wake" },
  );
}

/** How many of a session's last messages may hold what was sent during its last turn. */
const LAST_MESSAGES = 50;

/** Which messages for a turn that was stopped it hadn't read. They are void: no turn will. */
export async function unreadOf({ id, daemon }: Project, session: Thread, sent: ReadonlyArray<string>): Promise<string[]> {
  if (sent.length === 0) return [];
  const { messages } = await daemon.foundry.conversationTranscript(id, session.id, { limit: LAST_MESSAGES });
  return sent.filter((message) => !messages.some(({ text }) => asTyped(text).includes(message)));
}
