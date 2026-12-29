import type { ToolResultData } from "glove-core";
import { USER_AGENT, plainText } from "../../project/net.js";
import { guarded } from "../result.js";

/*
 * Asking a service about the web: one HTTP request with the person's key, and
 * what went wrong in words the agent can act on. The services are ones the
 * person chose, not addresses a page can pick, so this is a plain client
 * rather than net.ts's guarded one: an instance on localhost is fine.
 */

export interface ServiceRequest {
  readonly method: "GET" | "POST";
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly signal?: AbortSignal;
}

export interface ServiceResponse {
  readonly status: number;
  readonly body: string;
  /** How long the service wants to be left alone, in seconds, when it says so. */
  readonly retryAfter?: number;
}

/** Sends a request. Tests pass a stub. */
export type Transport = (request: ServiceRequest) => Promise<ServiceResponse>;

/** The usual one. Redirects are not followed: one would carry the key to wherever it points. */
export const httpTransport: Transport = async ({ method, url, headers, body, signal }) => {
  const response = await fetch(url, { method, headers, body, signal, redirect: "manual" });
  const retryAfter = retryAfterOf(response.headers);
  return { status: response.status, body: await response.text(), ...(retryAfter ? { retryAfter } : {}) };
};

/** From `Retry-After`, or from the time at which X counts anew. */
function retryAfterOf(headers: Headers): number | undefined {
  const after = headers.get("retry-after");
  if (after) return secondsOf(/^\d+$/.test(after) ? Number(after) : (Date.parse(after) - Date.now()) / 1000);
  const reset = Number(headers.get("x-rate-limit-reset"));
  return reset ? secondsOf(reset - Date.now() / 1000) : undefined;
}

const secondsOf = (seconds: number): number | undefined => (seconds > 0 ? Math.ceil(seconds) : undefined);

/** Who is asked, and how. */
export interface Service {
  readonly name: string;
  /** The API key, kept out of every message. */
  readonly secret?: string;
  /** What to do about a 401 or 403, when it isn't the key. */
  readonly refusedHint?: string;
  readonly transport: Transport;
}

/** A service that answered with an error, or not at all. */
export class ServiceError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "ServiceError";
  }
}

const TIMEOUT_MS = 20_000;
const SAID_CHARS = 300;
export const CONFIG_FILE = "~/.config/mitt/config.json";

/** The service's answer, read as JSON; undefined when it isn't. Throws a {@link ServiceError} that never contains the key. */
export async function ask(service: Service, request: Omit<ServiceRequest, "signal">, { signal, timeoutMs = TIMEOUT_MS }: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<unknown> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const headers = { Accept: "application/json", "User-Agent": USER_AGENT, ...(request.body ? { "Content-Type": "application/json" } : {}), ...request.headers };
  let response: ServiceResponse;
  try {
    response = await service.transport({ ...request, headers, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  } catch (error) {
    throw new ServiceError(scrub(`${service.name} didn't answer: ${timeout.aborted ? `nothing within ${timeoutMs / 1000} s` : reasonOf(error)}.`, service));
  }
  if (response.status < 200 || response.status > 299) throw new ServiceError(scrub(failure(service, response), service), response.status);
  return parseJson(response.body);
}

function failure(service: Service, { status, body, retryAfter }: ServiceResponse): string {
  const said = saidBy(body);
  const why = reasonFor(status, service);
  return `${service.name} answered with HTTP ${status}${why ? `: ${why}` : ""}.${retryAfter ? ` Try again in ${waitOf(retryAfter)}.` : ""}${said ? ` It said: ${said}` : ""}`;
}

function reasonFor(status: number, { refusedHint }: Service): string | undefined {
  if (status === 401 || status === 403) return refusedHint ?? `the key was refused, or doesn't allow this. The user can check it under Browser and web in the settings, or in ${CONFIG_FILE}`;
  if (status === 402) return "the user's credits there are used up, or a spending limit is reached. Only they can change that";
  if (status === 429) return "it was asked too often, or the plan's quota is used up";
  if (status >= 500) return "it is in trouble itself. Trying again later may work";
  return undefined;
}

const waitOf = (seconds: number): string => (seconds < 90 ? `${seconds} s` : `${Math.ceil(seconds / 60)} minutes`);

/** What an error's body says: its message, wherever the service puts it, or its text. */
function saidBy(body: string): string {
  const parsed = parseJson(body) as Record<string, unknown> | undefined;
  const nested = parsed?.error as Record<string, unknown> | string | undefined;
  const messages = [typeof nested === "object" ? nested?.message : nested, parsed?.detail, parsed?.message, parsed?.title];
  const said = messages.find((message): message is string => typeof message === "string" && message !== "") ?? body;
  return plainText(said).slice(0, SAID_CHARS);
}

/** An error's message with its cause's, which is where fetch puts what actually went wrong. */
function reasonOf(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return error.cause instanceof Error ? `${error.message}: ${error.cause.message}` : error.message;
}

const scrub = (text: string, { secret }: Service): string => (secret ? text.split(secret).join("[key]") : text);

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** `path` under an address that may have a path of its own (https://host/searx/). */
export const under = (base: string, path: string): string => new URL(path, base.endsWith("/") ? base : `${base}/`).href;

/** An answer in a form that isn't the one its service describes. */
export const notUnderstood = ({ name }: Service): ServiceError => new ServiceError(`${name} answered in a form Mitt does not understand.`);

/** Runs a tool that asks a service: its errors become results the model reads, and a stop is said as one. */
export async function asking(run: () => Promise<ToolResultData>, signal: AbortSignal | undefined, stopped = "The user stopped the request."): Promise<ToolResultData> {
  const result = await guarded(run);
  return signal?.aborted ? { status: "aborted", data: null, message: stopped } : result;
}
