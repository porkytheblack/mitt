import { isTurnSuspended, type IGloveRunnable } from "glove-core";
import type { AgentHandlerContext } from "glove-foundry";
import type { TurnStatus } from "mitt-daemon/client";
import { KIT_PROBLEM_EVENT, PROMPT_BLOCKED_EVENT, mittNote, type KitProblemEvent, type PromptBlockedEvent } from "../../src/protocol.js";
import { takeAgain } from "../../src/again.js";
import { isPerson } from "../../src/events.js";
import { admit } from "./admit.js";
import { sessionStartHooks, stopHooks } from "./hooks.js";
import { takeMessages } from "./joining.js";
import { ResultRounds } from "./results.js";
import { runContext, type RunContext } from "./run-context.js";
import { Uncommitted } from "./sandbox.js";
import { verifyPlan, verifyTurn } from "./verify.js";

/** How many times Stop hooks may send the agent back in one turn. */
const STOP_ROUNDS = 3;

/**
 * One turn of Mitt. The daemon has heard of it (see run-context.ts), and
 * snapshot the files so that it can be undone. The person's message goes
 * past their hooks, the agent works, and before it may finish Mitt checks
 * the work, looks whether everything that was asked for is handed over (and,
 * in a sandbox, committed), and asks the Stop hooks. The daemon hears how the turn ended, even when it
 * failed or stopped to wait for an approval.
 */
export async function mittRun(agent: IGloveRunnable, ctx: AgentHandlerContext): Promise<unknown> {
  const run = await runContext(ctx);
  takeAgain(ctx);
  if (beginsTurn(ctx)) {
    sayKitProblem(run);
    // How the checks stand before it, found while the agent reads.
    run.baseline.start(run.mode === "plan" ? undefined : verifyPlan(run.config), ctx.signal);
  }
  let status: TurnStatus = "failed";
  try {
    const first = await begin(agent, run, ctx);
    const result = first === REFUSED ? null : await finish(first, run, ctx);
    status = "completed";
    return result;
  } catch (error) {
    status = isTurnSuspended(error) ? "suspended" : ctx.signal.aborted ? "cancelled" : "failed";
    throw error;
  } finally {
    await run.host.turnEnded(status);
  }
}

/** A kit that can't be used doesn't stop the work, but the person should know which one it goes on with. */
function sayKitProblem({ kit: { kit, problem }, emit }: RunContext): void {
  if (problem) emit({ type: KIT_PROBLEM_EVENT, data: { kit: kit.id, problem } satisfies KitProblemEvent });
}

/**
 * Whether the person's message begins a turn here: the run's own, or one that
 * was sent as the last turn ended and comes as an event. Any other event goes
 * on with a turn that had begun: an approval's answer with one that waited,
 * and "try again" with one that was cut off.
 */
const beginsTurn = ({ eventTurn, events = [] }: AgentHandlerContext): boolean => !eventTurn || events.every(isPerson);

const REFUSED = Symbol("refused");

/** Hands the agent what the run is for; REFUSED when the person's hooks let none of it through. */
async function begin(agent: IGloveRunnable, run: RunContext, ctx: AgentHandlerContext): Promise<unknown> {
  const messages = takeMessages(ctx.runId, run, agent.store);
  if (ctx.eventTurn) {
    // Events are made ready as the turn takes them (see joining.ts). So are
    // those that still waited when a run with a message of its own begins.
    const first = await ctx.defaultRun();
    return beginsTurn(ctx) && messages.taken === 0 ? REFUSED : first;
  }
  const opening = ctx.history.length === 0 ? await sessionStartHooks(run.hooks, "startup", ctx.signal) : undefined;
  const message = await admit(ctx.messageInput, run, { notes: opening ? [mittNote("session-start", opening)] : [], signal: ctx.signal });
  if ("refused" in message) {
    run.emit({ type: PROMPT_BLOCKED_EVENT, data: { reason: message.refused } satisfies PromptBlockedEvent });
    return REFUSED;
  }
  if (message.before.length) await agent.store.appendMessages(message.before);
  return ctx.defaultRun(message.input);
}

/**
 * Before the agent may finish: the checks, if the turn changed files, then
 * what it was asked to hand over, what it didn't commit in a sandbox, and the
 * Stop hooks. Each can send it back to work, a bounded number of times, and what it does then is checked too.
 */
async function finish(first: unknown, run: RunContext, ctx: AgentHandlerContext): Promise<unknown> {
  const planning = run.mode === "plan";
  const plan = planning ? undefined : verifyPlan(run.config);
  const results = planning ? undefined : await run.results();
  const rounds = results && new ResultRounds(results, run.changes, run.emit);
  const commits = planning || !run.ws.sandboxed ? undefined : new Uncommitted(run.ws, run.changes);
  // Mitt's notes are its own, not the person's: what looks for the person's
  // request (compaction, auto mode's reviewer) passes over them.
  const again = (message: string) => ctx.defaultRun(message, { from: "host" });
  let hooked = 0;
  /** What the agent is sent back with, or undefined when it may finish. */
  const unfinished = async (): Promise<string | undefined> => {
    const missing = await rounds?.next(ctx.signal);
    if (missing) return mittNote("results", missing);
    const left = await commits?.next(ctx.signal);
    if (left) return mittNote("commits", left);
    if (hooked >= STOP_ROUNDS || !run.hooks.handles("Stop")) return undefined;
    const verdict = await stopHooks(run.hooks, { active: hooked > 0 }, ctx.signal);
    if (!verdict.keepWorking) return undefined;
    hooked++;
    return mittNote("hook", verdict.message);
  };

  let result = first;
  for (;;) {
    if (plan && run.changes.any) {
      result = await verifyTurn(result, { place: run.ws, plan, changes: run.changes, signal: ctx.signal, emit: run.emit, again, baseline: run.baseline });
    }
    const note = await unfinished();
    if (note === undefined) return result;
    run.changes.reset();
    result = await again(note);
  }
}
