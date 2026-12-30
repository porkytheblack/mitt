import { createHash } from "node:crypto";
import type { IncomingHttpHeaders, IncomingMessage } from "node:http";
import { connect, type Socket } from "node:net";
import type { Duplex } from "node:stream";
import { NotFoundError } from "./errors.js";

/** `GET /daemon/app/line/<path>`, asking to upgrade: a connection to something the app has listening on this computer. */
export const APP_LINE_PATH = "/daemon/app/line";

/** Where the app listens for a connection that a client asked for. */
export interface AppLine {
  /** The port, on this computer's loopback. */
  readonly port: number;
  /** What to ask for there. */
  readonly path: string;
  /** What shows whoever listens that the daemon sends it, such as a secret the client never sees. */
  readonly headers?: Readonly<Record<string, string>>;
}

/** What a client gets that comes when it is over: what was still to be said, and why, as a WebSocket is closed. */
export interface EndedLine {
  readonly ended: string;
  /** Text messages it gets first. */
  readonly messages?: ReadonlyArray<string>;
}

/** Of a client's headers, those that are about the connection it asks for. Its token goes no further. */
const isOfTheUpgrade = (name: string): boolean => name === "upgrade" || name.startsWith("sec-websocket-");

const linesOf = (headers: IncomingHttpHeaders | Readonly<Record<string, string>>): string[] =>
  Object.entries(headers).flatMap(([name, value]) => (value === undefined ? [] : [`${name}: ${Array.isArray(value) ? value.join(", ") : value}`]));

/**
 * Joins a client's connection to the app's, and passes bytes on both ways
 * without reading them, until either end goes. What answers the upgrade is
 * whoever listens there.
 */
export async function joinLine(request: IncomingMessage, socket: Duplex, head: Buffer, { port, path, headers = {} }: AppLine): Promise<void> {
  const there = await reach(port);
  const asked = Object.fromEntries(Object.entries(request.headers).filter(([name]) => isOfTheUpgrade(name)));
  there.write([`GET ${path} HTTP/1.1`, `host: 127.0.0.1:${port}`, "connection: Upgrade", ...linesOf(asked), ...linesOf(headers), "", ""].join("\r\n"));
  if (head.length) there.write(head);
  // Small pieces, each wanted at once: sound, above all.
  (socket as Partial<Socket>).setNoDelay?.(true);
  there.setNoDelay(true);
  await new Promise<void>((resolve) => {
    const over = (): void => {
      socket.destroy();
      there.destroy();
      resolve();
    };
    for (const end of [socket, there]) end.once("close", over);
    if (socket.destroyed) return over();
    socket.pipe(there);
    there.pipe(socket);
  });
}

/** What RFC 6455 has a server add to the client's key, to show that it understood. */
const WEB_SOCKET = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const TEXT = 0x81;
const CLOSE = 0x88;
const NORMAL = 1_000;

/** A browser is told nothing of an answer that isn't a connection: this makes one, says what there is to say, and closes it. */
export function endLine(request: IncomingMessage, socket: Duplex, { ended, messages = [] }: EndedLine): void {
  const key = request.headers["sec-websocket-key"];
  if (typeof key !== "string" || request.headers.upgrade?.toLowerCase() !== "websocket") throw new NotFoundError(`This line is over: ${ended}.`);
  const accept = createHash("sha1").update(key + WEB_SOCKET).digest("base64");
  socket.write(["HTTP/1.1 101 Switching Protocols", "upgrade: websocket", "connection: Upgrade", `sec-websocket-accept: ${accept}`, "", ""].join("\r\n"));
  for (const message of messages) socket.write(frame(TEXT, Buffer.from(message)));
  const code = Buffer.alloc(2);
  code.writeUInt16BE(NORMAL);
  socket.end(frame(CLOSE, Buffer.concat([code, Buffer.from(ended)])));
  // Its own goodbye is of no interest, but what isn't read keeps the connection from ending.
  socket.resume();
}

/** One of a server's, whole. */
function frame(kind: number, payload: Buffer): Buffer {
  if (payload.length < 126) return Buffer.concat([Buffer.from([kind, payload.length]), payload]);
  const length = Buffer.alloc(2);
  length.writeUInt16BE(payload.length);
  return Buffer.concat([Buffer.from([kind, 126]), length, payload]);
}

const reach = (port: number): Promise<Socket> =>
  new Promise((resolve, reject) => {
    const there = connect({ host: "127.0.0.1", port });
    // Later on, the end of the connection says it all.
    there.on("error", () => reject(new NotFoundError("Nobody is at the other end of this line any more.")));
    there.once("connect", () => resolve(there));
  });
