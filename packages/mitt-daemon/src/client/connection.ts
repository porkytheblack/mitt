import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { Readable, type Duplex } from "node:stream";
import { urlToHttpOptions } from "node:url";
import { cut, plain } from "../text.js";

/** What the daemon answered when a request failed. */
export class DaemonError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** The daemon didn't answer: nothing listens there, or the connection broke. */
export class UnreachableError extends Error {
  constructor(
    message: string,
    /** Whether the request may have reached it all the same. False when no connection was made. */
    readonly sent: boolean,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export interface ConnectionOptions {
  /** How long an answer may take, but for one that was asked to wait. Files and event streams take as long as they take. Default: no limit. */
  readonly timeoutMs?: number;
}

/** When a request is given up. */
export interface Patience {
  readonly signal?: AbortSignal | null;
  /** How long its answer may take. Default: what the connection's options say. */
  readonly limitMs?: number;
}

/**
 * How requests reach a daemon, on this machine or another. A request carries
 * the daemon's token, so it goes to the address it was made for and nowhere
 * else: paths are joined to the address as text, never resolved against it,
 * and a redirect is an error rather than followed.
 */
export class Connection {
  /** The daemon's address, without a slash at its end. It may have a path, where something serves the daemon under one. */
  readonly address: string;

  constructor(
    url: string,
    private readonly token: string,
    private readonly options: ConnectionOptions = {},
  ) {
    this.address = url.replace(/\/+$/, "");
  }

  get headers(): Readonly<Record<string, string>> {
    return { authorization: `Bearer ${this.token}` };
  }

  /** Sends a request to one of the daemon's paths. Any answer but an error or a redirect comes back as it is. */
  async send(path: string, init: RequestInit = {}): Promise<Response> {
    const response = await this.fetch(`${this.address}${path}`, { ...init, headers: { ...this.headers, ...(init.headers as Record<string, string> | undefined) } });
    if (!response.ok) throw await failure(response);
    return response;
  }

  /** Sends a request with a JSON body, or none, and reads a JSON answer. */
  async json<T>(method: string, path: string, body?: unknown, patience: Patience = {}): Promise<T> {
    const response = await this.send(path, {
      method,
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      signal: this.until(patience),
    });
    const text = await reading(() => response.text());
    return text ? jsonIn<T>(text, response.status) : (undefined as T);
  }

  /** Asks for a connection of its own, on which something else than HTTP is spoken: `protocol`. */
  line(path: string, protocol: string, signal?: AbortSignal): Promise<Duplex> {
    const url = new URL(this.address);
    const send = url.protocol === "https:" ? httpsRequest : httpRequest;
    return reading(
      () =>
        new Promise((resolve, reject) => {
          const request = send({
            ...urlToHttpOptions(url),
            path: `${url.pathname.replace(/\/+$/, "")}${path}`,
            headers: { ...this.headers, connection: "upgrade", upgrade: protocol },
            agent: false,
            signal,
          });
          request.once("upgrade", (_response, socket, first) => {
            if (first.length > 0) socket.unshift(first);
            resolve(socket);
          });
          request.once("response", (response) => {
            const { statusCode: status = 502, statusMessage: statusText } = response;
            // An answer without a body can't be given one.
            const answer = status < 200 || status === 204 || status === 304 ? new Response(null) : new Response(Readable.toWeb(response) as ReadableStream, { status, statusText });
            void failure(answer).then(reject);
          });
          request.once("error", (cause) => reject(signal?.aborted ? cause : new TypeError(cause.message, { cause })));
          request.end();
        }),
    );
  }

  /** The same for a client that makes its own requests, each a short one: Foundry's. */
  readonly briefly: typeof globalThis.fetch = (input, init) => this.fetch(input, { ...init, signal: this.until({ signal: init?.signal }) });

  /** Aborts once its caller gives a request up, or its time is over. */
  private until({ signal, limitMs = this.options.timeoutMs }: Patience): AbortSignal | null {
    if (limitMs === undefined) return signal ?? null;
    const overdue = new AbortController();
    setTimeout(() => overdue.abort(new UnreachableError("The daemon can't be reached: it takes too long to answer.", true)), limitMs).unref();
    return signal ? AbortSignal.any([signal, overdue.signal]) : overdue.signal;
  }

  /** `fetch`, but for redirects, which it refuses, and for its errors, which say what went wrong. */
  readonly fetch: typeof globalThis.fetch = async (input, init) => {
    const response = await reading(() => fetch(input, { ...init, redirect: "manual" }));
    if (response.status < 300 || response.status >= 400) return response;
    await response.body?.cancel();
    throw new DaemonError(`The daemon's address answers ${response.status}, which leads to another one, and the token isn't sent anywhere but where it belongs. Use the one it leads to.`, response.status);
  };
}

/** What a daemon says is JSON: anything else comes from something that isn't one. */
export function jsonIn<T>(text: string, status: number): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new DaemonError("What answers there isn't a daemon: it didn't send JSON.", status);
  }
}

/** No connection was made, so nothing was sent. */
const NOT_SENT = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "ENETDOWN", "UND_ERR_CONNECT_TIMEOUT", "bad port"]);
const REASONS: Readonly<Record<string, string>> = {
  ECONNREFUSED: "nothing listens there",
  ENOTFOUND: "there is no such host",
  EAI_AGAIN: "its host's name can't be looked up now",
  EHOSTUNREACH: "there is no way to its host",
  ENETUNREACH: "there is no network",
  ENETDOWN: "there is no network",
  UND_ERR_CONNECT_TIMEOUT: "it takes too long to answer",
  // What `fetch` calls one on its list, such as 6000 or 4190. It has no code for it.
  "bad port": "browsers and other web clients refuse its port, so it has to listen on another",
  UND_ERR_HEADERS_TIMEOUT: "it takes too long to answer",
  UND_ERR_BODY_TIMEOUT: "it stopped answering",
  UND_ERR_SOCKET: "it closed the connection",
  ECONNRESET: "it closed the connection",
};

/** Runs a part of a request, and says why when the network failed it. Whoever gave it up gets their own error back. */
export async function reading<T>(part: () => Promise<T>): Promise<T> {
  try {
    return await part();
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    // Every address a name has was tried: each failure is one of `errors`.
    const cause = error.cause as { code?: string; message?: string; errors?: ReadonlyArray<{ code?: string }> } | undefined;
    const code = cause?.code ?? cause?.errors?.[0]?.code ?? cause?.message ?? "";
    const certificate = /CERT|SELF_SIGNED|SIGNATURE|UNABLE_TO_/.test(code);
    const reason = certificate ? `its certificate can't be trusted (${code})` : (REASONS[code] ?? (code || error.message));
    throw new UnreachableError(`The daemon can't be reached: ${reason}.`, !NOT_SENT.has(code) && !certificate, { cause: error });
  }
}

/** The longest message taken over from an answer that failed. */
const MAX_SAID = 2_000;

/** What the daemon said went wrong. Something between it and here (a proxy) may answer in its own words. */
async function failure(response: Response): Promise<DaemonError> {
  const said = (await response.json().catch(() => undefined)) as { readonly error?: unknown } | null | undefined;
  const error = typeof said?.error === "string" ? said.error : `${response.status} ${response.statusText}`.trim();
  return new DaemonError(cut(plain(error), MAX_SAID), response.status);
}
