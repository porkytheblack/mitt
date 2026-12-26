import { DaemonClient, DaemonError, UnreachableError, plainName } from "mitt-daemon/client";
import { readUserConfig } from "../project/config.js";
import { remoteNamed } from "../project/remotes.js";
import { APP_NAME } from "../protocol.js";
import { connectDaemon, runningDaemon } from "./local.js";

/** A way to a daemon, on this computer or another. */
export interface Link {
  /** Whether it is this computer's, so a path there is a path here. */
  readonly here: boolean;
  /** The daemon. This computer's is started when none runs. */
  connect(): Promise<DaemonClient>;
  /** The daemon as it is: undefined while this computer's doesn't run. */
  running(): Promise<DaemonClient | undefined>;
}

/** This computer's daemon, looked up every time: once it has started again, it listens elsewhere. */
export const thisComputer: Link = { here: true, connect: connectDaemon, running: runningDaemon };

export interface Address {
  readonly url: string;
  readonly token: string;
}

/** How long another computer may take for anything but a file, or a wait it was asked for. */
const ANSWER_MS = 60_000;

/** A daemon on another computer. Before the first work there it is asked whether it is Mitt's. */
export function anotherComputer({ url, token }: Address): Link {
  const daemon = new DaemonClient(url, token, { timeoutMs: ANSWER_MS });
  let known: Promise<unknown> | undefined;
  return {
    here: false,
    async connect() {
      known ??= identify(daemon).catch((error: unknown) => {
        known = undefined;
        throw error;
      });
      await known;
      return daemon;
    },
    running: async () => daemon,
  };
}

/** A remote of the person's config, and what it says of it. */
export interface Remote extends Address {
  readonly link: Link;
  /** Whether another agent that drives it from here may answer for the person. */
  readonly approve: boolean;
}

/** The computer the person's config calls this. */
export async function remoteComputer(name: string): Promise<Remote> {
  const { url, token, approve = false } = remoteNamed((await readUserConfig()).remotes, name);
  if (token === undefined) throw new Error(`Your config has no token for ${name}. ${WHICH_TOKEN}`);
  return { url, token, approve, link: anotherComputer({ url, token }) };
}

/**
 * The same, asked each time: the person may move a remote, or take back what
 * an agent may do there, while one is at work. A daemon that stays the same
 * isn't asked again who it is.
 */
export function remoteNow(name: string): () => Promise<Remote> {
  let last: Remote | undefined;
  return async () => {
    const now = await remoteComputer(name);
    return (last = last?.url === now.url && last.token === now.token ? { ...now, link: last.link } : now);
  };
}

const WHICH_TOKEN = 'It takes the one under "server" in the Mitt config there.';

/** What a daemon says of itself, as far as it can be shown. */
export interface Identity {
  readonly app: string;
  readonly startedAt?: string;
}

/** How long a daemon may take to say who it is. */
const IDENTIFY_MS = 10_000;

/** Asks what answers at an address who it is. Anything but Mitt is an error, in words for the person. */
export async function identify(daemon: DaemonClient): Promise<Identity> {
  // What answers may be anything at all.
  const said = (await daemon.info(AbortSignal.timeout(IDENTIFY_MS)).catch((error: unknown) => {
    // One that is away may be back in a moment, and is asked again.
    throw error instanceof UnreachableError ? error : new Error(whyNot(error), { cause: error });
  })) as { readonly app?: unknown; readonly startedAt?: unknown } | null | undefined;
  if (typeof said?.app !== "string" || !plainName(said.app)) throw new Error("What answers there isn't Mitt.");
  if (said.app !== APP_NAME) throw new Error(`What answers there is ${plainName(said.app)}, not Mitt.`);
  const startedAt = typeof said.startedAt === "string" ? Date.parse(said.startedAt) : Number.NaN;
  return { app: said.app, ...(Number.isNaN(startedAt) ? {} : { startedAt: new Date(startedAt).toISOString() }) };
}

function whyNot(error: unknown): string {
  if (error instanceof DaemonError && error.status === 401) return `It doesn't take this token. ${WHICH_TOKEN}`;
  if (error instanceof DaemonError && error.status === 404) return "What answers there isn't Mitt.";
  if (error instanceof Error && error.name === "TimeoutError") return `It didn't answer within ${IDENTIFY_MS / 1_000} seconds.`;
  return error instanceof Error ? error.message : String(error);
}
