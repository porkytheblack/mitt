/*
 * Mitt's tests drive the real clients with a scripted model (see
 * demo-scripts.ts): with MITT_DEMO=1, and only then.
 */

/** The script a client's messages ask for in their context: MITT_DEMO_SCRIPT. */
export function demoContext(): { demo?: string } {
  const demo = demoOf();
  return demo ? { demo } : {};
}

/** The script a run goes by: the one its message asks for, else the daemon's, for a run that no client's message began. */
export function demoOf(context?: Readonly<Record<string, unknown>>): string | undefined {
  if (process.env.MITT_DEMO !== "1") return undefined;
  return typeof context?.demo === "string" ? context.demo : process.env.MITT_DEMO_SCRIPT || undefined;
}
