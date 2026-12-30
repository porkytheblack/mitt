/*
 * Mitt's tests drive the real clients with a scripted model (see
 * demo-scripts.ts): with MITT_DEMO=1, and only then.
 */

export const isDemo = (): boolean => process.env.MITT_DEMO === "1";

/** The script a client's messages ask for in their context: the one it was itself given in its own, else MITT_DEMO_SCRIPT. */
export function demoContext(own?: Readonly<Record<string, unknown>>): { demo?: string } {
  const demo = demoOf(own);
  return demo ? { demo } : {};
}

/** The script a run goes by: the one its message asks for, else the daemon's, for a run that no client's message began. */
export function demoOf(context?: Readonly<Record<string, unknown>>): string | undefined {
  if (!isDemo()) return undefined;
  return typeof context?.demo === "string" ? context.demo : process.env.MITT_DEMO_SCRIPT || undefined;
}

/** The script of the agent on the phone, where a call leaves the thinking to Mitt. */
export const voiceDemo = (): string | undefined => (isDemo() ? "voice" : undefined);

/** The script of the person's own agent, which has one for all it is asked: the others are for sessions, those it starts too. */
export const partnerDemo = (): string | undefined => (isDemo() ? "partner" : undefined);
