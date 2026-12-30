import { basename } from "node:path";
import type { Output } from "mitt-daemon/plugins/outputs";
import { z } from "zod";

/** A result of a session that another goes on from. */
export const FromResult = z.strictObject({
  session: z.string().min(1).describe("The session that handed it over, by its id"),
  result: z.string().min(1).describe("The result, by its name"),
  version: z.number().int().min(1).optional().describe("Default: the latest"),
});
export type FromResult = z.output<typeof FromResult>;

/** The most of them that go with one message. */
export const MOST_FROM = 20;
export const FromResults = z.array(FromResult).min(1).max(MOST_FROM);

/** By its name or id, else by what else it may be called: its title, its name without the folder, or a folder's own name, which is kept as a zip. */
export function resultCalled(called: string, outputs: ReadonlyArray<Output>): Output | undefined {
  const wanted = called.toLowerCase();
  return outputs.find(({ name, id }) => name === called || id === called) ?? outputs.find(({ name, title, entries }) => [name, title, basename(name), ...(entries ? [basename(name, ".zip")] : [])].some((one) => one?.toLowerCase() === wanted));
}
