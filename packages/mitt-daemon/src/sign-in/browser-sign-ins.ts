import { randomBytes } from "node:crypto";
import { InvalidRequestError, NotFoundError } from "../errors.js";
import { Landing, type Landed, type LandingPlace } from "./landing.js";

/** How a sign-in stands. `Done` is what is known once somebody is signed in. */
export type SignInNow<Done extends object> =
  | { readonly state: "waiting" }
  | ({ readonly state: "done" } & Done)
  | { readonly state: "failed"; readonly problem: string };

/** What a sign-in is begun with. */
export interface BrowserSignIn {
  /** What the service is called, for whoever signs in. */
  readonly name: string;
  /** The page they come from, where the browser goes once the service has answered. */
  readonly returnTo?: string | undefined;
  /** The service knows the address it sends the browser back to, so it can be no other. */
  readonly exact?: boolean;
}

/** What the service is told, for its answer to find the way back. */
export interface WayBack {
  readonly redirectUrl: string;
  /** The `state` of OAuth: the service gives it back with the browser, so that nobody else's answer is taken. */
  readonly secret: string;
}

/** A visit to a service's page. */
export interface Visit<Done extends object> {
  /** The page to sign in at. */
  readonly url: string;
  /** Takes the service's answer, which can be done once. What it throws is for the person to read. */
  take(answer: URLSearchParams): Promise<Done | AnotherVisit<Done>>;
}

/** Begins a visit, with what the service is told for its answer to find the way back. */
export type BeginVisit<Done extends object> = (back: WayBack) => Promise<Visit<Done>>;

/** What a visit can end in when the service has to be asked once more: the browser goes on there by itself. */
export class AnotherVisit<Done extends object> {
  constructor(
    readonly begin: BeginVisit<Done>,
    /** Why, for somebody whose browser can't be sent on. */
    readonly reason: string,
  ) {}
}

export interface BrowserSignInsOptions {
  /** What the person knows this app as. */
  readonly appName: string;
  /** The page on this computer that services send the browser back to. */
  readonly landing: LandingPlace;
  /** How long somebody has to sign in. */
  readonly openMs: number;
}

/** Where the browser goes on to, when the service has to be asked once more. */
interface Onward {
  readonly state: "onward";
  readonly url: string;
}

interface Pending<Done extends object> {
  readonly id: string;
  readonly asked: BrowserSignIn;
  /** Of the visit it is at. */
  back: WayBack;
  visit: Visit<Done>;
  now: SignInNow<Done>;
  /** Set while its answer is being taken. */
  taking?: Promise<SignInNow<Done> | Onward>;
  readonly settled: Promise<void>;
  readonly settle: () => void;
  readonly timer: NodeJS.Timeout;
}

/**
 * Has people sign in to a service in their browser, on a page of the
 * service's that sends them back to one on this computer. What the service is
 * asked for, and what its answer is good for, is the caller's to say.
 */
export class BrowserSignIns<Done extends object> {
  private readonly pending = new Map<string, Pending<Done>>();
  private readonly landing: Landing;
  /** Sign-ins that are being begun, which the page must be there for. */
  private beginning = 0;

  constructor(private readonly options: BrowserSignInsOptions) {
    this.landing = new Landing(options.landing, this.landed);
  }

  /** Where services send the browser back to, unless another program is there. */
  get usualRedirect(): string {
    return this.landing.usual;
  }

  /** Begins one, at the page that `visit` names. */
  async begin(asked: BrowserSignIn, visit: BeginVisit<Done>): Promise<{ readonly id: string; readonly url: string }> {
    this.beginning++;
    try {
      const back: WayBack = { redirectUrl: await this.landing.open(asked.exact ?? false), secret: newSecret() };
      const begun = await visit(back);
      const id = randomBytes(9).toString("base64url");
      let settle = () => {};
      const settled = new Promise<void>((resolve) => (settle = resolve));
      const timer = setTimeout(() => this.drop(id), this.options.openMs);
      timer.unref();
      this.pending.set(id, { id, asked, back, visit: begun, now: { state: "waiting" }, settled, settle, timer });
      return { id, url: begun.url };
    } finally {
      this.beginning--;
      await this.rest();
    }
  }

  /** How it stands, once that has changed or `waitMs` have passed. */
  async state(id: string, waitMs: number, signal: AbortSignal): Promise<SignInNow<Done>> {
    const pending = this.find(id);
    if (pending.now.state === "waiting" && waitMs > 0) {
      let timer: NodeJS.Timeout | undefined;
      const enough = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, waitMs);
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
      await Promise.race([pending.settled, enough]);
      clearTimeout(timer);
    }
    return pending.now;
  }

  /** For somebody whose browser is on another computer, where the page they are sent back to isn't: they give its address. */
  async finish(id: string, address: string): Promise<SignInNow<Done>> {
    const pending = this.find(id);
    const answer = URL.canParse(address.trim()) ? new URL(address.trim()).searchParams : undefined;
    if (!answer?.has("state")) throw new InvalidRequestError(`That isn't the address you were sent to at the end. It starts with http://${new URL(pending.back.redirectUrl).hostname} and has a code in it.`);
    if (answer.get("state") !== pending.back.secret) throw new InvalidRequestError("That address is of another sign-in. Use the one you were sent to just now.");
    await this.take(pending, answer, false);
    return pending.now;
  }

  async cancel(id: string): Promise<void> {
    this.drop(id);
    await this.rest();
  }

  async stop(): Promise<void> {
    for (const id of [...this.pending.keys()]) this.drop(id);
    await this.landing.close();
  }

  /** The browser came back from a service. */
  private readonly landed: Landed = async (answer) => {
    const pending = [...this.pending.values()].find(({ back }) => back.secret === answer.get("state"));
    if (!pending) return { ok: false, title: "This sign-in is over", text: "It was finished, stopped or left for too long. Go back and start again." };
    const { name, returnTo: back } = pending.asked;
    const now = await this.take(pending, answer, true);
    if (now.state === "onward") return { ok: true, title: "One more time", text: `${name} asks you to confirm once more. Taking you there…`, back: now.url };
    return now.state === "done"
      ? { ok: true, title: `You're signed in to ${name}`, text: back ? `Taking you back to ${this.options.appName}…` : "You can close this page.", back }
      : { ok: false, title: `You aren't signed in to ${name}`, text: now.state === "failed" ? now.problem : "Go back and try again.", back };
  };

  /** Takes a service's answer: the code it gives is good for one use. `here`: the browser it came with can be sent on. */
  private take(pending: Pending<Done>, answer: URLSearchParams, here: boolean): Promise<SignInNow<Done> | Onward> {
    return (pending.taking ??= (async () => {
      try {
        const taken = await pending.visit.take(answer);
        if (!(taken instanceof AnotherVisit)) return this.end(pending, { state: "done", ...taken });
        if (!here) throw new Error(taken.reason);
        const back = { ...pending.back, secret: newSecret() };
        pending.visit = await taken.begin(back);
        pending.back = back;
        delete pending.taking;
        return { state: "onward", url: pending.visit.url };
      } catch (error) {
        return this.end(pending, { state: "failed", problem: wordsOf(error) });
      }
    })());
  }

  private end(pending: Pending<Done>, now: SignInNow<Done>): SignInNow<Done> {
    pending.now = now;
    pending.settle();
    // Not before the page that this is the answer to has been sent.
    setImmediate(() => void this.rest());
    return now;
  }

  private find(id: string): Pending<Done> {
    const pending = this.pending.get(id);
    if (!pending) throw new NotFoundError("That sign-in is over. Start it again.");
    return pending;
  }

  private drop(id: string): void {
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
    clearTimeout(pending.timer);
    pending.settle();
    void this.rest();
  }

  /** Closes the page on this computer when nobody is on the way to it. */
  private async rest(): Promise<void> {
    if (!this.beginning && ![...this.pending.values()].some(({ now }) => now.state === "waiting")) await this.landing.close();
  }
}

const newSecret = (): string => randomBytes(32).toString("base64url");

/** The code in a service's answer. Throws, saying why, when there is none, or when it isn't `issuer` who sent the browser back (RFC 9207). */
export function codeIn(answer: URLSearchParams, issuer: string | undefined): string {
  const from = answer.get("iss");
  if (from !== null && issuer !== undefined && from !== issuer) throw new Error("The answer came from somewhere else than you were sent to.");
  if (answer.has("error")) throw new Error(answer.get("error") === "access_denied" ? "You didn't allow it there." : `It was refused there: ${answer.get("error_description") ?? answer.get("error")}`);
  const code = answer.get("code");
  if (!code) throw new Error("The service sent no code back.");
  return code;
}

/** What went wrong, in a line that isn't too long to show. */
export const wordsOf = (error: unknown): string => {
  const { message, name } = error instanceof Error ? error : new Error(String(error));
  const text = message.replace(/\s+/g, " ").trim() || name;
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
};
