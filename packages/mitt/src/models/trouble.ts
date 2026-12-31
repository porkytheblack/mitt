import { createSocket } from "node:dgram";
import { isTransientModelError } from "glove-core";
import type { ModelTrouble } from "../protocol.js";
import { LIMIT_REACHED } from "./chatgpt/api.js";

/** What the system says when there is no way from this computer to the provider. */
const NO_WAY: ReadonlySet<unknown> = new Set(["ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "ENETDOWN", "EHOSTUNREACH"]);
/** What a provider answers with when it has too much to do, or has had too much of one person's. */
const TOO_MUCH: ReadonlySet<unknown> = new Set([429, 503, 529]);
/** Too much for what was paid, by the token or as a plan, which no wait of Mitt's changes. */
const USED_UP = ["insufficient_quota", LIMIT_REACHED];

/** An address that belongs to nobody (RFC 5737). */
const ANYWHERE = "192.0.2.1";

/**
 * Whether this computer is on a network that leads elsewhere, as far as the
 * system knows. A VPN or a virtual machine keeps an address without one, so it
 * is asked for a way: it looks for that when a UDP socket is connected, which
 * sends nothing.
 */
export const isConnected = (): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = createSocket("udp4");
    const end = (connected: boolean) => {
      socket.close();
      resolve(connected);
    };
    socket.once("error", () => end(false));
    socket.connect(53, ANYWHERE, () => end(true));
  });

interface Cause {
  readonly code?: unknown;
  readonly status?: unknown;
  readonly headers?: unknown;
  readonly cause?: unknown;
  readonly errors?: unknown;
}

/** An error and all it came from: a provider's library and `fetch` each put their own around the system's. */
function causesOf(error: unknown, depth = 0): Cause[] {
  if (!error || typeof error !== "object" || depth > 6) return [];
  const { cause, errors } = error as Cause;
  return [error, ...[cause, ...(Array.isArray(errors) ? errors : [])].flatMap((one) => causesOf(one, depth + 1))];
}

/** What kept a request from its answer, if that is something that passes; undefined when the same request would fail again. */
export function troubleOf(error: unknown, connected: boolean): ModelTrouble | undefined {
  const causes = causesOf(error);
  const has = (code: unknown) => causes.some((cause) => cause.code === code);
  if (causes.some(({ code }) => NO_WAY.has(code))) return connected ? "unreachable" : "offline";
  // Nobody listens there, which a provider on this computer may do in a moment.
  if (has("ECONNREFUSED")) return "failing";
  // Asked of an error around this one: a provider's library marks its own as tried again, which it did for two seconds.
  if (USED_UP.some(has) || !isTransientModelError({ cause: error })) return undefined;
  const status = causes.find((cause) => typeof cause.status === "number")?.status;
  // One that answers is there, network or not: it may be on this computer.
  if (status === undefined && !connected) return "offline";
  return TOO_MUCH.has(status) ? "busy" : "failing";
}

/** How long the provider asked to be left alone, in milliseconds, if it did. */
export function askedToWait(error: unknown): number | undefined {
  for (const { headers } of causesOf(error)) {
    if (!(headers instanceof Headers)) continue;
    const seconds = Number(headers.get("retry-after") ?? NaN);
    if (seconds > 0) return seconds * 1_000;
  }
  return undefined;
}
