import { EventEmitter } from "eventemitter3";
import type { AgentAssemblyContext } from "glove-foundry";
import { hostingDaemon, type DaemonClient, type ThreadSummary } from "mitt-daemon/client";
import { memoryOf, remembered, type Remembered } from "../../src/partner/memory.js";
import { preferencesOf, type PartnerPreferences } from "../../src/partner/preferences.js";
import { readUserConfig, type MittConfig } from "../../src/project/config.js";
import { languageOf, type Language } from "../../src/project/language.js";
import { makeRedactor, secretValues, type Redactor } from "../../src/project/redact.js";
import { PARTNER, isArchived } from "../../src/protocol.js";
import { FileStore } from "../../src/state/file-store.js";
import { daemonHome, scratchDir } from "../../src/state/paths.js";
import { callLog, type CallLog, type CallRecord } from "../../src/voice/calls.js";
import { lastSaid, type SaidBefore } from "../../src/voice/said.js";

/** What one call is held with. */
export interface CallContext {
  readonly log: CallLog;
  /** The call as it was when the run began. */
  readonly call: CallRecord;
  readonly config: MittConfig;
  /** What they are spoken to in. */
  readonly language: Language;
  /** Takes the person's keys out of what comes from outside. */
  readonly redact: Redactor;
  readonly daemon: DaemonClient;
  /** What the person's own agent goes by: on a call it is the same one, for them. */
  readonly preferences: PartnerPreferences;
  readonly memory: ReadonlyArray<Remembered>;
  /** What was said last in the conversation it was begun from. */
  readonly before: ReadonlyArray<SaidBefore>;
  readonly sessions: ReadonlyArray<ThreadSummary>;
  /** What the tools do to the call. */
  readonly signals: EventEmitter<CallSignals>;
}

export type CallSignals = {
  /** The agent has said its goodbye. */
  hangUp: [];
  /** Something was passed on to the person's own agent. */
  asked: [text: string];
};

const MOST_SAID = 12;
const MOST_SESSIONS = 8;

const runs = new Map<string, Promise<CallContext>>();

/** The run's context, made once. */
export function callContext(ctx: Pick<AgentAssemblyContext, "runId" | "conversationId">): Promise<CallContext> {
  let found = runs.get(ctx.runId);
  if (!found) {
    found = open(ctx.conversationId);
    runs.set(ctx.runId, found);
  }
  return found;
}

export const forgetCall = (runId: string): void => void runs.delete(runId);

async function open(id: string): Promise<CallContext> {
  const daemon = await hostingDaemon(daemonHome());
  if (!daemon) throw new Error("A call needs Mitt's daemon, and none runs.");
  const log = await callLog(id);
  if (!log) throw new Error("This thread is no call.");
  const call = await log.read();
  const [config, standing, sessions] = await Promise.all([readUserConfig(), daemon.standing(), latestSessions(daemon)]);
  const partner = standing.find(({ id }) => id === PARTNER);
  if (!partner) throw new Error("The daemon doesn't know the person's own agent.");
  const [language, memory, messages, secrets] = await Promise.all([
    languageOf(config),
    memoryOf({ workspaceId: partner.workspaceId, agentId: PARTNER }).then(remembered),
    FileStore.open(call.threadId).then((store) => store.getMessages()),
    secretValues(config, scratchDir(id)),
  ]);
  return {
    log,
    call,
    config,
    language,
    redact: makeRedactor(secrets),
    daemon,
    preferences: preferencesOf(partner),
    memory,
    before: lastSaid(messages, MOST_SAID),
    sessions,
    signals: new EventEmitter<CallSignals>(),
  };
}

/** The projects' latest sessions, those put away left out. */
export const latestSessions = async (daemon: DaemonClient): Promise<ThreadSummary[]> => (await daemon.recentThreads()).filter((session) => !isArchived(session)).slice(0, MOST_SESSIONS);
