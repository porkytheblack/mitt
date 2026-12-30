import { isTurnSuspended, type IGloveRunnable } from "glove-core";
import type { AgentHandlerContext } from "glove-foundry";
import type { TurnStatus } from "mitt-daemon/client";
import { KIT_PROBLEM_EVENT, PROMPT_BLOCKED_EVENT, mittNote, type KitProblemEvent, type PromptBlockedEvent } from "../../src/protocol.js";
import { takeAgain } from "../../src/again.js";
import { isPerson } from "../../src/events.js";
import { admit } from "./admit.js";
import { StopRounds, sessionStartHooks } from "./hooks.js";
import { takeMessages } from "./joining.js";
import { ResultRounds } from "./results.js";
import { runContext, type RunContext } from "./run-context.js";
import { Uncommitted } from "./sandbox.js";
import { OpenTasks } from "./task-list.js";
import { verifyPlan, verifyTurn } from "./verify.js";

/**
 * One turn of Mitt. The daemon has heard of it (see run-context.ts), and
 * snapshot the files so that it can be undone. The person's message goes
 * past their hooks, the agent works, and before it may finish Mitt checks
 * the work, looks whether everything that was asked for is handed over (and,
 * in a sandbox, committed) and the task list is done, and asks the Stop
 * hooks. The daemon hears how the turn ended, even when it failed or stopped
 * to wait for an approval.
 */
export async function mittRun(agent: IGloveRunnable, ctx: AgentHandlerContext): Promise<unknown> {
  const run = await runContext(ctx);
  takeAgain(ctx);
  if (beginsTurn(ctx)) {
    sayKitProblem(run);
    // How the checks stand before it, found while the agent reads.
    run.baseline.start(run.mode === "plan" ? undefined : verifyPlan(run.config), ctx.signal);
  }
  const tasks = new OpenTasks(agent.store, run.changes);
  tasks.follow(agent);
  let status: TurnStatus = "failed";
  try {
    const first = await begin(agent, run, ctx);
    const result = first === REFUSED ? null : await finish(first, tasks, run, ctx);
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

/** What may send the agent back to work before its turn ends: `next` says with what, or nothing when it may finish. Each does so a bounded number of times. */
interface Rounds {
  next(signal: AbortSignal): Promise<string | undefined>;
}

/**
 * Before the agent may finish: the checks, if the turn changed files, then
 * what it was asked to hand over, what it didn't commit in a sandbox, what is
 * open on its task list, and the Stop hooks. What it does when one of them
 * sends it back is checked too.
 */
async function finish(first: unknown, tasks: OpenTasks, run: RunContext, ctx: AgentHandlerContext): Promise<unknown> {
  const planning = run.mode === "plan";
  const plan = planning ? undefined : verifyPlan(run.config);
  const results = planning ? undefined : await run.results();
  /** By the kind of the note it goes back with. A plan has nothing to show for itself yet. */
  const rounds: Readonly<Record<string, Rounds | undefined>> = {
    ...(planning ? {} : {
      results: results && new ResultRounds(results, run.changes, run.emit),
      commits: run.ws.sandboxed ? new Uncommitted(run.ws, run.changes) : undefined,
      tasks,
    }),
    hook: new StopRounds(run.hooks),
  };
  // Mitt's notes are its own, not the person's: what looks for the person's
  // request (compaction, auto mode's reviewer) passes over them.
  const again = (message: string) => ctx.defaultRun(message, { from: "host" });
  /** What the agent is sent back with, or undefined when it may finish. */
  const unfinished = async (): Promise<string | undefined> => {
    for (const [kind, round] of Object.entries(rounds)) {
      const note = await round?.next(ctx.signal);
      if (note !== undefined) return mittNote(kind, note);
    }
    return undefined;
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
