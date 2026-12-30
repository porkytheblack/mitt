import { STATUS_CODES, type IncomingMessage, type Server } from "node:http";
import type { Duplex } from "node:stream";
import { APP_LINE_PATH, endLine, joinLine } from "./app-line.js";
import type { DaemonApp } from "./app.js";
import { NotFoundError, statusOf } from "./errors.js";
import { HANDS_PATH, HANDS_PROTOCOL } from "./hands-line.js";
import { joinHands, type HandsOf } from "./hands.js";
import { authorized, targetOf } from "./routing.js";

export interface Lines {
  /** Ends every one, and with it what runs over it. */
  close(): Promise<void>;
}

/** The connections a client keeps open both ways: to hands on another computer, or to what the app has listening on this one. */
export function serveLines(server: Server, { plugins, app }: { readonly plugins: HandsOf; readonly app: Pick<DaemonApp, "line"> }, token: string): Lines {
  const open = new Map<Duplex, Promise<void>>();
  let closing = false;

  const serve = async (request: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> => {
    if (!authorized(request, token)) return refuse(socket, 401, "This daemon needs its token.");
    const { path, query } = targetOf(request);
    const root = query.get("root");
    if (request.method === "GET" && path === HANDS_PATH && request.headers.upgrade === HANDS_PROTOCOL && root) return joinHands(root, socket, plugins);
    if (request.method === "GET" && path.startsWith(`${APP_LINE_PATH}/`) && app.line) {
      const line = await app.line(path.slice(APP_LINE_PATH.length));
      return "ended" in line ? endLine(request, socket, line) : joinLine(request, socket, head, line);
    }
    throw new NotFoundError(`There is no line to be had with ${request.method} ${path}.`);
  };

  server.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    // Whoever is at the other end may go away at any time. That is no error of the daemon's.
    socket.on("error", () => undefined);
    if (closing) return refuse(socket, 503, "This daemon is stopping.");
    const serving = serve(request, socket, head)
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

function refuse(socket: Duplex, status: number, error: string): void {
  if (socket.destroyed) return;
  const body = JSON.stringify({ error });
  const headers = ["content-type: application/json; charset=utf-8", `content-length: ${Buffer.byteLength(body)}`, "connection: close"];
  socket.end(`HTTP/1.1 ${status} ${STATUS_CODES[status] ?? ""}\r\n${headers.join("\r\n")}\r\n\r\n${body}`);
}
