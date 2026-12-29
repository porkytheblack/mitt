import { randomUUID } from "node:crypto";
import type { AppMethod, StandingState } from "mitt-daemon";
import { PreferencesChange, asSettings, preferencesOf } from "../../partner/preferences.js";
import { PARTNER, PREFERENCES_SOURCE } from "../../protocol.js";
import { paramsOf } from "./params.js";

/** The agent as its page shows it: where it is spoken to, whether it is busy, and what it goes by. */
const shown = (state: StandingState) => ({ threadId: state.threadId, running: state.running, ...preferencesOf(state) });

/** The person's own agent. */
export const partnerMethods: Readonly<Record<string, AppMethod>> = {
  "partner.get": async (_params, { standing }) => shown(await standing.get(PARTNER)),
  /** Changes what it goes by: `{ name?, person?, timeZone?, brief?, briefOn? }`, each `null` for the default. */
  "partner.set": async (params, { standing }) => {
    const change = asSettings(paramsOf(PreferencesChange, params));
    const state = await standing.configure(PARTNER, () => change);
    // Its schedules are its own to move: it does as it hears of this, without its model.
    await standing.tell(PARTNER, { id: randomUUID(), source: PREFERENCES_SOURCE, content: "The preferences changed." });
    return shown(state);
  },
};
