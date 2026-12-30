import { USER_AGENT, plainText } from "../../project/net.js";
import { CONFIG_FILE } from "../../tools/web/ask.js";
import { providerName, type AbilityModel } from "../abilities.js";

/*
 * Asking a provider for something that isn't a chat: a picture, a video, a
 * voice, a transcript. One request with the person's key, and what went wrong
 * in words the agent can act on, never with the key in them.
 */

/** The global `fetch`, or a test's. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export interface Asking {
  readonly signal?: AbortSignal | undefined;
  readonly fetch?: Fetch | undefined;
  /** How long to wait before looking again whether something is ready. */
  readonly everyMs?: number | undefined;
}

export interface MediaRequest {
  readonly url: string;
  readonly method?: "GET" | "POST" | "PUT";
  readonly json?: object;
  readonly form?: FormData;
  /** The header that takes the key, at an address where it isn't the provider's usual one. */
  readonly keyIn?: string;
  readonly timeoutMs?: number;
  /** Left out for an address the provider gave: only its own API gets the key. */
  readonly withoutKey?: boolean;
}

const TIMEOUT_MS = 60_000;
const SAID_CHARS = 300;
/** The most a provider may send: a long video in good quality. */
const MOST_BYTES = 512 * 1024 * 1024;

/** How each provider takes the key. */
const keyHeader = ({ provider, apiKey }: AbilityModel): Record<string, string> => {
  if (!apiKey) return {};
  if (provider === "elevenlabs") return { "xi-api-key": apiKey };
  return { authorization: `${provider === "fal" ? "Key" : "Bearer"} ${apiKey}` };
};

/** Sends it, and answers with a response that is one of success. */
export async function send(model: AbilityModel, { url, method, json, form, keyIn, timeoutMs = TIMEOUT_MS, withoutKey }: MediaRequest, { signal, fetch: ask = fetch }: Asking): Promise<Response> {
  const name = providerName(model.provider);
  const timeout = AbortSignal.timeout(timeoutMs);
  const body = form ?? (json && JSON.stringify(json));
  let response: Response;
  try {
    response = await ask(url, {
      method: method ?? (body ? "POST" : "GET"),
      headers: { "user-agent": USER_AGENT, ...(json ? { "content-type": "application/json" } : {}), ...(withoutKey ? {} : keyIn && model.apiKey ? { [keyIn]: model.apiKey } : keyHeader(model)) },
      ...(body ? { body } : {}),
      // Followed, a redirect would carry the key to wherever it points.
      redirect: withoutKey ? "follow" : "manual",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (error) {
    signal?.throwIfAborted();
    throw new Error(scrub(`${name} didn't answer: ${timeout.aborted ? `nothing within ${Math.round(timeoutMs / 1000)} s` : reasonOf(error)}.`, model), { cause: error });
  }
  if (response.ok) return response;
  // Where something made is kept elsewhere, it is got there without the key.
  const elsewhere = response.status >= 300 && response.status < 400 && !body && !withoutKey ? response.headers.get("location") : null;
  if (elsewhere) return send(model, { url: new URL(elsewhere, url).href, timeoutMs, withoutKey: true }, { signal, fetch: ask });
  throw new Error(scrub(failure(name, response.status, model, await response.text().catch(() => "")), model));
}

function failure(name: string, status: number, { id }: AbilityModel, body: string): string {
  const said = saidBy(body);
  const why = reasonFor(status, id);
  return `${name} answered with HTTP ${status}${why ? `: ${why}` : ""}.${said ? ` It said: ${said}` : ""}`;
}

function reasonFor(status: number, id: string): string | undefined {
  if (status === 401 || status === 403) return `the key was refused, or doesn't allow this. The user can check it under Models in the settings, or in ${CONFIG_FILE}`;
  if (status === 402) return "the user's credits there are used up, or a spending limit is reached. Only they can change that";
  if (status === 404) return `it may not have the model ${id} any more. The user can choose another under Models in the settings`;
  if (status === 429) return "it was asked too often, or the plan's quota is used up";
  if (status >= 500) return "it is in trouble itself. Trying again later may work";
  return undefined;
}

/** What an error's body says, wherever the provider puts it. */
function saidBy(body: string): string {
  let said: unknown = body;
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    const { error, detail, message } = parsed;
    said = messageIn(error) ?? messageIn(detail) ?? message ?? body;
  } catch {
    // It is text already.
  }
  return plainText(typeof said === "string" ? said : JSON.stringify(said)).slice(0, SAID_CHARS);
}

const messageIn = (value: unknown): string | undefined => {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map((one) => (one as { msg?: unknown })?.msg).filter((msg) => typeof msg === "string").join("; ") || undefined;
  const message = (value as { message?: unknown } | null | undefined)?.message;
  return typeof message === "string" ? message : undefined;
};

const reasonOf = (error: unknown): string => {
  if (!(error instanceof Error)) return String(error);
  return error.cause instanceof Error ? `${error.message}: ${error.cause.message}` : error.message;
};

const scrub = (text: string, { apiKey }: AbilityModel): string => (apiKey ? text.split(apiKey).join("[key]") : text);

/** The answer as JSON. */
export async function sendForJson<T>(model: AbilityModel, request: MediaRequest, asking: Asking): Promise<T> {
  const response = await send(model, request, asking);
  try {
    return (await response.json()) as T;
  } catch (error) {
    asking.signal?.throwIfAborted();
    throw notUnderstood(model, error);
  }
}

export const notUnderstood = ({ provider }: AbilityModel, cause?: unknown): Error => new Error(`${providerName(provider)} answered in a form Mitt does not understand.`, { cause });

/** Something that was made. */
export interface Made {
  readonly bytes: Buffer;
  /** Its media type, as far as the provider says. */
  readonly type?: string;
  /** US dollars, where the provider says. */
  readonly cost?: number;
}

/** What is at an address, or in a `data:` one. */
export async function fetchMade(model: AbilityModel, address: string, asking: Asking, { withKey = false } = {}): Promise<Made> {
  const inline = /^data:([^;,]*)[^,]*;base64,(.*)$/s.exec(address);
  if (inline) return { bytes: Buffer.from(inline[2]!, "base64"), ...(inline[1] ? { type: inline[1] } : {}) };
  // A provider on this computer answers over http, and any other over https.
  if (!address.startsWith("https://") && !(address.startsWith("http://") && model.baseURL.startsWith("http://"))) throw notUnderstood(model);
  return madeOf(await send(model, { url: address, timeoutMs: 10 * 60_000, withoutKey: !withKey }, asking));
}

export async function madeOf(response: Response): Promise<Made> {
  const announced = Number(response.headers.get("content-length") ?? 0);
  if (announced > MOST_BYTES) throw new Error(`What came is ${Math.round(announced / 1024 / 1024)} MB, more than Mitt takes.`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length) throw new Error("What came was empty.");
  const type = response.headers.get("content-type")?.split(";")[0]?.trim();
  return { bytes, ...(type ? { type } : {}) };
}

/** Asks again and again whether something is ready. */
export async function untilReady<T>(look: () => Promise<T | undefined>, { signal, everyMs = 3_000 }: Asking, { atMostMs, what }: { readonly atMostMs: number; readonly what: string }): Promise<T> {
  const until = Date.now() + atMostMs;
  for (;;) {
    const found = await look();
    if (found !== undefined) return found;
    if (Date.now() > until) throw new Error(`${what} wasn't ready after ${Math.round(atMostMs / 60_000)} minutes, and Mitt stopped waiting.`);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", stop);
        resolve();
      }, everyMs);
      const stop = (): void => {
        clearTimeout(timer);
        reject(signal!.reason as Error);
      };
      if (signal?.aborted) stop();
      else signal?.addEventListener("abort", stop, { once: true });
    });
  }
}

/** A picture that goes with a request. */
export interface Picture {
  readonly bytes: Uint8Array;
  readonly type: string;
}

export const dataUrl = ({ bytes, type }: Picture): string => `data:${type};base64,${Buffer.from(bytes).toString("base64")}`;

/** How a picture or a video lies. */
export type Shape = "square" | "wide" | "tall";
export const RATIO: Readonly<Record<Shape, string>> = { square: "1:1", wide: "16:9", tall: "9:16" };
