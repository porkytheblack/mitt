import { approvalReviewer, reviewedTools, type ApprovalReviewer } from "glove-classifier/approvals";
import { llmClassifier } from "glove-classifier/llm";
import type { GloveFoldArgs, StoreAdapter } from "glove-core";
import { demoReviewer } from "../../src/models/demo-reviewer.js";
import { demoOf } from "../../src/models/demo.js";
import { mittModel } from "../../src/models/index.js";
import { autoSettings } from "../../src/project/auto-settings.js";
import { personFloor, whyAsked } from "../../src/project/floor.js";
import { redactDeep } from "../../src/project/redact.js";
import { REVIEW_EVENT, type ReviewEvent } from "../../src/protocol.js";
import type { RunContext } from "./run-context.js";

/**
 * Auto mode: a reviewer decides the calls that would ask, in the person's
 * place, and asks them only about what it should. It is a pair of models
 * (glove-classifier's approval reviewer): a quick first look at the call's
 * risk and fit, then a decider that reads the conversation for anything in
 * between. Mitt's floors (credentials, its own config, anything outside the
 * project or that decides what runs, the person's own ask rules) always go to
 * the person, and so does anything the reviewer is unsure of or fails on.
 */

export interface AutoAssembly {
  readonly store: StoreAdapter | null;
  readonly controls: { readonly signal: AbortSignal; emit(event: { type: string; data?: unknown }): void };
  readonly request: { readonly context?: Readonly<Record<string, unknown>> };
}

/** The agent as the reviewer is told of it. What it is set up for is said by its kit, unless the agent may change that. */
const agentOf = ({ kit, catalogue }: RunContext): string =>
  `Mitt, an agent working in one project's files and terminal for the person who started it${catalogue.kit?.origin === "user" ? `, set up for ${kit.kit.title}` : ""}`;

function reviewer(run: RunContext, offline: boolean): ApprovalReviewer {
  const { ws, config, live, uploads } = run;
  // The person's config as this run read it: a change in Settings holds from their next message.
  const settings = autoSettings(config.auto);
  const classifier = offline
    ? demoReviewer()
    : llmClassifier({ model: mittModel(config, undefined, { model: config.auto?.classifier, quick: true }), name: "mitt-review" });
  const decider = offline
    ? undefined
    : llmClassifier({ model: mittModel(config, undefined, { model: config.auto?.decider ?? config.auto?.classifier }), name: "mitt-decide" });
  return approvalReviewer({
    classifier,
    ...(decider ? { decider } : {}),
    agent: agentOf(run),
    // The floors read the person's rules as they are now: one they wrote to be asked holds at once.
    escalateAlways: ({ name, input }) => personFloor({ config: live.current.config, mcp: live.current.mcp, rules: ws.rules, uploads }, name, input),
    // The person's profile and changes to it: how sure, how much risk, and what they always decide.
    confidence: settings.confidence,
    maxRisk: settings.maxRisk,
    escalateKinds: settings.ask,
    // A reasoning model may think before it answers; past this, the person decides.
    timeoutMs: 45_000,
  });
}

/** The tools with auto mode's reviewer in front of every call that would ask. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tools of any input
export function autoTools<T extends GloveFoldArgs<any>>(tools: ReadonlyArray<T>, run: RunContext, ctx: AutoAssembly): T[] {
  const { store, controls } = ctx;
  return reviewedTools(tools, {
    reviewer: reviewer(run, demoOf(ctx.request.context) !== undefined),
    // The reviewer's models may not be the agent's provider: they see what the tools would show, redacted.
    messages: async () => redactDeep(store ? await store.getMessages() : [], run.redact),
    store,
    why: whyAsked,
    signal: controls.signal,
    onReview: (review, call) => {
      const event: ReviewEvent = {
        ...(call.uid ? { uid: call.uid } : {}),
        tool: call.name,
        verdict: review.verdict,
        stage: review.stage,
        reason: review.reason,
        ...(review.risk !== undefined ? { risk: review.risk } : {}),
        ...(review.fits !== undefined ? { fits: review.fits } : {}),
        ...(review.proceed !== undefined ? { proceed: review.proceed } : {}),
        ...(review.kind !== undefined ? { kind: review.kind } : {}),
        durationMs: review.durationMs,
      };
      controls.emit({ type: REVIEW_EVENT, data: event });
    },
  });
}
