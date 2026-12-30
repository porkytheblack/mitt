import type { GloveFoldArgs, ToolCallContext } from "glove-core";
import { ASK_EVENT, parseMcpToolName, type AskEvent } from "../../src/protocol.js";
import { autoTools, type AutoAssembly } from "./auto.js";
import { withHooks } from "./hooks.js";
import type { Host } from "./host.js";
import type { LiveSettings } from "./live.js";
import type { RunContext } from "./run-context.js";
import type { AnyTool } from "../../src/tools/result.js";

type Gate = (input: unknown, call?: ToolCallContext) => Promise<boolean>;

/**
 * Who answers a call that would ask, decided at the call from the person's
 * settings as they are then: the reviewer when the session is in Auto, the
 * person otherwise. A call left with the person is looked at again while it
 * waits (see {@link WaitingCalls}).
 *
 * What the reviewer lets through counts only while the session is in Auto.
 * The person may leave it while the reviewer looks, and a driver's message
 * takes a session out of it: the reviewer would read those words as the
 * person's.
 *
 * Nobody is asked about a call whose input isn't what the tool takes, such as
 * a file's without a path. It never runs: Glove tells the model what is wrong
 * with it.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tools of any input
export function gatedTools<T extends GloveFoldArgs<any>>(tools: ReadonlyArray<T>, run: RunContext, ctx: AutoAssembly): T[] {
  const reviewed = autoTools(tools, run, ctx);
  const inAuto = async () => (await run.live.get(true)).mode === "auto";
  return tools.map((tool, index) => {
    const gate = tool.requiresPermission;
    if (!gate) return tool;
    const fits = async (input: unknown) => !tool.inputSchema || (await tool.inputSchema.safeParseAsync(input)).success;
    const asks: Gate = async (input, call) => (await fits(input)) && (typeof gate === "function" ? Boolean(await gate(input as never, call)) : Boolean(gate));
    const reviewer = reviewed[index]!.requiresPermission as Gate;
    const review: Gate = async (input, call) => (await reviewer(input, call)) || !(await inAuto());
    return {
      ...tool,
      async requiresPermission(input: unknown, call?: ToolCallContext) {
        if (!(await asks(input, call))) return false;
        const auto = await inAuto();
        const toPerson = auto ? await review(input, call) : true;
        if (toPerson && call?.uid) {
          run.waiting.add({ uid: call.uid, reviewed: auto, asks: () => asks(input, call), review: () => review(input, call) });
          const event: AskEvent = { uid: call.uid, tool: tool.name, ...allowFor(run, tool.name, input) };
          run.emit({ type: ASK_EVENT, data: event });
        }
        return toPerson;
      },
    };
  });
}

/**
 * Tools as the agent has them. A call that would ask goes to the reviewer in
 * Auto and to the person otherwise. Hooks go outside, so a hook that asks
 * reaches the person, not the reviewer.
 */
export const guardedTools = (tools: ReadonlyArray<AnyTool>, run: RunContext, ctx: AutoAssembly, signal: AbortSignal): AnyTool[] => withHooks(gatedTools(tools, run, ctx), run, signal);

/** What to offer as "always allow" for a call that asks: patterns for a command, or an MCP server's tool by its name. */
function allowFor(run: RunContext, tool: string, input: unknown): Pick<AskEvent, "allow" | "mcp"> {
  const mcp = parseMcpToolName(tool);
  if (mcp) return { allow: [tool], mcp };
  const command = tool === "bash" && input && typeof input === "object" ? (input as { command?: unknown }).command : undefined;
  return { allow: typeof command === "string" ? run.ws.rules.suggest(run.live.current.config, command) : [] };
}

export interface WaitingCall {
  /** Glove's id for the call, as on the approval it waits on. */
  readonly uid: string;
  /** Whether it would still ask, with the settings as they are now. */
  asks(): Promise<boolean>;
  /** Auto mode's reviewer on it: true when it still goes to the person. */
  review(): Promise<boolean>;
  /** The reviewer has looked at it since the session last went into Auto. */
  reviewed: boolean;
}

/** How often waiting calls are looked at again, and how long one may go unseen before it's dropped. */
const EVERY_MS = 1_500;
const UNSEEN_MS = 30_000;

/**
 * The calls of a run that wait on the person, looked at again while they
 * wait. A command or a tool the person has since always allowed runs, and one
 * they have since refused goes on to be refused. Switching the session to
 * Auto hands the call to the reviewer, which runs it or leaves it
 * with the person, as it would have at the call. A call drops out once its
 * approval is answered, by anyone.
 */
export class WaitingCalls {
  private readonly calls = new Map<string, WaitingCall & { seen: boolean; readonly since: number }>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private busy = false;
  private stopped = false;

  constructor(
    private readonly live: LiveSettings,
    private readonly host: Pick<Host, "waitingApprovals" | "approve">,
    private readonly everyMs = EVERY_MS,
  ) {}

  add(call: WaitingCall): void {
    if (this.stopped) return;
    this.calls.set(call.uid, { ...call, seen: false, since: Date.now() });
    if (!this.timer) {
      this.timer = setInterval(() => void this.check(), this.everyMs);
      // A run that suspends while a call waits mustn't be kept alive by this.
      this.timer.unref?.();
    }
  }

  get size(): number {
    return this.calls.size;
  }

  /** Looks at every waiting call once. */
  async check(): Promise<void> {
    if (this.busy || this.stopped) return;
    this.busy = true;
    try {
      const [live, approvals] = await Promise.all([this.live.get(true), this.host.waitingApprovals()]);
      for (const call of [...this.calls.values()]) {
        if (this.stopped) return;
        const approval = approvals.find((candidate) => candidate.toolCallUid === call.uid);
        if (!approval) {
          // Answered, or never asked (a hook let it through): either way, not waiting.
          if (call.seen || Date.now() - call.since > UNSEEN_MS) this.calls.delete(call.uid);
          continue;
        }
        call.seen = true;
        if (live.mode !== "auto") call.reviewed = false;
        let runs = !(await call.asks());
        if (!runs && live.mode === "auto" && !call.reviewed) {
          call.reviewed = true;
          runs = !(await call.review());
        }
        if (runs) {
          await this.host.approve(approval.id);
          this.calls.delete(call.uid);
        }
      }
    } catch {
      // The daemon or the reviewer failed this time: the call stays with the person, and is looked at again.
    } finally {
      this.busy = false;
      if (this.calls.size === 0) this.clear();
    }
  }

  stop(): void {
    this.stopped = true;
    this.calls.clear();
    this.clear();
  }

  private clear(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }
}
