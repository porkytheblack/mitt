import type { FoundryRuntime } from "glove-foundry";

/** A turn looks for what it was sent several times a second; one that ends meanwhile never says that it has it. */
const LONGEST = 2_000;

/** Resolves once a running turn has an event, or when that takes too long. Called before the event is sent. */
export function arrival(runtime: FoundryRuntime, eventId: string): Promise<void> {
  return new Promise((resolve) => {
    const over = () => {
      clearTimeout(timer);
      unsubscribe();
      resolve();
    };
    const timer = setTimeout(over, LONGEST);
    const unsubscribe = runtime.observability.subscribe(({ type, data }) => {
      if (type === "agent.event_received" && (data as { id?: string }).id === eventId) over();
    });
  });
}
