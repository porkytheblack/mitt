import { markRetriedByTransport } from "glove-core";
import { accessToken } from "./accounts.js";
import { API, USAGE_PAGE } from "./openai.js";

/** The person used up what their plan has, or what they let Mitt have of it. */
export const LIMIT_REACHED = "subscription_sharing_usage_limit_exceeded";

/** What to do about codes that are the person's to do something about. OpenAI's own words serve for the rest. */
const IN_WORDS: Readonly<Record<string, string>> = {
  [LIMIT_REACHED]: `Usage limit reached: your ChatGPT plan, or what you let Mitt use of it, is used up for now. See ${USAGE_PAGE}, or choose another model.`,
  subscription_sharing_user_not_eligible: "OpenAI doesn't let this ChatGPT account use its plan in other apps. Its workspace may not allow it. Choose another account, or another model.",
  subscription_sharing_invalid_user: "OpenAI didn't take your ChatGPT sign-in. Sign in again in Mitt's settings, under Models, or run `mitt config sign-in chatgpt`.",
};

/** The status that a code stands for where it comes without one, in the middle of an answer. The rest is left to whoever asked. */
const STATUS: Readonly<Record<string, number>> = {
  [LIMIT_REACHED]: 429,
  rate_limit_exceeded: 429,
  server_error: 500,
  server_is_overloaded: 503,
  slow_down: 503,
  subscription_sharing_usage_unavailable: 503,
  subscription_sharing_user_unavailable: 503,
};

/** OpenAI wouldn't answer, or broke off. */
export class ChatGptError extends Error {
  constructor(message: string, readonly code?: string, readonly status?: number, readonly headers?: Headers) {
    super(message);
  }
}

/** What OpenAI says went wrong: `error` is as it comes in an answer of its own, or in the middle of one. */
export function refusalOf(error: unknown, status?: number, headers?: Headers): ChatGptError {
  const { code, type, message, param } = (typeof error === "object" && error !== null ? error : {}) as { code?: unknown; type?: unknown; message?: unknown; param?: unknown };
  const named = [code, type].find((name): name is string => typeof name === "string");
  const request = headers?.get("x-request-id");
  const own = [
    typeof message === "string" && message ? message : typeof error === "string" && error ? error : "It didn't say why.",
    ...(typeof param === "string" ? [`(about ${param})`] : []),
    ...(request ? [`(request ${request})`] : []),
  ].join(" ");
  const words = (named && IN_WORDS[named]) || (status === 401 ? IN_WORDS.subscription_sharing_invalid_user! : `ChatGPT${status ? ` answered ${status}` : " broke off"}: ${own}`);
  const refusal = new ChatGptError(words, named, status ?? (named ? STATUS[named] : undefined), headers);
  // Marked for Glove, which would try a 429 again: this one doesn't pass by itself.
  return named === LIMIT_REACHED ? markRetriedByTransport(refusal) : refusal;
}

/** Asks OpenAI's API on the plan of whoever is signed in. Throws whatever isn't an answer. */
export async function askOpenAi(path: string, { body, signal }: { readonly body?: object; readonly signal?: AbortSignal | undefined } = {}): Promise<Response> {
  const ask = (token: string) =>
    fetch(`${API}${path}`, {
      method: body ? "POST" : "GET",
      headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json", accept: "text/event-stream" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: "error",
      signal: signal ?? null,
    });
  const token = await accessToken();
  let answer = await ask(token);
  if (answer.status === 401) {
    // It may have been ended before its time. One that was renewed for it and is refused too says the sign-in is no good.
    await answer.body?.cancel();
    answer = await ask(await accessToken(token));
  }
  if (answer.ok) return answer;
  const said = await answer.text().catch(() => "");
  let parsed: { error?: unknown; detail?: unknown } = {};
  try {
    parsed = JSON.parse(said) as typeof parsed;
  } catch {
    // A page of some machine on the way, which nobody wants to read.
  }
  throw refusalOf(parsed?.error ?? parsed?.detail, answer.status, answer.headers);
}
