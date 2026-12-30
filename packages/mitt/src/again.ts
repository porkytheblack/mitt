import type { AgentHandlerContext } from "glove-foundry";
import { isAgain } from "./events.js";
import { Patience } from "./models/patience.js";
import { AGAIN_NOTE, MODEL_WAIT_EVENT, mittNote, type ModelWaitEvent } from "./protocol.js";

/*
 * "Try again", as the person asks for it with one event: a run that waits for
 * its model tries at once, and when no run is under way the event begins one,
 * which goes on where the last was cut off.
 */

/** What the agent reads when the event begins a run. */
export const GO_ON = mittNote(AGAIN_NOTE, "Your last turn was cut off before it was done, and your user asks you to go on. See how far you got, finish what is left, and don't do again what is done.");

type Emit = (event: { readonly type: string; readonly data: ModelWaitEvent }) => void;

const runs = new Map<string, Patience>();

/** How this run waits for its model. */
export function patienceOf(runId: string, emit: Emit): Patience {
  let patience = runs.get(runId);
  if (!patience) runs.set(runId, (patience = new Patience((data) => emit({ type: MODEL_WAIT_EVENT, data }))));
  return patience;
}

/** From here on the event ends the run's waits. The one that began the run is the agent's to read. */
export function takeAgain({ runId, events = [], onEvent }: Pick<AgentHandlerContext, "runId" | "events" | "onEvent">): void {
  const first = new Set(events.map(({ id }) => id));
  onEvent(
    (handled) => {
      runs.get(runId)?.tryNow();
      handled.ack();
    },
    (event) => isAgain(event) && !first.has(event.id),
  );
}
