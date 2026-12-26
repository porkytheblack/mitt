import { InvalidRequestError } from "./errors.js";

/** The params of a plugin's method, which come from outside: anything may be in them. */
export function paramsOf(method: string, params: unknown): Readonly<Record<string, unknown>> {
  if (typeof params !== "object" || params === null || Array.isArray(params)) throw new InvalidRequestError(`${method} takes an object.`);
  return params as Readonly<Record<string, unknown>>;
}

/** A thread's id. Folders are named by it, so it holds nothing that means something in a path. */
export function threadIdOf(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) throw new InvalidRequestError('"threadId" must be the id of a thread.');
  return value;
}
