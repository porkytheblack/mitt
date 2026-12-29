/*
 * Foundry keeps every agent instance and conversation it was given. One the
 * person deleted stays in its data as this and nothing more: when it went.
 */

export const REMOVED_NAME = "Removed";

export const removedContext = (): Readonly<Record<string, unknown>> => ({ removed: new Date().toISOString() });

export const isRemoved = (context: Readonly<Record<string, unknown>>): boolean => typeof context.removed === "string";
