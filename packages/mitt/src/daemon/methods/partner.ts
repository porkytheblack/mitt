import { randomUUID } from "node:crypto";
import { InvalidRequestError, NotFoundError, type AppCall, type AppMethod, type StandingState } from "mitt-daemon";
import { z } from "zod";
import { runningDaemon } from "../../client/local.js";
import { chooseModel } from "../../models/index.js";
import { conversationsOf } from "../../partner/conversations.js";
import { forget, memoryOf, remembered } from "../../partner/memory.js";
import { MOST_BACK_AND_FORTH, type HeardFrom } from "../../partner/others.js";
import { PreferencesChange, asSettings, preferencesOf } from "../../partner/preferences.js";
import { readUserConfig } from "../../project/config.js";
import { profileCalled } from "../../profiles/store.js";
import { AGENT_SOURCE, APP_NAME, PARTNER, PREFERENCES_SOURCE } from "../../protocol.js";
import { profileNow } from "../../state/profile.js";
import { paramsOf, readable } from "./params.js";

/** The agent as its page shows it: the conversation it is in, all it has, whether it is busy, and what it goes by. */
const shown = async (state: StandingState) => ({ threadId: state.threadId, threads: await conversationsOf(state.threads), running: state.running, ...preferencesOf(state) });

const memoryIn = async ({ standing }: AppCall) => {
  const { id, workspaceId } = await standing.get(PARTNER);
  return memoryOf({ workspaceId, agentId: id });
};

const Entry = z.strictObject({ id: z.string().min(1) });
const Heard = z.strictObject({
  from: z.string().min(1),
  message: z.string().min(1).max(60_000),
  answerTo: z.string().min(1).max(200),
  conversation: z.string().min(1).max(200).optional(),
  count: z.number().int().min(1).max(MOST_BACK_AND_FORTH, "The two have written back and forth long enough: the user has a say first."),
});
const Conversation = z.strictObject({ threadId: z.string().min(1).optional() });

/** The person's own agent. */
export const partnerMethods: Readonly<Record<string, AppMethod>> = {
  "partner.get": async (_params, { standing }) => shown(await standing.get(PARTNER)),
  /** Goes to another conversation with it: `{ threadId? }`, a new one without. */
  "partner.open": async (params, { standing }) => shown(await standing.open(PARTNER, paramsOf(Conversation, params).threadId)),
  /**
   * Changes what it goes by: `{ name?, person?, timeZone?, brief?, briefOn?,
   * model?, thinking?, initiative?, answers?, others?, instructions? }`, each `null`
   * for the default.
   */
  "partner.set": async (params, { standing }) => {
    const change = paramsOf(PreferencesChange, params);
    const { model } = change;
    // One that can't be called would leave it without a word to say.
    if (model) await readable(async () => chooseModel(await readUserConfig(), model));
    const state = await standing.configure(PARTNER, () => asSettings(change));
    // Its schedules are its own to move: it does as it hears of this, without its model.
    await standing.tell(PARTNER, { id: randomUUID(), source: PREFERENCES_SOURCE, content: "The preferences changed." });
    return shown(state);
  },
  /** Tells it what the agent of another profile writes to it: a `Heard` (see partner/others.ts). */
  "partner.hear": async (params, { standing }) => {
    const { from, message, answerTo, conversation, count } = paramsOf(Heard, params);
    const profile = await profileCalled(from);
    if (from === profileNow()) throw new InvalidRequestError("An agent doesn't write to itself.");
    const { threads, ...own } = await standing.get(PARTNER);
    if (!preferencesOf(own).others) throw new InvalidRequestError("This agent takes no messages from other profiles: the user wants it so.");
    const theirs = await runningDaemon(from).then((daemon) => daemon?.standing()).catch(() => undefined);
    const heard: HeardFrom = { profile: from, in: profile.name, name: theirs?.find(({ id }) => id === PARTNER)?.name ?? APP_NAME, answerTo, count };
    await standing.tell(PARTNER, { id: randomUUID(), source: AGENT_SOURCE, content: message, metadata: { ...heard } }, threads.some(({ id }) => id === conversation) ? conversation : undefined);
    return {};
  },
  /** What it remembers of the person, the latest first. */
  "partner.memory": async (_params, call) => remembered(await memoryIn(call)),
  /** Takes one entry out: `{ id }`. Answers with those that are left. */
  "partner.forget": async (params, call) => {
    const { id } = paramsOf(Entry, params);
    const memory = await memoryIn(call);
    if (!(await memory.get(id))) throw new NotFoundError("It doesn't remember that any more.");
    await forget(memory, id);
    return remembered(memory);
  },
};
