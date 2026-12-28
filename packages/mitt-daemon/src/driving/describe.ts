import type { EventFilter, FoundryApproval, FoundryEvent, FoundryResult, FoundryRuntime } from "glove-foundry";
import type { ProjectInstance, DaemonApp } from "../app.js";
import type { RunRecord } from "../history/index.js";
import type { Instances } from "../instances.js";
import type { PluginHost } from "../plugin-host.js";
import type { Thread } from "../threads.js";
import { doingOf } from "./doing.js";
import type { Look } from "./look.js";
import type { ApprovalNote, ThreadState } from "./state.js";
import { lastWords } from "./words.js";

export interface Describing {
  readonly app: DaemonApp;
  readonly runtime: FoundryRuntime;
  readonly instances: Instances;
  readonly plugins: PluginHost;
}

/** All there is to say of a thread to whoever drives it, from a look at it. */
export async function describe(services: Describing, instance: ProjectInstance, thread: Thread, { state, run, approvals }: Look): Promise<ThreadState> {
  const { app, runtime, instances, plugins } = services;
  const [reply, notes, kept, trust] = await Promise.all([
    run && state !== "working" ? replyOf(runtime, thread, run) : undefined,
    Promise.all(approvals.map((approval) => noteOn(services, approval, instance, thread))),
    plugins.threadState(thread.id),
    // A project whose files can't be read says so where the person looks after it, not to whoever waits for a thread.
    instances.trust(instance).catch(() => []),
  ]);
  const doing = run && state === "working" ? doingOf(reported(runtime, run, "tool")) : undefined;
  const notices = run && state !== "working" ? app.aboutTurn?.([...reported(runtime, run, "system"), ...reported(runtime, run, "model")]) : undefined;
  const untrusted = trust
    .filter(({ allowed, onlyHere }) => !allowed && !(onlyHere && thread.workspace.elsewhere))
    .map(({ kind, title, detail, source }) => ({ kind, title, detail, source }));
  return {
    ...kept,
    instanceId: instance.id,
    threadId: thread.id,
    ...(thread.title ? { title: thread.title } : {}),
    root: thread.workspace.root,
    state,
    ...(run ? { run: { id: run.id, startedAt: run.startedAt ?? run.createdAt, ...(run.completedAt ? { finishedAt: run.completedAt } : {}) } } : {}),
    ...(reply ? { reply } : {}),
    ...(state === "failed" && run?.error ? { error: run.error } : {}),
    ...(notices?.length ? { notices } : {}),
    ...(doing ? { doing } : {}),
    approvals: approvals.map(({ id, runId, toolCallUid, toolName, toolInput, requestedAt }, index) => ({
      id,
      runId,
      ...(toolCallUid ? { callUid: toolCallUid } : {}),
      tool: toolName,
      input: toolInput,
      since: requestedAt,
      ...notes[index],
    })),
    ...(untrusted.length ? { untrusted } : {}),
  };
}

/** What a turn reported of one kind, oldest first. The model's stream is a kind of its own: with the rest it would push that past Foundry's limit on a listing. */
const reported = (runtime: FoundryRuntime, { id }: RunRecord, category: NonNullable<EventFilter["category"]>): FoundryEvent[] =>
  runtime.observability.list({ runId: id, category, limit: 5_000 });

/**
 * What the app says of a call that waits. When it can't say whether the call
 * is only the person's to allow, it is.
 */
export async function noteOn({ app, runtime }: Pick<Describing, "app" | "runtime">, approval: FoundryApproval, instance: ProjectInstance, thread: Thread): Promise<ApprovalNote> {
  if (!app.aboutApproval) return {};
  try {
    return await app.aboutApproval(approval, { instance, thread, events: runtime.observability.list({ runId: approval.runId, limit: 5_000 }) });
  } catch (error) {
    return { reserved: true, reason: `${app.name} couldn't tell whose it is to allow (${error instanceof Error ? error.message : String(error)})` };
  }
}

/** Enough of a transcript to hold what was said last, whatever tools were used after it. */
const LAST_MESSAGES = 200;

async function replyOf(runtime: FoundryRuntime, { id, instanceId }: Thread, run: RunRecord): Promise<string | undefined> {
  // One whose agent never began has said nothing: the transcript ends with the turn before it.
  const course = new Set(reported(runtime, run, "run").map(({ type }) => type));
  if (course.has("run.dispatched") && !course.has("agent.turn_start")) return undefined;
  const { messages, persisted } = await runtime.conversationTranscript(instanceId, id, { limit: LAST_MESSAGES });
  if (persisted) return lastWords(messages);
  // An app that keeps no transcripts: what the run gave back, for as long as Foundry has it.
  const { value } = ((await runtime.getRun(run.id))?.output ?? {}) as Partial<FoundryResult>;
  return typeof value === "string" ? value : undefined;
}
