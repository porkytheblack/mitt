import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { InvalidRequestError } from "./errors.js";

/** What a handler returns is the answer, as JSON, unless it has answered itself. */
export type Handler = (request: IncomingMessage, params: Readonly<Record<string, string>>, signal: AbortSignal, response: ServerResponse) => Promise<unknown>;

/** Returned by a handler that has answered itself. */
export const ANSWERED = Symbol("answered");

export interface Route {
  readonly method: string;
  readonly pattern: RegExp;
  readonly keys: ReadonlyArray<string>;
  readonly handle: Handler;
}

/** A route such as `/daemon/threads/:id/runs`, whose handler is given what stands at `:id`. */
export function route(method: string, path: string, handle: Handler): Route {
  const keys: string[] = [];
  const pattern = new RegExp(`^${path.replace(/:(\w+)/g, (_match, key: string) => (keys.push(key), "([^/]+)"))}$`);
  return { method, pattern, keys, handle };
}

/** What a path gives a route for its keys, or undefined when it is another route's. */
export function paramsFor({ pattern, keys }: Route, path: string): Readonly<Record<string, string>> | undefined {
  const match = pattern.exec(path);
  return match ? Object.fromEntries(keys.map((key, index) => [key, decoded(match[index + 1]!)])) : undefined;
}

function decoded(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    throw new InvalidRequestError(`"${part}" in the path isn't encoded as a path should be.`);
  }
}

export interface Target {
  readonly path: string;
  readonly query: URLSearchParams;
}

/**
 * What a request asks for, as it was sent. It is split as text and never
 * resolved as an address: `//elsewhere/x` is a path like any other, and must
 * not name a host.
 */
export function targetOf(request: IncomingMessage): Target {
  const sent = request.url ?? "/";
  const end = sent.indexOf("?");
  return end < 0 ? { path: sent, query: new URLSearchParams() } : { path: sent.slice(0, end), query: new URLSearchParams(sent.slice(end + 1)) };
}

/** Whether what a request asks for can only be a path. To whoever resolves it, `//elsewhere/x` is another host, and so is `/\\elsewhere/x`. */
export const isPath = (sent: string): boolean => /^\/(?![/\\])/.test(sent);

/** Whether a request brings the daemon's token. */
export function authorized(request: IncomingMessage, token: string): boolean {
  const header = request.headers.authorization ?? "";
  if (!header.startsWith("Bearer ")) return false;
  const given = Buffer.from(header.slice(7));
  const expected = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** One value of a request's query. */
export const queried = (request: IncomingMessage, name: string): string | undefined => targetOf(request).query.get(name) ?? undefined;

/** The most a request's body may hold, unless its route takes more. */
const MAX_BODY = 1024 * 1024;

/** A request's body: a JSON object, or an empty one when it has none. */
export async function bodyOf(request: IncomingMessage, most = MAX_BODY): Promise<Readonly<Record<string, unknown>>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > most) throw new InvalidRequestError(`The request body is too large: at most ${Math.round(most / 1024 / 1024)} MB.`);
    chunks.push(chunk as Buffer);
  }
  if (size === 0) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new InvalidRequestError("The request body isn't JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new InvalidRequestError("The request body must be a JSON object.");
  return parsed as Readonly<Record<string, unknown>>;
}

/** A text the body must have. */
export function textOf(body: Readonly<Record<string, unknown>>, key: string): string {
  const value = body[key];
  if (typeof value !== "string" || !value) throw new InvalidRequestError(`${key} is required.`);
  return value;
}

/** A choice the body may make, given on if it does. Anything but true or false is refused: a rule somebody meant to set must not be passed over. */
export function flagOf<Name extends string>(body: Readonly<Record<string, unknown>>, name: Name): { readonly [name in Name]?: true } {
  const value = body[name];
  if (value !== undefined && typeof value !== "boolean") throw new InvalidRequestError(`${name} must be true or false.`);
  return (value ? { [name]: true } : {}) as { readonly [name in Name]?: true };
}

export function optionalTextOf(body: Readonly<Record<string, unknown>>, key: string): string | undefined {
  return body[key] === undefined ? undefined : textOf(body, key);
}
