import type { Thinking } from "../project/config.js";
import { MODEL_SETTING, THINKING_SETTING } from "../protocol.js";

/*
 * Clients use this too, so nothing an agent runs on is loaded with it.
 */

/** What was chosen for one session, if anything: its model and how much it thinks. */
export interface SessionChoice {
  readonly model?: string | undefined;
  readonly thinking?: Thinking | undefined;
}

/** A choice as settings of the session. A model comes with how much it thinks: the config's level, when none is said. */
export const asSettings = ({ model, thinking }: SessionChoice = {}): Record<string, unknown> =>
  model === undefined ? {} : { [MODEL_SETTING]: model, [THINKING_SETTING]: thinking ?? null };
