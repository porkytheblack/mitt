import { randomUUID } from "node:crypto";
import { request } from "node:http";
import { InvalidRequestError, NotFoundError, type AppCall, type AppMethod } from "mitt-daemon";
import { z } from "zod";
import { readUserConfig, type MittConfig } from "../../project/config.js";
import { VOICE_SERVICE_IDS } from "../../project/voice-config.js";
import { CALL_BEGINS_SOURCE, CALL_EVENT, PARTNER, VOICE, WORD_SOURCE } from "../../protocol.js";
import { beginCall, callLog, callOn, callsFrom, isGoing, type CallLog, type CallOn, type CallRecord } from "../../voice/calls.js";
import { END_PATH, SECRET_HEADER } from "../../voice/line.js";
import { askedNews, overNews } from "../../voice/report.js";
import { VOICE_SERVICES, isStandIn, serviceOf, voiceService, whyNoCall } from "../../voice/service.js";
import { nameOfVoice, voicesOf } from "../../voice/voices.js";
import { paramsOf, readable } from "./params.js";

const id = z.string().min(1).max(200);
const Call = z.strictObject({ id });
const Thread = z.strictObject({ threadId: id });
const Ask = z.strictObject({ id, ask: z.string().min(1).max(100), text: z.string().trim().min(1).max(8_000) });
const Word = z.strictObject({ threadId: id, word: z.string().min(1).max(200), text: z.string().trim().min(1).max(8_000) });
const Voices = z.strictObject({ service: z.enum(VOICE_SERVICE_IDS), query: z.string().trim().max(100).optional() });

async function logOf(call: string): Promise<CallLog> {
  const log = await callLog(call);
  if (!log) throw new NotFoundError("There is no such call.");
  return log;
}

/** The call that is on. One whose run went without a word, with the daemon or by itself, is seen to its end first. */
async function onNow(app: AppCall): Promise<CallOn | undefined> {
  const on = await callOn();
  if (!on || isGoing(on)) return on;
  await (await callLog(on.id))?.end("failed", { problem: "The call broke off." });
  await tellOver(on.id, app);
  return undefined;
}

/** Tells the clients that a call is over, and the person's own agent how it went. That one hears it once, however often this is done. */
async function tellOver(call: string, { standing, emit }: AppCall): Promise<void> {
  const record = await (await logOf(call)).read();
  emit(callEvent(record, "ended"));
  const news = overNews(record);
  if (news) await standing.tell(PARTNER, news, record.threadId);
}

const callEvent = ({ id, threadId }: Pick<CallRecord, "id" | "threadId">, phase: "started" | "ended") => ({ type: CALL_EVENT, conversationId: threadId, data: { id, phase } });

/** One of the conversations with the person's own agent, where a call can come from. */
async function requireConversation(threadId: string, { standing }: AppCall): Promise<void> {
  const { threads } = await standing.get(PARTNER);
  if (!threads.some((thread) => thread.id === threadId)) throw new NotFoundError("There is no such conversation.");
}

/** Whom the person would talk with now, and whether they can. */
async function shownService(config: MittConfig) {
  const problem = whyNoCall(config);
  const service = voiceService(config);
  const named = service?.id ?? config.voice?.use;
  return {
    ready: problem === undefined,
    ...(problem === undefined ? {} : { problem }),
    ...(named ? { service: named } : {}),
    ...(service?.voice ? { voice: { id: service.voice, name: (await nameOfVoice(service).catch(() => undefined)) ?? service.voice } } : isStandIn(config) ? { voice: { id: "demo", name: "Demo" } } : {}),
  };
}

let lastStart: Promise<unknown> = Promise.resolve();

async function startFrom(threadId: string, app: AppCall) {
  if (await onNow(app)) throw new InvalidRequestError("You are on a call already.");
  const call = await beginCall({ id: await app.standing.begin(VOICE), threadId });
  // Foundry keeps it until a run has seen the call to its end: one that is cut off is begun again, and tells what was said.
  await app.standing.tell(VOICE, { id: randomUUID(), source: CALL_BEGINS_SOURCE, content: "The user calls." }, call.id);
  app.emit(callEvent(call, "started"));
  return { id: call.id, threadId, path: `/voice/${call.id}` };
}

/** Talking with the person's own agent. */
export const voiceMethods: Readonly<Record<string, AppMethod>> = {
  /** Whether the person can call, with whom, and the call that is on. */
  "voice.get": async (_params, app) => {
    const [on, service] = await Promise.all([onNow(app), readUserConfig().then(shownService)]);
    return { ...service, ...(on ? { call: { id: on.id, threadId: on.threadId } } : {}) };
  },
  /** The voices of a service, at most 50, those that go by `query` when it is given. */
  "voice.voices": async (params, { signal }) => {
    const { service: wanted, query } = paramsOf(Voices, params);
    const service = serviceOf(await readUserConfig(), wanted);
    if (!service) throw new InvalidRequestError(`${VOICE_SERVICES[wanted].name} has no key yet.`);
    return readable(() => voicesOf(service, query, signal));
  },
  /** Begins a call from a conversation: `{ threadId }`. It is a thread of its own, whose id is the call's. */
  "voice.start": async (params, app) => {
    const { threadId } = paramsOf(Thread, params);
    await requireConversation(threadId, app);
    const problem = whyNoCall(await readUserConfig());
    if (problem) throw new InvalidRequestError(problem);
    // Two pages may ask at once, and there is one call at a time.
    const starting = lastStart.then(() => startFrom(threadId, app));
    lastStart = starting.catch(() => undefined);
    return starting;
  },
  "voice.end": async (params) => {
    const call = paramsOf(Call, params).id;
    const log = await logOf(call);
    const on = await callOn();
    // One that isn't open yet finds that it is over as it begins.
    if (on?.id === call) await (on.open ? hangUp(on.open) : log.end("ended"));
    return {};
  },
  /** The calls begun from a conversation, the oldest first, with what was said. */
  "voice.calls": async (params) => ({
    calls: (await callsFrom(paramsOf(Thread, params).threadId)).map(({ id, startedAt, endedAt, endedBecause, lines }) => ({ id, startedAt, ...(endedAt ? { endedAt, endedBecause } : {}), lines })),
  }),

  // ── For the agents ───────────────────────────────────────────────────────

  /** The call passes something on to the person's own agent. */
  "voice.ask": async (params, { standing }) => {
    const { id: call, ...asked } = paramsOf(Ask, params);
    const { threadId, lines } = await (await logOf(call)).read();
    await standing.tell(PARTNER, askedNews(call, asked, lines), threadId);
    return {};
  },
  /** The person's own agent put something before them. While they are on a call from that conversation, it is told there too. */
  "voice.word": async (params, { standing }) => {
    const { threadId, word, text } = paramsOf(Word, params);
    const on = await callOn();
    const isTold = on !== undefined && on.threadId === threadId && isGoing(on);
    // It waits for the call's run: after that, nothing begins one for it.
    if (isTold) await standing.tell(VOICE, { id: word, source: WORD_SOURCE, content: text, canWait: true }, on.id);
    return { told: isTold };
  },
  /** The run of a call is done with it. */
  "voice.over": async (params, app) => {
    await tellOver(paramsOf(Call, params).id, app);
    return {};
  },
};

/** Has a call end itself. One that is gone has ended. */
const hangUp = ({ port, secret }: NonNullable<CallOn["open"]>): Promise<void> =>
  new Promise((resolve) => {
    const asked = request({ host: "127.0.0.1", port, path: END_PATH, method: "POST", headers: { [SECRET_HEADER]: secret }, timeout: 3_000 }, (answer) => {
      answer.resume();
      resolve();
    });
    asked.on("timeout", () => asked.destroy());
    asked.on("error", () => resolve());
    asked.end();
  });
