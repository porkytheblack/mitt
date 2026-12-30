import type { WebSocketLike } from "glove-voice-s2s";
import { WebSocket } from "ws";

/** How a connection to a service went, for saying it in words. */
export interface LineStory {
  /** The HTTP status it was turned down with. */
  status?: number;
  /** The code and the reason it was closed with. */
  closed?: { readonly code: number; readonly reason: string };
}

/** Opens a connection to a service with headers, and keeps what became of it, which the socket's own errors don't say. */
export function openLine(url: string, headers: Readonly<Record<string, string>>, story: LineStory): WebSocketLike {
  const socket = new WebSocket(url, { headers });
  socket.on("unexpected-response", (_request, response) => {
    story.status = response.statusCode;
    response.resume();
    socket.terminate();
  });
  socket.on("close", (code, reason) => (story.closed ??= { code, reason: reason.toString() }));
  return socket;
}
