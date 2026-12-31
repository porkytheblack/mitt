import type { VoiceService } from "../service.js";
import type { LineStory } from "./sockets.js";

/*
 * What goes wrong with a service, in words for the person, who is on a call
 * and can do something about some of it. Never with the key in them.
 */

type Kind = "refused" | "credit" | "busy" | "unreachable" | "gone";

const TOLD: Readonly<Record<Kind, (name: string, what: string) => string>> = {
  refused: (name) => `${name} refused the key, or it doesn't allow calls. Check it under Models in the settings.`,
  credit: (name) => `Your credit with ${name} is used up, or a limit of your plan is reached.`,
  busy: (name) => `${name} is overloaded right now. Try again in a moment.`,
  unreachable: (name) => `${name} can't be reached. Is there a network?`,
  gone: (name, what) => `${name} doesn't have ${what} for your key. Choose another under Voice in the settings.`,
};

/** What the services call it, in their messages and codes. */
const THEIR_WORDS: ReadonlyArray<readonly [RegExp, Kind]> = [
  [/quota|credit|insufficient|billing|resource_?exhausted|payment/i, "credit"],
  [/auth|api[ _]?key|permission|forbidden|credential|unaccepted_terms/i, "refused"],
  [/not found|invalid_model|unsupported (model|voice)|does not exist|has no voice/i, "gone"],
  [/overload|rate_?limit|concurren|queue_overflow|unavailable|try again/i, "busy"],
];

const byStatus = (status: number): Kind | undefined => ({ 401: "refused", 402: "credit", 403: "refused", 404: "gone", 429: "credit" } as const)[status] ?? (status >= 500 ? "busy" : undefined);

/** What a connection says that never was, or broke. */
const OF_THE_LINE = /ENOTFOUND|ECONN|EAI_AGAIN|ETIMEDOUT|network|fetch failed|timed out|nothing within|socket error|connect failed/i;
const NO_GOODBYE = 1006;

export interface Asked extends Pick<VoiceService, "name"> {
  readonly apiKey?: string | undefined;
  /** What was asked for: `mimo-v2.6-flash`. */
  readonly what?: string;
}

/** An error of a service's, told as what it comes to where that is known, else as the service told it. */
export function inWords({ name, apiKey, what = "this model or voice" }: Asked, error: Error, { status, closed }: LineStory = {}): Error {
  if (error instanceof ServiceError) return error;
  const said = [closed?.reason, error.message, error.cause instanceof Error ? error.cause.message : undefined].filter(Boolean).join(" ");
  const answered = status ?? Number(/\bHTTP (\d{3})\b/.exec(error.message)?.[1]);
  const kind = THEIR_WORDS.find(([words]) => words.test(said))?.[1] ?? byStatus(answered) ?? (OF_THE_LINE.test(said) || closed?.code === NO_GOODBYE ? "unreachable" : undefined);
  return new ServiceError(kind ? TOLD[kind](name, what) : `${name}: ${(apiKey ? said.split(apiKey).join("[key]") : said).slice(0, 300)}`, { cause: error });
}

/** One whose words are for the person already. */
class ServiceError extends Error {}
