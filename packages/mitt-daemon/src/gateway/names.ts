import { systemResolver, type Resolver } from "../hosts.js";

export interface SharedResolverOptions {
  /** Lookups at once. Default 2: each takes one of the few threads that this process has for its files too, and may keep it for half a minute. */
  readonly atOnce?: number;
  /** How long an answer holds. Default half a minute. */
  readonly keptMs?: number;
}

/** Lookups that may wait for their turn. Whoever asks for more doesn't want the answers. */
const MOST_WAITING = 1_000;

/** Looks names up for many at once: few at a time, each only once, and an answer holds for a moment. */
export function sharedResolver(resolve: Resolver = systemResolver, { atOnce = 2, keptMs = 30_000 }: SharedResolverOptions = {}): Resolver {
  const answers = new Map<string, ReturnType<Resolver>>();
  const waiting: (() => void)[] = [];
  let running = 0;

  const inTurn: Resolver = async (host) => {
    if (waiting.length >= MOST_WAITING) throw Object.assign(new Error("Too many names are waiting to be looked up."), { code: "EBUSY" });
    if (running === atOnce) await new Promise<void>((free) => waiting.push(free));
    else running++;
    try {
      return await resolve(host);
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };

  return (host) => {
    const known = answers.get(host);
    if (known) return known;
    const answer = inTurn(host);
    answers.set(host, answer);
    const forget = () => void answers.delete(host);
    answer.then(() => setTimeout(forget, keptMs).unref(), forget);
    return answer;
  };
}
