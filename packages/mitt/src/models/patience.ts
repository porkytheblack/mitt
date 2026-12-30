import { setTimeout as sleep } from "node:timers/promises";
import { markRetriedByTransport, type ModelAdapter, type ModelPromptResult, type NotifySubscribersFunction, type PromptRequest } from "glove-core";
import type { ModelTrouble, ModelWaitEvent } from "../protocol.js";
import { askedToWait, isConnected, troubleOf } from "./trouble.js";

/** The wait before the second try. Each one after it is twice as long, up to the longest. */
const FIRST_WAIT_MS = 1_000;
const LONGEST_WAIT_MS = 60_000;
/** The longest that a provider can ask for: it may say hours, and be back sooner. */
const LONGEST_ASKED_MS = 5 * 60_000;
/** How often a wait looks whether the network is back, and whether the computer slept. */
const LOOK_MS = 1_000;
/** A look that comes this much too late means the computer slept. */
const SLEPT_MS = 10_000;
/** What was on its way when the computer fell asleep gets this long to go on once it is awake. */
const WAKING_MS = 15_000;

/**
 * How often a request goes out before it is given up. A computer without a
 * network waits for one however long that takes, since nobody has to do
 * anything about it. A provider that can't be found is waited for two hours:
 * the network may lead nowhere for now, or its name may be a wrong one. One
 * that fails for five minutes is the person's to know about.
 */
const TRIES: Readonly<Record<ModelTrouble, number>> = { offline: Infinity, unreachable: 120, busy: 10, failing: 10 };

const GIVEN_UP: Readonly<Record<ModelTrouble, string>> = {
  offline: "this computer is offline",
  unreachable: "the model's provider can't be reached. Is this computer online?",
  busy: "the model's provider is busy",
  failing: "the model's provider isn't answering",
};

/** The computer as a wait sees it. */
export interface Surroundings {
  now(): number;
  pause(ms: number, signal: AbortSignal): Promise<void>;
  isConnected(): Promise<boolean>;
}

const HERE: Surroundings = { now: Date.now, pause: (ms, signal) => sleep(ms, undefined, { signal }), isConnected };

const wordsOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * How a run waits while its model can't be reached. It says so and until when,
 * for the person to see, and they can have every wait of the run end at once.
 */
export class Patience {
  /** The waits under way: a subagent's model may have one of its own. */
  private readonly waits = new Set<AbortController>();
  /** The requests that had to wait and aren't through yet. */
  private readonly held = new Set<object>();

  constructor(private readonly say: (wait: ModelWaitEvent) => void, readonly here: Surroundings = HERE) {}

  /** The person doesn't care to wait: what waits is tried now. */
  tryNow(): void {
    for (const wait of this.waits) wait.abort();
  }

  /** Waits before a request's next try, and answers whether the computer slept meanwhile. Offline, it lasts no longer than that. */
  async wait(request: object, wait: Required<ModelWaitEvent>, signal?: AbortSignal): Promise<{ readonly slept: boolean }> {
    const { here } = this;
    const asked = new AbortController();
    const until = signal ? AbortSignal.any([signal, asked.signal]) : asked.signal;
    this.waits.add(asked);
    this.held.add(request);
    this.say(wait);
    try {
      const due = here.now() + wait.delayMs;
      for (let looked = here.now(); looked < due; ) {
        const pause = Math.min(LOOK_MS, due - looked);
        await here.pause(pause, until);
        const now = here.now();
        if (now - looked > pause + SLEPT_MS) return { slept: true };
        if (wait.trouble === "offline" && (await here.isConnected())) break;
        looked = now;
      }
    } catch (error) {
      if (signal?.aborted || !asked.signal.aborted) throw error;
    } finally {
      this.waits.delete(asked);
    }
    return { slept: false };
  }

  /** A request is through, or given up. */
  release(request: object): void {
    if (this.held.delete(request) && this.held.size === 0) this.say({});
  }
}

/**
 * A model that is waited for when it can't be reached: this computer is
 * offline, as when it has just woken, or its provider has trouble that passes.
 * The waits get longer from try to try. Glove tries again itself when a reply
 * breaks off, for it has to take back what came of it.
 */
export class PatientModel implements ModelAdapter {
  /**
   * `wholeTurns`: the model does a whole turn in one request, tools and all.
   * It may be silent for as long as a tool takes, and asked again it goes on
   * where it was cut off.
   */
  constructor(private readonly model: ModelAdapter, private readonly patience: Patience, private readonly options: { readonly wholeTurns: boolean } = { wholeTurns: false }) {}

  get name(): string {
    return this.model.name;
  }

  setSystemPrompt(systemPrompt: string): void {
    this.model.setSystemPrompt(systemPrompt);
  }

  async prompt(request: PromptRequest, notify: NotifySubscribersFunction, signal?: AbortSignal): Promise<ModelPromptResult> {
    const { patience, options: { wholeTurns } } = this;
    const id = {};
    let trouble: ModelTrouble | undefined;
    let tries = 0;
    let begun = false;
    const hear: NotifySubscribersFunction = (type, data) => {
      begun = !wholeTurns;
      if (type === "tool_use") tries = 0;
      patience.release(id);
      return notify(type, data);
    };
    try {
      for (;;) {
        try {
          return await (wholeTurns ? this.model.prompt(request, hear, signal) : this.attempt(request, hear, signal));
        } catch (error) {
          const met = signal?.aborted || begun ? undefined : troubleOf(error, await patience.here.isConnected());
          if (!met) throw error;
          // Another trouble is another wait: a network that is back takes a moment until names are found on it.
          tries = met === trouble ? tries + 1 : 1;
          trouble = met;
          if (tries >= TRIES[met]) throw givenUp(met, tries, error);
          const delayMs = Math.max(Math.min(FIRST_WAIT_MS * 2 ** (tries - 1), LONGEST_WAIT_MS), Math.min(askedToWait(error) ?? 0, LONGEST_ASKED_MS));
          const { slept } = await patience.wait(id, { trouble: met, delayMs, error: wordsOf(error) }, signal);
          if (slept) tries = 0;
        }
      }
    } finally {
      patience.release(id);
    }
  }

  /**
   * One try. The connection of a request that was on its way when the computer
   * fell asleep is gone, and nothing tells the request: it is ended when it
   * has had nothing since the computer woke.
   */
  private async attempt(request: PromptRequest, notify: NotifySubscribersFunction, signal?: AbortSignal): Promise<ModelPromptResult> {
    const { here } = this.patience;
    const lost = new AbortController();
    let looked = here.now();
    let woke: number | undefined;
    const looking = setInterval(() => {
      const now = here.now();
      if (now - looked > LOOK_MS + SLEPT_MS) woke = now;
      else if (woke !== undefined && now - woke > WAKING_MS) lost.abort();
      looked = now;
    }, LOOK_MS);
    looking.unref();
    const hear: NotifySubscribersFunction = (type, data) => {
      woke = undefined;
      return notify(type, data);
    };
    try {
      return await this.model.prompt(request, hear, signal ? AbortSignal.any([signal, lost.signal]) : lost.signal);
    } catch (error) {
      if (!lost.signal.aborted || signal?.aborted) throw error;
      throw Object.assign(new Error("the connection was lost while this computer slept", { cause: error }), { code: "ECONNRESET" });
    } finally {
      clearInterval(looking);
    }
  }
}

/** Marked, since Glove would otherwise begin the whole wait again. */
function givenUp(trouble: ModelTrouble, tries: number, error: unknown): Error {
  const why = trouble === "unreachable" ? "" : `, after ${tries} tries: ${wordsOf(error)}`;
  return markRetriedByTransport(new Error(`${GIVEN_UP[trouble]}${why}`, { cause: error }));
}
