import { InvalidRequestError, type AppCall } from "mitt-daemon";
import { z } from "zod";
import { openScope, type Scope } from "../../setup/scope.js";

/** What a client sent, checked. What doesn't fit is the client's to put right (HTTP 400). */
export function paramsOf<S extends z.ZodType>(schema: S, params: unknown): z.output<S> {
  const parsed = schema.safeParse(params ?? {});
  if (!parsed.success) throw new InvalidRequestError(z.prettifyError(parsed.error));
  return parsed.data;
}

/** What is wrong with the person's config, or with a change to it, is theirs to read and put right (HTTP 400). */
export async function readable<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw new InvalidRequestError(error instanceof Error ? error.message : String(error));
  }
}

/** Fields a method takes, with the project it is about. Without one, it is about the person's own setup. */
export const scoped = <F extends z.ZodRawShape>(fields: F) => z.object({ projectId: z.string().min(1).nullish(), ...fields }).strict();

export const scopeOf = (call: AppCall, projectId: string | null | undefined): Promise<Scope> => openScope(call, projectId ?? undefined);
