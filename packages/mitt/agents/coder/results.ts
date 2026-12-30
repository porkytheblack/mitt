import { frameworkBlock } from "glove-core";
import type { Delivered, Delivery, ExpectationView, Refused } from "mitt-daemon/plugins/outputs";
import { RESULTS_EVENT, type ResultsEvent } from "../../src/protocol.js";
import type { TurnChanges } from "./changes.js";
import type { ThreadResults } from "./host.js";

/*
 * What a session hands over, and what whoever asked for the work wants back.
 * The daemon keeps both; here is a run's part in it: handing over, saying what
 * is still expected with every request, and not ending without it.
 */

type Missing = ResultsEvent["missing"][number];

/** Names are told apart as the daemon does: not by their case. */
const key = (name: string): string => name.normalize("NFC").toLowerCase();

/** What a run hands over, and why some of it wasn't taken. */
export class RunResults {
  private readonly refusals = new Map<string, string>();
  private tried = 0;
  private met = false;

  constructor(private readonly thread: ThreadResults) {}

  /** How many times the run has tried to hand something over, taken or not. */
  get tries(): number {
    return this.tried;
  }

  /** Whether it handed over something that was expected. */
  get metSome(): boolean {
    return this.met;
  }

  async deliver(delivery: Omit<Delivery, "threadId" | "runId">, signal?: AbortSignal): Promise<Delivered | Refused> {
    this.tried++;
    try {
      const answer = await this.thread.deliver(delivery, signal);
      if ("refused" in answer) {
        this.refusals.set(key(answer.refused.expected), answer.refused.problem);
      } else if (answer.output.meets !== undefined) {
        this.refusals.delete(key(answer.output.meets));
        this.met = true;
      }
      return answer;
    } catch (error) {
      if (delivery.expected !== undefined) this.refusals.set(key(delivery.expected), error instanceof Error ? error.message : String(error));
      throw error;
    }
  }

  /** What the work isn't done without and isn't there, each with why. A daemon that can't be asked holds nothing up. */
  async missing(signal?: AbortSignal): Promise<Array<Missing & { readonly what: string }>> {
    const expects = await this.thread.expected(signal).catch(() => []);
    return expects
      .filter(({ required, met }) => required !== false && !met)
      .map((one) => ({ name: one.name, problem: this.refusals.get(key(one.name)) ?? progress(one), what: described(one) }));
  }

  /** What is expected and how it stands, for the agent to read with every request; nothing once it is all there. */
  async standing(signal?: AbortSignal): Promise<string | undefined> {
    const expects = await this.thread.expected(signal).catch(() => []);
    if (expects.every(({ met }) => met)) return undefined;
    const lines = expects.flatMap((one) => [
      `- ${described(one)}${one.description ? `: ${one.description}` : ""}${/[.!?]$/.test(one.description ?? "") ? "" : "."} ${one.met ? "Handed over." : `${sentence(progress(one))}.`}`,
      ...(one.schema && !one.met ? [`  Its JSON Schema: ${JSON.stringify(one.schema)}`] : []),
    ]);
    return frameworkBlock("expected-results", lines.join("\n"), { note: "What whoever asked for this work wants back. Hand each over with deliver, saying which it is with `expected`." });
  }
}

/** `"renders" (at least 3 files called *.png, if you can)`: what it goes by and what it must be. */
function described(one: ExpectationView): string {
  return `"${one.name}" (${mustBe(one)}${one.required === false ? ", if you can" : ""})`;
}

function mustBe({ kind, match, atLeast = 1, what }: ExpectationView): string {
  if (kind === "json") return "JSON";
  if (kind === "place") return what ? `where the ${what} is, with places` : "where it is, with places";
  return `${atLeast > 1 ? `at least ${atLeast} files` : "a file"}${match ? ` called ${match.join(" or ")}` : ""}`;
}

const progress = ({ have, atLeast = 1 }: ExpectationView): string => (have > 0 ? `${have} of ${atLeast} handed over` : "not handed over");
const sentence = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** How many times Mitt sends the agent back for what is missing. */
const ROUNDS = 2;

/**
 * Before a turn may end: whether what is expected of it is there. What isn't
 * sends the agent back, a bounded number of times. If it does nothing for it
 * then, it has said why it can't be done, or asked the person something, and
 * Mitt stops there.
 */
export class ResultRounds {
  private round = 0;
  private said: ResultsEvent["outcome"] | undefined;
  /** How much the run had done when it was last sent back. */
  private doneThen: number | undefined;

  constructor(
    private readonly results: RunResults,
    private readonly changes: Pick<TurnChanges, "total">,
    private readonly emit: (event: { type: string; data: unknown }) => void,
  ) {}

  /** What to tell the agent as it goes back, or undefined when the turn may end. */
  async next(signal?: AbortSignal): Promise<string | undefined> {
    const missing = await this.results.missing(signal);
    this.round++;
    if (missing.length === 0) {
      if (this.said || this.results.metSome) this.say("met", missing);
      return undefined;
    }
    const done = this.results.tries + this.changes.total;
    const retry = this.said !== "gave-up" && this.round <= ROUNDS && done !== this.doneThen;
    this.say(retry ? "retry" : "gave-up", missing);
    if (!retry) return undefined;
    this.doneThen = done;
    return [
      "You said you were done, and some of what you were asked to hand over isn't there:",
      ...missing.map(({ what, problem }) => `- ${what}: ${problem}.`),
      "",
      "Make what is missing and hand it over with deliver, saying which it is with `expected`. If it can't be made, or you need the user's answer first, don't hand over something else in its place: say so, and finish.",
      `(Round ${this.round} of ${ROUNDS}.)`,
    ].join("\n");
  }

  private say(outcome: ResultsEvent["outcome"], missing: ReadonlyArray<Missing>): void {
    if (this.said === outcome && outcome !== "retry") return;
    this.said = outcome;
    const data: ResultsEvent = { round: this.round, rounds: ROUNDS, missing: missing.map(({ name, problem }) => ({ name, problem })), outcome };
    this.emit({ type: RESULTS_EVENT, data });
  }
}
