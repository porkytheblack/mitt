import { STATUS_CODES, type IncomingMessage, type Server } from "node:http";
import type { Duplex } from "node:stream";
import { complaintOf, seeOff, type Process } from "./computer/index.js";
import { statusOf } from "./errors.js";
import { HANDS_PATH, HANDS_PROTOCOL } from "./hands-line.js";
import type { PluginHost } from "./plugin-host.js";
import { authorized, targetOf } from "./routing.js";

type HandsOf = Pick<PluginHost, "handsOf">;

export interface HandsLines {
  /** Ends every line, and with it what runs over it. */
  close(): Promise<void>;
}

/**
 * Gives runs a line to a workspace that isn't on this computer. The daemon
 * starts the hands there and passes bytes on, both ways, without reading them:
 * a run never learns how its machine is reached, nor with whose key.
 */
export function serveHands(server: Server, plugins: HandsOf, token: string): HandsLines {
  const open = new Map<Duplex, Promise<void>>();
  let closing = false;
  server.on("upgrade", (request: IncomingMessage, socket: Duplex) => {
    // Whoever is at the other end may go away at any time. That is no error of the daemon's.
    socket.on("error", () => undefined);
    if (closing) return refuse(socket, 503, "This daemon is stopping.");
    const serving = serve(request, socket, plugins, token)
      .catch((error: unknown) => refuse(socket, statusOf(error), error instanceof Error ? error.message : String(error)))
      .finally(() => open.delete(socket));
    open.set(socket, serving);
  });
  return {
    async close() {
      closing = true;
      for (const socket of open.keys()) socket.destroy();
      await Promise.all(open.values());
    },
  };
}

async function serve(request: IncomingMessage, socket: Duplex, plugins: HandsOf, token: string): Promise<void> {
  if (!authorized(request, token)) return refuse(socket, 401, "This daemon needs its token.");
  const { path, query } = targetOf(request);
  const root = query.get("root");
  if (request.method !== "GET" || path !== HANDS_PATH || request.headers.upgrade !== HANDS_PROTOCOL || !root) {
    return refuse(socket, 404, `There is no line to be had with ${request.method} ${path}.`);
  }
  const gone = goneSignal(socket);
  const hands = await plugins.handsOf(root, gone);
  if (!socket.destroyed) socket.write(`HTTP/1.1 101 ${STATUS_CODES[101]}\r\nconnection: upgrade\r\nupgrade: ${HANDS_PROTOCOL}\r\n\r\n`);
  await passOn(socket, hands, gone);
}

/** Aborts once whoever asked has gone, or has nothing more to say. A socket only says so while it is read, and nothing is to be read yet: the hands speak first. */
function goneSignal(socket: Duplex): AbortSignal {
  const gone = new AbortController();
  socket.once("end", () => gone.abort());
  socket.once("close", () => gone.abort());
  socket.resume();
  return gone.signal;
}

/** Passes bytes on until either side has gone, then sees the other off. */
async function passOn(socket: Duplex, hands: Process, gone: AbortSignal): Promise<void> {
  const complaint = complaintOf(hands);
  let silent = true;
  hands.stdout.once("data", () => (silent = false));
  socket.pipe(hands.stdin);
  hands.stdout.pipe(socket, { end: false });
  await Promise.race([aborted(gone), hands.exited]);
  hands.stdout.unpipe(socket);
  // Hands that never got to work say why on the line instead.
  if (!socket.destroyed) socket.end(silent ? complaint() : undefined);
  await seeOff(hands);
}

const aborted = (signal: AbortSignal): Promise<void> => new Promise((resolve) => (signal.aborted ? resolve() : signal.addEventListener("abort", () => resolve(), { once: true })));

function refuse(socket: Duplex, status: number, error: string): void {
  if (socket.destroyed) return;
  const body = JSON.stringify({ error });
  const headers = ["content-type: application/json; charset=utf-8", `content-length: ${Buffer.byteLength(body)}`, "connection: close"];
  socket.end(`HTTP/1.1 ${status} ${STATUS_CODES[status] ?? ""}\r\n${headers.join("\r\n")}\r\n\r\n${body}`);
}
