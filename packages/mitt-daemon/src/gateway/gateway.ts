import { connect, type Socket } from "node:net";
import { openLineOver, type Process } from "../computer/index.js";
import { canonicalHost, checkedAddresses, hostAllowed, NotPublicError, pinnedLookup, type ResolvedAddress, type Resolver } from "../hosts.js";
import { LineLostError, programCommand, type Channel } from "../line/index.js";
import { BACK, OUT, WINDOW_BYTES } from "./inside.mjs";
import { join } from "./join.mjs";
import { sharedResolver } from "./names.js";

export interface GatewayOptions {
  /**
   * The hosts that its programs may reach: by name, `*.example.com` for those
   * under one, `*` for all of the web. Only one that is listed by name may be
   * on this computer or its networks. Read for every connection, so a change
   * holds at once.
   */
  hosts(): Promise<ReadonlyArray<string>>;
  /** How names are looked up. Default: as this computer does. */
  readonly resolve?: Resolver;
  /** Connections there may be at once. Default 256, which is more than any package manager opens. */
  readonly atOnce?: number;
}

/** The way to the web of a computer that has no network of its own. */
export interface Gateway {
  /** Where its proxy is, on that computer. */
  readonly port: number;
  /** Resolves with why, once it is gone. */
  readonly lost: Promise<Error>;
  close(): void;
}

const CONNECTIONS = 256;
/** The largest frame that comes from there: a host and its port, or a piece of what a program says to one. */
const FRAME_BYTES = 128 * 1024;
/** How long it may take to look up a host and connect to it. */
const CONNECT_MS = 30_000;

/** After how long of silence a connection is asked whether its other end is still there: a computer that slept, or changed networks, isn't told that it isn't. */
const SILENT_MS = 60_000;

/** Every host that is public. */
const ALL = "*";

/** The names that all of this computer's machines ask for. */
const lookUp = sharedResolver();

/** The command that opens the far end of a gateway, for `openGateway` at home. 0 takes any port that is free. */
export const gatewayCommand = (port: number): ReadonlyArray<string> => programCommand(new URL("./inside.mjs", import.meta.url), { title: "gateway", options: { port } });

/**
 * What programs there need in their environment to go through the gateway.
 * `own` are more names of the computer they are on. Node's own fetch looks at
 * this only with NODE_USE_ENV_PROXY=1, which isn't in here: every program of
 * Node 22 begins with a warning then, even one that fetches nothing.
 */
export function gatewayEnv(port: number, own: ReadonlyArray<string> = []): Readonly<Record<string, string>> {
  const proxy = `http://127.0.0.1:${port}`;
  // Servers say of themselves that they are at 0.0.0.0, and are then looked for there.
  const direct = ["localhost", ".localhost", "127.0.0.1", "0.0.0.0", "::1", ...own].join(",");
  // Some programs only know one of the spellings, and Yarn from version 2 on only its own.
  return { HTTP_PROXY: proxy, HTTPS_PROXY: proxy, NO_PROXY: direct, http_proxy: proxy, https_proxy: proxy, no_proxy: direct, YARN_HTTP_PROXY: proxy, YARN_HTTPS_PROXY: proxy };
}

/**
 * Opens the way to the web for a computer without a network, whose far end
 * was started as `inside`. What asks for a connection there is taken as
 * anyone's word: this side looks the host up itself, connects to nothing but
 * what it checked, and says why when it doesn't.
 */
export async function openGateway(inside: Process, options: GatewayOptions): Promise<Gateway> {
  const connections = new Connections(options);
  const { line, about } = await openLineOver(inside, { opened: connections.asked, windowBytes: WINDOW_BYTES, frameBytes: FRAME_BYTES });
  return { port: Number(about.port), lost: line.lost, close: () => line.lose(new LineLostError("The gateway was closed.")) };
}

/** There may be no such connection, which asking again doesn't change. */
class RefusedError extends Error {
  readonly code = "EACCES";
}

/** The connections of one gateway. */
class Connections {
  private open = 0;

  constructor(private readonly options: GatewayOptions) {}

  /** A program there wants a connection to a host. */
  asked = (channel: Channel): void => {
    this.open++;
    this.connect(channel).then(
      (socket) => void socket.once("close", () => this.open--),
      (error: Error) => {
        this.open--;
        channel.close({ error: whyNot(error) });
      },
    );
  };

  private async connect(channel: Channel): Promise<Socket> {
    const { atOnce = CONNECTIONS, resolve = lookUp } = this.options;
    if (this.open > atOnce) throw new Error(`More than ${atOnce} connections at once are too many.`);
    const { host, port } = targetOf(channel.asked);
    if (!isWebPort(port)) throw new RefusedError(`Only the ports 80, 443 and those from 1024 up are reached from here, not ${port}.`);
    const hosts = await this.options.hosts().catch(() => {
      // Why is for home to know: it may quote what else is in the settings.
      throw new Error("Which hosts may be reached from here can't be read at the moment.");
    });
    if (!hosts.includes(ALL) && !hostAllowed(host, hosts)) throw new RefusedError(hosts.length ? `${host} isn't among the hosts that may be reached from here.` : "No host may be reached from here.");

    const unwanted = new AbortController();
    const over = () => unwanted.abort();
    channel.closed.then(over, over);
    const limit = AbortSignal.any([AbortSignal.timeout(CONNECT_MS), unwanted.signal]);
    const socket = await inTime(limit, checkedAddresses(host, hosts, resolve).then((addresses) => connectTo(host, port, addresses, limit)));
    channel.say({ connected: true });
    join(channel, socket, { to: BACK, from: OUT });
    return socket;
  }
}

function targetOf(asked: unknown): { readonly host: string; readonly port: number } {
  const { host, port } = Object(asked) as Record<string, unknown>;
  const name = typeof host === "string" ? canonicalHost(host.replace(/^\[(.*)\]$/, "$1")) : undefined;
  if (!name || !Number.isInteger(port) || Number(port) < 1 || Number(port) > 65_535) throw new RefusedError("That is no host and port.");
  return { host: name, port: Number(port) };
}

/** The web's own ports, and the ones that anyone's servers choose from. Those between are for mail, shared folders and the like. */
const isWebPort = (port: number): boolean => port === 80 || port === 443 || port >= 1024;

function connectTo(host: string, port: number, addresses: ReadonlyArray<ResolvedAddress>, limit: AbortSignal): Promise<Socket> {
  return new Promise((resolve, reject) => {
    limit.throwIfAborted();
    const socket = connect({ host, port, lookup: pinnedLookup(addresses), allowHalfOpen: true, noDelay: true, keepAlive: true, keepAliveInitialDelay: SILENT_MS });
    const giveUp = () => void socket.destroy(limit.reason as Error);
    limit.addEventListener("abort", giveUp, { once: true });
    socket.once("error", reject);
    socket.once("connect", () => {
      limit.removeEventListener("abort", giveUp);
      socket.off("error", reject);
      resolve(socket);
    });
  });
}

/** Settles as `work` does, or rejects once its time is up: a lookup can't be stopped. */
function inTime<T>(limit: AbortSignal, work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    limit.addEventListener("abort", () => reject(Object.assign(new Error("It didn't answer in time."), { code: "ETIMEDOUT" })), { once: true });
    work.then(resolve, reject);
  });
}

/** What the program hears that wanted a connection. */
function whyNot(error: Error & { readonly code?: string }): { readonly message: string; readonly code?: string } {
  if (error instanceof NotPublicError) return whyNot(new RefusedError(`Only public addresses are reached from here, and ${error.message}.`));
  // When several addresses were tried, only what is inside of it says something.
  const [first] = error instanceof AggregateError ? (error.errors as Error[]) : [];
  return { message: (first ?? error).message, ...(error.code ? { code: error.code } : {}) };
}
