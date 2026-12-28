// @ts-check
import { Agent, createServer, request as ask } from "node:http";
import { setTimeout as pause } from "node:timers/promises";
import { hello, Line } from "../line/line.mjs";
import { join } from "./join.mjs";

/*
 * The way to the web of a computer that has no network: a proxy on its own
 * loopback, which programs find in their environment. Each connection leads
 * over the line to home, and home decides whether there may be one. Nothing is
 * decided here, since whoever works on this computer could change that.
 */

/**
 * @typedef {import("../line/line.mjs").Channel} Channel
 * @typedef {Error & { code?: string }} Failure
 */

/** The streams of a connection: what is said to the host, and what comes from there. */
export const OUT = 0;
export const BACK = 1;

/** What a connection may have on its way over the line: enough for any web, and little for home to hold when nobody takes it. */
export const WINDOW_BYTES = 512 * 1024;

/** How long a connection that isn't encrypted is kept for the next request to its host: less than servers keep one. */
const KEPT_MS = 4_000;

/** How long the port may still be taken: the gateway before this one may not have noticed yet that its home is gone. */
const TAKEN_MS = 5_000;

/** Headers that are for the next one on the way, and not for the other end. */
const NEXT_ONLY = ["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade"];

/** What such a refusal is in HTTP. @param {Failure} why */
const statusOf = (why) => (why.code === "EACCES" ? 403 : why.code === "ETIMEDOUT" ? 504 : 502);

/** Why there is no connection, as a part of a status line: there it is seen even where nobody shows an answer's text. @param {string} text */
const inLine = (text) => text.replace(/[^\x20-\x7e]+/g, " ").slice(0, 300);

/** @param {import("node:http").IncomingHttpHeaders} headers */
const endToEnd = (headers) => Object.fromEntries(Object.entries(headers).filter(([name, value]) => value !== undefined && !NEXT_ONLY.includes(name)));

/** Resolves once there is a connection, and rejects with why there is none. @param {Channel} channel */
const connected = (channel) =>
  Promise.race([
    new Promise((there) => (channel.said = there)),
    channel.closed.then(() => {
      throw new Error("The connection closed at once.");
    }),
  ]);

/** Connections for requests that aren't encrypted. This proxy asks itself for them, so they go out as every other does. */
class OwnWay extends Agent {
  /** @param {() => number} port */
  constructor(port) {
    super({ keepAlive: true, timeout: KEPT_MS });
    this.port = port;
  }

  /**
   * @param {import("node:http").ClientRequestArgs} options
   * @param {(error: Error | null, socket: import("node:stream").Duplex) => void} [done]
   * @returns {undefined}
   */
  createConnection({ host, port }, done) {
    /** @param {Error | null} error @param {any} [socket] */
    const tell = (error, socket) => done?.(error, socket);
    const asking = ask({ host: "127.0.0.1", port: this.port(), method: "CONNECT", path: `${host}:${port}`, agent: false });
    asking.on("connect", ({ statusCode, statusMessage }, socket, head) => {
      if (statusCode !== 200) {
        socket.destroy();
        return tell(Object.assign(new Error(statusMessage), { statusCode }));
      }
      if (head.length > 0) socket.unshift(head);
      tell(null, socket);
    });
    asking.on("error", (error) => tell(error));
    asking.end();
  }
}

/**
 * Opens the proxy, says on which port it is, and keeps it until the line ends.
 * @param {import("node:stream").Readable} from
 * @param {import("node:stream").Writable} to
 * @param {{ readonly port: number }} options 0 takes any port that is free.
 */
export async function serve(from, to, { port }) {
  const line = new Line(to, { side: "away", windowBytes: WINDOW_BYTES, opened: (channel) => channel.close({ error: { message: "A gateway does nothing for home." } }) });
  from.on("data", (bytes) => line.take(bytes));
  for (const event of ["end", "close", "error"]) from.on(event, () => line.lose(new Error("The line ended.")));

  // However long a program takes to say what it wants.
  const proxy = createServer({ requestTimeout: 0 });
  const ownPort = () => /** @type {import("node:net").AddressInfo} */ (proxy.address()).port;
  const ownWay = new OwnWay(ownPort);

  proxy.on("connect", async (request, stream, head) => {
    const socket = /** @type {import("node:net").Socket} */ (stream);
    socket.on("error", () => undefined); // It closes then.
    // At once: a socket that has nothing left to read when its program hangs up takes nothing back.
    if (head.length > 0) socket.unshift(head);
    const [, host = "", ofHost = "443"] = /^(.*?)(?::(\d+))?$/.exec(request.url ?? "") ?? [];
    const channel = line.open({ host, port: Number(ofHost) });
    const givenUp = () => channel.giveUp(new Error("Nobody wants the connection any more."));
    socket.once("close", givenUp);
    try {
      await connected(channel);
    } catch (error) {
      const why = /** @type {Failure} */ (error);
      const text = `${why.message}\n`;
      socket.resume(); // It is over once the program has hung up too.
      socket.end(`HTTP/1.1 ${statusOf(why)} ${inLine(why.message)}\r\ncontent-type: text/plain; charset=utf-8\r\ncontent-length: ${Buffer.byteLength(text)}\r\nconnection: close\r\n\r\n${text}`);
      return;
    }
    socket.off("close", givenUp);
    socket.write("HTTP/1.1 200 Connection established\r\n\r\n");
    join(channel, socket, { to: OUT, from: BACK });
  });

  proxy.on("request", (request, response) => {
    const [, host, ofHost = "80", path = "/"] = /^http:\/\/(?:[^/?#@]*@)?(\[[^\]]*\]|[^/?#:]+)(?::(\d+))?([/?][^#]*)?/i.exec(request.url ?? "") ?? [];
    if (!host) {
      response.writeHead(400, { "content-type": "text/plain" }).end("This is the way to the web from here: a proxy, which programs find in HTTP_PROXY and HTTPS_PROXY.\n");
      return;
    }
    const { "transfer-encoding": coding } = request.headers;
    const headers = { ...endToEnd(request.headers), ...(coding ? { "transfer-encoding": coding } : {}), host: ofHost === "80" ? host : `${host}:${ofHost}` };
    const asking = ask({ agent: ownWay, host, port: ofHost, method: request.method, path: path.startsWith("?") ? `/${path}` : path, headers });
    asking.on("response", (answer) => {
      response.writeHead(answer.statusCode ?? 502, answer.statusMessage, endToEnd(answer.headers));
      answer.pipe(response);
      answer.on("error", () => response.destroy());
    });
    asking.on("error", (/** @type {Error & { statusCode?: number }} */ error) => {
      if (response.headersSent) response.destroy();
      else response.writeHead(error.statusCode ?? 502, { "content-type": "text/plain; charset=utf-8" }).end(`${error.message}\n`);
    });
    request.pipe(asking);
    response.on("close", () => asking.destroy());
  });

  await listen(proxy, port);
  to.write(hello({ port: ownPort() }));
  await line.lost;
}

/** @param {import("node:net").Server} server @param {number} port */
async function listen(server, port) {
  for (const until = Date.now() + TAKEN_MS; ; await pause(100)) {
    try {
      return await new Promise((listening, failed) => {
        server.once("error", failed);
        server.listen(port, "127.0.0.1", () => {
          server.off("error", failed);
          listening(undefined);
        });
      });
    } catch (error) {
      if (/** @type {Failure} */ (error).code !== "EADDRINUSE" || Date.now() > until) throw error;
    }
  }
}
