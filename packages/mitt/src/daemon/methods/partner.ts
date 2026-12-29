import { randomUUID } from "node:crypto";
import { NotFoundError, type AppCall, type AppMethod, type StandingState } from "mitt-daemon";
import { z } from "zod";
import { chooseModel } from "../../models/index.js";
import { forget, memoryOf, remembered } from "../../partner/memory.js";
import { PreferencesChange, asSettings, preferencesOf } from "../../partner/preferences.js";
import { readUserConfig } from "../../project/config.js";
import { PARTNER, PREFERENCES_SOURCE } from "../../protocol.js";
import { paramsOf, readable } from "./params.js";

/** The agent as its page shows it: where it is spoken to, whether it is busy, and what it goes by. */
const shown = (state: StandingState) => ({ threadId: state.threadId, running: state.running, ...preferencesOf(state) });

const memoryIn = async ({ standing }: AppCall) => {
  const { id, workspaceId } = await standing.get(PARTNER);
  return memoryOf({ workspaceId, agentId: id });
};

const Entry = z.strictObject({ id: z.string().min(1) });

/** The person's own agent. */
export const partnerMethods: Readonly<Record<string, AppMethod>> = {
  "partner.get": async (_params, { standing }) => shown(await standing.get(PARTNER)),
  /**
   * Changes what it goes by: `{ name?, person?, timeZone?, brief?, briefOn?,
   * model?, thinking?, initiative?, answers?, instructions? }`, each `null`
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
